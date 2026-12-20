# TUI rendering

TUI rendering lets a user see extension output in the real terminal: startup notifications, select dialogs, widgets, and key handling. RPC verifies protocol behavior; this feature verifies the rendered surface.

## Sub-features

- `tui-startup` renders the skills injection summary at session start.
- `tui-command-open` renders the `/inject-skills` select dialog after Enter.
- `tui-command-cancel` closes the dialog with Escape without writing config.
- `tui-render-menu` shows the checkbox marker and the `Done selecting` action.

## How to get to it (user POV)

- Start `omp` (`>= 19.4.3`) in a terminal with the plugin enabled.
- Read the startup notification, run `/inject-skills`, and navigate the dialog with arrows and Enter; Escape cancels.

## Driving it with tmux

Preconditions:

- doctor reports `DOCTOR OK` (including `tmux` present) and host `omp --version` is `>= 19.4.3`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`; `CWD=$ARTIFACTS/cwd` exists.
- Fresh `$ARTIFACTS/home` with no existing `cnife-skills-injection.json`.

- **Startup notification.** Run
  `bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry plugins/skills-injection/extensions/index.ts --cwd "$CWD" --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/tui-startup" --fixture-skill alpha --expect "injected \(1\): alpha"`.
  Exit code `0`; `ready.txt` shows the composer `π >`, and `after.txt` shows the summary block `Skills injection` / `injected (1): alpha`.
- **Command dialog.** Run the helper with its own artifacts directory so it does not overwrite startup evidence:
  `bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry plugins/skills-injection/extensions/index.ts --cwd "$CWD" --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/tui-command" --fixture-skill alpha --command /inject-skills --expect "Skills Injection — 1 of 1 injected"`.
  Exit code `0`; `after.txt` shows the dialog title, `▣ alpha`, `Done selecting`, and the footer `↑/↓ navigate  ⏎ select  ⎋ cancel`.
- **Cancel (manual entry point).** The helper stops after a match, so drive this one by hand on its own socket and clean HOME (`HOME_CANCEL=$ARTIFACTS/home-cancel`, seeded with `setupVersion: 3`): start tmux with the same launch line and `-L verify-cancel-$$ -s v`, wait for `π >`, send `/inject-skills` + Enter, confirm the title and save `open.txt`, send `Escape`, confirm the title is gone and save `closed.txt`, and assert `$HOME_CANCEL/.omp/agent/cnife-skills-injection.json` does not exist. Finish with `tmux -L verify-cancel-$$ kill-server` and remove the socket file.
- **Proof.** Keep `tui-startup/{ready.txt,after.txt}`, `tui-command/{ready.txt,after.txt}`, and `tui-cancel/{open.txt,closed.txt}`.

## Gotchas

- A fresh isolated HOME opens the setup wizard on first boot; the helper seeds `setupVersion: 3` in the isolated `config.yml` to reach the composer.
- `session_start` runs asynchronously after TUI startup: `ready.txt` matches `π >` first and `after.txt` matches `--expect`; always assert the startup notification against `after.txt`.
- On omp `< 19.4.3`, `skills-injection` emits a missing-API warning instead of the summary and does not open the select dialog.
- TUI assertions are screen text, not protocol frames; long lines wrap and the viewport scrolls. Set the tmux size (`120x40` in the helper) and assert distinctive substrings, not full-screen layouts.
- The helper strips `node_modules/.bin` when resolving the `omp` binary path, uses its own tmux socket (`verify-$$-$RANDOM`), and kills only that server on exit. Never kill a user's tmux server or an `omp` process by name.
- The dialog needs an interactive UI; `--mode rpc --no-ui` never renders it.
- Escape cancels the select dialog; toggling and saving is covered by the RPC feature so this feature can stay read-only.
