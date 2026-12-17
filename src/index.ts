/**
 * Antigravity one-shot subagent provider for DeepSeek Harness over ACP (`agy acp`).
 * Uses named exports only so Cordis loader metadata (`name`, `inject`, `Config`, `apply`)
 * remains directly observable.
 *
 * @module dsh-subagent-antigravity
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {
  ResolvedSubagentStartRequest,
  SubagentCapabilities,
  SubagentProvider,
} from '@deepseek-ai/dsh-subagent'
import { buildAgyAcpArgs, resolveAgyExecutable, type AntigravityPermissionMode } from './executable.js'
import {
  ANTIGRAVITY_PERMISSION_MODES,
  ANTIGRAVITY_SESSION_MODES,
  ANTIGRAVITY_THOUGHT_LEVELS,
  DEFAULT_ANTIGRAVITY_PERMISSION_MODE,
  DEFAULT_DISPOSE_EOF_GRACE_MS,
  DEFAULT_DISPOSE_GRACE_MS,
  MAX_TIMER_DELAY_MS,
  antigravityStartupFailure,
  assertUsableCwd,
  startAntigravityRun,
  type AntigravityRunSpec,
  type AntigravitySessionMode,
  type AntigravityThoughtLevel,
} from './run.js'

export const name = 'subagent-antigravity'
export const inject = ['subagents', 'subprocess']

const DEFAULT_PROVIDER_NAME = 'antigravity'

const NO_START_CAPABILITIES: SubagentCapabilities = Object.freeze({
  agentOptions: false,
  agentPreset: false,
  outputSchema: false,
  depthLimit: false,
})

export interface Config {
  /** Provider name on `ctx.subagents` (default `antigravity`). */
  providerName?: string
  /** Optional explicit path to the `agy` CLI executable; defaults to PATH and common locations. */
  executablePath?: string | Volatile<string | undefined>
  /** Unattended permission handling for `agy acp` and `session/request_permission`. */
  permissionMode?: AntigravityPermissionMode | Volatile<AntigravityPermissionMode>
  /** Default Antigravity model ID (e.g. `gemini-4-neon`, `gemini-4-hydrogen`); omitted to inherit native default. */
  model?: string | Volatile<string | undefined>
  /** Default thinking level (`low`, `medium`, `high`, `xhigh`); omitted to inherit model default. */
  thoughtLevel?: AntigravityThoughtLevel | Volatile<AntigravityThoughtLevel | undefined>
  /** Default ACP session mode (`default`, `accept-edits`, `auto`, `plan`); omitted to inherit native default. */
  mode?: AntigravitySessionMode | Volatile<AntigravitySessionMode | undefined>
  /** Optional agent selector passed via `--agent`. */
  agent?: string
  /** Additional workspace directories passed via `--add-dir`. */
  addDirs?: string[]
  /** Pass `--disable-telemetry` to `agy acp`. */
  disableTelemetry?: boolean
  /** Extra CLI flags appended to `agy acp --stdio`. */
  extraArgs?: string[]
  /** Extra environment variables layered over the subprocess seam's credential-scrubbed base. */
  env?: Record<string, string>
  /** Grace period (ms) for stdin EOF quiescence before termination escalation. */
  disposeEofGraceMs?: number
  /** Grace period (ms) for process observation and POSIX SIGTERM-to-SIGKILL escalation. */
  disposeGraceMs?: number
}

export const Config: z<Config> = z.object({
  providerName: z.string().min(1).default(DEFAULT_PROVIDER_NAME),
  executablePath: z.string().min(1).volatile(),
  permissionMode: z.union([...ANTIGRAVITY_PERMISSION_MODES])
    .default(DEFAULT_ANTIGRAVITY_PERMISSION_MODE)
    .volatile(),
  model: z.string().min(1).description('Default Antigravity model ID (e.g. gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen, claude-sonnet-5-5). Leave empty to use Antigravity default.').volatile(),
  thoughtLevel: z.union([...ANTIGRAVITY_THOUGHT_LEVELS]).description('Default thinking level (low, medium, high, xhigh). Leave empty to use model default.').volatile(),
  mode: z.union([...ANTIGRAVITY_SESSION_MODES]).description('Default ACP session mode (default, accept-edits, auto, plan).').volatile(),
  agent: z.string().min(1),
  addDirs: z.array(z.string().min(1)).default([]),
  disableTelemetry: z.boolean().default(false),
  extraArgs: z.array(z.string()).default([]),
  env: z.dict(z.string()).default({}),
  disposeEofGraceMs: z.number().default(DEFAULT_DISPOSE_EOF_GRACE_MS),
  disposeGraceMs: z.number().default(DEFAULT_DISPOSE_GRACE_MS),
})

type ResolvedConfig = {
  readonly providerName: string
  readonly executablePath?: string | Volatile<string | undefined> | undefined
  readonly permissionMode: AntigravityPermissionMode | Volatile<AntigravityPermissionMode>
  readonly model?: string | Volatile<string | undefined> | undefined
  readonly thoughtLevel?: AntigravityThoughtLevel | Volatile<AntigravityThoughtLevel | undefined> | undefined
  readonly mode?: AntigravitySessionMode | Volatile<AntigravitySessionMode | undefined> | undefined
  readonly agent?: string | undefined
  readonly addDirs: readonly string[]
  readonly disableTelemetry: boolean
  readonly extraArgs: readonly string[]
  readonly env: Readonly<Record<string, string>>
  readonly disposeEofGraceMs: number
  readonly disposeGraceMs: number
}

function readVolatile<T>(input: T | Volatile<T> | undefined): T | undefined {
  if (input !== undefined && input !== null && typeof input === 'object' && 'get' in input && typeof input.get === 'function') {
    return input.get()
  }
  return input as T | undefined
}

function assertBoundedGrace(field: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `subagent-antigravity: ${field} must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`,
    )
  }
}

class AntigravityProvider implements SubagentProvider {
  readonly capabilities: SubagentCapabilities = NO_START_CAPABILITIES
  readonly inheritsParentContext = false

  constructor(
    readonly name: string,
    private readonly ctx: Context,
    private readonly config: ResolvedConfig,
  ) {}

  start(request: ResolvedSubagentStartRequest) {
    if (request.signal.aborted) {
      throw new Error('subagent-antigravity: request was aborted before ACP startup')
    }
    let cwd: string
    try {
      cwd = assertUsableCwd(request.cwd)
    } catch (error: unknown) {
      const failure = antigravityStartupFailure(error)
      this.ctx.logger.warn(`subagent-antigravity "${this.name}": child start failed: %o`, error)
      throw failure
    }

    const permissionMode = readVolatile(this.config.permissionMode) ?? DEFAULT_ANTIGRAVITY_PERMISSION_MODE
    const executablePath = readVolatile(this.config.executablePath)
    const model = readVolatile(this.config.model)
    const thoughtLevel = readVolatile(this.config.thoughtLevel)
    const mode = readVolatile(this.config.mode)

    const executable = resolveAgyExecutable(executablePath)
    const args = buildAgyAcpArgs({
      permissionMode,
      agent: this.config.agent,
      addDirs: this.config.addDirs,
      disableTelemetry: this.config.disableTelemetry,
      extraArgs: this.config.extraArgs,
    })

    const spec: AntigravityRunSpec = {
      executable,
      args,
      cwd,
      permissionMode,
      model,
      thoughtLevel,
      mode,
      env: this.config.env,
      disposeEofGraceMs: this.config.disposeEofGraceMs,
      disposeGraceMs: this.config.disposeGraceMs,
      spawn: spawnSpec => this.ctx.subprocess.spawn(spawnSpec),
      onError: (error, stopReason) => {
        this.ctx.logger.warn(
          `subagent-antigravity "${this.name}": child run failed (${stopReason}): ${error.message}`,
        )
      },
    }
    return startAntigravityRun(request, spec)
  }
}

/**
 * Register one Antigravity ACP provider on `ctx.subagents`.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    providerName: config.providerName ?? DEFAULT_PROVIDER_NAME,
    executablePath: config.executablePath,
    permissionMode: config.permissionMode ?? DEFAULT_ANTIGRAVITY_PERMISSION_MODE,
    model: config.model,
    thoughtLevel: config.thoughtLevel,
    mode: config.mode,
    agent: config.agent,
    addDirs: config.addDirs ?? [],
    disableTelemetry: config.disableTelemetry ?? false,
    extraArgs: config.extraArgs ?? [],
    env: config.env ?? {},
    disposeEofGraceMs: config.disposeEofGraceMs ?? DEFAULT_DISPOSE_EOF_GRACE_MS,
    disposeGraceMs: config.disposeGraceMs ?? DEFAULT_DISPOSE_GRACE_MS,
  }
  assertBoundedGrace('disposeEofGraceMs', resolved.disposeEofGraceMs)
  assertBoundedGrace('disposeGraceMs', resolved.disposeGraceMs)
  ctx.inject?.(['settings'], (child) => {
    child.effect?.(() => child.settings?.configure({ auto: false }, ctx.fiber))
  })
  ctx.subagents.registerProvider(new AntigravityProvider(resolved.providerName, ctx, resolved))
}
