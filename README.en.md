# dsh-subagent-antigravity

[中文](./README.md) | English

A Google Antigravity subagent provider plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH), driving local `agy acp --stdio` over the Agent Client Protocol (ACP).

## Prerequisites

1. Install the Google Antigravity CLI (`agy`) on the host machine and sign in (verify with `agy login` / `agy usage`).
2. If `agy` is not located in `PATH`, `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, or `/usr/local/bin/agy`, specify `executablePath` in the plugin settings.

## How It Works

- Declares `dsh.bundle` in `package.json`. Loading [cordis.patch.yml](./cordis.patch.yml) mounts:
  - `antigravity` provider on `ctx.subagents` (`src/index.ts`, named exports only);
  - `subagent_antigravity` global tool via `@deepseek-ai/dsh-tool-subagent`.
- Each delegation spawns an isolated `agy acp --stdio` subprocess through DSH's `ctx.subprocess`, completes `initialize` -> `session/new` -> optional `session/set_config_option` (`model`, `thought_level`, `mode`) -> `session/prompt`, and returns only assistant `agent_message_chunk` text to the parent session.
- Includes a client configuration card (`src/client.js` via `dsh.client` and `plugins.bundle.config`) with live `.volatile()` reload support.

## Installation

### Option A: Install from GitHub

```sh
dsh plugin --profile <profile-name> add github:sihan2017/dsh-subagent-antigravity
```

### Option B: Install from Offline Tarball (`.tgz`)

```sh
pnpm pack
dsh plugin --profile <profile-name> add ./dsh-subagent-antigravity-0.1.0.tgz
```

### Option C: Configure in UI or `cordis.patch.yml`

Open **Plugins -> Antigravity subagent** in DeepSeek Harness to configure the default model, thinking level, session mode, and permission policy directly in the UI, or override via `cordis.patch.yml`:

```yaml
- id: subagent-antigravity
  config:
    providerName: antigravity
    executablePath: ~/.local/bin/agy
    model: gemini-4-neon
    thoughtLevel: medium
    mode: auto
    permissionMode: sandbox
    disableTelemetry: true
```

## Configuration

| Field | Default | Description |
|---|---|---|
| `providerName` | `'antigravity'` | Registry name on `ctx.subagents` |
| `executablePath` | auto-detect | Path to `agy` CLI binary |
| `model` | native default | Default Antigravity model ID (sent via ACP `session/set_config_option` `model`) |
| `thoughtLevel` | model default | Default thinking level: `'low'`, `'medium'`, `'high'`, or `'xhigh'` |
| `mode` | native default | Default ACP session mode: `'default'`, `'accept-edits'`, `'auto'`, or `'plan'` |
| `permissionMode` | `'reject'` | Unattended permission policy: `'reject'`, `'allow'`, `'sandbox'`, or `'dangerously-skip-permissions'` |
| `agent` | omitted | Optional `--agent` selector |
| `addDirs` | `[]` | Extra directories passed via `--add-dir` |
| `disableTelemetry` | `false` | Appends `--disable-telemetry` when `true` |
| `extraArgs` | `[]` | Additional arguments passed to `agy acp --stdio` |
| `env` | `{}` | Extra environment variables merged after DSH credential scrubbing |
| `disposeEofGraceMs` | `6000` | Stdin EOF grace period (ms) before termination escalation |
| `disposeGraceMs` | `3000` | Process observation & POSIX SIGTERM-to-SIGKILL grace (ms) |

## Development & Verification

```sh
pnpm install
pnpm run build
pnpm test
pnpm run smoke:agy
```

## Known Limitations

- Each delegation runs as a one-shot isolated ACP session; continuation/resume and streaming child thoughts are not supported.
- Parent-enforced `agentPreset`, `agentOptions`, `outputSchema`, and `maxDepth` are not supported (`maxDepth: provider-managed`).
- Requires a locally installed and authenticated `agy` CLI on the host (on Windows, ensure `agy.exe` is on `PATH` or set `executablePath`).

## License

[MIT](./LICENSE)
