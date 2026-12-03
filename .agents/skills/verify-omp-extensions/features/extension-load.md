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

- **Sweep every entry.** Run `bun run smoke 2>&1 | tee "$ARTIFACTS/smoke.log"`. Exit code `0`, one `通过 plugins/<name> <entry>（Nms）` per extension entry, `跳过 plugins/howto-skills（仅技能插件，无扩展入口）` for skill-only plugins, and the last line reads `冒烟通过（6 个入口）。`.
- **Load one entry headless.** Run `timeout 10 omp --no-extensions -e plugins/skills-injection/extensions/index.ts --mode rpc --no-ui </dev/null > "$ARTIFACTS/load.jsonl" 2> "$ARTIFACTS/load.err"`. `load.jsonl` contains a `{"type":"ready"...}` line; `load.err` contains no `Failed to load extension`.
- **Assert command registration.** Run `grep -q '"name":"inject-skills"' "$ARTIFACTS/load.jsonl"`. Exit code `0` means the command was published.
- **Proof.** Keep `smoke.log`, `load.jsonl`, and `load.err` under `$ARTIFACTS`.

## Gotchas

- omp exits `0` even when an extension fails to import; never accept the exit code alone. Assert stderr has no `Failed to load extension` and the expected command name is present.
- `bun run smoke` must use the omp the user installed. It strips `node_modules/.bin`, because a devDependency omp would validate the wrong version.
- `ready` is written before extension startup finishes; wait for `available_commands_update` or for the process to exit after stdin closes.
- A plugin with only skills has no extension entry and is skipped; that is not a failure.
