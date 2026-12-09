import type { AgentToolResult, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { excludes, isStandaloneTarget, pathEntries } from "./params.ts";

export interface GrepParams {
	pattern: string;
	path?: string;
	case?: boolean;
	gitignore?: boolean;
	skip?: number | null;
	exclude?: string | string[];
	context?: number;
	limit?: number;
	cursor?: string;
}

export interface GlobParams {
	pattern?: string;
	path?: string;
	hidden?: boolean;
	gitignore?: boolean;
	limit?: number;
	cursor?: string;
}

export function toNativeGrepParams(params: GrepParams): Record<string, unknown> {
	const native: Record<string, unknown> = { pattern: params.pattern };
	const path = [...pathEntries(params.path), ...excludes(params.exclude).map((entry) => `!${entry}`)];
	if (path.length > 0) native.path = path.join(";");
	if (params.case !== undefined) native.case = params.case;
	if (params.gitignore !== undefined) native.gitignore = params.gitignore;
	if (params.skip !== undefined && params.skip !== null) native.skip = params.skip;
	return native;
}

export function toNativeGlobParams(params: GlobParams): Record<string, unknown> {
	const entries = pathEntries(params.path);
	const pattern = params.pattern?.trim();
	const join = (base: string) => (base === "." || base === "./" ? pattern! : `${base.replace(/\/+$/, "")}/${pattern}`);
	const scoped =
		pattern !== undefined && pattern.length > 0
			? isStandaloneTarget(pattern)
				? pattern
				: entries.length === 0
					? pattern
					: entries.map(join).join(";")
			: entries.length > 0
				? entries.join(";")
				: ".";
	const native: Record<string, unknown> = { path: scoped };
	if (params.hidden !== undefined) native.hidden = params.hidden;
	if (params.gitignore !== undefined) native.gitignore = params.gitignore;
	if (params.limit !== undefined) native.limit = params.limit;
	return native;
}

export async function invokeNative<D>(
	ctx: ExtensionContext,
	tool: "grep" | "glob",
	params: Record<string, unknown>,
): Promise<AgentToolResult<D>> {
	if (typeof ctx.invokeTool !== "function") {
		throw new Error(`fff: native ${tool} unavailable (ctx.invokeTool missing); run /reload-plugins and retry`);
	}
	return (await ctx.invokeTool<D>(params)) as AgentToolResult<D>;
}
