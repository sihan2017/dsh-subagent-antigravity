import { spawn } from 'node:child_process'
import { buildAgyAcpArgs, resolveAgyExecutable } from '../lib/executable.js'
import { startAntigravityRun } from '../lib/run.js'

const executable = resolveAgyExecutable()
const args = buildAgyAcpArgs({ permissionMode: 'reject' })
const model = process.env.AGY_MODEL ?? 'gemini-4-hydrogen'
const thoughtLevel = process.env.AGY_THOUGHT_LEVEL ?? 'low'
console.log(`Spawning: ${executable} ${args.join(' ')} (model=${model}, thoughtLevel=${thoughtLevel})`)

const spawnLocal = (spec) => {
  const child = spawn(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    stdio: ['pipe', 'pipe', 'inherit'],
  })

  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (exitCode, signal) => {
      resolve({ exitCode, signal })
    })
  })

  let exited = false
  void done.then(
    () => {
      exited = true
    },
    () => {
      exited = true
    },
  )

  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: undefined,
    control: undefined,
    done,
    terminate() {
      if (!exited) child.kill('SIGTERM')
    },
    async waitForExit(signal) {
      if (exited) return true
      if (signal?.aborted) return false
      return await new Promise((resolve) => {
        const onExit = () => {
          signal?.removeEventListener('abort', onAbort)
          resolve(true)
        }
        const onAbort = () => {
          void done.catch(() => {})
          resolve(false)
        }
        void done.then(onExit, onExit)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    },
  }
}

const controller = new AbortController()
const timeout = setTimeout(() => {
  console.error('Timed out waiting for agy acp response (60s)')
  controller.abort()
}, 60_000)

try {
  const run = await startAntigravityRun(
    {
      cwd: process.cwd(),
      prompt: [{ type: 'text', text: 'Reply with exactly the single word: PONG' }],
      parent: {},
      signal: controller.signal,
    },
    {
      executable,
      args,
      cwd: process.cwd(),
      permissionMode: 'reject',
      model,
      thoughtLevel,
      env: {},
      disposeEofGraceMs: 6000,
      disposeGraceMs: 3000,
      spawn: spawnLocal,
      onError: (err, stopReason) => {
        console.error(`onError(${stopReason}):`, err)
      },
    },
  )

  const result = await run.result
  console.log('Result:', JSON.stringify(result, null, 2))
  await run.dispose()
  if (result.stopReason !== 'completed') {
    process.exitCode = 1
  }
} finally {
  clearTimeout(timeout)
}
