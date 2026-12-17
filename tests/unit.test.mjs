import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildAgyAcpArgs, resolveAgyExecutable } from '../lib/executable.js'
import { startAntigravityRun } from '../lib/run.js'

function createLocalSubprocessSpawn() {
  return (spec) => {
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
}

function writeMockAcpServer(dir) {
  const sdkUrl = import.meta.resolve('@agentclientprotocol/sdk')
  const serverPath = join(dir, 'mock-acp-agent.mjs')
  writeFileSync(
    serverPath,
    `import { Readable, Writable } from 'node:stream'
import { agent as createAcpAgentApp, methods, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}

const mode = process.env.MOCK_MODE ?? 'ok'
let resolveCancel
const appliedConfigs = []

const app = createAcpAgentApp({
  name: 'mock-agy-acp',
  capabilities: { loadSession: false },
})
  .onRequest(methods.agent.initialize, async () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentInfo: { name: 'mock-agy-acp', version: '0.1.0' },
  }))
  .onRequest(methods.agent.session.new, async () => ({
    sessionId: 'sess-mock-1',
  }))
  .onRequest(methods.agent.session.setConfigOption, async ({ params }) => {
    if (mode === 'config-error') {
      throw new Error('unsupported config option: ' + params.configId)
    }
    appliedConfigs.push({ configId: params.configId, value: params.value })
    return { configOptions: [] }
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'internal thought should be ignored' },
      },
    })

    if (mode === 'permission') {
      const resp = await client.request(methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 'tc-1', title: 'Run shell', kind: 'execute' },
        options: [
          { optionId: 'opt-allow', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'opt-reject', name: 'Reject', kind: 'reject_once' },
        ],
      })
      const decision = resp.outcome.outcome === 'selected' ? resp.outcome.optionId : resp.outcome.outcome
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'perm:' + decision },
        },
      })
      return { stopReason: 'end_turn' }
    }

    if (mode === 'hang') {
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'partial-' },
        },
      })
      const stopReason = await new Promise((resolve) => {
        resolveCancel = resolve
      })
      return { stopReason }
    }

    if (mode === 'echo-config') {
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: JSON.stringify(appliedConfigs) },
        },
      })
      return { stopReason: 'end_turn' }
    }

    const promptText = params.prompt.map((b) => b.type === 'text' ? b.text : '').join('')
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'echo:' + promptText },
      },
    })
    return { stopReason: 'end_turn' }
  })
  .onNotification(methods.agent.session.cancel, async () => {
    resolveCancel?.('cancelled')
  })

app.connect(ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin),
))
`,
    'utf8',
  )
  return serverPath
}

test('resolveAgyExecutable prefers configured path and expands tilde', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-exec-'))
  try {
    const fakeBin = join(dir, 'agy')
    writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', 'utf8')
    chmodSync(fakeBin, 0o755)
    assert.equal(resolveAgyExecutable(fakeBin), fakeBin)
    assert.ok(!resolveAgyExecutable('~/bin/agy').startsWith('~'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildAgyAcpArgs builds expected CLI flags', () => {
  assert.deepEqual(
    buildAgyAcpArgs({ permissionMode: 'reject' }),
    ['acp', '--stdio'],
  )
  assert.deepEqual(
    buildAgyAcpArgs({
      permissionMode: 'sandbox',
      agent: 'planner',
      addDirs: ['/tmp/a', '/tmp/b'],
      disableTelemetry: true,
      extraArgs: ['--foo'],
    }),
    [
      'acp',
      '--stdio',
      '--sandbox',
      '--agent',
      'planner',
      '--add-dir',
      '/tmp/a',
      '--add-dir',
      '/tmp/b',
      '--disable-telemetry',
      '--foo',
    ],
  )
  assert.deepEqual(
    buildAgyAcpArgs({ permissionMode: 'dangerously-skip-permissions' }),
    ['acp', '--stdio', '--dangerously-skip-permissions'],
  )
})

test('startAntigravityRun completes turn and collects only agent_message_chunk', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-acp-unit-'))
  const serverPath = writeMockAcpServer(tmpDir)
  const controller = new AbortController()
  let run
  try {
    run = await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'hello' }],
        parent: {},
        signal: controller.signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'reject',
        env: { MOCK_MODE: 'ok' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
    const result = await run.result
    assert.equal(result.stopReason, 'completed')
    assert.deepEqual(result.output, [{ type: 'text', text: 'echo:hello' }])
  } finally {
    await run?.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('startAntigravityRun applies model, thoughtLevel, and mode via session/set_config_option', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-acp-config-'))
  const serverPath = writeMockAcpServer(tmpDir)
  let run
  try {
    run = await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'check config' }],
        parent: {},
        signal: new AbortController().signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'reject',
        model: 'gemini-4-hydrogen',
        thoughtLevel: 'low',
        mode: 'plan',
        env: { MOCK_MODE: 'echo-config' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
    const result = await run.result
    assert.equal(result.stopReason, 'completed')
    assert.deepEqual(result.output, [{
      type: 'text',
      text: JSON.stringify([
        { configId: 'model', value: 'gemini-4-hydrogen' },
        { configId: 'thought_level', value: 'low' },
        { configId: 'mode', value: 'plan' },
      ]),
    }])
  } finally {
    await run?.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('startAntigravityRun rejects at configure-session when setConfigOption fails', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-acp-config-err-'))
  const serverPath = writeMockAcpServer(tmpDir)
  let failed = false
  try {
    await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'bad config' }],
        parent: {},
        signal: new AbortController().signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'reject',
        model: 'invalid-model',
        env: { MOCK_MODE: 'config-error' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
  } catch (error) {
    failed = true
    assert.equal(error?.facts?.stage, 'configure-session')
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
  assert.equal(failed, true)
})

test('startAntigravityRun enforces reject and allow permission policies', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-acp-perm-'))
  const serverPath = writeMockAcpServer(tmpDir)
  let runReject
  let runAllow
  try {
    runReject = await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'run' }],
        parent: {},
        signal: new AbortController().signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'reject',
        env: { MOCK_MODE: 'permission' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
    const resReject = await runReject.result
    assert.equal(resReject.stopReason, 'completed')
    assert.deepEqual(resReject.output, [{ type: 'text', text: 'perm:cancelled' }])
    await runReject.dispose()

    runAllow = await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'run' }],
        parent: {},
        signal: new AbortController().signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'allow',
        env: { MOCK_MODE: 'permission' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
    const resAllow = await runAllow.result
    assert.equal(resAllow.stopReason, 'completed')
    assert.deepEqual(resAllow.output, [{ type: 'text', text: 'perm:opt-allow' }])
  } finally {
    await runReject?.dispose()
    await runAllow?.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('startAntigravityRun cancels on AbortSignal and settles aborted', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-acp-cancel-'))
  const serverPath = writeMockAcpServer(tmpDir)
  const controller = new AbortController()
  let run
  try {
    run = await startAntigravityRun(
      {
        cwd: process.cwd(),
        prompt: [{ type: 'text', text: 'wait' }],
        parent: {},
        signal: controller.signal,
      },
      {
        executable: process.execPath,
        args: [serverPath],
        cwd: process.cwd(),
        permissionMode: 'reject',
        env: { MOCK_MODE: 'hang' },
        disposeEofGraceMs: 2000,
        disposeGraceMs: 1000,
        spawn: createLocalSubprocessSpawn(),
      },
    )
    setTimeout(() => controller.abort(), 150)
    const result = await run.result
    assert.equal(result.stopReason, 'aborted')
  } finally {
    await run?.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})
