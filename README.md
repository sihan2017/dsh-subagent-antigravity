# dsh-subagent-antigravity

中文 | [English](./README.en.md)

DeepSeek Harness（DSH）的 Google Antigravity 子智能体插件（基于 ACP 协议驱动本机 `agy acp --stdio`）。

## 前置条件

使用本插件前，宿主机需完成以下准备：

1. 已安装 Google Antigravity CLI（`agy`）并完成登录认证（可执行 `agy login`、`agy usage` 验证）。
2. 若 `agy` 不在默认 `PATH`、`~/.local/bin/agy`、`/opt/homebrew/bin/agy` 或 `/usr/local/bin/agy`，请在插件配置中显式指定 `executablePath`。

## 实现原理

- 插件作为 DSH Bundle（`package.json` 声明 `dsh.bundle.patch`），加载 [cordis.patch.yml](./cordis.patch.yml) 后同时注册：
  - `ctx.subagents` 提供方：`antigravity`（插件入口 `src/index.ts`，仅命名导出）；
  - 全局工具：`subagent_antigravity`（通过 `@deepseek-ai/dsh-tool-subagent` 暴露给父 Agent）。
- 每次委派任务时，插件通过 DSH 的 `ctx.subprocess` 启动一个独立的 `agy acp --stdio` 子进程，使用 `@agentclientprotocol/sdk` 完成 `initialize` -> `session/new` -> `session/prompt` 单次交互，仅收集 `agent_message_chunk` 文本返回给父会话；思考过程、工具活动与 stderr 不进入父会话。
- 复用宿主机已登录的 `agy` CLI 凭证与配置，不额外托管账号体系。

## 接入方式

### 1. 安装进 DSH Profile

**方式 A：通过离线压缩包（`.tgz`，推荐分发给其他人使用，无需构建权限）**

在插件目录打包：

```sh
pnpm pack
```

将生成的 `dsh-subagent-antigravity-0.1.0.tgz` 发给使用者后，在 DeepSeek Harness 桌面端的 **插件页面** 或通过 CLI 安装：

```sh
dsh plugin --profile <profile-name> add ./dsh-subagent-antigravity-0.1.0.tgz
```

**方式 B：发布到 npm 后直接安装**

```sh
dsh plugin --profile <profile-name> add dsh-subagent-antigravity
```

**方式 C：从 Git 仓库或本地源码目录安装**

```sh
# 从 GitHub 安装
dsh plugin --profile <profile-name> add github:sihan2017/dsh-subagent-antigravity

# 或本地开发安装（源码仓库下可使用 pnpm dsh ...）
dsh plugin --profile <profile-name> add /path/to/dsh-subagent-antigravity
```

### 2. 在桌面端 / Web UI 中配置

启用本插件并重启后，打开 DeepSeek Harness **插件（Plugins）** 页面，进入 **Antigravity 子智能体** 详情页，即可直接在「运行与模型配置」表单中设置默认模型、思考强度、ACP 会话模式、权限模式与 `agy` 路径，保存后立即生效。

### 2. 通过 `--patch` 覆盖默认模型与权限配置

在 profile 的 `cordis.patch.yml` 或启动参数 `--patch` 中按 `id: subagent-antigravity` 覆盖默认配置：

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

常用 `model` 取值（可通过本机 `agy models` 查询完整列表，模型与思考档位分开设置）：

- `gemini-4-neon`（Gemini 4 Neon）
- `gemini-4-carbon`（Gemini 4 Carbon）
- `gemini-4-hydrogen`（Gemini 4 Hydrogen）
- `gemini-pro-orchestrator-neon`（Orchestrator Neon）
- `gemini-pro-orchestrator`（Orchestrator Carbon）
- `claude-opus-5-5`（Claude Opus 5.5）
- `claude-sonnet-5-5`（Claude Sonnet 5.5）

## 配置项

| 字段 | 默认值 | 说明 |
|---|---|---|
| `providerName` | `'antigravity'` | 注册到 `ctx.subagents` 的名称 |
| `executablePath` | 自动查找 | `agy` 可执行文件路径；默认依次从 `PATH`、`~/.local/bin/agy`、`/opt/homebrew/bin/agy`、`/usr/local/bin/agy` 查找 |
| `model` | 继承原生默认 | 默认 Antigravity 模型 ID（通过 ACP `session/set_config_option` 的 `model` 选项下发），省略则使用原生默认模型 |
| `thoughtLevel` | 继承模型默认 | 默认思考强度：`'low'` / `'medium'` / `'high'` / `'xhigh'`（对应 ACP `thought_level` 选项） |
| `mode` | 继承原生默认 | 默认 ACP 会话模式：`'default'` / `'accept-edits'` / `'auto'` / `'plan'`（对应 ACP `mode` 选项） |
| `permissionMode` | `'reject'` | 无人值守权限模式：`'reject'`（拒绝权限请求）、`'allow'`（自动选择首次允许）、`'sandbox'`（附加 `--sandbox` 并允许安全范围请求）、`'dangerously-skip-permissions'`（附加 `--dangerously-skip-permissions`） |
| `agent` | 不传 | 传递给 `--agent` 的指定智能体名称 |
| `addDirs` | `[]` | 额外工作目录，每项作为 `--add-dir <dir>` 传给 `agy acp` |
| `disableTelemetry` | `false` | 为 `true` 时附加 `--disable-telemetry` |
| `extraArgs` | `[]` | 追加到 `agy acp --stdio` 后的自定义参数 |
| `env` | `{}` | 叠加到去凭证后父环境变量之上的额外环境变量 |
| `disposeEofGraceMs` | `6000` | 销毁时关闭 stdin 后等待子进程自行退出的宽限时间（ms） |
| `disposeGraceMs` | `3000` | 销毁时 `SIGTERM` 到 `SIGKILL` 升级等待时间（ms） |

## 本地开发与验证

```sh
pnpm install
pnpm run build
pnpm test
pnpm run smoke:agy
```

## 已知限制

- 每次委派为单次（one-shot）独立会话，不支持多轮续聊（resume）或向父会话回传中间思考过程。
- 不支持父级动态下发 `agentPreset`、`agentOptions`、`outputSchema` 或 `maxDepth`（`maxDepth` 为 `provider-managed`）。
- 依赖宿主机本地 `agy` CLI 及其登录态；Windows 环境需确保 `agy.exe` 在 `PATH` 中或在配置里指定 `executablePath`。

## License

[MIT](./LICENSE)

