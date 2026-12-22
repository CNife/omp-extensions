---
name: verify-omp-extensions
description: 用真实 omp 驱动本仓的插件扩展：加载每个扩展入口、通过 RPC UI 协议执行扩展的 /命令与注册工具、验证 marketplace 契约。改动 plugins/、扩展入口、技能或 marketplace.json 后使用，也用于发布前回归。
---

# Verify omp-extensions

本仓交付 omp 插件（marketplace）。验证驱动 omp 自身运行时（`omp --mode rpc` / `--mode rpc-ui` 的 JSONL 协议），不用浏览器或模拟宿主；仓库已有的 `bun run smoke` 与 `bun scripts/check.ts` 是机械入口。

## Launch

短生命周期 CLI，每次驱动现起现停；依赖 `bun install`。入口来自 `plugins/<name>/package.json` 的 `omp.extensions`。

- 无头加载单个入口：`omp --no-session --no-extensions -e <entry> --mode rpc --no-ui`。就绪标志是 stdout 首帧 `{"type":"ready"...}`，命令注册随后出现在 `available_commands_update`。
- 交互式扩展命令、通知、多轮会话与工具调用：`helpers/drive-rpc.ts`；终端 TUI 渲染与按键：`helpers/drive-tui.sh`（tmux）。参数与配方见 Drive 与 `features/`。
- 每次运行使用临时 `HOME`（helper 默认 `<artifacts>/home`）并覆盖 `PI_CODING_AGENT_DIR`，配置与索引数据落在该 HOME 的 `.omp/agent/`；不写用户的 `~/.omp/agent`。
- 拆除只杀本次启动的 omp / tmux server；手动启动记下 PID，不按进程名杀。

## Doctor

`bash .agents/skills/verify-omp-extensions/helpers/doctor.sh` 输出 `DOCTOR OK ...` 才继续。它只读检查 `bun`、`jq`、`tmux`、真实 `omp`（剔除 `node_modules/.bin`，比对根 devDeps 与 `19.4.3` 下限）、`node_modules`、`marketplace.json`、`scripts/smoke.ts`、`scripts/check.ts`。

## Drive

- 全部入口加载 + 命令注册：`bun run smoke`。
- 扩展命令 / 对话 / 工具调用：
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry <entry> (--command /<name> | --prompt <text>)... [--select <label>]... [--tool-call '<json>']... [--fixture-skill <name>]`
  helper 在隔离 HOME 起本地假 OpenAI provider（`fake/fake-model`），以 `--mode rpc-ui` 启动 omp，按序发送命令与提示，用 `--select` 回答 `extension_ui_request`（其余对话框取消），按全局 FIFO 把 `--tool-call` 分配给模型回合（未全部消费时退出非零）。
- 终端 TUI：
  `bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry <entry> --expect <regex> [--command /<name>] [--fixture-skill <name>]`
  helper 用独立 tmux socket 与隔离 HOME 启动真实 TUI，轮询 `capture-pane` 直到正则匹配，预置 `setupVersion: 3` 跳过首次安装向导。
- 每次运行设独立 `RUN_ID`，证据写到 `/tmp/verify-omp-extensions/<RUN_ID>/`；具体命令与可观察结果见 `features/`。

## Evidence

- 证据目录：RPC 的 `frames.jsonl`、`requests.jsonl`、`stderr.log`、`summary.json`（`selects`、`notifications`、`toolResults`、`promptResults`），TUI 的 `ready.txt`、`after.txt`，以及隔离 HOME 的配置与索引数据。
- 同时记录用户动作（`prompt` / 工具调用 / 选中项）和结果状态（`promptResult`、`notifications`、`toolResults`、配置 JSON、`requests.jsonl`、smoke/check 汇总），不只截最终画面。
- 断言副作用：`inject-skills` 写 `cnife-skills-injection.json` 并在后续 `requests.jsonl` 中移除隐藏技能；`/consultants` 写 `cnife-ask-consultants.json`；`fff` 在隔离 `<agentDir>/fff/` 建索引数据库。
- 不可达路径写明命令与缺失前置条件；清理后证据保留原位。

## Cleanup

- helper 结束自己启动的 omp；TUI helper 只 `kill-server` 自己的 tmux socket 并删除 socket 文件。`pgrep -af "drive-rpc.ts"` 只应命中查询本身。
- 删除本次 scratch，保留 evidence；不杀用户自己的 omp 会话，不按 `omp` 进程名批量杀。

## Helpers 与 Features

- `helpers/doctor.sh`、`helpers/drive-rpc.ts`、`helpers/drive-tui.sh`。
- `features/README.md` — 验证地图；`features/extension-load.md`、`inject-skills.md`、`consultants.md`、`fff.md`、`plannotator-cli.md`、`marketplace-contract.md`、`tui-rendering.md` — 各功能驱动配方与 Gotchas。
