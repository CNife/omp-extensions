# omp-extensions verification map

本仓用户可见行为的验证维护入口。通用前置条件、驱动约定、证据与清理规则见 [SKILL.md](../SKILL.md)；驱动前先读该入口，再按对应 feature 文件执行。

## Features

- [extension-load](./extension-load.md) — 每个扩展入口在真实 omp 中加载并注册命令。
- [inject-skills](./inject-skills.md) — `/inject-skills` 菜单切换技能注入、持久化并通过官方隐藏 API 生效。
- [consultants](./consultants.md) — `/consultants` 选择顾问团模型并持久化。
- [fff](./fff.md) — `ffgrep` / `fffind` 工具调用、不支持输入指引与 `/fff-health`、`/fff-rescan`。
- [plannotator-cli](./plannotator-cli.md) — `/pnr`、`/pna`、`/pnl` 命令、UI/`select` 守卫与多消息选择。
- [marketplace-contract](./marketplace-contract.md) — 安装/升级依赖的清单、版本、技能、宿主守卫与门禁契约。
- [tui-rendering](./tui-rendering.md) — 在真实终端里渲染启动通知与 `/inject-skills` 对话框。
