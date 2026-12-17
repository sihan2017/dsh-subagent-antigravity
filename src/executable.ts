import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type AntigravityPermissionMode =
  | 'reject'
  | 'allow'
  | 'sandbox'
  | 'dangerously-skip-permissions'

export interface AgyAcpArgsOptions {
  readonly permissionMode: AntigravityPermissionMode
  readonly agent?: string | undefined
  readonly addDirs?: readonly string[] | undefined
  readonly disableTelemetry?: boolean | undefined
  readonly extraArgs?: readonly string[] | undefined
}

function expandHome(filePath: string): string {
  if (filePath === '~') return homedir()
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return join(homedir(), filePath.slice(2))
  }
  return filePath
}

function isExecutableFile(filePath: string): boolean {
  try {
    if (!statSync(filePath).isFile()) return false
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the `agy` CLI binary path from explicit config, `PATH`, or common local install locations.
 */
export function resolveAgyExecutable(configuredPath?: string): string {
  const trimmed = configuredPath?.trim()
  if (trimmed !== undefined && trimmed.length > 0) {
    return expandHome(trimmed)
  }

  const binaryName = process.platform === 'win32' ? 'agy.exe' : 'agy'
  const pathEnv = process.env.PATH ?? ''
  for (const dir of pathEnv.split(delimiter)) {
    if (dir.length === 0) continue
    const candidate = join(dir, binaryName)
    if (isExecutableFile(candidate)) return candidate
  }

  const fallbacks = [
    join(homedir(), '.local', 'bin', binaryName),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ]
  for (const candidate of fallbacks) {
    if (isExecutableFile(candidate)) return candidate
  }

  return 'agy'
}

/**
 * Build CLI arguments for `agy acp --stdio` from plugin configuration.
 */
export function buildAgyAcpArgs(options: AgyAcpArgsOptions): string[] {
  const args: string[] = ['acp', '--stdio']

  if (options.permissionMode === 'sandbox') {
    args.push('--sandbox')
  } else if (options.permissionMode === 'dangerously-skip-permissions') {
    args.push('--dangerously-skip-permissions')
  }

  if (options.agent !== undefined && options.agent.trim().length > 0) {
    args.push('--agent', options.agent.trim())
  }

  if (options.addDirs !== undefined) {
    for (const dir of options.addDirs) {
      const trimmed = dir.trim()
      if (trimmed.length > 0) {
        args.push('--add-dir', expandHome(trimmed))
      }
    }
  }

  if (options.disableTelemetry === true) {
    args.push('--disable-telemetry')
  }

  if (options.extraArgs !== undefined) {
    for (const arg of options.extraArgs) {
      args.push(arg)
    }
  }

  return args
}
