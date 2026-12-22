# Marketplace contract

安装、升级与宿主 API 兼容性由 `scripts/check.ts` 机械校验，`bun run check` 把它与测试、类型检查一起运行。错误信息直接给出缺口路径与修法。

## Sub-features

- `marketplace-register` / `marketplace-version` / `marketplace-structure` — 清单条目、目录与包名、两处版本一致、插件 README 与扩展/技能入口存在性。
- `marketplace-skill` / `marketplace-links` — 技能 frontmatter（name/description）与仓库 Markdown 中的 `skill://` 引用解析。
- `marketplace-doc-links` — 仓库 Markdown 相对链接无死链（忽略代码块）。
- `marketplace-host-api` / `marketplace-host-version` — 可选宿主 API 能力守卫与 PATH `omp` 版本告警。
- `marketplace-comments` / `marketplace-bump` / `marketplace-gates` — 注释预算只降不升、载荷变更递增版本、`bun run check` 组合门禁。

## Driving it with bun check

Preconditions:

- `bun install` 完成且 doctor 输出 `DOCTOR OK`。
- 在仓库根目录运行；`ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`。

- **Mechanical checks.** Run `bun scripts/check.ts 2>&1 | tee "$ARTIFACTS/check.log"`. Exit code `0`，最后一行匹配 `^机械检查通过(（[0-9]+ 条警告）)?。$`。
- **Staged & base bump rules.** Run `bun scripts/check.ts --staged 2>&1 | tee "$ARTIFACTS/check-staged.log"` 与 `bun scripts/check.ts --base origin/main 2>&1 | tee "$ARTIFACTS/check-base.log"`；两者互斥，分别按暂存内容与 git base 比对载荷版本递增。
- **Full gate.** Run `bun run check 2>&1 | tee "$ARTIFACTS/full-check.log"`. 跑 `bun test`、`tsc --noEmit`、`bun scripts/check.ts`，exit code `0`。
- **Guard self-tests.** Run `bun test scripts/check.test.ts scripts/smoke.test.ts`；exit code `0` 覆盖正向夹具与每个新守卫的失败路径。
- **Proof.** Keep `check.log`, `check-staged.log`, `check-base.log`, `full-check.log`.

## Gotchas

- 有警告（host `omp` 版本不一致、残留插件目录）时 `bun scripts/check.ts` 仍退出 `0`，summary 带 `（N 条警告）`；不要断言精确的无警告文本。
- 单独的 `bun scripts/check.ts` 不证明载荷版本递增；需要 `--staged`（pre-commit）或 `--base <ref>`（CI）。
- 两处版本相等在双方都未变时同样通过；任何载荷变更都要同步递增。
- 新插件目录有 `package.json` 却未注册会失败；无 `package.json` 的残留目录只告警。
- 注释预算只降不升，默认每个 `.ts` 允许 0 行注释；`COMMENT_BUDGET_UPDATE=1` 只会收紧预算。
- 不使用 `omp plugin link` 或 `omp plugin install <local path>` 修复清单：那会把安装副本换成工作树链接。
