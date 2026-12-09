import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configFilePath, parseConfigFile, resolveConfig } from "../extensions/config.ts";

function agentDir(): string {
	return mkdtempSync(join(tmpdir(), "fff-config-"));
}

test("默认值：数据落在 <agentDir>/fff 下", () => {
	const dir = agentDir();
	const config = resolveConfig({ agentDir: dir, env: {} });
	strictEqual(config.enabled, true);
	strictEqual(config.dataDir, join(dir, "fff"));
	strictEqual(config.frecencyDb, join(dir, "fff", "frecency"));
	strictEqual(config.historyDb, join(dir, "fff", "history"));
	strictEqual(config.followSymlinks, false);
	strictEqual(config.scanTimeoutMs, 15_000);
});

test("配置文件覆盖数据库路径与开关", () => {
	const dir = agentDir();
	mkdirSync(join(dir, "fff"), { recursive: true });
	writeFileSync(
		configFilePath(dir),
		JSON.stringify({
			enabled: false,
			frecencyDbPath: "/custom/frecency",
			historyDbPath: "/custom/history",
			followSymlinks: true,
			scanTimeoutMs: 2000,
		}),
	);
	const config = resolveConfig({ agentDir: dir, env: {} });
	strictEqual(config.enabled, false);
	strictEqual(config.frecencyDb, "/custom/frecency");
	strictEqual(config.historyDb, "/custom/history");
	strictEqual(config.followSymlinks, true);
	strictEqual(config.scanTimeoutMs, 2000);
});

test("环境变量优先于配置文件", () => {
	const dir = agentDir();
	mkdirSync(join(dir, "fff"), { recursive: true });
	writeFileSync(configFilePath(dir), JSON.stringify({ enabled: false, frecencyDbPath: "/file/frecency" }));
	const config = resolveConfig({
		agentDir: dir,
		env: {
			OMP_FFF_ENABLE: "1",
			OMP_FFF_DATA_DIR: "/env/data",
			OMP_FFF_HISTORY_DB: "/env/history",
			OMP_FFF_FOLLOW_SYMLINKS: "1",
		},
	});
	strictEqual(config.enabled, true);
	strictEqual(config.dataDir, "/env/data");
	strictEqual(config.frecencyDb, "/file/frecency");
	strictEqual(config.historyDb, "/env/history");
	strictEqual(config.followSymlinks, true);
});

test("OMP_FFF_DISABLE 优先于 OMP_FFF_ENABLE", () => {
	const config = resolveConfig({ agentDir: agentDir(), env: { OMP_FFF_ENABLE: "1", OMP_FFF_DISABLE: "1" } });
	strictEqual(config.enabled, false);
});

test("非法扫描超时回退默认值", () => {
	const config = resolveConfig({ agentDir: agentDir(), env: { OMP_FFF_SCAN_TIMEOUT_MS: "-5" } });
	strictEqual(config.scanTimeoutMs, 15_000);
});

test("解析配置文件：容忍坏 JSON 与未知字段", () => {
	deepStrictEqual(parseConfigFile("{"), {});
	deepStrictEqual(parseConfigFile("[]"), {});
	deepStrictEqual(parseConfigFile(JSON.stringify({ unknown: true, enabled: "yes" })), {});
	deepStrictEqual(parseConfigFile(JSON.stringify({ enabled: true, followSymlinks: false })), {
		enabled: true,
		followSymlinks: false,
	});
});
