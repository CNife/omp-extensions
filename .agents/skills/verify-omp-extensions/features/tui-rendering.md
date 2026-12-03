# TUI rendering

TUI rendering lets a user see extension output in the real terminal: startup notifications, select dialogs, widgets, and key handling. RPC verifies protocol behavior; this feature verifies the rendered surface.

## Sub-features

- `tui-startup` renders the skills injection summary at session start.
- `tui-command-open` renders the `/inject-skills` select dialog after Enter.
- `tui-command-cancel` closes the dialog with Escape without writing config.
- `tui-render-menu` shows the checkbox marker and the `Done selecting` action.

## How to get to it (user POV)

- Start `omp` in a terminal with the plugin enabled.
- Read the startup notification, run `/inject-skills`, and navigate the dialog with arrows and Enter; Escape cancels.

## Driving it with tmux

Preconditions:

- doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`; `CWD=$ARTIFACTS/cwd` exists.
- No `alpha` entry in `$ARTIFACTS/home/.omp/agent/cnife-skills-injection.json`.

- **Startup notification.** Run
  `bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry plugins/skills-injection/extensions/index.ts --cwd "$CWD" --home "$ARTIFACTS/home" --artifacts "$ARTIFACTS/tui-startup" --fixture-skill alpha --expect "injected \(1\): alpha"`.
  Exit code `0`; `ready.txt` shows the composer `π >` and the summary block `Skills injection` / `injected (1): alpha`.
- **Command dialog.** Run the same helper with
  `--command /inject-skills --expect "Skills Injection — 1 of 1 injected"`.
  Exit code `0`; `after.txt` shows the dialog title, `▣ alpha`, `Done selecting`, and the footer `↑/↓ navigate  ⏎ select  ⎋ cancel`.
- **Cancel (manual entry point).** The helper stops after a match, so drive this one by hand on its own socket: start tmux with the same launch line and `-L verify-cancel -s v`, wait for `π >`, send `/inject-skills` + Enter, confirm the title, send `Escape`, confirm the title is gone, and assert `$ARTIFACTS/home/.omp/agent/cnife-skills-injection.json` does not exist. Finish with `tmux -L verify-cancel kill-server`.
- **Proof.** Keep `ready.txt` and `after.txt`.

## Gotchas

- A fresh isolated HOME opens the setup wizard on first boot; the helper seeds `setupVersion: 3` in the isolated `config.yml` to reach the composer.
- TUI assertions are screen text, not protocol frames; long lines wrap and the viewport scrolls. Set the tmux size (`120x40` in the helper) and assert distinctive substrings, not full-screen layouts.
- The helper uses its own tmux socket (`verify-$$`) and kills only that server on exit. Never kill a user's tmux server or an `omp` process by name.
- The dialog needs an interactive UI; `--mode rpc --no-ui` never renders it.
- Escape cancels the select dialog; toggling and saving is covered by the RPC feature so this feature can stay read-only.
