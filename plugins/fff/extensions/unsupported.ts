import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import {
	GLOB_META,
	hasBraceAlternation,
	hasHiddenSegment,
	INTERNAL_URL,
	LINE_SELECTOR,
	looksLikeMultipleGlobs,
	pathEntries,
	pathTargets,
	type GlobParams,
	type GrepParams,
} from "./params.ts";

export type UnsupportedReason =
	| "disabled"
	| "fs-root"
	| "home-dir"
	| "internal-url"
	| "line-selector"
	| "multi-path"
	| "exclude-entry"
	| "gitignore-off"
	| "multiline"
	| "outside-workspace"
	| "missing-path"
	| "hidden-path"
	| "hidden-not-indexed"
	| "brace-alternation";

const REASON_TEXT: Record<UnsupportedReason, string> = {
	disabled: "a disabled fff plugin",
	"fs-root": "the filesystem root",
	"home-dir": "the home directory",
	"internal-url": "internal URLs (including ssh://)",
	"line-selector": ":N-M and :raw line selectors",
	"multi-path": "`;`-separated multiple targets",
	"exclude-entry": "`!` exclude entries",
	"gitignore-off": "`gitignore: false`",
	multiline: "multiline patterns",
	"outside-workspace": "paths outside the workspace",
	"missing-path": "missing paths",
	"hidden-path": "dotfile paths",
	"hidden-not-indexed": "dotfiles in a non-git workspace",
	"brace-alternation": "`{a,b}` brace alternation",
};

export interface UnsupportedContext {
	cwd: string;
	homeDir: string;
	enabled: boolean;
}

function isWithinWorkspace(entry: string, cwd: string): boolean {
	if (INTERNAL_URL.test(entry)) return false;
	const absolute = isAbsolute(entry) ? resolve(entry) : resolve(cwd, entry);
	return absolute === cwd || absolute.startsWith(`${cwd}${sep}`);
}

function baseOf(entry: string): string {
	const segments = entry.replace(/\\/g, "/").split("/");
	const base: string[] = [];
	for (const segment of segments) {
		if (GLOB_META.test(segment)) break;
		base.push(segment);
	}
	const joined = base.join("/");
	return joined.length === 0 ? "." : joined;
}

export function isGitRepoWorkspace(cwd: string): boolean {
	let dir = resolve(cwd);
	while (true) {
		if (existsSync(resolve(dir, ".git"))) return true;
		const parent = dirname(dir);
		if (parent === dir) return false;
		dir = parent;
	}
}

function commonReason(
	entries: readonly string[],
	rawTargets: readonly string[],
	ctx: UnsupportedContext,
): UnsupportedReason | undefined {
	if (!ctx.enabled) return "disabled";
	if (dirname(ctx.cwd) === ctx.cwd) return "fs-root";
	if (ctx.cwd === ctx.homeDir) return "home-dir";
	if (rawTargets.some((target) => target.includes(";")) || entries.length > 1) return "multi-path";
	for (const entry of entries) {
		if (INTERNAL_URL.test(entry)) return "internal-url";
		if (entry.startsWith("!")) return "exclude-entry";
		if (LINE_SELECTOR.test(entry)) return "line-selector";
	}
	for (const entry of entries) {
		if (hasHiddenSegment(entry)) return "hidden-path";
		if (!isWithinWorkspace(entry, ctx.cwd)) return "outside-workspace";
	}
	for (const entry of entries) {
		if (GLOB_META.test(entry)) continue;
		const absolute = isAbsolute(entry) ? entry : resolve(ctx.cwd, entry);
		if (!existsSync(absolute)) return "missing-path";
	}
	if (entries.some((entry) => GLOB_META.test(entry) && !existsSync(resolve(ctx.cwd, baseOf(entry))))) {
		return "missing-path";
	}
	return undefined;
}

function excludeEntries(value: string | readonly string[] | undefined): string[] {
	if (value === undefined) return [];
	const list: readonly string[] = Array.isArray(value) ? value : [value];
	return list.flatMap((item) => item.split(/[,\s]+/).filter((part) => part.length > 0));
}

export function grepUnsupportedReason(
	params: Pick<GrepParams, "pattern" | "path" | "gitignore" | "exclude">,
	ctx: UnsupportedContext,
): UnsupportedReason | undefined {
	const entries = pathEntries(params.path);
	const effective = entries.length > 0 ? entries : ["."];
	const reason = commonReason(effective, pathTargets(params.path), ctx);
	if (reason !== undefined) return reason;
	if (excludeEntries(params.exclude).some((entry) => entry.startsWith("!"))) return "exclude-entry";
	if (!isGitRepoWorkspace(ctx.cwd)) return "hidden-not-indexed";
	if (params.gitignore === false) return "gitignore-off";
	if (params.pattern.includes("\n") || params.pattern.includes("\\n")) return "multiline";
	return undefined;
}

export function globUnsupportedReason(
	params: Pick<GlobParams, "pattern" | "path" | "gitignore">,
	ctx: UnsupportedContext,
): UnsupportedReason | undefined {
	const entries = pathEntries(params.path);
	const pattern = params.pattern?.trim();
	const effective = entries.length > 0 ? entries : pattern !== undefined && pattern.length > 0 ? [] : ["."];
	const reason = commonReason(effective, pathTargets(params.path), ctx);
	if (reason !== undefined) return reason;
	if (params.gitignore === false) return "gitignore-off";
	if (entries.some(looksLikeMultipleGlobs)) return "multi-path";
	if (pattern !== undefined && pattern.length > 0) {
		if (INTERNAL_URL.test(pattern)) return "internal-url";
		if (LINE_SELECTOR.test(pattern)) return "line-selector";
		if (pattern.includes(";")) return "multi-path";
		if (pattern.startsWith("~")) return "outside-workspace";
		const base = entries[0];
		const combined =
			base !== undefined && base.length > 0 && base !== "." && !isAbsolute(pattern)
				? `${base.replace(/\/+$/, "")}/${pattern}`
				: pattern;
		if (!isWithinWorkspace(combined, ctx.cwd)) return "outside-workspace";
		if (pattern.startsWith("!")) return "exclude-entry";
		if (hasHiddenSegment(pattern)) return "hidden-path";
		if (hasBraceAlternation(pattern)) return "brace-alternation";
	}
	if (entries.some(hasBraceAlternation)) return "brace-alternation";
	return undefined;
}

export function unsupportedMessage(tool: "grep" | "glob", reason: UnsupportedReason): string {
	return `ff${tool === "grep" ? "grep" : "find"} does not handle ${REASON_TEXT[reason]}; use the built-in ${tool} tool instead.`;
}

export function unindexedMessage(tool: "grep" | "glob", target: string): string {
	const noun = tool === "grep" ? "matches" : "files";
	return `No ${noun} found in the FFF index for ${target}; it may not be indexed (for example gitignored), so use the built-in ${tool} tool instead.`;
}

export function indexFailureMessage(tool: "grep" | "glob", error: string): string {
	return `fff index unavailable: ${error}; use the built-in ${tool} tool instead.`;
}

