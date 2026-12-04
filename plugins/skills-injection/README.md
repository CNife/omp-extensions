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

`excluded` 是内部存储（disabled 的技能名）。手动编辑此文件后，改动在下一个新会话（`session_start`）或重开 `/inject-skills` 时同步；会话中途不会自动重新读取。

## 技术实现

两部分：

1. **`session_start` 应用配置**：从 `ctx.skills`（会话 live、只读的技能列表，含 `hide` 技能）取技能名单，读配置的 `excluded`，对每个被排除技能 `await ctx.hideSkill(name)`，并把本轮会话隐藏过、但已不在配置里的技能 `await ctx.unhideSkill(name)`。`ctx.hasUI` 时再按 `injected` / `forbidden` / `non-injectable` 分类 `notify` 启动摘要。omp 在 `/new`、会话切换、branch/fork 时清空本会话的隐藏集合，扩展监听 `session_switch` / `session_branch` 重新应用配置（`/clear` 保留隐藏状态，无需重做）。

2. **`/inject-skills` 命令**：omp 原生的 `ctx.ui.select` 勾选列表（`selectionMarker: "checkbox"`，勾选 = 注入；行多时自带 `Type to search`）。打开时先按当前配置对齐隐藏状态（配置里有而会话未隐藏的 `hideSkill`，本扩展隐藏过但配置已删除的 `unhideSkill`）。每次 Enter 切换即时保存配置并调用 `hideSkill` / `unhideSkill`；列表重开并回到刚切的那一行；`Esc` 或末尾 `Done selecting` 行关掉。行集 = 已加载非 hide 技能 ∪ 配置里登记但未加载的名字（`buildMenuItems`，字母序混排；后者 label 加 `(not installed)`）。

不再注册 `before_agent_start`，也不解析、不改写已生成的 `<skills>` 块；隐藏完全由 omp 的官方技能隐藏 API 完成。`ctx.hideSkill` 不可用时（omp < 19.4.3）提示升级并跳过，不碰系统提示词。

### 边界情况

| 情况 | 处理 |
|------|------|
| 配置为空 / 无排除项 | 不调用 `hideSkill` / `unhideSkill`，系统提示词保持原样 |
| 排除项未命中任何实际技能 | 仍登记为隐藏（装上后立即生效），摘要里不计数，菜单以 `(not installed)` 展示以便清理 |
| `disable-model-invocation` 技能 | omp 本就不注入 `<skills>`；命令列表中也不显示（排除它无意义） |
| 配置里有但当前会话未加载 | 以 `名字 (not installed)` 列入菜单（字母序混排），可 toggle 清除该登记项 |
| 手动编辑配置文件 | 下个新会话或重开 `/inject-skills` 时同步；当前会话已发出的系统提示词不改写 |
| omp < 19.4.3（无 `ctx.hideSkill`） | UI 里 warning 提示升级；无 UI 时写 stderr；不做任何隐藏 |
| 无 UI（print / RPC / subagent） | 仍应用隐藏，只是不展示启动摘要 |

### 生效时机

- **首条消息前**：`session_start` 里的 `hideSkill` 会立即重建系统提示词，首条消息的 `<skills>` 就已排除禁用项。
- **会话中途切换**：为保住 prompt cache，已发出的系统提示词不原地改写；`hideSkill` 的改动从下一次提示词重建起体现，`unhideSkill` 通过 skill notice 通知模型该技能重新可用。
- **subagent**：派生时继承父会话的隐藏集合，新开的 subagent 立即生效。
- **`/new`、会话切换、branch/fork**：omp 清空隐藏集合后，扩展经 `session_switch` / `session_branch` 按配置重新隐藏；`/clear` 不清空，隐藏继续有效。

## 测试

纯逻辑（`parseConfig` / `summarizeSkills` / `formatStartupSummary` / `buildMenuItems` / `formatSkillLabel`）在 `test/skills-logic.test.ts`，零运行时 omp 依赖，独立可测：

```bash
cd plugins/skills-injection && bun test  # 或 node --test --experimental-strip-types
```
