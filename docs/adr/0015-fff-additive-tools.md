# fff 改为附加 ffgrep / fffind，不覆盖内置 grep / glob

[ADR 0014](./0014-fff-grep-glob-override.md) 选择同名注册，让模型在原地继续用 `grep` / `glob`。合入后船长手动验收发现：工具面里只剩插件版本，内置 `grep` / `glob` 被直接替换而不是并存，这不是期望行为。本 ADR 反转该选择：fff 只新增 `ffgrep` / `fffind`，内置 `grep` / `glob` / `find` 完全不动。

## 选择

- **只注册新名字**：`ffgrep` 与 `fffind` 以 `loadMode: "essential"` + `approval: "read"` 注册，与内置工具并存。`essential` 让两个工具留在顶层，不被 `discoverable` 折叠；`read` 与它们自身读文件的行为匹配。
- **只处理普通文件输入**：内部 URL（`help://`、`skill://`、`local://`、`http(s)://`、`ssh://` 等）、`:N-M` / `:raw` 行选择器、`;` 多目标、`!` 排除条目（`path` 与 `ffgrep` 的 `exclude`）、`gitignore: false`、跨行模式、工作区外 / 缺失 / 点路径、`{a,b}` 交替、cwd 为 `/` 或 `$HOME`、插件被禁用，全部不接管，返回「请用内置 grep / glob」的提示；非 git 工作区只拒绝 `ffgrep` 与 `fffind` 请求隐藏文件的通配符查询，`fffind` 的裸名字模糊查询与 `hidden: false` 的 glob 仍会执行（例外见 [插件 README](https://github.com/CNife/omp-extensions/blob/ec39c7b/plugins/fff/README.md)）。识别发生在任何参数进入索引之前，且按 `;` 拆分前的原始输入判断，所以尾随 `;` 也会被拒；`ffgrep` 的 `exclude` 按查询真正消费的逗号 / 空格分隔逐项识别 `!`，`fffind` 的 `pattern` 按与 `path` 组合后的目标检查工作区边界。
- **彻底去掉原生回落**：删除 `native.ts` 与 `ctx.invokeTool` 调用链。新名字在宿主里没有同名原生工具，`invokeTool` 本来就不存在；保留旧的参数映射与回落分支只会得到一条永远不可达的路径。索引创建失败、扫描超时或 FFF 调用报错同样改为错误提示并建议内置工具。
- **P0 随改名消失**：旧版安全审计里的「`approval: "read"` + 同名委托继承审批」路径依赖 `ctx.invokeTool`，删除回落链后不再存在。P1 / P2 与 `followSymlinks` 清理不在本单范围，仍按独立后续单处理。
- **版本严格递增**：插件载荷变更时，`plugins/fff/package.json` 与 `.omp-plugin/marketplace.json` 的 version 同步严格递增（首发从 `0.1.0` 到 `0.2.0`，之后每次载荷修正继续严格递增），让已安装用户能通过 `omp plugin upgrade` 拿到新版本。
- **保留输出形状与索引行为**：`ffgrep` 沿用 `# dir/` + `## file` + `*line|text` 行格式与 frecency / git 标注，`fffind` 复用同一套路径树；`FinderHost`、配置项、cursor 分页、数据库隔离都不变，只是 cursor scope 改为 `ffgrep:<cwd>` / `fffind:<cwd>`。

## 考虑过的选项

- **保留同名覆盖**（ADR 0014 的选择）：模型无需重新学习调用方式，但会替换内置工具，正是本次验收要修掉的行为。
- **保留新名字 + 仅对不支持输入回落原生**：宿主没有「按名字调用任意工具」的扩展 API，`ExtensionContext.invokeTool` 只对同名原生工具存在；新名字下没有可用的回落通道，实现只能复制宿主能力，行为必然漂移。
- **把内置 grep / glob 的实现搬进插件**：等于维护宿主的内部 URL、审批缓存、行选择器、截断与归档处理，耦合面远大于收益。
- **`discoverable` 新工具**：模型会继续优先用内置工具，重蹈旧 MCP 方案几乎零调用的覆辙；`essential` 虽占用系统提示 token，但保证工具可见。

## 后果

- 工具面同时包含内置 `grep` / `glob` / `find` 与 `ffgrep` / `fffind`。要验证替换已撤销，用真实 OMP 的 `get_state` 检查：内置 `grep` / `glob` 的描述是宿原文案，`ffgrep` / `fffind` 存在。
- `ffgrep` / `fffind` 的能力比内置工具小，遇到不支持的输入只给提示；调用方需要按提示改用内置工具。这是有意的边界，不构成回落。显式指定单个文件时，`ffgrep` 只保留该文件的结果，避免 FFF 在目标未收录时回落到其他文件；该情形下零命中与分页的提示约定见 [插件 README](https://github.com/CNife/omp-extensions/blob/ec39c7b/plugins/fff/README.md)。
- 删除 `native.ts` 与 `fallback.ts` 中的参数映射后，插件不再有把用户输入交给另一工具执行的路径；不支持的输入（含 `ssh://`）只返回内置工具提示。
- 本 ADR 只反转工具面选择；P1 / P2、`followSymlinks` 清理与上机安装验收仍是独立后续单。
