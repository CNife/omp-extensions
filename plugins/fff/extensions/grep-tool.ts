import { z } from "@oh-my-pi/pi-coding-agent";
import type { AgentToolResult, ExtensionContext, ToolDefinition } from "@oh-my-pi/pi-coding-agent";
import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { GrepCursor, GrepMatch } from "@ff-labs/fff-node";
import { grepFallbackReason } from "./fallback.ts";
import { formatGrepMatches } from "./format.ts";
import { invokeNative, toNativeGrepParams, type GrepParams } from "./native.ts";
import { GLOB_META, pathEntries } from "./params.ts";
import { buildGrepQuery } from "./query.ts";
import type { FffRuntime } from "./runtime.ts";

export const GREP_SCHEMA = z.object({
	pattern: z.string().describe("Regex pattern. Rust regex syntax; literal text works unchanged."),
	path: z
		.string()
		.optional()
		.describe("File, directory, or glob constraint. Bare dirs (`src`, `src/`) and globs (`*.ts`) work. Defaults to the workspace."),
	case: z.boolean().describe("Case-sensitive matching. Default true; pass false to ignore case.").optional(),
	gitignore: z.boolean().describe("Respect .gitignore. Default true; false falls back to the native tool.").optional(),
	skip: z.number().int().min(0).describe("Files to skip before the page window (native-compatible paging).").optional().nullable(),
	exclude: z
		.union([z.string(), z.array(z.string())])
		.describe("Glob/dir constraints to exclude, e.g. `test/` or `*.min.js`. `!` prefix optional.")
		.optional(),
	context: z.number().int().min(0).describe("Context lines before and after each match (0-20).").optional(),
	limit: z.number().int().min(1).describe("Max distinct files in one page (default 20, max 50).").optional(),
	cursor: z.string().describe("Opaque cursor from a previous result to fetch the next page.").optional(),
});

const DEFAULT_FILE_LIMIT = 20;
const MAX_FILE_LIMIT = 50;
const MULTI_FILE_PER_FILE_MATCHES = 10;
const SINGLE_FILE_MATCHES = 50;
const CONTEXT_MAX = 20;
const TIME_BUDGET_MS = 10_000;
const MAX_FETCH_PAGES = 4;
const MAX_PAGE_SIZE = 2000;

type MatchGroup = [string, GrepMatch[]];

interface GrepCursorPayload {
	query: string;
	cursor: GrepCursor | null;
	pageSize: number;
	perFile: number;
	context: number;
	skip: number;
	skipPath: string | null;
	pending: MatchGroup[];
}

function clamp(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(Math.max(Math.floor(value), min), max);
}

function textResult(text: string): AgentToolResult<unknown> {
	return { content: [{ type: "text", text }] };
}

function isSingleFileScope(path: string | undefined, cwd: string): boolean {
	const entry = pathEntries(path)[0];
	if (entry === undefined || GLOB_META.test(entry) || entry.startsWith("!")) return false;
	const absolute = isAbsolute(entry) ? entry : resolve(cwd, entry);
	try {
		return statSync(absolute).isFile();
	} catch {
		return false;
	}
}

function mergeMatches(groups: MatchGroup[], matches: readonly GrepMatch[], perFile: number): void {
	const index = new Map(groups.map(([path], position) => [path, position]));
	for (const match of matches) {
		const position = index.get(match.relativePath);
		if (position === undefined) {
			index.set(match.relativePath, groups.length);
			groups.push([match.relativePath, [match]]);
			continue;
		}
		const group = groups[position]![1];
		if (group.length < perFile) group.push(match);
	}
}

export function createGrepTool(runtime: FffRuntime): ToolDefinition {
	return {
		name: "grep",
		label: "Grep",
		description:
			"Search file contents with FFF (git-aware, frecency-ranked). Regex, case-sensitive by default. " +
			`Returns up to ${DEFAULT_FILE_LIMIT} files per page plus a skip/cursor for more. ` +
			"Falls back to the native grep for internal URLs, `:N-M` ranges, excluded-files searches, and multi-path calls.",
		parameters: GREP_SCHEMA,
		loadMode: "essential",
		approval: "read",
		async execute(
			_toolCallId: string,
			params: GrepParams,
			signal: AbortSignal | undefined,
			_onUpdate: unknown,
			ctx: ExtensionContext,
		): Promise<AgentToolResult<unknown>> {
			const cwd = ctx.cwd || process.cwd();
			if (params.pattern.trim().length === 0) return textResult("Pattern must not be empty");
			const fallback = () => invokeNative(ctx, "grep", toNativeGrepParams(params));
			const reason = grepFallbackReason(params, {
				cwd,
				homeDir: runtime.homeDir(),
				enabled: runtime.config().enabled,
			});
			if (reason === "exec-tier-url") {
				return textResult("Refusing to search an ssh:// target without exec approval; use bash for remote access.");
			}
			if (reason !== undefined) return fallback();

			const scope = `grep:${cwd}`;
			const singleFile = isSingleFileScope(params.path, cwd);
			const perFile = singleFile ? SINGLE_FILE_MATCHES : MULTI_FILE_PER_FILE_MATCHES;
			const limit = clamp(params.limit ?? DEFAULT_FILE_LIMIT, 1, MAX_FILE_LIMIT);
			const skip = Math.max(0, Math.floor(params.skip ?? 0));
			const context = clamp(params.context ?? 0, 0, CONTEXT_MAX);
			const pattern = params.case === false ? `(?i)${params.pattern}` : params.pattern;
			const query = buildGrepQuery(pathEntries(params.path)[0], pattern, params.exclude, cwd);

			const stored = params.cursor === undefined ? undefined : runtime.cursors.get<GrepCursorPayload>(scope, params.cursor);
			if (params.cursor !== undefined && stored === undefined) {
				return textResult(`Unknown cursor "${params.cursor}"; rerun the search without cursor.`);
			}

			if (signal?.aborted) throw new Error("Operation aborted");
			let finder;
			try {
				finder = await runtime.host.acquire(cwd);
			} catch (error) {
				runtime.log(`fff grep fell back to native: ${error instanceof Error ? error.message : String(error)}`);
				return fallback();
			}

			const offset = stored === undefined ? skip : stored.skip;
			const effectiveQuery = stored?.query ?? query;
			const pageSize = stored?.pageSize ?? clamp((skip + limit) * perFile + 1, 50, MAX_PAGE_SIZE);
			const effectivePerFile = stored?.perFile ?? perFile;
			const contextLines = stored?.context ?? context;
			const groups: MatchGroup[] =
				stored === undefined ? [] : stored.pending.map(([path, matches]) => [path, [...matches]] as MatchGroup);
			let next: GrepCursor | null = stored?.cursor ?? null;
			let skipPath = stored?.skipPath ?? null;
			let regexFallbackError: string | undefined;
			let fetched = false;
			for (let page = 0; page < MAX_FETCH_PAGES; page++) {
				if (next === null && (fetched || stored !== undefined)) break;
				const windowEnd = Math.min(groups.length, offset + limit);
				const needFiles = groups.length < offset + limit;
				const trailingOpen =
					windowEnd > offset &&
					windowEnd === groups.length &&
					groups[windowEnd - 1]![1].length < effectivePerFile;
				if (!needFiles && !trailingOpen) break;
				const result = finder.grep(effectiveQuery, {
					mode: "regex",
					smartCase: false,
					maxMatchesPerFile: effectivePerFile,
					pageSize,
					cursor: next,
					beforeContext: contextLines,
					afterContext: contextLines,
					timeBudgetMs: TIME_BUDGET_MS,
					classifyDefinitions: false,
				});
				if (!result.ok) {
					runtime.log(`fff grep failed, falling back to native: ${result.error}`);
					return fallback();
				}
				fetched = true;
				let matches = result.value.items;
				if (skipPath !== null) {
					const other = matches.findIndex((match) => match.relativePath !== skipPath);
					if (other === -1) matches = [];
					else {
						matches = matches.slice(other);
						skipPath = null;
					}
				}
				mergeMatches(groups, matches, effectivePerFile);
				regexFallbackError = result.value.regexFallbackError ?? regexFallbackError;
				next = result.value.nextCursor;
				if (next === null) break;
			}

			if (groups.length === 0 && singleFile && stored === undefined) return fallback();
			let windowEnd = Math.min(groups.length, offset + limit);
			const lastIndex = windowEnd - 1;
			if (
				lastIndex >= offset &&
				lastIndex === groups.length - 1 &&
				next !== null &&
				groups[lastIndex]![1].length < effectivePerFile
			) {
				windowEnd = lastIndex;
			}
			const window = groups.slice(offset, windowEnd);
			const consumed = offset + window.length;
			const pending = groups.slice(consumed);
			const remainingSkip = window.length === 0 ? Math.max(0, offset - groups.length) : 0;
			const lastWindow = window[window.length - 1];
			const nextSkipPath =
				lastWindow !== undefined && windowEnd === groups.length && next !== null && lastWindow[1].length >= effectivePerFile
					? lastWindow[0]
					: skipPath;
			const more = pending.length > 0 || next !== null;
			const notices: string[] = [];
			if (regexFallbackError !== undefined) {
				notices.push(`Invalid regex (${regexFallbackError}); matched literally instead.`);
			}
			if (more) {
				const total = next === null ? `${offset + groups.length}` : `${offset + groups.length}+`;
				const nextHint = stored === undefined ? ` Use skip=${offset + window.length} for the next page.` : "";
				notices.push(`Showing files ${offset + 1}-${offset + window.length} of ${total}.${nextHint}`);
				const token = runtime.cursors.store(scope, {
					query: effectiveQuery,
					cursor: next,
					pageSize,
					perFile: effectivePerFile,
					context: contextLines,
					skip: remainingSkip,
					skipPath: nextSkipPath,
					pending: pending.map(([path, matches]) => [path, [...matches]] as MatchGroup),
				} satisfies GrepCursorPayload);
				notices.push(`Continue with cursor="${token}"`);
			}

			const body = window.length === 0 ? "No matches found" : formatGrepMatches(window.map(([path, matches]) => ({ path, matches })));
			const text = notices.length === 0 ? body : `${body}\n\n[${notices.join(". ")}]`;
			return {
				content: [{ type: "text", text }],
				details: {
					engine: "fff",
					cwd,
					fileCount: window.length,
					matchCount: window.reduce((sum, [, list]) => sum + list.length, 0),
					files: window.map(([path]) => path),
					truncated: more,
				},
			};
		},
	};
}
