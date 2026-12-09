import { z } from "@oh-my-pi/pi-coding-agent";
import type { AgentToolResult, ExtensionContext, ToolDefinition } from "@oh-my-pi/pi-coding-agent";
import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { FileItem, SearchOptions } from "@ff-labs/fff-node";
import { fileAnnotation, formatGlobPaths } from "./format.ts";
import { GLOB_META, isStandaloneTarget, pathEntries, type GlobParams } from "./params.ts";
import type { FffRuntime } from "./runtime.ts";
import { globUnsupportedReason, indexFailureMessage, isGitRepoWorkspace, unindexedMessage, unsupportedMessage } from "./unsupported.ts";

export const GLOB_SCHEMA = z.object({
	pattern: z.string().describe("Glob (`*.ts`, `src/**/*.rs`) or a bare name fragment (`sdk.ts`, `fff`) for FFF fuzzy lookup.").optional(),
	path: z.string().describe("Directory or path to search in. Without `pattern`, a glob inside it is honoured (`src`, `src/**/*.ts`).").optional(),
	hidden: z.boolean().describe("Include dotfiles. Default true; false filters them from results.").optional(),
	gitignore: z.boolean().describe("Respect .gitignore. Default true; false is refused (use the built-in glob).").optional(),
	limit: z.number().int().min(1).describe("Max paths in one page (default 200, max 200).").optional(),
	cursor: z.string().describe("Opaque cursor from a previous result to fetch the next page.").optional(),
});

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 200;
const MAX_FETCH_PAGES = 20;

type GlobRequest = { kind: "glob"; query: string; exact?: true } | { kind: "fuzzy"; query: string };

interface GlobCursorPayload {
	request: GlobRequest;
	pageIndex: number;
	limit: number;
	hidden: boolean;
	pending: FileItem[];
	exhausted: boolean;
	totalMatched: number | undefined;
}

function clamp(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(Math.max(Math.floor(value), min), max);
}

function textResult(text: string): AgentToolResult<unknown> {
	return { content: [{ type: "text", text }] };
}

function trimSlash(value: string): string {
	return value.replace(/\/+$/, "");
}

function resolveRequest(pattern: string | undefined, path: string | undefined, cwd: string): GlobRequest {
	const explicit = pattern?.trim();
	const entry = path === undefined ? undefined : pathEntries(path)[0];
	if (explicit !== undefined && explicit.length > 0) {
		if (isStandaloneTarget(explicit)) return { kind: "glob", query: explicit.replace(/\\/g, "/") };
		const base = entry === undefined ? "" : trimSlash(entry);
		if (base.length > 0 && base !== ".") return { kind: "glob", query: `${base}/${explicit}` };
		if (!GLOB_META.test(explicit)) {
			try {
				const stats = statSync(resolve(cwd, explicit));
				if (stats.isFile()) return { kind: "glob", query: explicit, exact: true };
				if (stats.isDirectory()) return { kind: "glob", query: `${trimSlash(explicit)}/**/*` };
			} catch {}
			return { kind: "fuzzy", query: explicit };
		}
		return { kind: "glob", query: explicit };
	}
	const target = entry === undefined || entry.length === 0 ? "." : entry;
	if (GLOB_META.test(target)) return { kind: "glob", query: target.replace(/\\/g, "/") };
	const absolute = isAbsolute(target) ? target : resolve(cwd, target);
	try {
		const stats = statSync(absolute);
		if (stats.isFile()) return { kind: "glob", query: target.replace(/\\/g, "/"), exact: true };
		if (stats.isDirectory()) return { kind: "glob", query: `${trimSlash(target) === "." ? "**" : `${trimSlash(target)}/**`}/*` };
	} catch {}
	return target.includes("/") ? { kind: "glob", query: target } : { kind: "fuzzy", query: target };
}

function isHiddenPath(path: string): boolean {
	return path.split("/").some((segment) => segment.startsWith(".") && segment !== "." && segment !== "..");
}

export function createGlobTool(runtime: FffRuntime): ToolDefinition {
	return {
		name: "fffind",
		label: "FFF Find",
		description:
			"Find files by glob or fuzzy name with FFF (frecency-ranked, git-aware). " +
			"`pattern` takes a glob or a bare name fragment; `path` scopes the search. " +
			"Returns up to 200 paths per page plus a cursor. Only plain workspace paths and patterns are handled; " +
			"internal URLs (including `ssh://`), `:N-M` / `:raw` selectors, `;` multi-targets, dotfile patterns, brace alternation, and `gitignore: false` are refused with a pointer to the built-in glob.",
		parameters: GLOB_SCHEMA,
		loadMode: "essential",
		approval: "read",
		async execute(
			_toolCallId: string,
			params: GlobParams,
			signal: AbortSignal | undefined,
			_onUpdate: unknown,
			ctx: ExtensionContext,
		): Promise<AgentToolResult<unknown>> {
			const cwd = ctx.cwd || process.cwd();
			const reason = globUnsupportedReason(params, {
				cwd,
				homeDir: runtime.homeDir(),
				enabled: runtime.config().enabled,
			});
			if (reason !== undefined) return textResult(unsupportedMessage("glob", reason));

			const scope = `fffind:${cwd}`;
			const stored = params.cursor === undefined ? undefined : runtime.cursors.get<GlobCursorPayload>(scope, params.cursor);
			if (params.cursor !== undefined && stored === undefined) {
				return textResult(`Unknown cursor "${params.cursor}"; rerun the search without cursor.`);
			}
			const limit = stored?.limit ?? clamp(params.limit ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
			const hideDotfiles = (stored?.hidden ?? params.hidden ?? true) === false;
			const request = stored?.request ?? resolveRequest(params.pattern, pathEntries(params.path)[0], cwd);
			if (!hideDotfiles && request.kind === "glob" && !isGitRepoWorkspace(cwd)) {
				return textResult(unsupportedMessage("glob", "hidden-not-indexed"));
			}

			if (signal?.aborted) throw new Error("Operation aborted");
			let finder;
			try {
				finder = await runtime.host.acquire(cwd);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				runtime.log(`fff glob unavailable: ${message}`);
				return textResult(indexFailureMessage("glob", message));
			}

			let pageIndex = stored?.pageIndex ?? 0;
			const items: FileItem[] = stored === undefined ? [] : [...stored.pending];
			let exhausted = stored?.exhausted ?? false;
			let totalMatched = stored?.totalMatched;
			for (let page = 0; page < MAX_FETCH_PAGES && items.length < limit && !exhausted; page++) {
				const options: SearchOptions = { pageSize: limit, pageIndex };
				const result = request.kind === "glob" ? finder.glob(request.query, options) : finder.fileSearch(request.query, options);
				if (!result.ok) {
					runtime.log(`fff glob failed: ${result.error}`);
					return textResult(indexFailureMessage("glob", result.error));
				}
				const raw = result.value.items;
				totalMatched = result.value.totalMatched;
				const hasMore = totalMatched > pageIndex * limit + raw.length;
				pageIndex++;
				exhausted = raw.length === 0 || !hasMore;
				items.push(...(hideDotfiles ? raw.filter((item) => !isHiddenPath(item.relativePath)) : raw));
			}

			const window = items.slice(0, limit);
			const pending = items.slice(window.length);
			const more = pending.length > 0 || !exhausted;

			const annotations = new Map(window.map((item) => [item.relativePath, fileAnnotation(item)]));
			const paths = window.map((item) => item.relativePath);
			const body =
				window.length === 0
					? more
						? "No files in the index pages fetched so far; more index pages remain"
						: request.kind === "glob" && request.exact === true
							? unindexedMessage("glob", request.query)
							: "No files found matching pattern"
					: formatGlobPaths(paths, (path) => annotations.get(path) ?? "");
			const notices: string[] = [];
			if (more) {
				const token = runtime.cursors.store(scope, {
					request,
					pageIndex,
					limit,
					hidden: !hideDotfiles,
					pending,
					exhausted,
					totalMatched,
				} satisfies GlobCursorPayload);
				const suffix = hideDotfiles || totalMatched === undefined ? "" : ` (${totalMatched} total)`;
				notices.push(`More files available${suffix}. Continue with cursor="${token}"`);
			}
			const text = notices.length === 0 ? body : `${body}\n\n[${notices.join(". ")}]`;
			return {
				content: [{ type: "text", text }],
				details: {
					engine: "fff",
					cwd,
					fileCount: paths.length,
					files: paths,
					totalMatched: hideDotfiles ? undefined : totalMatched,
					truncated: more,
				},
			};
		},
	};
}
