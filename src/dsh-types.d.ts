declare module '@deepseek-ai/cordis' {
  export interface Logger {
    info(message: string, ...args: unknown[]): void
    warn(message: string, ...args: unknown[]): void
    error(message: string, ...args: unknown[]): void
    debug(message: string, ...args: unknown[]): void
  }

  export interface Volatile<T> {
    get(): T
  }

  export interface SettingsService {
    configure(policy: { auto: boolean }, fiber?: unknown): () => void
  }

  export interface Context {
    readonly logger: Logger
    readonly fiber?: unknown
    subagents: import('@deepseek-ai/dsh-subagent').SubagentService
    subprocess: import('@deepseek-ai/dsh-subprocess').SubprocessService
    settings?: SettingsService
    inject?(deps: readonly string[], callback: (child: Context) => void): void
    effect?(callback: () => (() => void) | void): void
  }
}

declare module '@deepseek-ai/schemastery' {
  export interface SchemaNode<S = unknown, T = S> {
    default(value: T): SchemaNode<S | undefined, T>
    required(value?: boolean): SchemaNode<S, T>
    min(value: number): SchemaNode<S, T>
    max(value: number): SchemaNode<S, T>
    description(text: string): SchemaNode<S, T>
    volatile(): SchemaNode<S, T>
  }

  export interface SchemaStatic {
    <T = unknown>(schema: T): SchemaNode<T>
    string(): SchemaNode<string>
    number(): SchemaNode<number>
    boolean(): SchemaNode<boolean>
    array<S, T = S>(inner: SchemaNode<S, T>): SchemaNode<S[], T[]>
    dict<S, T = S>(inner: SchemaNode<S, T>): SchemaNode<Record<string, S>, Record<string, T>>
    object<T extends Record<string, SchemaNode<any, any>>>(dict: T): SchemaNode<any>
    union<const T extends readonly string[]>(list: T): SchemaNode<T[number]>
  }

  type Schema<T = unknown> = SchemaNode<T>
  const Schema: SchemaStatic
  export default Schema
}

declare module '@deepseek-ai/dsh-subagent' {
  export interface TextBlock {
    readonly type: 'text'
    readonly text: string
  }

  export interface GenericContentBlock {
    readonly type: string
    readonly text?: string
    readonly [key: string]: unknown
  }

  export type ContentBlock = TextBlock | GenericContentBlock

  export interface SubagentCapabilities {
    readonly agentOptions: boolean
    readonly agentPreset: boolean
    readonly outputSchema: boolean
    readonly depthLimit: boolean
  }

  export type SubagentStopReason =
    | 'completed'
    | 'aborted'
    | 'error'
    | 'max-tokens'
    | 'refusal'
    | (string & {})

  export interface SubagentResult {
    readonly output: readonly ContentBlock[]
    readonly structured?: unknown
    readonly diagnostic?: string
    readonly stopReason: SubagentStopReason
  }

  export interface SubagentRun {
    readonly id: string
    readonly result: Promise<SubagentResult>
    dispose(): Promise<void>
  }

  export interface SubagentStartRequest {
    readonly cwd?: string
    readonly agentPreset?: string
    readonly label?: string
    readonly prompt: readonly ContentBlock[]
    readonly parent: unknown
    readonly signal: AbortSignal
    readonly agentOptions?: unknown
    readonly outputSchema?: unknown
    readonly maxDepth?: number
  }

  export interface ResolvedSubagentStartRequest extends SubagentStartRequest {
    readonly cwd: string
  }

  export interface SubagentProvider {
    readonly name: string
    readonly capabilities: SubagentCapabilities
    readonly inheritsParentContext: boolean
    start?(request: ResolvedSubagentStartRequest): Promise<SubagentRun>
  }

  export interface SubagentService {
    registerProvider(provider: SubagentProvider): () => void
  }
}

declare module '@deepseek-ai/dsh-subprocess' {
  import type { Duplex, Readable, Writable } from 'node:stream'

  export type SubprocessStdinMode = 'ignore' | 'pipe' | { readonly data: string }
  export type SubprocessOutputMode = 'pipe' | 'inherit' | { readonly maxBytes: number }

  export interface SubprocessStdio {
    stdin: SubprocessStdinMode
    stdout: SubprocessOutputMode
    stderr: SubprocessOutputMode
    control?: 'pipe'
  }

  export interface SubprocessSpawnSpec {
    argv: readonly string[]
    cwd: string
    stdio: SubprocessStdio
    graceMs: number
    signal?: AbortSignal | undefined
    env?: NodeJS.ProcessEnv | undefined
  }

  export interface SubprocessOutcome {
    exitCode: number | null
    signal: NodeJS.Signals | null
  }

  export interface SubprocessHandle {
    readonly stdin: Writable | undefined
    readonly stdout: Readable | undefined
    readonly stderr: Readable | undefined
    readonly control: Duplex | undefined
    readonly done: Promise<SubprocessOutcome>
    terminate(): void
    waitForExit(signal?: AbortSignal): Promise<boolean>
  }

  export interface SubprocessService {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle
  }
}
