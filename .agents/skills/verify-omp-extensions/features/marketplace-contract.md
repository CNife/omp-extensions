# Marketplace contract

The marketplace contract is what makes install, upgrade, and host-API compatibility work: every plugin is registered, both manifests carry the same version, every skill has valid frontmatter and resolvable `skill://` links, optional host APIs are guarded, and payload changes bump versions.

## Sub-features

- `marketplace-register` requires every `plugins/<name>` with a `package.json` to be listed (and warns on residual directories without `package.json`).
- `marketplace-version` requires `package.json` and `marketplace.json` versions to match.
- `marketplace-skill` validates `SKILL.md` frontmatter name and description.
- `marketplace-links` validates `skill://<self>/...` references.
- `marketplace-host-api` blocks unguarded calls to optional host APIs (`ctx.ui.select` requires a `typeof` guard).
- `marketplace-host-version` compares PATH `omp` (excluding `node_modules/.bin`) against root `devDependencies["@oh-my-pi/pi-coding-agent"]` and emits a non-blocking warning on mismatch.
- `marketplace-comments` enforces the ratchet-down-only comment budget (`scripts/comment-budget.json`).
- `marketplace-bump` requires a payload change to strictly increase both versions (`--staged` or `--base <ref>`).
- `marketplace-gates` runs `bun test`, `tsc --noEmit`, and `scripts/check.ts` together via `bun run check`.

## How to get to it (user POV)

- A user runs `/marketplace install <name>@omp-extensions` and later `omp plugin upgrade`.
- A stale or mismatched manifest makes install miss the plugin or upgrade miss the update.
- Missing host API guards crash older omp hosts at runtime instead of showing a friendly message.

## Driving it with bun check

Preconditions:

- `bun install` finished and doctor reports `DOCTOR OK`.
- Run from the repo root; `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.

- **Mechanical checks.** Run `bun scripts/check.ts 2>&1 | tee "$ARTIFACTS/check.log"`. Exit code `0`, and the last line matches `^机械检查通过(（[0-9]+ 条警告）)?。$` (when PATH `omp` differs from root `devDependencies`, a `警告: PATH 上的 omp 是 ...` line is printed and the summary reports the warning count without failing).
- **Staged & base bump rules.** Run `bun scripts/check.ts --staged 2>&1 | tee "$ARTIFACTS/check-staged.log"` and `bun scripts/check.ts --base origin/main 2>&1 | tee "$ARTIFACTS/check-base.log"`. Each compares payload changes against `HEAD` or the given git ref and fails if a plugin's payload changed without a strictly increased version (`--staged` and `--base` are mutually exclusive).
- **Full gate.** Run `bun run check 2>&1 | tee "$ARTIFACTS/full-check.log"`. Runs `bun test`, `tsc --noEmit`, and `bun scripts/check.ts`; exit code `0`.
- **Version equality (read-back).** Run
  `jq -r '.plugins[] | "\(.name) \(.version)"' .omp-plugin/marketplace.json | while read -r name ver; do pkg_ver=$(jq -r '.version' "plugins/$name/package.json"); printf '%s marketplace=%s package=%s\n' "$name" "$ver" "$pkg_ver"; [ "$ver" = "$pkg_ver" ] || exit 1; done | tee "$ARTIFACTS/versions.log"`.
  Exit code `0`; every plugin's `marketplace.json` and `package.json` versions match.
- **Proof.** Keep `check.log`, `check-staged.log`, `check-base.log`, `full-check.log`, and `versions.log`.

## Gotchas

- `bun scripts/check.ts` exits `0` with `机械检查通过（N 条警告）。` when warnings (such as host `omp` version mismatch with `devDependencies`, or a residual `plugins/<dir>` without `package.json`) are present; do not assert exact `机械检查通过。` without allowing the warning suffix.
- `bun scripts/check.ts` alone does not prove a payload change bumped the version; that requires `--staged` (run by `.githooks/pre-commit`) or `--base <ref>` (run by CI against `origin/<base_ref>`).
- Version equality passes when both stay unchanged; bump both on any payload change.
- A new plugin directory with `package.json` but no `marketplace.json` entry fails as unregistered; a directory without `package.json` prints a warning.
- The comment budget is ratchet-down-only (`scripts/comment-budget.json` is currently `{"budgets": {}}`, i.e., `0` allowed comments per `.ts` file under `plugins/*/extensions|test` and `scripts/`, excluding `node_modules` and `fixtures`); `COMMENT_BUDGET_UPDATE=1` only lowers budgets and never raises them.
- Never use `omp plugin link` or `omp plugin install <local path>` to "fix" a manifest; it replaces the installed copy with a link and hides packaging issues.
