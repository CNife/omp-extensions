# Skills injection

Skills injection lets a user choose which skills appear in the model's system prompt, persisting the exclusion list across sessions.

## Sub-features

- `inject-open` opens the checkbox menu from `/inject-skills`.
- `inject-toggle` toggles one skill and saves immediately.
- `inject-reopen` reopens the menu with the updated injected count.
- `inject-close` returns when `Done selecting` is picked.
- `inject-startup` reports the summary at session start (not driven here).
- `inject-filter` removes excluded skills from the system prompt (not driven here).

## How to get to it (user POV)

- Run `/inject-skills` in an interactive omp session.
- Pick a skill to exclude or include it; pick `Done selecting` to stop.
- Config lives at `~/.omp/agent/cnife-skills-injection.json`.

## Driving it with omp RPC

Preconditions:

- doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`; `CWD=$ARTIFACTS/cwd`.
- A fixture skill exists so menu counts are deterministic: `mkdir -p "$CWD/.agents/skills/alpha"` and write a `SKILL.md` with `name: alpha` frontmatter.
- No `alpha` entry yet in `$ARTIFACTS/home/.omp/agent/cnife-skills-injection.json`.

- **Open the menu.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/skills-injection/extensions/index.ts --cwd "$CWD" --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/inject-skills" --command /inject-skills --select alpha --select "Done selecting"`.
  Exit code `0`, stdout ends with `prompt_result: completed`.
- **Toggle.** The first `select` frame in `frames.jsonl` has title `Skills Injection — 1 of 1 injected`; after the `alpha` pick the second has `Skills Injection — 0 of 1 injected`.
- **Persist.** `jq -e '.excluded == ["alpha"]' "$ARTIFACTS/home/.omp/agent/cnife-skills-injection.json"` exits `0`.
- **Close.** The second pick `Done selecting` returns; `summary.json` has `promptResult.agentInvoked: false`.
- **Proof.** Keep `frames.jsonl`, `summary.json`, and the config JSON.

## Gotchas

- Every menu pick writes the config immediately; there is no save confirmation. A cancellation writes nothing.
- `Done selecting` is not a menu item: the handler returns on `index < 0`. Do not assert it as a checked entry.
- The menu lists skills discovered for the cwd; without an isolated cwd the counts depend on the machine.
- `inject-startup` uses `ctx.hasUI`; headless `--mode rpc --no-ui` never shows it.
- The config path follows the agent dir; with `HOME=$ARTIFACTS/home` it lands inside the artifacts, not the user's config.
