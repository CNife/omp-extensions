# Marketplace contract

The marketplace contract is what makes install and upgrade work: every plugin is registered, both manifests carry the same version, and every skill has valid frontmatter and resolvable `skill://` links.

## Sub-features

- `marketplace-register` requires every `plugins/<name>` with a `package.json` to be listed.
- `marketplace-version` requires `package.json` and `marketplace.json` versions to match.
- `marketplace-skill` validates `SKILL.md` frontmatter name and description.
- `marketplace-links` validates `skill://<self>/...` references.
- `marketplace-bump` requires a payload change to increase both versions.
- `marketplace-gates` runs tests and typecheck with the full check.

## How to get to it (user POV)

- A user runs `/marketplace install <name>@omp-extensions` and later `omp plugin upgrade`.
- A stale or mismatched manifest makes install miss the plugin or upgrade miss the update.

## Driving it with bun check

Preconditions:

- `bun install` finished and doctor reports `DOCTOR OK`.
- Run from the repo root; `ARTIFACTS=/tmp/verify-omp-extensions/$RUN_ID`.

- **Mechanical checks.** Run `bun scripts/check.ts 2>&1 | tee "$ARTIFACTS/check.log"`. The last line is `机械检查通过。` and the exit code is `0`.
- **Staged bump rule.** Run `bun scripts/check.ts --staged`. It compares staged payload changes against `HEAD` and fails when a plugin's payload changed without a strictly increased version.
- **Full gate.** Run `bun run check`. It adds `bun test` and `tsc --noEmit`; exit code `0`.
- **Version equality (read-back).** Run `jq -r '.plugins[] | "\(.name) \(.version)"' .omp-plugin/marketplace.json` and compare each line with `jq -r '.version' plugins/<name>/package.json`.
- **Proof.** Keep `check.log` and the printed version pairs.

## Gotchas

- `bun scripts/check.ts` alone does not prove a payload change bumped the version; that is the `--staged`/base comparison, and CI additionally compares the PR base.
- Version equality passes when both stay unchanged; bump both on any payload change.
- A new plugin directory without a `marketplace.json` entry fails as unregistered.
- The comment budget is part of the check; new comments in `plugins/*/extensions|test` or `scripts/` fail unless the budget is deliberately raised.
- Never use `omp plugin link` or `omp plugin install <local path>` to "fix" a manifest; it replaces the installed copy with a link and hides packaging issues.
