# Plannotator CLI

`plugins/plannotator-cli` integrates the `plannotator` CLI into omp with three slash commands: `/pnr` (code review), `/pna` (file/folder/URL annotation), and `/pnl` (annotate a recent assistant message, with a `ctx.ui.select` picker when multiple assistant messages exist).

## Sub-features

- `pn-pna-usage` rejects empty `/pna` arguments with a usage error notification.
- `pn-pnl-empty` rejects `/pnl` on an empty session with `No assistant message found in session.`.
- `pn-pnl-picker` opens `ctx.ui.select` (`Select an assistant message to annotate (#1 = latest)`) when the session has >= 2 assistant messages; cancelling triggers no CLI launch.
- `pn-stub-flow` launches `plannotator` via `/pna` and `/pnl`, passing arguments, `PLANNOTATOR_AI=disabled`, and stdin content, and parses the JSON stdout decision when backed by the fixture stub binary.
- `pn-pnl-select-guard` guards `ctx.ui.select` with `typeof ctx.ui.select !== "function"` (enforced statically by `scripts/check.ts` `checkHostApiGuards`; runtime missing-API branch is verified-unreachable on `omp >= 19.2`).
- `pn-headless-guard` rejects `/pnl` when `ctx.hasUI === false` (covered by `plugins/plannotator-cli/test/commands.test.ts`).

## How to get to it (user POV)

- Install `plannotator-cli@omp-extensions` and ensure `plannotator` is on `PATH`.
- Run `/pnr [url]`, `/pna <file.md | folder/ | https://...>`, or `/pnl` in an interactive omp session.
- Submitting feedback in Plannotator delivers it back to the session as a user message.

## Driving it with omp RPC

Preconditions:

- `bun install` finished and doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.
- Prepare the fixture stub binary so tests do not open a browser:
  `STUB_BIN="$ARTIFACTS/stub-bin"; mkdir -p "$STUB_BIN"; cp plugins/plannotator-cli/test/fixtures/plannotator "$STUB_BIN/plannotator"; chmod +x "$STUB_BIN/plannotator"; printf '# Demo\n' > "$ARTIFACTS/demo.md"`.

- **`/pna` missing argument guard.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/plannotator-cli/extensions/index.ts --home "$ARTIFACTS/home-pn" --artifacts "$ARTIFACTS/pn-pna-usage" --command /pna`
  and verify `jq -e '.notifications[0].notifyType == "error" and (.notifications[0].message | contains("Usage: /pna"))' "$ARTIFACTS/pn-pna-usage/summary.json"` exits `0`.
- **`/pnl` empty session guard.** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/plannotator-cli/extensions/index.ts --home "$ARTIFACTS/home-pn" --artifacts "$ARTIFACTS/pn-pnl-empty" --command /pnl`
  and verify `jq -e '.notifications[0].notifyType == "error" and .notifications[0].message == "No assistant message found in session."' "$ARTIFACTS/pn-pnl-empty/summary.json"` exits `0`.
- **`/pnl` multi-message picker (cancel).** Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/plannotator-cli/extensions/index.ts --home "$ARTIFACTS/home-pn" --artifacts "$ARTIFACTS/pn-pnl-cancel" --prompt "first turn" --prompt "second turn" --command /pnl`
  and verify `jq -e '(.selects | length == 1) and .selects[0].title == "Select an assistant message to annotate (#1 = latest)" and (.selects[0].options | length == 2) and .selects[0].pick == null and (.notifications | length == 0)' "$ARTIFACTS/pn-pnl-cancel/summary.json"` exits `0`.
- **`/pnl` multi-message picker + `/pna` stub CLI flow.** Use the fixture's `PLANNO_STUB_*` variables (`PLANNO_STUB_SLEEP=0`, `PLANNO_STUB_STDOUT='{"approved":true}'`, `PLANNO_STUB_LOG`, and `PLANNO_STUB_STDIN_FILE`):
  - Run
    `PATH="$STUB_BIN:$PATH" PLANNO_STUB_SLEEP=0 PLANNO_STUB_STDOUT='{"approved":true}' PLANNO_STUB_LOG="$ARTIFACTS/pn-pnl-stub.log" PLANNO_STUB_STDIN_FILE="$ARTIFACTS/pn-pnl-stdin.txt" bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/plannotator-cli/extensions/index.ts --home "$ARTIFACTS/home-pn" --artifacts "$ARTIFACTS/pn-pnl-select" --prompt "first turn" --prompt "second turn" --command /pnl --select "#1 · pong"`
    and verify:
    - `jq -e '.selects[0].pick == "#1 · pong" and .notifications[0].message == "Opening annotation UI for last message..." and .notifications[1].message == "Annotation closed (no feedback)."' "$ARTIFACTS/pn-pnl-select/summary.json"` exits `0`;
    - `grep -Fxq 'arg=annotate-last' "$ARTIFACTS/pn-pnl-stub.log"` and `grep -Fxq 'env PLANNOTATOR_AI=disabled' "$ARTIFACTS/pn-pnl-stub.log"` and `grep -Fq 'pong' "$ARTIFACTS/pn-pnl-stdin.txt"` exit `0`.
  - Run
    `PATH="$STUB_BIN:$PATH" PLANNO_STUB_SLEEP=0 PLANNO_STUB_STDOUT='{"approved":true}' PLANNO_STUB_LOG="$ARTIFACTS/pn-pna-stub.log" bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/plannotator-cli/extensions/index.ts --home "$ARTIFACTS/home-pn" --artifacts "$ARTIFACTS/pn-pna-stub" --command "/pna $ARTIFACTS/demo.md"`
    and verify:
    - `jq -e '(.notifications[0].message | contains("demo.md")) and .notifications[1].message == "Annotation closed (no feedback)."' "$ARTIFACTS/pn-pna-stub/summary.json"` exits `0`;
    - `grep -Fxq 'arg=annotate' "$ARTIFACTS/pn-pna-stub.log"` and `grep -Fxq 'arg=--json' "$ARTIFACTS/pn-pna-stub.log"` exit `0`.
- **Command contract & headless suite.** Run `bun test plugins/plannotator-cli/test/commands.test.ts 2>&1 | tee "$ARTIFACTS/pn-commands.log"`. Exit code `0`, `0 fail`.
- **Proof.** Keep `pn-pna-usage/summary.json`, `pn-pnl-empty/summary.json`, `pn-pnl-cancel/summary.json`, `pn-pnl-select/summary.json`, `pn-pna-stub/summary.json`, `pn-pnl-stub.log`, `pn-pnl-stdin.txt`, `pn-pna-stub.log`, and `pn-commands.log`.

## Gotchas

- Real interactive browser review requires the user's `plannotator` binary and browser session; RPC verification uses `plugins/plannotator-cli/test/fixtures/plannotator` whose env prefix is `PLANNO_STUB_*` (`PLANNO_STUB_STDOUT`, `PLANNO_STUB_SLEEP`, `PLANNO_STUB_LOG`, `PLANNO_STUB_STDIN_FILE`).
- Always pass `PLANNO_STUB_SLEEP=0` when asserting the async completion notification in `drive-rpc.ts`: `/pna` and `/pnl` spawn `plannotator` asynchronously (`void runPlannotator(...)`), and the fixture's default 100ms sleep can otherwise race with `drive-rpc.ts`'s 250ms post-result grace window under load.
- The `ctx.ui.select` absence guard (`plugins/plannotator-cli/extensions/index.ts`: `/pnl requires omp 19.2+`) cannot be triggered directly on `omp >= 19.2` because `ctx.ui.select` is always present (`verified-unreachable` on `omp 19.8.4`); static enforcement is verified by `scripts/check.ts` (`checkHostApiGuards`).
