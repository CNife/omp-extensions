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

for tool in jq tmux; do
	if command -v "$tool" >/dev/null 2>&1; then
		printf '%s present at %s\n' "$tool" "$(command -v "$tool")"
	else
		printf 'FAIL %s not on PATH\n' "$tool"
		fail=1
	fi
done

omp_bin=""
if command -v bun >/dev/null 2>&1; then
	omp_bin="$(bun -e 'import { delimiter, resolve } from "node:path"; const shim = resolve(process.argv[1], "node_modules", ".bin"); const clean = (process.env.PATH ?? "").split(delimiter).filter((d) => d !== "" && resolve(d) !== shim).join(delimiter); console.log(Bun.which("omp", { PATH: clean }) ?? "");' "$root" 2>/dev/null || true)"
else
	clean_path="$(printf '%s' "$PATH" | tr ':' '\n' | sed 's:/*$::' | grep -Fxv "$root/node_modules/.bin" | paste -sd ':' - || true)"
	omp_bin="$(PATH="$clean_path" command -v omp 2>/dev/null || true)"
fi
if [ -z "$omp_bin" ]; then
	printf 'FAIL omp not on PATH (excluding node_modules/.bin)\n'
	fail=1
else
	raw_omp_ver="$("$omp_bin" --version 2>/dev/null || true)"
	printf 'omp %s at %s\n' "$raw_omp_ver" "$omp_bin"
	omp_ver="$(printf '%s' "$raw_omp_ver" | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true)"
	if [ -n "$omp_ver" ] && [ -f "$root/package.json" ]; then
		dev_ver="$(bun -e 'const p = await Bun.file(process.argv[1]).json(); console.log(p.devDependencies?.["@oh-my-pi/pi-coding-agent"] ?? "")' "$root/package.json" 2>/dev/null || true)"
		if [ -n "$dev_ver" ] && [ "$omp_ver" != "$dev_ver" ]; then
			printf 'WARN omp host %s differs from root devDeps %s\n' "$omp_ver" "$dev_ver"
		fi
		if [ "$(printf '%s\n19.4.3\n' "$omp_ver" | sort -V | head -n 1)" != "19.4.3" ]; then
			printf 'WARN omp %s < 19.4.3 (skills-injection hide API requires 19.4.3+)\n' "$omp_ver"
		fi
	fi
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
