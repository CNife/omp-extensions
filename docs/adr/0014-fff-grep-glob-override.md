# fff 插件覆盖 grep 与 glob，不碰 find

> 已被 [ADR 0015](./0015-fff-additive-tools.md) 取代：同名覆盖已撤销，内置 grep / glob 保持原生，fff 只提供 ffgrep / fffind。

此前 `fff-mcp` 通过 `~/.omp/agent/mcp.json` 接入，受 `mcp.evalNamespaces: true` 加默认 `loadMode: discoverable` 影响，工具藏在 `eval` 命名空间里：525 个会话里几乎零调用，模型仍全部回落内置 `grep` / `glob` / `bash rg`。改成本地插件后在进程内直接调用 `@ff-labs/fff-node`，把两个高频工具换成 FFF 索引，工具名保持不变，模型无需重新学习调用方式。

## 选择

- **只覆盖 `grep` 与 `glob`**：`find` 是 OMP 的语义搜索（jfind），与 FFF 的路径模糊查找不是同一件事；覆盖它会削掉能力。插件的职责边界是一次改两个工具名，`find` 完全不动。
- **同名注册 + `loadMode: "essential"` + `approval: "read"`**：同名覆盖才会在 OMP 里替换内置实现，并让 `ctx.invokeTool` 指回被覆盖的原生工具（`sdk.ts` 只对重注册同名的工具接线）。`essential` 保证两个工具留在顶层，不被 `discoverable` 折叠。
- **能无损回落就回落**：内部 URL（`help://`、`skill://`、`local://`、`http(s)://` 等）、`:10-20`/`:raw` 行选择器、`;` 多条目、`!` 排除条目、`gitignore: false`、跨行 `\n` 模式、工作区外或缺失路径、点目录、brace 交替，以及 cwd 为 `/` 或 `$HOME` 的情况，都把参数映射回原生工具的输入（`exclude` → `!` 条目）后走 `ctx.invokeTool`。`pattern` 是 URL、绝对路径或 `~` 路径时作为独立目标，不与 `path` 拼接。`ssh://` 在宿主属 exec 审批级，固定 `approval: "read"` 下直接拒绝而不是回落。索引创建失败、扫描超时或 FFF 调用报错时同样回落；回落的产出就是原生工具的产出，不做二次加工。
- **数据库独立**：frecency / 查询历史放在 `~/.omp/agent/fff/{frecency,history}`，可用 `OMP_FFF_DATA_DIR`、`OMP_FFF_FRECENCY_DB`、`OMP_FFF_HISTORY_DB` 与 `<agentDir>/fff/config.json` 覆盖。不复用 `~/.pi/agent/fff/` 或 fff.nvim 的库，避免两个宿主争同一把锁、也避免把 pi 时代的排序带进 OMP。
- **不做 aux finder**：`grep`/`glob` 的 `path` 落到工作区外时直接回落原生。FFF 的第二个索引要重新扫一棵树（可能覆盖 `$HOME`），收益只是排序，不值得在工具调用里等待。
- **不做 `@` 补全**：本插件的产出是工具行为，补全属于交互层，与本次目标无关；注册 `addAutocompleteProvider` 只会扩大与宿主 TUI 的耦合面。
- **依赖交给 marketplace 安装**：插件 `package.json` 声明 `@ff-labs/fff-node`，marketplace 复制缓存后执行 `bun install --production --ignore-scripts`（`extensibility/plugins/marketplace/cache.ts` 的 `DEPENDENCY_INSTALL_ARGS`）。因此不在扩展运行时跑 `bun install`（旧 fff 插件的做法），也不声明 `peerDependencies`，避免安装面被额外的包污染。
- **保留原生输出形状、但不重排顺序**：`grep` 用 `# dir/` + `## file` + `*line|text` 的行格式与 `[modified in git]` / frecency 标注，`glob` 复用同一套路径树。行格式与原生一致，模型不必重新适应；分组顺序保留 FFF 的 frecency / git 排序，同一目录的文件被别的目录隔开时目录标题重复出现，根目录文件不属于任何目录分组（`grep` 以自己的标题列出、`glob` 直接列名字）——原生「按目录重排」的样式被有意放弃。代价是本仓多了一份小的树实现（`extensions/path-tree.ts`），而不是依赖宿主内部模块。

## 考虑过的选项

- **保留 MCP（`fff-mcp`）**：调用面已经证明失效（命名空间 + discoverable），改配置只能治标，工具名也不再是 `grep`/`glob`。
- **新工具名（`ffgrep`/`fffind`）**：与内置并存时模型继续选内置，等于没换；`fffind` 还会与 `find` 语义打架。
- **只覆盖 `grep`**：`glob` 同样是高频路径查找入口，留着内置就等于保留第二条走原生 rg 的路。
- **运行时自动 `bun install`**：旧实现要在扩展里探测目录、spawn 安装、缓存全局 Promise，失败面大且绕过 marketplace 的版本管理。

## 后果

- 首次 `grep`/`glob` 调用会等待建索引（上限 `scanTimeoutMs`，默认 15s）；扫描完成后实例才对外发布，并发调用不会从半成品索引取结果。扫描超时则销毁实例并回落原生，本 cwd 缓存错误；之后复用 watcher 维护的索引，`/fff-rescan` 可清空重试。
- FFF 不索引被 ignore 的文件；点文件只在 git 仓库内收录（`.git` 与被 ignore 的除外）。因此 `glob` 默认 `hidden: true` 的普通通配符在 git 仓库里仍返回点文件，非 git 工作区则回落原生（裸名字的模糊查找仍走 FFF）；`hidden: false` 在结果上再过滤并继续向后取页，直到凑满可见结果。`grep` 在非 git 工作区一律回落原生，与原生默认搜索隐藏文件的语义对齐。显式点文件模式（`.env*`、`.github/**`）与 `grep` 的点目录路径直接回落原生。这是与原生语义的差异，写进了插件 README 的回落表。
- `grep` 的 `limit` 表示单页文件数（默认 20、上限 50），`skip` 保持原生「跳过文件」语义；FFF 自有 cursor 只用于跨页延续，二者不混用。取页时已取回但未展示的文件组、尚未消费的 `skip`，以及原始的 `context` / `perFile` 都随 cursor 保存，续页从这些状态继续，不会因 FFF 页边界跳号或改变搜索参数；末尾文件的匹配未取全时不会提前输出，避免同一文件拆成两组；已被 `skip` 计数、但取页在该文件中途截断的那个文件也随 cursor 记住，续页继续跳过它而不是再计一次。cursor 同时绑定工具与 cwd，跨工作区或跨工具使用按未知 cursor 拒绝。
- 根 `package.json` 的 `@oh-my-pi/pi-*` devDeps 跟 PATH 上的 omp 19.4.9 对齐，并新增 `@ff-labs/fff-node` 供 `tsc` 与冒烟解析；插件只 `import type` 宿主包，运行期依赖由 OMP 提供。
