# FFF search tools (`ffgrep` & `fffind`)

`plugins/fff` registers two in-process FFF-backed tools (`ffgrep` and `fffind`) alongside omp's native `grep` and `glob`, plus `/fff-health` and `/fff-rescan` commands. Built-in `grep` and `glob` remain untouched; unsupported inputs (internal URLs, non-git workspaces, `$HOME`, etc.) return explicit guidance to use the built-in tools without creating an index.

## Sub-features

- `fff-coexist` registers `ffgrep` and `fffind` without overriding native `grep` or `glob`.
- `fff-grep` runs `ffgrep` via real omp tool dispatch and returns git-aware grouped matches.
- `fff-find` runs `fffind` via real omp tool dispatch for glob and fuzzy file lookup.
- `fff-unsupported` rejects unsupported inputs (e.g. `help://` or `ssh://` URLs) with guidance pointing to built-in `grep`/`glob`.
- `fff-health` reports config paths, live index status, scan progress, git status, and frecency/history DB sizes via `/fff-health`.
- `fff-rescan` triggers index rescan via `/fff-rescan` (`fff: rescan started`).
- `fff-disable` honors `OMP_FFF_DISABLE=1` and reports disabled status in `/fff-health`.
- `fff-e2e` runs the plugin's real `@ff-labs/fff-node` E2E test suite without skipping.

## How to get to it (user POV)

- Install `fff@omp-extensions` and start omp in a git repository.
- Ask the model to search with `ffgrep` or locate files with `fffind`; native `grep` and `glob` remain available.
- Run `/fff-health` to inspect index and database status, or `/fff-rescan` to rebuild the index.
- Configure via `~/.omp/agent/fff/config.json` or `OMP_FFF_*` environment variables (`OMP_FFF_DISABLE=1`, `OMP_FFF_DATA_DIR`, etc.).

## Driving it with omp RPC

Preconditions:

- `bun install` finished and doctor reports `DOCTOR OK`.
- `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.
- Create an isolated fixture git repo:
  `REPO="$ARTIFACTS/fff-repo"; mkdir -p "$REPO/src"; printf 'export const targetToken = "beta_signal";\n' > "$REPO/src/alpha.ts"; printf '# Guide\n' > "$REPO/README.md"; git -C "$REPO" init -q`.

- **Drive `ffgrep`, `fffind`, unsupported guidance, `/fff-health`, and `/fff-rescan` in one real omp session.** (`--tool-call` entries form a FIFO queue consumed by each `--prompt` model turn in order.) Run
  `bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/fff/extensions/index.ts --cwd "$REPO" --home "$ARTIFACTS/home-fff" --artifacts "$ARTIFACTS/fff-tools" --prompt "search beta_signal" --tool-call '{"name":"ffgrep","arguments":{"pattern":"beta_signal"}}' --prompt "find ts files" --tool-call '{"name":"fffind","arguments":{"pattern":"**/*.ts"}}' --prompt "try internal url" --tool-call '{"name":"ffgrep","arguments":{"pattern":"beta","path":"help://read/urls"}}' --command /fff-health --command /fff-rescan`.
  Exit code `0`.
- **Assert tool results and health/rescan notifications.** Run
  `jq -e '.ready == true and (.toolResults | length == 3) and (.toolResults[0].content | contains("beta_signal")) and (.toolResults[1].content | contains("alpha.ts")) and (.toolResults[2].content | contains("built-in grep")) and (.notifications | length == 2) and (.notifications[0].message | contains("fff: enabled") and contains("repository=true")) and (.notifications[1].message == "fff: rescan started")' "$ARTIFACTS/fff-tools/summary.json"`.
  Exit code `0`.
- **Assert native `grep` / `glob` coexistence.** Run
  `jq -s -e '.[0].tools | map(.function.name) | (index("ffgrep") != null and index("fffind") != null and index("grep") != null and index("glob") != null)' "$ARTIFACTS/fff-tools/requests.jsonl"`.
  Exit code `0`.
- **Assert `OMP_FFF_DISABLE=1`.** Run
  `OMP_FFF_DISABLE=1 bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry plugins/fff/extensions/index.ts --cwd "$REPO" --home "$ARTIFACTS/home-fff-disabled" --artifacts "$ARTIFACTS/fff-disabled" --command /fff-health`
  and verify `jq -e '.notifications[0].message | contains("fff: disabled")' "$ARTIFACTS/fff-disabled/summary.json"` exits `0`.
- **Real `@ff-labs/fff-node` E2E suite.** Run `bun test plugins/fff/test/e2e.test.ts 2>&1 | tee "$ARTIFACTS/fff-e2e.log"`. Exit code `0` with `0 fail` and no skipped tests.
- **Proof.** Keep `fff-tools/{frames.jsonl,requests.jsonl,summary.json}`, `fff-disabled/summary.json`, and `fff-e2e.log`.

## Gotchas

- `plugins/fff` deliberately keeps native `grep` and `glob` intact; `ffgrep` and `fffind` are additive tools, not overrides.
- `followSymlinks` / `OMP_FFF_FOLLOW_SYMLINKS` was removed in `0.2.4`; unknown config keys are ignored.
- Running `ffgrep` or `fffind` when `cwd` is `$HOME` or a non-git directory refuses to build an index and points to built-in tools; always run tool recipes inside a git repository.
- Before the first `ffgrep` / `fffind` call in a session, `/fff-health` reports `index: (not built yet; run ffgrep or fffind)` and `health: no live index` (index creation is lazy).
- If `@ff-labs/fff-node`'s native binary is missing on the host, `plugins/fff/test/e2e.test.ts` skips its tests (`binaryExists() === false`); inspect the log to confirm `0 skip`.
