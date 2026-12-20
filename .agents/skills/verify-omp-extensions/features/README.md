# omp-extensions verification map

这是本仓用户可见行为的验证维护入口。驱动前先读索引，再按对应 feature 文件执行。

## Baseline preconditions

- 在仓库根目录运行；先 `bun install`。
- `bash .agents/skills/verify-omp-extensions/helpers/doctor.sh` 输出 `DOCTOR OK ...`（同时验证 `bun`、`jq`、`tmux` 与真实 `omp`）。
- 每次运行设独立 `RUN_ID`，证据目录 `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`。
- 交互式命令与工具调用用隔离 HOME（helper 默认 `$ARTIFACTS/home`），不碰 `~/.omp/agent`。
- helper 内置假 provider `fake/fake-model`；真实 provider 只在需要真实模型输出时使用，并说明花费。
- TUI 驱动用系统 tmux（helper 使用独立 socket）；首次启动的安装向导由隔离 HOME 的 `setupVersion: 3` 跳过。
- 不要驱动不是本次启动的 omp 实例。

## Driving conventions

- 从基线状态开始；每个 recipe 的前置条件优先于默认值。
- 命令照抄，保留路径与标签。
- 扩展命令与多轮对话走 RPC `prompt`：`{"type":"prompt","message":"..."}`；菜单用 `extension_ui_response` 回答；工具调用通过 `--tool-call` 让假 provider 返回 `tool_calls`，驱动真实 `omp` 调度扩展工具。
- 断言 `summary.json` 中的 `promptResult` / `promptResults`、`notifications`、`toolResults` 与 `requests.jsonl`，不要只看进程退出码。
- 清理保留证据。

## Proof and skip reporting

- 记录动作 + 结果状态；扩展命令的配置副作用要读回 JSON，通知和工具输出读回 `summary.json`。
- smoke 的 `通过` 行是入口加载证明；`跳过` 只代表纯技能插件（`howto-skills`）。
- 不可达路径写明命令和缺失前置条件，不要用别的路径替代。
- 后台钩子型插件（`nmem`、`loop-reflection`、`cache-miss-notices`）的入口加载由 `extension-load` 覆盖，纯逻辑与集成行为由 `marketplace-contract` 中的 `bun run check`（`bun test`）覆盖。
- 清点证据目录后再宣称完成。

## Features

- [extension-load](./extension-load.md) — 每个扩展入口在真实 omp 中加载并注册命令。
- [inject-skills](./inject-skills.md) — `/inject-skills` 菜单切换技能注入、持久化并通过官方隐藏 API 生效。
- [consultants](./consultants.md) — `/consultants` 选择顾问团模型并持久化。
- [fff](./fff.md) — `ffgrep` / `fffind` 工具调用、不支持输入指引与 `/fff-health`、`/fff-rescan`。
- [plannotator-cli](./plannotator-cli.md) — `/pnr`、`/pna`、`/pnl` 命令、UI/`select` 守卫与多消息选择。
- [marketplace-contract](./marketplace-contract.md) — 安装/升级依赖的清单、版本、技能、宿主守卫与门禁契约。
- [tui-rendering](./tui-rendering.md) — 在真实终端里渲染启动通知与 `/inject-skills` 对话框。
