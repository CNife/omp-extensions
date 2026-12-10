# fff

用进程内 [`@ff-labs/fff-node`](https://www.npmjs.com/package/@ff-labs/fff-node) 额外提供 `ffgrep` 与 `fffind` 两个工具：主索引常驻、frecency / git 排序、分页 cursor。内置 `grep`、`glob`、`find` 完全不动，行为与参数语义保持宿主原生；本插件也不注册 `@` 补全。

早期版本用同名注册覆盖内置 `grep` / `glob`，船长验收后确认这不是期望行为，已改为纯附加工具，理由见 [ADR 0015](../../docs/adr/0015-fff-additive-tools.md)。

## 工具

| 工具 | loadMode | approval | 说明 |
| --- | --- | --- | --- |
| `ffgrep` | `essential` | `read` | 普通文件内容搜索：`pattern`、`path`、`case`、`gitignore`、`skip`；额外 `exclude`、`context`、`limit`、`cursor`。按文件分组，行格式为 `# dir/`、`## file`、`*line\|text`，文件头带 `[modified in git]` / frecency 标注；分组顺序保持 FFF 排序，同一目录可能被拆成多段标题，根目录文件不进目录分组。`skip` 与 `cursor` 都按文件推进，跨页续读不重复也不漏掉文件。|
| `fffind` | `essential` | `read` | 普通文件查找：`pattern`、`path`、`hidden`、`gitignore`、`limit`、`cursor`；通配符走 FFF glob，裸名字走 FFF 模糊查找。结果按 frecency / git 排序，路径树标题同样按需重复；根目录文件默认直接列名字，排在目录分组之后时先插一行 `# ./` 标题。|

两个工具与内置 `grep` / `glob` 并存，模型可以自行选择；插件不再注册 `grep` / `glob` 这两个名字。

## 只处理普通文件输入

`ffgrep` / `fffind` 只接受工作区内的普通文件路径与模式。凡是宿主内置工具专属的输入，一律不接管，也不转交给任何其他工具，直接返回「请用内置 grep / glob」：

| 输入 | 处理 |
| --- | --- |
| `help://`、`skill://`、`local://`、`http(s)://`、`ssh://` 等内部 URL | 提示用内置工具 |
| `file.ts:10-20`、`:raw`、`:conflicts` 行选择器（`path` 或 `fffind` 的 `pattern`） | 提示用内置工具 |
| `path` 或 `fffind` 的 `pattern` 用 `;` 分隔多条目（含尾随 `;`）、`fffind` 的 `path` 用空格分隔多个通配符 | 提示用内置工具 |
| `!` 排除条目（`path` 或 `ffgrep` 的 `exclude`；`exclude` 按逗号 / 空格拆出的每一项都算） | 提示用内置工具 |
| 显式 `gitignore: false` | 提示用内置工具 |
| `ffgrep` 的跨行模式（`\n`） | 提示用内置工具 |
| 工作区外路径、缺失路径、点目录（`.github`）；`fffind` 的 `pattern` 按与 `path` 组合后的目标判断 | 提示用内置工具 |
| 显式指定单个文件（`path` 或 `fffind` 的 `pattern` 直接指向该文件）却未被 FFF 收录（例如被 gitignore） | 结果只保留该文件；零命中时先提示还有后续索引页并给 cursor，第一页即无命中且索引页耗尽才提示可能未收录并用内置工具 |
| `ffgrep` 在非 git 工作区（FFF 索引跳过点文件） | 提示用内置工具 |
| `fffind` 的普通通配符在非 git 工作区请求隐藏文件 | 提示用内置工具 |
| `fffind` 的 `{a,b}` 交替 | 提示用内置工具 |
| cwd 是 `/` 或 `$HOME`，或 `OMP_FFF_DISABLE=1` | 提示用内置工具 |

`fffind` 在 git 仓库内会收录点文件（`.git` 与被 ignore 的除外），所以默认 `hidden: true` 仍由 FFF 返回点文件；非 git 工作区的索引跳过点文件，此时普通通配符直接提示用内置 `glob`（裸名字的模糊查找仍由 FFF 处理），`ffgrep` 则一律提示。`hidden: false` 在 FFF 结果上再过滤一次，并继续向后取页直到凑满可见结果。自有 `exclude` 参数（如 `test/`、`*.min.js`）由 FFF 查询处理；带 `!` 前缀的条目属宿主语义，直接提示内置 `grep`。`fffind` 的 `pattern` 是工作区内绝对路径时仍作为独立目标，不与 `path` 拼接（URL 与 `~` 路径已在前面的判断中拒绝）。索引创建失败、扫描超时或 FFF 调用报错时返回错误提示并建议改用内置工具，不再调用原生实现。

## 配置

| 项 | 默认 | 环境变量 |
| --- | --- | --- |
| 数据目录 | `<agentDir>/fff`（即 `~/.omp/agent/fff`） | `OMP_FFF_DATA_DIR` |
| frecency 库 | `<数据目录>/frecency` | `OMP_FFF_FRECENCY_DB` |
| 查询历史库 | `<数据目录>/history` | `OMP_FFF_HISTORY_DB` |
| 启用 | `true` | `OMP_FFF_ENABLE=1` / `OMP_FFF_DISABLE=1` |
| 首次扫描超时 | `15000` ms | `OMP_FFF_SCAN_TIMEOUT_MS` |

配置文件 `<agentDir>/fff/config.json` 支持 `enabled`、`frecencyDbPath`、`historyDbPath`、`scanTimeoutMs`；环境变量优先于文件。数据库与 `~/.pi/agent/fff/`、fff.nvim 完全隔离。

索引不跟随目录软链。旧版的 `followSymlinks` 配置项与 `OMP_FFF_FOLLOW_SYMLINKS` 已移除，残留字段与环境变量会被忽略（理由见 [ADR 0016](../../docs/adr/0016-fff-remove-follow-symlinks.md)）。

## 运维命令

- `/fff-health`：配置、数据库路径、索引文件数 / watcher 状态、git 与库健康、上次错误。
- `/fff-rescan`：已有索引时触发重扫；尚无索引时清空失败缓存，下一次 `ffgrep` / `fffind` 重建。

## 生命周期

按工具调用的 `ctx.cwd` 延迟建索引，同一 cwd 复用 `FileFinder`（并发调用共享同一个 in-flight 初始化，扫描完成后才对外发布）；cwd 变化时重建索引，旧实例延后到下一个宏任务释放，让同一轮里已取得它的调用先跑完，等待旧初始化的并发调用改为共享新初始化；初始化期间宿主关闭时，SDK 尚未加载完成则直接返回索引不可用、不再建索引或启动扫描，扫描已启动则等扫描结束或超时后丢弃该实例并返回索引不可用；`session_shutdown` 释放原生实例（含待释放的旧实例）并清空 cursor。cwd 为 `/` 或 `$HOME` 时从不建索引。cursor 绑定工具与 cwd，跨工作区或跨工具使用会按未知 cursor 拒绝。

## 依赖

`@ff-labs/fff-node` 声明在插件 `package.json` 的 `dependencies`。marketplace 安装/升级时会执行 `bun install --production --ignore-scripts`，原生库随平台包（如 `@ff-labs/fff-bin-linux-x64-gnu`）一起落地，无需额外的 postinstall。

## 开发

```bash
bun install
bun test plugins/fff
bun run check
bun run smoke
```
