# Skills injection

Skills injection lets a user choose which skills are exposed to the model via omp's official skill-hiding API (`ctx.skills` / `ctx.hideSkill` / `ctx.unhideSkill`, omp `19.4.3+`), persisting the exclusion list across sessions and session switches.

## Sub-features

- `inject-open` opens the checkbox menu from `/inject-skills`.
- `inject-toggle` toggles one skill, calls `ctx.hideSkill` / `ctx.unhideSkill`, and saves immediately.
- `inject-reopen` reopens the menu with the updated injected count.
- `inject-close` returns when `Done selecting` is picked or the dialog is cancelled.
- `inject-startup` reports the injected / forbidden / non-injectable summary at `session_start` when UI is available.
- `inject-filter` hides excluded skills from subsequent model turns via `ctx.hideSkill` and re-applies exclusions across `session_start`, `session_switch`, and `session_branch`.
- `inject-version-guard` warns and skips hiding when host omp is below `19.4.3` (verified-unreachable on `omp >= 19.4.3` without an older host binary; covered by `plugins/skills-injection/test/skills-logic.test.ts` and source guard).

## How to get to it (user POV)

- Run `/inject-skills` in an interactive omp `19.4.3+` session.
- Pick a skill to exclude or include it (unavailable saved skills appear with ` (not installed)`); pick `Done selecting` or press Escape to stop.
- Config lives at `~/.omp/agent/cnife-skills-injection.json` (`{"excluded": [...]}`).

## Driving it with omp RPC

Preconditions:

- doctor reports `DOCTOR OK` and host `omp --version` is `>= 19.4.3`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`; `CWD=$ARTIFACTS/cwd` exists.
- Fresh `$ARTIFACTS/home` with no existing `cnife-skills-injection.json`.

- **Drive menu, filter, and startup summary in one session.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/skills-injection/extensions/index.ts --cwd "$CWD" --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/inject-skills" --fixture-skill alpha --prompt "before exclude" --command /inject-skills --select alpha --select "Done selecting" --prompt "after exclude"`.
  Exit code `0`, stdout includes `prompt_result: completed` (followed by `artifacts: ...`).
- **Startup notification.** `jq -e 'any(.notifications[]; .notifyType == "info" and (.message | contains("injected (1): alpha"))) and (any(.notifications[]; .notifyType == "warning") | not)' "$ARTIFACTS/inject-skills/summary.json"` exits `0`.
- **Toggle & close.** `jq -e '.ready == true and (.selects | length == 2) and .selects[0].title == "Skills Injection — 1 of 1 injected" and .selects[1].title == "Skills Injection — 0 of 1 injected" and .selects[1].pick == "Done selecting" and .promptResults[1].agentInvoked == false' "$ARTIFACTS/inject-skills/summary.json"` exits `0`.
- **Persist.** `jq -e '.excluded == ["alpha"]' "$ARTIFACTS/home/.omp/agent/cnife-skills-injection.json"` exits `0`.
- **Filter effect (`ctx.hideSkill`).** Check the two model requests in `requests.jsonl`: the first turn's system prompt includes `alpha` and the post-exclude turn's system prompt omits it:
  `jq -s -e 'length >= 2 and (.[0].messages[0].content | tostring | contains("alpha")) and ((.[-1].messages[0].content | tostring | contains("alpha")) | not)' "$ARTIFACTS/inject-skills/requests.jsonl"` exits `0`.
- **Reload persistence & cancel.** Re-run with the same `--cwd "$CWD"` and `--home "$ARTIFACTS/home"`, `--artifacts "$ARTIFACTS/inject-skills-cancel"`, `--command /inject-skills` (no `--select`, so the dialog cancels):
  - `summary.json` has `notifications` containing `forbidden (1): alpha`, `selects[0].title == "Skills Injection — 0 of 1 injected"`, and `selects[0].pick == null`.
  - `cnife-skills-injection.json` still equals `{"excluded":["alpha"]}`.
- **Proof.** Keep `frames.jsonl`, `requests.jsonl`, `summary.json`, and the config JSON under `$ARTIFACTS`.

## Gotchas

- `drive-rpc.ts` prints `artifacts: <path>` as its final stdout line; assert `summary.json` instead of matching the last stdout line.
- Every menu pick writes the config immediately and calls `ctx.hideSkill` / `ctx.unhideSkill`; there is no save confirmation. Cancelling writes nothing.
- `Done selecting` is appended to the `select` options array outside `markableCount`; the handler treats it as a close action because `labels.indexOf(picked) < 0`.
- The menu lists skills discovered for the cwd; without an isolated cwd (and `--fixture-skill`), menu counts depend on the machine.
- `drive-rpc.ts` uses `--mode rpc-ui` (`ctx.hasUI === true`), so `session_start` emits `notify` frames into `frames.jsonl` and `summary.json`; headless `--mode rpc --no-ui` does not emit UI notifications.
- On omp `< 19.4.3`, `supportsHideApi(ctx)` returns false: `session_start` and `/inject-skills` emit a warning notification and skip hiding without opening the menu.
- The config path follows `PI_CODING_AGENT_DIR` / `HOME`; with `--home "$ARTIFACTS/home"` it lands inside `$ARTIFACTS`, not the user's config.
