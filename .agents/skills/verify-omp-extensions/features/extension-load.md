# Extension load

Load lets a user install a plugin and have omp import its extension entry, register its slash commands, and run its hooks in a real session.

## Sub-features

- `load-entry` imports one `omp.extensions` entry in omp without a load failure.
- `load-ready` reaches the RPC `ready` frame.
- `load-commands` publishes every `registerCommand` name in `available_commands_update`.
- `load-sweep` checks every plugin entry in one run.
- `load-skip` skips skill-only plugins instead of failing them.

## How to get to it (user POV)

- Install a plugin via `/marketplace add CNife/omp-extensions` + `/marketplace install <name>@omp-extensions`, then start omp.
- Local development uses the same runtime: `omp --no-extensions -e <entry>`.

## Driving it with omp RPC

Preconditions:

- `bun install` finished and doctor reports `DOCTOR OK`.
- Run from the repo root.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID` exists.
- The active `omp` environment has a default model configured (required by `--mode rpc --no-ui` without `--model`).

- **Sweep every entry.** Run `bun run smoke 2>&1 | tee "$ARTIFACTS/smoke.log"`. Exit code `0`, one `通过 plugins/<name> <entry>（Nms）` per extension entry (7 entries: `ask-consultants`, `cache-miss-notices`, `fff`, `loop-reflection`, `nmem`, `plannotator-cli`, `skills-injection`), `跳过 plugins/howto-skills（仅技能插件，无扩展入口）` for the skill-only plugin, and the last line reads `冒烟通过（7 个入口）。`.
- **Load one entry headless.** Run `timeout 10 omp --no-session --no-extensions -e plugins/skills-injection/extensions/index.ts --mode rpc --no-ui </dev/null > "$ARTIFACTS/load.jsonl" 2> "$ARTIFACTS/load.err"`. `load.jsonl` contains a `{"type":"ready"...}` line; `load.err` contains no `Failed to load extension`.
- **Assert command registration.** Run `grep -q '"name":"inject-skills"' "$ARTIFACTS/load.jsonl"`. Exit code `0` means the command was published.
- **Proof.** Keep `smoke.log`, `load.jsonl`, and `load.err` under `$ARTIFACTS`.

## Gotchas

- omp exits `0` even when an extension fails to import; never accept the exit code alone. Assert stderr has no `Failed to load extension` and the expected command name is present.
- `bun run smoke` must use the omp the user installed. It strips `node_modules/.bin`, because a devDependency omp would validate the wrong version.
- `omp --mode rpc --no-ui` exits non-zero with `No default model selected` if pointed at an empty isolated `HOME` without a `models.yml` or `--model`; manual single-entry checks pass `--no-session` on default `HOME` to avoid writing session files (note `scripts/smoke.ts` itself invokes `omp` without `--no-session`), or use `drive-rpc.ts` when an isolated `HOME` is required.
- `ready` is written before extension startup finishes; wait for `available_commands_update` or for the process to exit after stdin closes.
- `scripts/smoke.ts` checks double-quoted `registerCommand("...")` string literals in the entry file, not `registerTool(...)` calls; extension tool registration (`ffgrep`, `fffind`) is verified in `fff.md`.
- A plugin with only skills has no extension entry and is skipped; that is not a failure.
