#!/usr/bin/env bash
set -uo pipefail

usage() {
	printf 'usage: bash .agents/skills/verify-omp-extensions/helpers/drive-tui.sh --entry <file> --expect <regex> ' >&2
	printf '[--cwd <dir>] [--home <dir>] [--artifacts <dir>] [--command </slash>] ' >&2
	printf '[--fixture-skill <name>] [--expect-ready <regex>] [--timeout <seconds>]\n' >&2
	exit 2
}

entry=""
cwd="$PWD"
home=""
artifacts=""
command=""
fixture_skill=""
expect_ready="π >"
expect=""
timeout=60

while [ $# -gt 0 ]; do
	case "$1" in
	--entry) entry="${2:-}"; shift 2 ;;
	--cwd) cwd="${2:-}"; shift 2 ;;
	--home) home="${2:-}"; shift 2 ;;
	--artifacts) artifacts="${2:-}"; shift 2 ;;
	--command) command="${2:-}"; shift 2 ;;
	--fixture-skill) fixture_skill="${2:-}"; shift 2 ;;
	--expect-ready) expect_ready="${2:-}"; shift 2 ;;
	--expect) expect="${2:-}"; shift 2 ;;
	--timeout) timeout="${2:-}"; shift 2 ;;
	*) usage ;;
	esac
done

[ -n "$entry" ] && [ -f "$entry" ] || usage
[ -n "$expect" ] || usage
[ -n "$cwd" ] && [ -d "$cwd" ] || usage

if [ -z "$artifacts" ]; then
	artifacts="/tmp/verify-omp-extensions/$(date +%Y%m%dT%H%M%S)"
fi
mkdir -p "$artifacts"
if [ -z "$home" ]; then
	home="$artifacts/home"
fi
mkdir -p "$home/.omp/agent/config.d"
[ -f "$home/.omp/agent/config.yml" ] || printf 'setupVersion: 3\n' >"$home/.omp/agent/config.yml"
[ -f "$home/.omp/agent/config.d/machine.yml" ] || printf '{}\n' >"$home/.omp/agent/config.d/machine.yml"

if [ -n "$fixture_skill" ]; then
	mkdir -p "$cwd/.agents/skills/$fixture_skill"
	printf -- '---\nname: %s\ndescription: Fixture skill for verification.\n---\n\n# %s\n' "$fixture_skill" "$fixture_skill" >"$cwd/.agents/skills/$fixture_skill/SKILL.md"
fi

entry_abs="$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")"
socket="verify-$$-$RANDOM"
session="verify"

cleanup() {
	tmux -L "$socket" kill-server >/dev/null 2>&1 || true
	rm -f "${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)/$socket" 2>/dev/null || true
}
trap cleanup EXIT

launch="cd $(printf '%q' "$cwd") && env HOME=$(printf '%q' "$home") PI_CODING_AGENT_DIR=$(printf '%q' "$home/.omp/agent") omp --no-session --no-extensions -e $(printf '%q' "$entry_abs")"
tmux -L "$socket" -f /dev/null new-session -d -s "$session" -x 120 -y 40 "$launch" || {
	printf 'tmux failed to start the session\n' >&2
	exit 1
}

wait_for() {
	local regex="$1"
	local label="$2"
	local pane=""
	local i
	for ((i = 0; i < timeout * 2; i++)); do
		sleep 0.5
		pane="$(tmux -L "$socket" capture-pane -t "$session" -p 2>/dev/null || true)"
		if printf '%s\n' "$pane" | grep -Eq -- "$regex"; then
			printf '%s\n' "$pane" >"$artifacts/$label.txt"
			printf 'MATCH %s: %s\n' "$label" "$regex"
			return 0
		fi
	done
	pane="$(tmux -L "$socket" capture-pane -t "$session" -p 2>/dev/null || true)"
	printf '%s\n' "$pane" >"$artifacts/tui.fail.txt"
	printf 'TIMEOUT waiting for %s in %s\n' "$regex" "$label" >&2
	printf '%s\n' "$pane" | tail -20 >&2
	return 1
}

wait_for "$expect_ready" ready || exit 1

if [ -n "$command" ]; then
	tmux -L "$socket" send-keys -t "$session" -l "$command"
	tmux -L "$socket" send-keys -t "$session" Enter
	wait_for "$expect" after || exit 1
else
	wait_for "$expect" after || exit 1
fi

printf 'artifacts: %s\n' "$artifacts"
exit 0
