# Consultants

Consultants lets a user choose which models form the advisory panel; the membership persists and is used by `/ask-consultants`.

## Sub-features

- `consultants-open` opens the model checkbox menu from `/consultants`.
- `consultants-toggle` adds or removes one model and saves immediately.
- `consultants-unavailable` lists configured members that are not currently authenticated as `(not available)`.
- `consultants-empty` warns when no provider is registered (not driven here).
- `consultants-ask` dispatches the panel review turn (not driven here; costs provider tokens).

## How to get to it (user POV)

- Run `/consultants` in an interactive omp session.
- Pick model selectors to include or exclude; pick `Done selecting` to stop.
- Config lives at `~/.omp/agent/cnife-ask-consultants.json`.

## Driving it with omp RPC

Preconditions:

- doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.
- The helper's fake provider is the only registered model, so the menu is deterministic.

- **Open the menu.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/ask-consultants/extensions/index.ts --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/consultants" --command /consultants --select fake/fake-model --select "Done selecting"`.
  Exit code `0`, `prompt_result: completed`.
- **Select a model.** The first `select` frame offers `fake/fake-model`; its title is `Consultants Panel — 3 of 4 selected` because the three defaults are marked `(not available)` but count as selected.
- **Persist.** After the pick and `Done selecting`, `jq -e '.members | index("fake/fake-model")' "$ARTIFACTS/home/.omp/agent/cnife-ask-consultants.json"` exits `0`.
- **Proof.** Keep `frames.jsonl`, `summary.json`, and the config JSON.

## Gotchas

- `/ask-consultants` starts a real agent turn and spends provider tokens; it is not part of this recipe.
- The menu requires at least one registered model; an isolated HOME without a provider only shows the warning.
- `DEFAULT_MEMBERS` are often unauthenticated; they still count as selected, so the title count includes them.
- Every pick saves immediately; there is no confirmation step.
