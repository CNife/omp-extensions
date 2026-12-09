import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const DEFAULT_SCAN_TIMEOUT_MS = 15_000;
const MAX_SCAN_TIMEOUT_MS = 120_000;

export interface FffConfig {
	enabled: boolean;
	dataDir: string;
	frecencyDb: string;
	historyDb: string;
	followSymlinks: boolean;
	scanTimeoutMs: number;
}

export interface FffConfigFile {
	enabled?: boolean;
	frecencyDbPath?: string;
	historyDbPath?: string;
	followSymlinks?: boolean;
	scanTimeoutMs?: number;
}

export interface ResolveConfigOptions {
	agentDir: string;
	env?: NodeJS.ProcessEnv;
}

export function configFilePath(agentDir: string): string {
	return join(agentDir, "fff", "config.json");
}

function parseBoolean(value: string | undefined): boolean | undefined {
	if (value === undefined) return undefined;
	const normalized = value.trim().toLowerCase();
	if (["1", "true", "yes", "on"].includes(normalized)) return true;
	if (["0", "false", "no", "off"].includes(normalized)) return false;
	return undefined;
}

function nonEmpty(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function parseConfigFile(text: string): FffConfigFile {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return {};
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	const source = parsed as Record<string, unknown>;
	const config: FffConfigFile = {};
	if (typeof source.enabled === "boolean") config.enabled = source.enabled;
	const frecency = nonEmpty(source.frecencyDbPath);
	if (frecency !== undefined) config.frecencyDbPath = frecency;
	const history = nonEmpty(source.historyDbPath);
	if (history !== undefined) config.historyDbPath = history;
	if (typeof source.followSymlinks === "boolean") config.followSymlinks = source.followSymlinks;
	if (typeof source.scanTimeoutMs === "number" && Number.isFinite(source.scanTimeoutMs)) {
		config.scanTimeoutMs = source.scanTimeoutMs;
	}
	return config;
}

export function readConfigFile(agentDir: string): FffConfigFile {
	try {
		return parseConfigFile(readFileSync(configFilePath(agentDir), "utf8"));
	} catch {
		return {};
	}
}

function clampTimeout(value: number | undefined): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) return DEFAULT_SCAN_TIMEOUT_MS;
	return Math.min(Math.floor(value), MAX_SCAN_TIMEOUT_MS);
}

export function resolveConfig(options: ResolveConfigOptions): FffConfig {
	const env = options.env ?? process.env;
	const file = readConfigFile(options.agentDir);
	const enabled =
		parseBoolean(env.OMP_FFF_DISABLE) === true
			? false
			: parseBoolean(env.OMP_FFF_ENABLE) ?? file.enabled ?? true;

	const dataDir = resolve(
		nonEmpty(env.OMP_FFF_DATA_DIR) ?? join(options.agentDir, "fff"),
	);
	const frecencyDb = resolve(
		nonEmpty(env.OMP_FFF_FRECENCY_DB) ?? file.frecencyDbPath ?? join(dataDir, "frecency"),
	);
	const historyDb = resolve(
		nonEmpty(env.OMP_FFF_HISTORY_DB) ?? file.historyDbPath ?? join(dataDir, "history"),
	);
	const followSymlinks =
		parseBoolean(env.OMP_FFF_FOLLOW_SYMLINKS) ?? file.followSymlinks ?? false;

	const envTimeout = Number(env.OMP_FFF_SCAN_TIMEOUT_MS);
	const scanTimeoutMs = clampTimeout(
		Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : file.scanTimeoutMs,
	);

	return {
		enabled,
		dataDir,
		frecencyDb,
		historyDb,
		followSymlinks,
		scanTimeoutMs,
	};
}
