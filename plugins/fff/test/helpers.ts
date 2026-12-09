import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { FileFinderApi, FileItem, GrepCursor, GrepMatch, GrepResult, SearchResult } from "@ff-labs/fff-node";
import type { FffConfig } from "../extensions/config.ts";
import { CursorStore } from "../extensions/cursors.ts";
import type { FinderHost } from "../extensions/finder-host.ts";
import type { FffRuntime } from "../extensions/runtime.ts";

export const FIXTURE_HOME = "/home/fixture";

export function testConfig(overrides: Partial<FffConfig> = {}): FffConfig {
	return {
		enabled: true,
		dataDir: "/tmp/fff-test",
		frecencyDb: "/tmp/fff-test/frecency",
		historyDb: "/tmp/fff-test/history",
		followSymlinks: false,
		scanTimeoutMs: 1000,
		...overrides,
	};
}

export function fileItem(relativePath: string, overrides: Partial<FileItem> = {}): FileItem {
	const fileName = relativePath.split("/").pop() ?? relativePath;
	return {
		relativePath,
		fileName,
		size: 10,
		modified: 0,
		accessFrecencyScore: 0,
		modificationFrecencyScore: 0,
		totalFrecencyScore: 0,
		gitStatus: "clean",
		...overrides,
	};
}

export function grepMatch(relativePath: string, lineNumber: number, lineContent: string, overrides: Partial<GrepMatch> = {}): GrepMatch {
	const fileName = relativePath.split("/").pop() ?? relativePath;
	return {
		relativePath,
		fileName,
		gitStatus: "clean",
		size: 10,
		modified: 0,
		isBinary: false,
		totalFrecencyScore: 0,
		accessFrecencyScore: 0,
		modificationFrecencyScore: 0,
		lineNumber,
		col: 0,
		byteOffset: 0,
		lineContent,
		matchRanges: [],
		...overrides,
	};
}

export function grepResult(items: GrepMatch[], nextCursor: GrepCursor | null = null): GrepResult {
	return {
		items,
		totalMatched: items.length,
		totalFilesSearched: items.length,
		totalFiles: items.length,
		filteredFileCount: items.length,
		nextCursor,
	};
}

export function searchResult(items: FileItem[], totalMatched = items.length): SearchResult {
	return {
		items,
		scores: items.map(() => ({
			total: 0,
			baseScore: 0,
			filenameBonus: 0,
			specialFilenameBonus: 0,
			frecencyBoost: 0,
			distancePenalty: 0,
			currentFilePenalty: 0,
			comboMatchBoost: 0,
			pathAlignmentBonus: 0,
			exactMatch: false,
			matchType: "fuzzy",
		})),
		totalMatched,
		totalFiles: totalMatched,
	};
}

export function fakeFinder(overrides: Partial<FileFinderApi> = {}): FileFinderApi {
	let destroyed = false;
	const base = {
		get isDestroyed(): boolean {
			return destroyed;
		},
		destroy(): void {
			destroyed = true;
		},
		fileSearch: () => ({ ok: true, value: searchResult([]) }),
		glob: () => ({ ok: true, value: searchResult([]) }),
		grep: () => ({ ok: true, value: grepResult([]) }),
		multiGrep: () => ({ ok: true, value: grepResult([]) }),
		directorySearch: () => ({ ok: true, value: { items: [], scores: [], totalMatched: 0, totalDirs: 0 } }),
		mixedSearch: () => ({ ok: true, value: { items: [], scores: [], totalMatched: 0, totalFiles: 0, totalDirs: 0 } }),
		scanFiles: () => ({ ok: true, value: undefined }),
		isScanning: () => false,
		getBasePath: () => ({ ok: true, value: null }),
		getScanProgress: () => ({
			ok: true,
			value: { scannedFilesCount: 0, isScanning: false, isWatcherReady: true, isWarmupComplete: true },
		}),
		waitForScan: async () => ({ ok: true, value: true }),
		waitForScanBlocking: () => ({ ok: true, value: true }),
		waitForIndexReady: async () => ({ ok: true, value: true }),
		reindex: () => ({ ok: true, value: undefined }),
		refreshGitStatus: () => ({ ok: true, value: 0 }),
		trackQuery: () => ({ ok: true, value: true }),
		getHistoricalQuery: () => ({ ok: true, value: null }),
		watch: () => ({ ok: true, value: () => {} }),
		healthCheck: () => ({ ok: false, error: "no health in fixture" }),
	};
	return Object.assign(base, overrides) as unknown as FileFinderApi;
}

export interface RuntimeFixture {
	runtime: FffRuntime;
	acquired: string[];
	cursors: CursorStore;
	logs: string[];
}

export function runtimeWith(finder: FileFinderApi, options: { config?: FffConfig; cwd?: string; failWith?: Error } = {}): RuntimeFixture {
	const acquired: string[] = [];
	const logs: string[] = [];
	const cursors = new CursorStore("t_c", 10);
	const host = {
		acquire: async (cwd: string) => {
			acquired.push(cwd);
			if (options.failWith !== undefined) throw options.failWith;
			return finder;
		},
		cwd: options.cwd ?? null,
		lastError: undefined,
	} as unknown as FinderHost;
	const runtime: FffRuntime = {
		host,
		config: () => options.config ?? testConfig(),
		homeDir: () => FIXTURE_HOME,
		cursors,
		log: (message: string) => logs.push(message),
	};
	return { runtime, acquired, cursors, logs };
}

export interface ContextFixture {
	ctx: ExtensionContext;
	nativeCalls: Record<string, unknown>[];
}

export function contextWith(cwd: string, nativeResult?: { content: { type: "text"; text: string }[] }): ContextFixture {
	const nativeCalls: Record<string, unknown>[] = [];
	const ctx = {
		cwd,
		invokeTool: async (params: Record<string, unknown>) => {
			nativeCalls.push(params);
			return nativeResult ?? { content: [{ type: "text", text: "native result" }] };
		},
	} as unknown as ExtensionContext;
	return { ctx, nativeCalls };
}

export function textOf(result: { content: { type: string; text?: string }[] }): string {
	return result.content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}

export interface ToolDetails {
	engine?: string;
	fileCount?: number;
	matchCount?: number;
	files?: string[];
	truncated?: boolean;
	totalMatched?: number;
}

export function detailsOf(result: { details?: unknown }): ToolDetails {
	return (result.details ?? {}) as ToolDetails;
}
