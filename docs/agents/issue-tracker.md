# Issue tracker: GitHub

Issues 与 PRD 存放在 GitHub Issues，经 `gh` CLI 操作（仓库由 `git remote -v` 推断）。

## Conventions

- 创建：`gh issue create --title "..." --body "..."`（多行正文用 heredoc）。
- 读取：`gh issue view <number> --comments`，按需取 labels 与用 `jq` 过滤。
- 列表：`gh issue list --state open --json number,title,body,labels,comments`，配合 `--label` / `--state`。
- 评论、标签、关闭：`gh issue comment`、`gh issue edit --add-label/--remove-label`、`gh issue close --comment`。

## Pull requests as a triage surface

**PRs as a request surface: no。**

## Skill 入口

- 「publish to the issue tracker」→ 创建 GitHub issue。
- 「fetch the relevant ticket」→ `gh issue view <number> --comments`。

## Wayfinding

`/wayfinder` 的 map 是带 `wayfinder:map` 标签的单条 issue，child ticket 是它的子 issue。

- **Child ticket**：经 GitHub sub-issues endpoint（`gh api`）关联；不支持时在 map 正文 task list 登记并写 `Part of #<map>`。标签为 `wayfinder:<type>`（`research` / `prototype` / `grilling` / `task`）。
- **Blocking**：使用 native issue dependencies（`gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，id 取 `gh api repos/<owner>/<repo>/issues/<n> --jq .id`）；不可用时回退为正文首行 `Blocked by: #<n>, #<n>`。`issue_dependencies_summary.blocked_by` 为未关闭 blocker 数。
- **Frontier**：map 下未关闭、无未关闭 blocker、无 assignee 的 child 按 map 顺序取第一个。
- **Claim / Resolve**：`gh issue edit <n> --add-assignee @me` 认领；评论回答后关闭，并在 map 的 Decisions-so-far 追加摘要与链接。
