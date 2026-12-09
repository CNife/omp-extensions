import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import {
	GLOB_META,
	hasBraceAlternation,
	hasHiddenSegment,
	INTERNAL_URL,
	isStandaloneTarget,
	LINE_SELECTOR,
	looksLikeMultipleGlobs,
	pathEntries,
} from "./params.ts";

export type FallbackReason =
	| "disabled"
	| "fs-root"
	| "home-dir"
	| "internal-url"
	| "exec-tier-url"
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

const EXEC_URL = /^ssh:\/\//i;

export interface FallbackContext {
	cwd: string;
	homeDir: string;
	enabled: boolean;
}

export interface GrepFallbackParams {
	pattern: string;
	path?: string | readonly string[];
	gitignore?: boolean;
}

export interface GlobFallbackParams {
	pattern?: string;
	path?: string | readonly string[];
	gitignore?: boolean;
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

function commonReason(entries: readonly string[], ctx: FallbackContext): FallbackReason | undefined {
	for (const entry of entries) {
		if (EXEC_URL.test(entry)) return "exec-tier-url";
	}
	if (!ctx.enabled) return "disabled";
	if (dirname(ctx.cwd) === ctx.cwd) return "fs-root";
	if (ctx.cwd === ctx.homeDir) return "home-dir";
	if (entries.length > 1) return "multi-path";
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

export function grepFallbackReason(params: GrepFallbackParams, ctx: FallbackContext): FallbackReason | undefined {
	const entries = pathEntries(params.path);
	const effective = entries.length > 0 ? entries : ["."];
	const reason = commonReason(effective, ctx);
	if (reason !== undefined) return reason;
	if (!isGitRepoWorkspace(ctx.cwd)) return "hidden-not-indexed";
	if (params.gitignore === false) return "gitignore-off";
	if (params.pattern.includes("\n") || params.pattern.includes("\\n")) return "multiline";
	return undefined;
}

export function globFallbackReason(params: GlobFallbackParams, ctx: FallbackContext): FallbackReason | undefined {
	const entries = pathEntries(params.path);
	const pattern = params.pattern?.trim();
	if (pattern !== undefined && pattern.length > 0 && EXEC_URL.test(pattern)) return "exec-tier-url";
	const effective = entries.length > 0 ? entries : pattern !== undefined && pattern.length > 0 ? [] : ["."];
	const reason = commonReason(effective, ctx);
	if (reason !== undefined) return reason;
	if (params.gitignore === false) return "gitignore-off";
	if (entries.some(looksLikeMultipleGlobs)) return "multi-path";
	if (pattern !== undefined && pattern.length > 0) {
		if (INTERNAL_URL.test(pattern)) return "internal-url";
		if (isStandaloneTarget(pattern) && (pattern.startsWith("~") || !isWithinWorkspace(pattern, ctx.cwd))) return "outside-workspace";
		if (pattern.startsWith("!")) return "exclude-entry";
		if (hasHiddenSegment(pattern)) return "hidden-path";
		if (hasBraceAlternation(pattern)) return "brace-alternation";
	}
	if (entries.some(hasBraceAlternation)) return "brace-alternation";
	return undefined;
}

export function pathExists(entry: string, cwd: string): boolean {
	try {
		return statSync(isAbsolute(entry) ? entry : resolve(cwd, entry)) !== undefined;
	} catch {
		return false;
	}
}
