#!/usr/bin/env bash
set -uo pipefail

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$root" ]; then
	root="$(cd "$(dirname "$0")/../../../.." && pwd)"
fi
fail=0

if command -v bun >/dev/null 2>&1; then
	printf 'bun %s\n' "$(bun --version)"
else
	printf 'FAIL bun not on PATH\n'
	fail=1
fi

omp_bin="$(command -v omp 2>/dev/null || true)"
if [ -z "$omp_bin" ]; then
	printf 'FAIL omp not on PATH\n'
	fail=1
else
	case "$omp_bin" in
	*/node_modules/.bin/*)
		printf 'FAIL omp resolves to the devDependency shim: %s\n' "$omp_bin"
		fail=1
		;;
	*)
		printf 'omp %s at %s\n' "$(omp --version 2>/dev/null)" "$omp_bin"
		;;
	esac
fi

if [ -d "$root/node_modules" ]; then
	printf 'node_modules present\n'
else
	printf 'FAIL node_modules missing: run bun install\n'
	fail=1
fi

for file in .omp-plugin/marketplace.json scripts/smoke.ts scripts/check.ts; do
	if [ -f "$root/$file" ]; then
		printf '%s present\n' "$file"
	else
		printf 'FAIL %s missing\n' "$file"
		fail=1
	fi
done

if [ -f "$root/.omp-plugin/marketplace.json" ]; then
	count="$(bun -e 'const m = await Bun.file(process.argv[1]).json(); console.log(m.plugins?.length ?? 0)' "$root/.omp-plugin/marketplace.json" 2>/dev/null || printf 0)"
	if [ "${count:-0}" -gt 0 ]; then
		printf 'marketplace plugins: %s\n' "$count"
	else
		printf 'FAIL marketplace.json lists no plugins\n'
		fail=1
	fi
fi

if [ "$fail" -ne 0 ]; then
	printf 'DOCTOR FAILED\n'
	exit 1
fi
printf 'DOCTOR OK root=%s\n' "$root"
