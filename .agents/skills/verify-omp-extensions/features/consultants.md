# Consultants

Consultants lets a user choose which models form the advisory panel; the membership persists and is used by `/ask-consultants`.

## Sub-features

- `consultants-open` opens the model checkbox menu from `/consultants`.
- `consultants-toggle` adds or removes one model and saves immediately.
- `consultants-unavailable` lists configured members that are not currently authenticated as `(not available)`.
- `consultants-empty` warns when no provider is registered (not driven here; `drive-rpc.ts` always provisions `fake/fake-model`).
- `consultants-ask` dispatches the panel review turn via `/ask-consultants` (not driven here; costs real provider tokens).

## How to get to it (user POV)

- Run `/consultants` in an interactive omp session.
- Pick model selectors to include or exclude; pick `Done selecting` to stop.
- Config lives at `~/.omp/agent/cnife-ask-consultants.json`.

## Driving it with omp RPC

Preconditions:

- doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.
- Fresh `$ARTIFACTS/home` with no existing `cnife-ask-consultants.json` so `DEFAULT_MEMBERS` (3 models) is loaded and `fake/fake-model` starts unselected.
- The helper's fake provider is the only registered model, so the menu is deterministic.

- **Open the menu and select a model.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/ask-consultants/extensions/index.ts --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/consultants" --command /consultants --select fake/fake-model --select "Done selecting"`.
  Exit code `0`, stdout includes `prompt_result: completed`.
- **Assert menu titles and unavailable markers.** Run
  `jq -e '.ready == true and .promptResult.status == "completed" and .promptResult.agentInvoked == false and (.selects | length == 2) and .selects[0].title == "Consultants Panel — 3 of 4 selected" and (.selects[0].options | any(endswith(" (not available)"))) and .selects[1].title == "Consultants Panel — 4 of 4 selected"' "$ARTIFACTS/consultants/summary.json"`.
  Exit code `0`: the three defaults are marked `(not available)` and count as selected, then selecting `fake/fake-model` updates the reopened menu to `4 of 4 selected`.
- **Persist.** Run
  `jq -e '(.members | length == 4) and (.members | index("fake/fake-model") != null)' "$ARTIFACTS/home/.omp/agent/cnife-ask-consultants.json"`.
  Exit code `0`.
- **Proof.** Keep `frames.jsonl`, `summary.json`, and the config JSON.

## Gotchas

- `/ask-consultants` starts a real agent turn and spends provider tokens; it is not part of this recipe.
- Re-running against an already-populated `$ARTIFACTS/home` starts at `4 of 4 selected` and toggles `fake/fake-model` off instead of on; always use a clean `HOME` for baseline runs.
- The menu requires at least one registered model; an isolated HOME without a provider only shows the warning.
- `DEFAULT_MEMBERS` are often unauthenticated; they still count as selected, so the title count includes them.
- Every pick saves immediately; there is no confirmation step.
