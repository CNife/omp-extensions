# fff 移除 followSymlinks 配置项

旧安全审计把 `followSymlinks` 清理留给后续单（[ADR 0015](./0015-fff-additive-tools.md) 记录），本单收口：删除 `FffConfig.followSymlinks`、配置文件字段、`OMP_FFF_FOLLOW_SYMLINKS` 环境变量，以及透传给 `InitOptions.followSymlinks` 的那一行。

## 为什么删掉而不是保留

- **与工作区边界冲突**：`ffgrep` / `fffind` 的边界判断是字面路径判断，插件全程不做 `realpath`。跟随目录软链等于允许索引收录软链真实位置的文件（可能在工作区外），与插件 README 记录的「只处理工作区内的普通文件」契约相抵。
- **默认就是关闭**：`@ff-labs/fff-node` 的 `InitOptions.followSymlinks` 缺省 `false`，删掉后行为等价于默认关闭，不需要 `followSymlinks: false` 之类的替代开关。
- **没有验证覆盖**：测试只覆盖配置解析，索引真正跟随软链的行为从未被验证。为一个能突破工作区边界、又无验证的开关维护配置面不划算。

## 后果

- 索引与 watcher 永不跟随目录软链；指向工作区外的软链不再被收录。
- 配置解析容忍未知字段，旧的 `followSymlinks` 键与旧环境变量被静默忽略：不需要迁移步骤，也不需要额外告警。
- ADR 0015 留作后续的「`followSymlinks` 清理」由本 ADR 收口；P1 / P2 与上机安装验收仍按 0015 的记录另单处理。
