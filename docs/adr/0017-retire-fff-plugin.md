# 退役 fff 插件

`fff` 在 0.2.x 改为附加 `ffgrep` / `fffind` 两个工具（[ADR 0015](./0015-fff-additive-tools.md)），与内置 `grep` / `glob` / `find` 并存。2026-12-16 附加版上线后，双机（home-pc + work-pc）obelisk 实测统计显示：`ffgrep` 与 `fffind` 合计调用 49 次，只占搜索总调用（1,458 次）的 3.4%；其中有效命中 10 次（20.4%），静默空结果 27 次（55.1%），显式拒收或单文件未收录提示 8 次（16.3%），跨目录结果泄露与 ovnfs `.git` 指针文件命中 3 次（6.1%），`path===cwd` 破坏模糊查询 1 次（2.0%）。低使用率、低命中率与持续暴露的正确性缺陷表明附加工具面没有带来超过维护成本的收益，因此按方案三直接退役：从 marketplace 摘除注册、删除插件目录、清理依赖与验证资产，不再维护与内置搜索工具重叠的工具面。本仓只有 CNife 一个消费者，不写迁移指引。

## 考虑过的选项

- **保留附加工具并继续修复**：工具面与内置 `grep` / `glob` 重叠，3.4% 的调用占比与 20.4% 的命中率支撑不起长期维护；跨目录泄露、ovnfs `.git` 指针命中与 `path===cwd` 缺陷仍需逐项收口。
- **改回覆盖内置工具**：同名覆盖替换内置实现，此前已由 [ADR 0015](./0015-fff-additive-tools.md) 否决。
- **直接退役**（选择）：搜索回归宿主原生 `grep` / `glob` / `find`，删除插件目录、marketplace 条目、根依赖 `@ff-labs/fff-node` 与验证配方。

## 后果

- `.omp-plugin/marketplace.json` 不再有 `fff` 条目，`plugins/fff/` 删除，根 `package.json` 与 `bun.lock` 移除 `@ff-labs/fff-node`。
- `scripts/check.ts` 的载荷版本校验把整个插件删除视为退役，不再要求递增 version；保留的插件载荷变更仍按原规则校验。
- 仓库 README、验证技能的 feature 地图与 `extension-load` 说明同步去掉 `fff` 引用；历史 ADR 保留，其中的插件 README 链接改为指向退役前最后提交的 GitHub 地址。
- 已安装 `fff@omp-extensions` 的机器（home-pc、work-pc）需要卸载插件副本，并清理 work-pc 的全局规则条目。

## 恢复线索

要捞回插件，取它在退役前的最后一次提交：

| 插件 | 最后版本 | 最后提交 |
| --- | --- | --- |
| fff | 0.2.4 | `ec39c7b` fix(fff): 修复 ffgrep/fffind 残余缺陷并移除 followSymlinks (#142) |
