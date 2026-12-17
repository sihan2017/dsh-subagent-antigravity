import { randomUUID } from 'node:crypto'
import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { Readable as NodeReadable, Writable as NodeWritable } from 'node:stream'
import {
  client as createAcpClientApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ContentBlock as AcpContentBlock,
  type StopReason,
  type ToolKind,
} from '@agentclientprotocol/sdk'
import type {
  ContentBlock,
  SubagentResult,
  SubagentRun,
  SubagentStartRequest,
  SubagentStopReason,
} from '@deepseek-ai/dsh-subagent'
import type {
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import type { AntigravityPermissionMode } from './executable.js'

export const ANTIGRAVITY_PERMISSION_MODES = [
  'reject',
  'allow',
  'sandbox',
  'dangerously-skip-permissions',
] as const satisfies readonly AntigravityPermissionMode[]

export const ANTIGRAVITY_THOUGHT_LEVELS = [
  'low',
  'medium',
  'high',
  'xhigh',
] as const

export type AntigravityThoughtLevel = typeof ANTIGRAVITY_THOUGHT_LEVELS[number]

export const ANTIGRAVITY_SESSION_MODES = [
  'default',
  'accept-edits',
  'auto',
  'plan',
] as const

export type AntigravitySessionMode = typeof ANTIGRAVITY_SESSION_MODES[number]

export const DEFAULT_ANTIGRAVITY_PERMISSION_MODE: AntigravityPermissionMode = 'reject'
export const DEFAULT_DISPOSE_EOF_GRACE_MS = 6_000
export const DEFAULT_DISPOSE_GRACE_MS = 3_000
export const MAX_TIMER_DELAY_MS = 2_147_483_647

const MAX_DIAGNOSTIC_BYTES = 4_096
const DIAGNOSTIC_TRUNCATION_SUFFIX = '\n[diagnostic truncated]'
const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

export interface AntigravityRunSpec {
  readonly executable: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly permissionMode: AntigravityPermissionMode
  readonly model?: string | undefined
  readonly thoughtLevel?: AntigravityThoughtLevel | undefined
  readonly mode?: AntigravitySessionMode | undefined
  readonly env: Readonly<Record<string, string>>
  readonly disposeEofGraceMs: number
  readonly disposeGraceMs: number
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  readonly onError?: ((error: Error, stopReason: SubagentStopReason) => void) | undefined
}

type FailureStage = 'initialize' | 'new-session' | 'configure-session' | 'prompt' | 'process' | 'teardown'
type FailureCategory =
  | 'configuration'
  | 'process-start'
  | 'process-exit'
  | 'protocol'
  | 'transport'
  | 'remote-limit'
  | 'unknown'

interface FailureFacts {
  readonly stage: FailureStage
  readonly category: FailureCategory
  readonly stopReason?: StopReason | 'unknown'
  readonly outcome?: SubprocessOutcome | undefined
}

interface PermissionDecision {
  readonly mode: AntigravityPermissionMode
  readonly request: ToolKind | 'unknown'
  readonly decision: 'allowed' | 'denied'
}

const KNOWN_TOOL_KINDS: ReadonlySet<string> = new Set([
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
])

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function limitDiagnostic(text: string): string {
  const bytes = utf8Encoder.encode(text)
  if (bytes.byteLength <= MAX_DIAGNOSTIC_BYTES) return text
  const suffixBytes = utf8Encoder.encode(DIAGNOSTIC_TRUNCATION_SUFFIX).byteLength
  let prefixBytes = MAX_DIAGNOSTIC_BYTES - suffixBytes
  while (((bytes[prefixBytes] as number) & 0b1100_0000) === 0b1000_0000) {
    prefixBytes -= 1
  }
  return utf8Decoder.decode(bytes.subarray(0, prefixBytes)) + DIAGNOSTIC_TRUNCATION_SUFFIX
}

function failureDiagnostic(facts: FailureFacts): string {
  const fields = [
    'product: Antigravity',
    `stage: ${facts.stage}`,
    `category: ${facts.category}`,
  ]
  if (facts.stopReason !== undefined) {
    fields.push(`stop reason: ${facts.stopReason}`)
  }
  if (facts.outcome?.exitCode !== null && facts.outcome?.exitCode !== undefined) {
    fields.push(`exit code: ${facts.outcome.exitCode}`)
  }
  if (facts.outcome?.signal !== null && facts.outcome?.signal !== undefined) {
    fields.push(`signal: ${facts.outcome.signal}`)
  }
  return `Product subagent failure (${fields.join('; ')})`
}

function permissionDiagnostic(decision: PermissionDecision): string {
  return `Antigravity unattended decision (mode: ${decision.mode}; request: ${decision.request}; decision: ${decision.decision})`
}

function formatDiagnostic(facts: FailureFacts, permission?: PermissionDecision): string {
  const failure = failureDiagnostic(facts)
  return permission === undefined ? failure : `${failure}\n${permissionDiagnostic(permission)}`
}

export class AntigravityRunFailure extends Error {
  constructor(
    readonly facts: FailureFacts,
    cause?: unknown,
  ) {
    super(
      `subagent-antigravity: ${failureDiagnostic(facts)}`,
      cause === undefined ? undefined : { cause },
    )
    this.name = 'AntigravityRunFailure'
  }
}

export function antigravityStartupFailure(cause: unknown): Error {
  return new AntigravityRunFailure({
    stage: 'initialize',
    category: 'configuration',
  }, cause)
}

export function assertUsableCwd(cwd: string): string {
  if (!isAbsolute(cwd)) {
    throw new Error(`subagent-antigravity: child cwd must be an absolute path: ${cwd}`)
  }
  let isDir = false
  try {
    if (statSync(cwd).isDirectory()) {
      accessSync(cwd, constants.X_OK)
      isDir = true
    }
  } catch {
    isDir = false
  }
  if (!isDir) {
    throw new Error(`subagent-antigravity: child cwd is not an accessible directory: ${cwd}`)
  }
  return cwd
}

export function textBlocksToAcpPrompt(prompt: readonly ContentBlock[]): AcpContentBlock[] {
  if (prompt.length === 0) {
    throw new Error('subagent-antigravity: the one-shot task must contain only text blocks')
  }
  const blocks: AcpContentBlock[] = []
  let hasNonEmpty = false
  for (const block of prompt) {
    if (block.type !== 'text' || typeof block.text !== 'string') {
      throw new Error('subagent-antigravity: the one-shot task must contain only text blocks')
    }
    if (block.text.trim().length > 0) hasNonEmpty = true
    blocks.push({ type: 'text', text: block.text })
  }
  if (!hasNonEmpty) {
    throw new Error('subagent-antigravity: the one-shot task must not be empty')
  }
  return blocks
}

export function mapAcpStopReason(reason: StopReason): SubagentStopReason {
  switch (reason) {
    case 'end_turn':
      return 'completed'
    case 'max_tokens':
      return 'max-tokens'
    case 'refusal':
      return 'refusal'
    case 'cancelled':
      return 'aborted'
    case 'max_turn_requests':
      return 'error'
    default:
      return 'error'
  }
}

function normalizeToolKind(kind: ToolKind | null | undefined): ToolKind | 'unknown' {
  const value = kind ?? 'unknown'
  return KNOWN_TOOL_KINDS.has(value) ? value : 'unknown'
}

async function rangeExitsWithin(child: SubprocessHandle, ms: number): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, ms)
  try {
    return await child.waitForExit(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export async function disposeAntigravityChild(
  child: SubprocessHandle,
  eofGraceMs: number,
): Promise<void> {
  const failures: Error[] = []
  try {
    child.stdin?.end()
  } catch {
    // Stdin may already be closed.
  }

  let exited = false
  try {
    exited = await rangeExitsWithin(child, eofGraceMs)
  } catch (error: unknown) {
    failures.push(toError(error))
  }

  if (!exited) {
    child.terminate()
    try {
      await child.waitForExit()
    } catch (error: unknown) {
      failures.push(toError(error))
    }
  }

  await child.done.catch(() => {})

  if (failures.length === 1) throw failures[0] as Error
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Antigravity subprocess teardown failed')
  }
}

function reportError(
  onError: AntigravityRunSpec['onError'],
  error: unknown,
  stopReason: SubagentStopReason,
): void {
  try {
    onError?.(toError(error), stopReason)
  } catch {
    // Diagnostic sink failures must not replace child results.
  }
}

function terminalDiagnostic(
  reason: StopReason,
  permission: PermissionDecision | undefined,
): string | undefined {
  switch (reason) {
    case 'end_turn':
      return undefined
    case 'max_turn_requests':
      return formatDiagnostic({
        stage: 'prompt',
        category: 'remote-limit',
        stopReason: 'max_turn_requests',
      }, permission)
    case 'max_tokens':
    case 'refusal':
    case 'cancelled':
      return permission === undefined ? undefined : permissionDiagnostic(permission)
    default:
      return formatDiagnostic({
        stage: 'prompt',
        category: 'unknown',
        stopReason: 'unknown',
      }, permission)
  }
}

export async function startAntigravityRun(
  request: SubagentStartRequest,
  spec: AntigravityRunSpec,
): Promise<SubagentRun> {
  if (request.signal.aborted) {
    throw new Error('subagent-antigravity: request was aborted before child startup')
  }
  const acpPrompt = textBlocksToAcpPrompt(request.prompt)
  const id = randomUUID()

  let child: SubprocessHandle
  try {
    child = spec.spawn({
      argv: [spec.executable, ...spec.args],
      cwd: spec.cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' },
      graceMs: spec.disposeGraceMs,
      env: spec.env,
    })
  } catch (error: unknown) {
    reportError(spec.onError, error, 'error')
    throw new AntigravityRunFailure({ stage: 'process', category: 'process-start' }, error)
  }

  if (child.stdin === undefined || child.stdout === undefined) {
    throw new Error('subagent-antigravity: subprocess implementation dropped piped stdio')
  }

  let processOutcome: SubprocessOutcome | undefined
  let processFailure: Error | undefined
  const processDone = child.done.then(
    (outcome) => {
      processOutcome = outcome
      return outcome
    },
    (error: unknown) => {
      processFailure = toError(error)
      throw processFailure
    },
  )

  const processRejected: Promise<never> = processDone.then(
    () => new Promise<never>(() => {}),
    (err: unknown) => Promise.reject(toError(err)),
  )
  processRejected.catch(() => {})

  const observeProcessOutcome = async (signal?: AbortSignal): Promise<SubprocessOutcome | undefined> => {
    if (processOutcome !== undefined) return processOutcome
    const timeout = AbortSignal.timeout(Math.ceil(spec.disposeGraceMs))
    const bound = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    let resolveAborted!: (value: undefined) => void
    const aborted = new Promise<undefined>((resolve) => {
      resolveAborted = resolve
    })
    const onObservationAbort = (): void => {
      resolveAborted(undefined)
    }
    bound.addEventListener('abort', onObservationAbort, { once: true })
    if (bound.aborted) onObservationAbort()
    try {
      return await Promise.race([processDone, aborted])
    } catch {
      return processOutcome
    } finally {
      bound.removeEventListener('abort', onObservationAbort)
    }
  }

  let processDisposal: Promise<void> | undefined
  const disposeProcess = (): Promise<void> =>
    (processDisposal ??= disposeAntigravityChild(child, spec.disposeEofGraceMs))

  const chunks: string[] = []
  const collectOutput = (): ContentBlock[] => {
    const text = chunks.join('')
    return text.length > 0 ? [{ type: 'text', text }] : []
  }

  let cancelled = false
  let signalCancelSettled!: () => void
  const cancelSettled = new Promise<void>((resolve) => {
    signalCancelSettled = resolve
  })
  let latestPermission: PermissionDecision | undefined

  const clientApp = createAcpClientApp({ name: 'dsh-subagent-antigravity' })
    .onNotification(methods.client.session.update, ({ params }) => {
      const update = params.update
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        chunks.push(update.content.text)
      }
      return Promise.resolve()
    })
    .onRequest(methods.client.session.requestPermission, ({ params }) => {
      if (spec.permissionMode !== 'reject') {
        const allowOption = params.options.find(
          o => o.kind === 'allow_once' || o.kind === 'allow_always',
        )
        if (allowOption !== undefined) {
          latestPermission = {
            mode: spec.permissionMode,
            request: normalizeToolKind(params.toolCall.kind),
            decision: 'allowed',
          }
          return Promise.resolve({
            outcome: { outcome: 'selected', optionId: allowOption.optionId },
          })
        }
      }
      latestPermission = {
        mode: spec.permissionMode,
        request: normalizeToolKind(params.toolCall.kind),
        decision: 'denied',
      }
      return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    })

  const connection = clientApp.connect(ndJsonStream(
    NodeWritable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    NodeReadable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
  ))
  const agent = connection.agent

  let sessionId: string | undefined
  let startupStage: 'initialize' | 'new-session' | 'configure-session' = 'initialize'
  const requestCancel = (): void => {
    if (cancelled) return
    cancelled = true
    signalCancelSettled()
    if (sessionId !== undefined) {
      void agent.notify(methods.agent.session.cancel, { sessionId }).catch(() => {})
    }
  }
  const onAbort = (): void => {
    requestCancel()
  }
  request.signal.addEventListener('abort', onAbort, { once: true })

  try {
    await Promise.race([
      (async (): Promise<void> => {
        await agent.request(methods.agent.initialize, {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {},
        })
        startupStage = 'new-session'
        const session = await agent.request(methods.agent.session.new, {
          cwd: spec.cwd,
          mcpServers: [],
        })
        const returnedId: unknown = Reflect.get(session, 'sessionId')
        if (typeof returnedId !== 'string' || returnedId.length === 0) {
          throw new AntigravityRunFailure(
            { stage: 'new-session', category: 'protocol' },
            new Error('Antigravity ACP child returned without a valid sessionId'),
          )
        }
        sessionId = returnedId
        if (cancelled) {
          throw new Error('subagent-antigravity: cancelled before ACP session started')
        }
        startupStage = 'configure-session'
        const configuredModel = spec.model?.trim()
        if (configuredModel !== undefined && configuredModel.length > 0) {
          await agent.request(methods.agent.session.setConfigOption, {
            sessionId: returnedId,
            configId: 'model',
            value: configuredModel,
          })
        }
        if (spec.thoughtLevel !== undefined) {
          await agent.request(methods.agent.session.setConfigOption, {
            sessionId: returnedId,
            configId: 'thought_level',
            value: spec.thoughtLevel,
          })
        }
        if (spec.mode !== undefined) {
          await agent.request(methods.agent.session.setConfigOption, {
            sessionId: returnedId,
            configId: 'mode',
            value: spec.mode,
          })
        }
        if (cancelled) {
          throw new Error('subagent-antigravity: cancelled before ACP session started')
        }
      })(),
      processRejected,
      cancelSettled.then((): never => {
        throw new Error('subagent-antigravity: cancelled before ACP session started')
      }),
    ])
  } catch (error: unknown) {
    request.signal.removeEventListener('abort', onAbort)
    const cancelledBeforeCleanup = cancelled
    const observedOutcome = !cancelledBeforeCleanup && !(error instanceof AntigravityRunFailure)
      ? await observeProcessOutcome()
      : undefined
    const startupFailure = error instanceof AntigravityRunFailure
      ? error
      : new AntigravityRunFailure(
        observedOutcome === undefined
          ? { stage: startupStage, category: 'transport' }
          : { stage: startupStage, category: 'process-exit', outcome: observedOutcome },
        error,
      )
    if (!cancelledBeforeCleanup) {
      reportError(
        spec.onError,
        error instanceof AntigravityRunFailure ? error.cause : processFailure ?? error,
        'error',
      )
    }
    try {
      await disposeProcess()
    } catch (cleanupError: unknown) {
      reportError(spec.onError, cleanupError, 'error')
      const cleanupFailure = new AntigravityRunFailure({
        stage: 'teardown',
        category: processOutcome === undefined ? 'unknown' : 'process-exit',
        ...(processOutcome === undefined ? {} : { outcome: processOutcome }),
      }, cleanupError)
      if (cancelledBeforeCleanup) {
        throw new AggregateError([cleanupFailure], cleanupFailure.message)
      }
      throw new AggregateError(
        [startupFailure, cleanupFailure],
        `${startupFailure.message}; ${cleanupFailure.message}`,
      )
    }
    if (cancelledBeforeCleanup) {
      throw new Error('subagent-antigravity: request was aborted before child started')
    }
    throw startupFailure
  }

  const remoteSessionId = sessionId as string
  const result: Promise<SubagentResult> = (async (): Promise<SubagentResult> => {
    let diagnostic: string | undefined
    try {
      const promptResult = await Promise.race([
        agent.request(methods.agent.session.prompt, {
          sessionId: remoteSessionId,
          prompt: acpPrompt,
        }),
        processRejected,
        cancelSettled.then((): never => {
          throw new Error('subagent-antigravity: cancelled while ACP prompt was running')
        }),
      ])
      if (cancelled) {
        return { output: collectOutput(), stopReason: 'aborted' }
      }
      const stopReason = mapAcpStopReason(promptResult.stopReason)
      diagnostic = terminalDiagnostic(promptResult.stopReason, latestPermission)
      return {
        output: collectOutput(),
        ...(diagnostic === undefined ? {} : { diagnostic: limitDiagnostic(diagnostic) }),
        stopReason,
      }
    } catch (error: unknown) {
      if (cancelled) {
        return { output: collectOutput(), stopReason: 'aborted' }
      }
      const outcome = await observeProcessOutcome(request.signal)
      const facts: FailureFacts = outcome === undefined
        ? { stage: 'prompt', category: 'transport' }
        : { stage: 'process', category: 'process-exit', outcome }
      diagnostic = limitDiagnostic(formatDiagnostic(facts, latestPermission))
      reportError(spec.onError, processFailure ?? error, 'error')
      return {
        output: collectOutput(),
        diagnostic,
        stopReason: 'error',
      }
    } finally {
      request.signal.removeEventListener('abort', onAbort)
    }
  })()

  let disposal: Promise<void> | undefined
  return {
    id,
    result,
    dispose(): Promise<void> {
      if (disposal !== undefined) return disposal
      request.signal.removeEventListener('abort', onAbort)
      requestCancel()
      disposal = disposeProcess()
      return disposal
    },
  }
}
