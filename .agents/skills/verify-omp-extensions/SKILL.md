---
name: verify-omp-extensions
description: 用真实 omp 驱动本仓的插件扩展：加载每个扩展入口、通过 RPC UI 协议执行扩展的 /命令与注册工具、验证 marketplace 契约。改动 plugins/、扩展入口、技能或 marketplace.json 后使用，也用于发布前回归。
---

# Verify omp-extensions

本仓交付 omp 插件（marketplace）。用户路径是：在 omp 里安装插件，然后在会话里使用扩展注册的 `/命令`、工具（如 `ffgrep` / `fffind`）、技能和钩子。验证驱动 omp 自己的运行时，而不是浏览器或模拟宿主：

- `omp --mode rpc` / `--mode rpc-ui` 的 JSONL 协议，这是 omp 自身测试扩展的方式；
- 仓库已有的 `bun run smoke` 与 `bun scripts/check.ts`。

## Launch

短生命周期 CLI，没有常驻服务；每次驱动现起现停。

- 一次性依赖：`bun install`。
- 入口来自 `plugins/<name>/package.json` 的 `omp.extensions`。
- 无头加载单个入口：`omp --no-session --no-extensions -e <entry> --mode rpc --no-ui`。就绪标志是 stdout 首帧 `{"type":"ready"...}`，命令注册随后出现在 `available_commands_update`。
- 交互式扩展命令（菜单/对话框）、通知、多轮会话与工具调用的协议行为：用 `helpers/drive-rpc.ts`，见 Drive。
- 终端 TUI 渲染与按键：用 `helpers/drive-tui.sh`（tmux），见 Drive。
- 隔离：每次运行使用临时 `HOME`（helper 默认 `<artifacts>/home`）并同时覆盖 `PI_CODING_AGENT_DIR`，扩展写入的配置与索引数据落在该 HOME 的 `.omp/agent/`；绝不写用户的 `~/.omp/agent`。
- 拆除：helper 只杀自己启动的 omp；手动启动时记下 PID，用 PID 杀，不要按进程名杀。

## Doctor

`bash .agents/skills/verify-omp-extensions/helpers/doctor.sh`

看到 `DOCTOR OK ...` 才继续。它只读检查 `bun`、`jq`、`tmux`、`omp`（自动排除 `node_modules/.bin` 里的 devDependency shim，并在宿主版本与根 `devDependencies` 不一致或低于 `19.4.3` 时输出 `WARN`）、`node_modules`、`marketplace.json`、`scripts/smoke.ts` 与 `scripts/check.ts`。

## Drive

用 RPC JSONL，不用 TUI 按键：

- 全部入口加载 + 命令注册：`bun run smoke`。
- 单个或多个扩展命令 / 对话 / 工具调用：
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry <entry> (--command /<name> | --prompt <text>)... [--select <label>]... [--tool-call '<json>']... [--fixture-skill <name>]`
  helper 在解析 `omp` 二进制路径时剔除 `node_modules/.bin`，在隔离 HOME 里起一个本地假 OpenAI provider（`fake/fake-model`），不需要真实模型或密钥；它以 `--mode rpc-ui` 启动 omp，依次发送 `--command` / `--prompt`，把 `extension_ui_request` 的 `select` 按 `--select` 回答（其余对话框取消），并按全局 FIFO 队列把 `--tool-call` 依次分配给模型回合（`--prompt`）以触发真实 `omp` 工具执行（未全部消费时退出非零），最后等待所有 `prompt_result` 完成。
- 终端 TUI 渲染：
  `bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry <entry> --expect <regex> [--command /<name>] [--fixture-skill <name>]`
  helper 在解析 `omp` 二进制路径时剔除 `node_modules/.bin`，用独立 tmux socket 和隔离 HOME 启动真实 TUI，轮询 `capture-pane` 直到正则匹配；预置 `setupVersion: 3` 跳过首次安装向导。
- 每次运行用独立 `RUN_ID`；证据写到 `/tmp/verify-omp-extensions/<RUN_ID>/`。
- 具体命令与可观察结果见 `features/`。

## Evidence

- 位置：`/tmp/verify-omp-extensions/<RUN_ID>/`。RPC helper 写 `frames.jsonl`、`requests.jsonl`、`stderr.log`、`summary.json`（含 `selects`、`notifications`、`toolResults`、`promptResults`）；TUI helper 写 `ready.txt`、`after.txt`；隔离 HOME 里的配置与索引数据也在同一 artifacts 下。
- 证明标准：同时记录用户动作（发出的 `prompt` / 工具调用 / 选中的菜单项）和结果状态（`promptResult`、`notifications`、`toolResults`、配置 JSON、`requests.jsonl`、smoke/check 汇总），不只截最终画面。
- 断言副作用：`inject-skills` 写 `cnife-skills-injection.json` 且在后续 `requests.jsonl` 中移除隐藏技能；`/consultants` 写 `cnife-ask-consultants.json`；`fff` 在隔离 `<agentDir>/fff/` 建索引数据库。
- 不可达路径：报告所用命令和未满足的前置条件；不要用另一条路径冒充已覆盖。
- 清理后证据必须仍在原位置。

## Cleanup

- RPC helper 结束它启动的 omp；TUI helper 只 `kill-server` 自己的 tmux socket（`tmux -L verify-<pid>-<rand>`）并删除该 socket 文件。确认没有残留：`pgrep -af "drive-rpc.ts"` 只应命中查询本身，不出现 omp 子进程。
- 删除本次的 scratch，保留 evidence。
- 不要杀用户自己的 omp 会话，也不要按 `omp` 进程名批量杀。

## Helpers

- `helpers/doctor.sh` — 只读环境与宿主版本检查。
- `helpers/drive-rpc.ts` — 通过 RPC UI 驱动扩展命令、多轮对话与工具调用并采集证据；调用方式见 Drive。
- `helpers/drive-tui.sh` — 在隔离 tmux 中启动真实 TUI，按正则等待并采集屏幕证据；调用方式见 Drive。
