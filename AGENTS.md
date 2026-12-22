# AGENTS.md

CNife 的 OMP (Oh My Pi) agent 扩展集合，以 [marketplace](https://github.com/CNife/omp-extensions) 形式组织。

## 结构

每个插件是 `plugins/<name>/` 下的自包含目录：`package.json` 声明 `omp.extensions` / `omp.skills`，扩展入口在 `extensions/`，技能源码在 `skills/<skill>/SKILL.md`，另含 `README.md`。`scripts/check.ts` 校验清单、版本一致、插件目录结构、README、技能 frontmatter 与 `skill://` 引用、相对文档链接、注释预算、宿主 API 守卫。

## 添加与升级插件

1. 在 `plugins/<name>/` 创建插件目录与 `.omp-plugin/marketplace.json` 条目；载荷变更时同步严格递增两处 `version`（本地 `bun run check` 只比对两处一致，`check:staged` 与 CI 按 base 校验递增）。
2. 安装：`/marketplace add CNife/omp-extensions` + `/marketplace install <name>@omp-extensions`。
3. 升级：`/marketplace update`（catalog 超过 24 小时才会在启动检查时自动重取）→ `/marketplace upgrade <name>@omp-extensions` → `/reload-plugins`。
4. 不要用 `omp plugin link` / `omp plugin install <本机路径>`：它们把安装副本链到工作树；本地开发用 `bun run smoke`。

## 验证

```bash
bun install
bun run check      # bun test + tsc --noEmit + scripts/check.ts
bun run smoke      # 用 PATH 上真实 omp 逐个加载扩展入口
```

- 冒烟与检查只认 PATH 上的 `omp`（`scripts/host.ts` 剔除 `node_modules/.bin`）；冒烟判定协议与手动验证配方见 `.agents/skills/verify-omp-extensions/SKILL.md`。
- 升级 omp 后同步 bump 根 `package.json` 的 `@oh-my-pi/pi-coding-agent` / `@oh-my-pi/pi-tui`，与 omp 主版本一致；`scripts/check.ts` 对版本不一致告警。
- pre-commit 跑 `check:staged`，CI 另按 base 校验载荷版本（`.github/workflows/check.yml`）。

## 交付

`git push no-mistakes <branch>` 走本地门禁，命令与测试/文档口径见 `.no-mistakes.yaml`（只从默认分支读取，改后先合入 `main`）；PR 合入前由 CNife 批准。门禁 daemon 与 gate 状态在本机 `~/.no-mistakes/`，换机重跑 `no-mistakes init`。

## 技能与本地文件

- `skill://<name>` 解析到安装副本 `~/.omp/plugins/cache/plugins/omp-extensions___<name>___<version>/`；改源码一律改 `plugins/<name>/skills/`，递增载荷 version 并重装，不直接改安装副本。
- `disable-model-invocation: true` 使技能不出现在系统提示技能列表中，仍可通过 `/skill:<name>` 与 `skill://<name>` 访问；不加则由模型主动触发。
- 本机 local-only 文件（如 `herdr-omp-agent-state.ts`、`dcg-guard.ts`）留在 `~/.omp/agent/extensions/`，不迁入本树。

## 文档索引

- `GLOSSARY.md` — 领域词汇与禁用同义词。
- `docs/adr/` — 每次决策一篇；新增编号，不改旧 ADR。
- `docs/agents/issue-tracker.md` — issue 与 wayfinding 的 GitHub 操作。
- `docs/agents/domain.md` — 领域文档消费约定。
- `.agents/skills/verify-omp-extensions/SKILL.md` — 用真实 omp 验证扩展的驱动方式、证据要求与 `features/` 配方。
- `docs/research/` — 历史复测与探索结论，按需查阅。
