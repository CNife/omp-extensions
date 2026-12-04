# skills-injection

交互式控制哪些技能被注入到 omp 的系统提示词（`<skills>`），持久化配置。

## 解决的痛点

omp 启动时会加载所有已安装技能（`~/.omp/agent/skills/`、`.agents/skills/` 等），并把它们的名称与描述以 `<skills>` 列表注入系统提示词。技能一多，系统提示词变长、占用上下文、干扰模型注意力，但用户无法 selectively 关闭某些技能的注入。

本扩展让用户交互式开关技能注入，配置持久化，下一条消息即生效。

> 从 `@cnife/pi-skills-injection` 移植；改用 omp v19.4.3 正式发布的 `ctx.hideSkill` / `ctx.unhideSkill` / `ctx.skills` API，不再解析或改写系统提示词。

## 安装

本机部署（开发）：

```bash
omp plugin link ./plugins/skills-injection
```

远程安装：

```
/marketplace add CNife/omp-extensions
/marketplace install skills-injection@omp-extensions
```

## 使用

输入 `/inject-skills` 打开 omp 原生勾选列表（`ctx.ui.select`，行多时自带 `Type to search`）：

- `↑↓` 导航
- 直接打字搜索技能名
- `Enter` 勾选/取消 `enabled` / `disabled`（即时保存；列表重开并回到刚切的那一行）
- `Esc` 或末尾 `Done selecting` 行关闭

语义：

- `enabled` = 注入到系统提示词
- `disabled` = 不注入

列表按技能名字母序排列。切换后立即调用 `ctx.hideSkill` / `ctx.unhideSkill` 作用于当前会话，下一条消息即生效，无需重载。

配置里登记过、但当前会话未加载的技能，也会以 `名字 (not installed)` 出现在列表里（与已装技能字母序混排），value 显示 `disabled`。把它切到 `enabled` 即从配置删除该登记项；该行保留到下次打开菜单才消失（用于清理卸载/改名后残留的配置项）。

每次启动会话时，扩展会用英文 notify 列出三类技能（名字母序 + 数量；空类列表位写 `0`）：

```text
Skills injection
injected (N): a, b
forbidden (0): 0
non-injectable (K): z
```

- `injected`：会注入系统提示词
- `forbidden`：用户在 `/inject-skills` 里 disabled 的
- `non-injectable`：`disable-model-invocation`（omp 归一化为 `hide`），本身不进系统提示词（TUI 列表不展示）

## 配置

配置文件：`~/.omp/agent/cnife-skills-injection.json`

```json
{
  "excluded": ["skill-name-1", "skill-name-2"]
}
```

`excluded` 是内部存储（disabled 的技能名）。手动编辑此文件后，改动在下一个新会话（`session_start`）、同会话 `/reload` 或重开 `/inject-skills` 时同步；发消息不会重新读取。

## 技术实现

两部分：

1. **`session_start` 应用配置**：从 `ctx.skills`（会话 live、只读的技能列表，含 `hide` 技能）取技能名单，读配置的 `excluded`，对每个被排除技能 `await ctx.hideSkill(name)`，并把本轮会话隐藏过、但已不在配置里的技能 `await ctx.unhideSkill(name)`。`ctx.hasUI` 时再按 `injected` / `forbidden` / `non-injectable` 分类 `notify` 启动摘要。omp 在 `/new`、branch/btw 时先清空本会话隐藏集合、后发 `session_switch` / `session_branch` 事件，扩展重置内部镜像并立即按配置重新隐藏；跨会话切换（`/session` 到其他会话文件）时 omp 在事件处理器返回之后才清空，扩展在事件后异步重放隐藏；fork 不清空（`/clear` 亦保留，均无需重做）；同会话 `session_switch`（如 `/reload`）保留隐藏集合，扩展按新配置对齐（新增的排除项 `hideSkill`，从配置删除的名字 `unhideSkill`）。

2. **`/inject-skills` 命令**：omp 原生的 `ctx.ui.select` 勾选列表（`selectionMarker: "checkbox"`，勾选 = 注入；行多时自带 `Type to search`）。打开时先按当前配置对齐隐藏状态（配置里有而会话未隐藏的 `hideSkill`，本扩展隐藏过但配置已删除的 `unhideSkill`）。每次 Enter 切换即时保存配置并调用 `hideSkill` / `unhideSkill`；列表重开并回到刚切的那一行；`Esc` 或末尾 `Done selecting` 行关掉。行集 = 已加载非 hide 技能 ∪ 配置里登记但未加载的名字（`buildMenuItems`，字母序混排；后者 label 加 `(not installed)`）。

不再注册 `before_agent_start`，也不解析、不改写已生成的 `<skills>` 块；隐藏完全由 omp 的官方技能隐藏 API 完成。`ctx.hideSkill` 不可用时（omp < 19.4.3）提示升级并跳过，不碰系统提示词。

### 边界情况

| 情况 | 处理 |
|------|------|
| 配置为空 / 无排除项 | 不调用 `hideSkill` / `unhideSkill`，系统提示词保持原样 |
| 排除项未命中任何实际技能 | 仍登记为隐藏（装上后立即生效），摘要里不计数，菜单以 `(not installed)` 展示以便清理 |
| `disable-model-invocation` 技能 | omp 本就不注入 `<skills>`；命令列表中也不显示（排除它无意义） |
| 配置里有但当前会话未加载 | 以 `名字 (not installed)` 列入菜单（字母序混排），可 toggle 清除该登记项 |
| 手动编辑配置文件 | 下个新会话、同会话 `/reload` 或重开 `/inject-skills` 时同步；当前会话已发出的系统提示词不改写 |
| omp < 19.4.3（无 `ctx.hideSkill`） | UI 里 warning 提示升级；无 UI 时写 stderr；不做任何隐藏 |
| 无 UI（print / RPC / subagent） | 仍应用隐藏，只是不展示启动摘要 |

### 生效时机

- **首条消息前**：`session_start` 里的 `hideSkill` 会立即重建系统提示词，首条消息的 `<skills>` 就已排除禁用项。
- **会话中途切换**：为保住 prompt cache，已发出的系统提示词不原地改写；`hideSkill` 的改动从下一次提示词重建起体现，`unhideSkill` 通过 skill notice 通知模型该技能重新可用。
- **subagent**：派生时继承父会话的隐藏集合，新开的 subagent 立即生效。
- **`/new`**：omp 清空隐藏集合后扩展立即重新隐藏；新会话尚无消息，提示词即时重建，首条消息即生效。
- **branch / btw**：omp 先清空、后发事件，扩展在处理器里立即重新隐藏；会话已有消息时不原地改写当前快照，从下一次提示词重建起生效。
- **同会话 `/reload`**：omp 保留本会话隐藏集合，扩展按新配置增删（新增排除项从下一次提示词重建起生效，删除的排除项经 `unhideSkill` 立即恢复）。
- **跨会话切换（`/session <其他文件>`）**：omp 在扩展事件之后才清空隐藏集合并重建提示词，扩展的重放晚于这次重建——目标会话已有历史时，被排除技能可能仍出现在切换后的首条消息里，从下一次提示词重建起恢复排除（omp 19.4.3 事件时序所限，仓内没有更早的重放时机）；目标会话为空时立即生效。
- **fork / `/clear`**：omp 不清空隐藏集合，隐藏继续有效。

## 测试

纯逻辑（`parseConfig` / `summarizeSkills` / `formatStartupSummary` / `buildMenuItems` / `formatSkillLabel`）在 `test/skills-logic.test.ts`，零运行时 omp 依赖，独立可测：

```bash
cd plugins/skills-injection && bun test  # 或 node --test --experimental-strip-types
```
