# fff

用进程内 [`@ff-labs/fff-node`](https://www.npmjs.com/package/@ff-labs/fff-node) 覆盖 OMP 内置 `grep` 与 `glob`：主索引常驻、frecency / git 排序、分页 cursor。**不覆盖 `find`**（jfind 语义搜索保持原样），也不注册 `@` 补全。

## 工具

| 工具 | loadMode | approval | 说明 |
| --- | --- | --- | --- |
| `grep` | `essential` | `read` | 兼容 `pattern`、`path`、`case`、`gitignore`、`skip`；额外 `exclude`、`context`、`limit`、`cursor`。按文件分组，输出与原生同形状（`# dir/`、`## file`、`*line\|text`），文件头带 `[modified in git]` / frecency 标注。|
| `glob` | `essential` | `read` | 兼容 `pattern`、`path`、`hidden`、`gitignore`、`limit`；通配符走 FFF glob，裸名字走 FFF 模糊查找，`cursor` 分页。|

## 回落原生

FFF 不擅长的输入一律 `ctx.invokeTool("grep"/"glob", ...)` 交给原生实现（同名覆盖工具才有这个入口），参数无损映射：

| 情形 | 原因 |
| --- | --- |
| `help://`、`skill://`、`http://` 等内部 URL | `internal-url` |
| `file.ts:10-20`、`:raw`、`:conflicts` | `line-selector` |
| `path` 用 `;` 分隔多条目、`!` 排除条目 | `multi-path` / `exclude-entry` |
| 显式 `gitignore: false` | `gitignore-off` |
| 跨行模式（`\n`） | `multiline` |
| 工作区外路径、缺失路径、点目录（`.github`） | `outside-workspace` / `missing-path` / `hidden-path` |
| `glob` 的普通通配符在非 git 工作区请求隐藏文件（`hidden` 非 `false`） | `hidden-not-indexed` |
| `glob` 的 `{a,b}` 交替 | `brace-alternation` |
| cwd 是 `/` 或 `$HOME`，或 `OMP_FFF_DISABLE=1` | `fs-root` / `home-dir` / `disabled` |

FFF 在 git 仓库内会收录点文件（`.git` 与被 ignore 的除外），所以 `glob` 默认 `hidden: true` 仍由 FFF 返回点文件；非 git 工作区的索引会跳过点文件，此时普通通配符回落原生（裸名字的模糊查找仍由 FFF 处理）。`hidden: false` 在 FFF 结果上再过滤一次。显式点名一个文件却零命中时同样回落原生，避免把「未收录」误报成「不匹配」。索引创建失败、初始扫描超时或 FFF 调用报错时同一工具调用直接回落，并把原因写进日志。

## 配置

| 项 | 默认 | 环境变量 |
| --- | --- | --- |
| 数据目录 | `<agentDir>/fff`（即 `~/.omp/agent/fff`） | `OMP_FFF_DATA_DIR` |
| frecency 库 | `<数据目录>/frecency` | `OMP_FFF_FRECENCY_DB` |
| 查询历史库 | `<数据目录>/history` | `OMP_FFF_HISTORY_DB` |
| 启用 | `true` | `OMP_FFF_ENABLE=1` / `OMP_FFF_DISABLE=1` |
| 跟随软链 | `false` | `OMP_FFF_FOLLOW_SYMLINKS=1` |
| 首次扫描超时 | `15000` ms | `OMP_FFF_SCAN_TIMEOUT_MS` |

配置文件 `<agentDir>/fff/config.json` 支持 `enabled`、`frecencyDbPath`、`historyDbPath`、`followSymlinks`、`scanTimeoutMs`；环境变量优先于文件。数据库与 `~/.pi/agent/fff/`、fff.nvim 完全隔离。

## 运维命令

- `/fff-health`：配置、数据库路径、索引文件数 / watcher 状态、git 与库健康、上次错误。
- `/fff-rescan`：已有索引时触发重扫；尚无索引时清空失败缓存，下一次 `grep`/`glob` 重建。

## 生命周期

按工具调用的 `ctx.cwd` 延迟建索引，同一 cwd 复用 `FileFinder`（并发调用共享同一个 in-flight 初始化，扫描完成后才对外发布）；cwd 变化时销毁旧实例再建；`session_shutdown` 释放原生实例并清空 cursor。cwd 为 `/` 或 `$HOME` 时从不建索引。cursor 绑定工具与 cwd，跨工作区或跨工具使用会按未知 cursor 拒绝。

## 依赖

`@ff-labs/fff-node` 声明在插件 `package.json` 的 `dependencies`。marketplace 安装/升级时会执行 `bun install --production --ignore-scripts`，原生库随平台包（如 `@ff-labs/fff-bin-linux-x64-gnu`）一起落地，无需额外的 postinstall。

## 开发

```bash
bun install
bun test plugins/fff
bun run check
bun run smoke
```
