import { getAgentDir } from "@oh-my-pi/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext } from "@oh-my-pi/pi-coding-agent";
import { homedir } from "node:os";
import { resolveConfig, type FffConfig } from "./config.ts";
import { CursorStore } from "./cursors.ts";
import { FinderHost } from "./finder-host.ts";
import { createGlobTool } from "./glob-tool.ts";
import { createGrepTool } from "./grep-tool.ts";
import type { FffRuntime } from "./runtime.ts";
import { loadSdk, type SdkModule } from "./sdk.ts";

export interface PluginDeps {
	env?: NodeJS.ProcessEnv;
	agentDir?: string;
	homeDir?: string;
	loadSdk?: () => Promise<SdkModule>;
	log?: (message: string) => void;
}

export interface FffPlugin {
	config: FffConfig;
	host: FinderHost;
	cursors: CursorStore;
}

function notify(ctx: ExtensionCommandContext, text: string): void {
	try {
		ctx.ui.notify(text, "info");
	} catch {
		console.log(text);
	}
}

function healthText(plugin: FffPlugin): string {
	const { config, host } = plugin;
	const lines = [
		`fff: ${config.enabled ? "enabled" : "disabled (OMP_FFF_ENABLE / OMP_FFF_DISABLE)"}`,
		`data: ${config.dataDir}`,
		`frecency: ${config.frecencyDb}`,
		`history: ${config.historyDb}`,
		`index: ${host.cwd ?? "(not built yet; run ffgrep or fffind)"}`,
	];
	const progress = host.progress();
	if (progress !== undefined) {
		lines.push(
			`scanning: ${progress.isScanning}, files: ${progress.scannedFilesCount}, watcher: ${progress.isWatcherReady}`,
		);
	}
	const health = host.health();
	if (health === undefined) {
		lines.push("health: no live index");
	} else if (!health.ok) {
		lines.push(`health: ${health.error}`);
	} else {
		const value = health.value;
		lines.push(`version: ${value.version}`);
		lines.push(
			`git: available=${value.git.available} repository=${value.git.repositoryFound}${value.git.error === undefined ? "" : ` (${value.git.error})`}`,
		);
		lines.push(
			`databases: frecency=${value.frecency.dbHealthcheck?.diskSize ?? 0}B history=${value.queryTracker.dbHealthcheck?.diskSize ?? 0}B`,
		);
	}
	if (host.lastError !== undefined) lines.push(`last error: ${host.lastError}`);
	return lines.join("\n");
}

export function createPlugin(pi: ExtensionAPI, deps: PluginDeps = {}): FffPlugin {
	const env = deps.env ?? process.env;
	const agentDir = deps.agentDir ?? getAgentDir();
	const homeDir = deps.homeDir ?? homedir();
	const log = deps.log ?? ((message: string) => console.warn(`[fff] ${message}`));
	const config = resolveConfig({ agentDir, env });
	const host = new FinderHost({ config, loadSdk: deps.loadSdk ?? loadSdk, log });
	const cursors = new CursorStore("fff_c", 200);
	const runtime: FffRuntime = { host, config: () => config, homeDir: () => homeDir, cursors, log };

	pi.registerTool(createGrepTool(runtime));
	pi.registerTool(createGlobTool(runtime));

	const plugin: FffPlugin = { config, host, cursors };

	pi.registerCommand("fff-health", {
		description: "FFF 索引与数据库健康状态",
		async handler(_args: string, ctx: ExtensionCommandContext): Promise<void> {
			notify(ctx, healthText(plugin));
		},
	});
	pi.registerCommand("fff-rescan", {
		description: "重建 FFF 索引（下一次 ffgrep/fffind 重新启动）",
		async handler(_args: string, ctx: ExtensionCommandContext): Promise<void> {
			const result = host.rescan();
			notify(ctx, result.ok ? "fff: rescan started" : `fff: rescan failed: ${result.error ?? "unknown"}`);
		},
	});

	pi.on("session_shutdown", () => {
		host.destroy();
		cursors.clear();
	});

	return plugin;
}

export default function fffPlugin(pi: ExtensionAPI): void {
	createPlugin(pi);
}
