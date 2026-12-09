import { deepStrictEqual, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { FinderHost, FffUnavailableError } from "../extensions/finder-host.ts";
import type { SdkModule } from "../extensions/sdk.ts";
import { fakeFinder, testConfig } from "./helpers.ts";

function sdkWith(create: (options: unknown) => unknown): { sdk: SdkModule; calls: unknown[]; created: ReturnType<typeof fakeFinder>[] } {
	const calls: unknown[] = [];
	const created: ReturnType<typeof fakeFinder>[] = [];
	const sdk = {
		FileFinder: {
			create(options: unknown) {
				calls.push(options);
				const finder = create(options) as ReturnType<typeof fakeFinder>;
				created.push(finder);
				return { ok: true, value: finder };
			},
		},
	} as unknown as SdkModule;
	return { sdk, calls, created };
}

test("并发 acquire 同一 cwd 只创建一次并复用", async () => {
	const { sdk, calls, created } = sdkWith(() => fakeFinder());
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	const [first, second] = await Promise.all([host.acquire("/work"), host.acquire("/work")]);
	strictEqual(first, second);
	strictEqual(calls.length, 1);
	strictEqual(host.cwd, "/work");
	host.destroy();
	strictEqual(created[0]!.isDestroyed, true);
});

test("cwd 变化时销毁旧实例并重建，使用隔离的数据库路径", async () => {
	const { sdk, calls, created } = sdkWith(() => fakeFinder());
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	await host.acquire("/work/one");
	await host.acquire("/work/two");
	strictEqual(calls.length, 2);
	strictEqual(created[0]!.isDestroyed, true);
	const options = calls[1] as Record<string, unknown>;
	strictEqual(options.basePath, "/work/two");
	strictEqual(options.enableFsRootScanning, false);
	strictEqual(options.enableHomeDirScanning, false);
	strictEqual(options.aiMode, true);
	strictEqual(options.frecencyDbPath, "/tmp/fff-test/frecency");
	strictEqual(options.historyDbPath, "/tmp/fff-test/history");
	host.destroy();
});

test("创建失败缓存错误，不再重复尝试", async () => {
	let attempts = 0;
	const sdk = {
		FileFinder: {
			create() {
				attempts++;
				return { ok: false, error: "native binary missing" };
			},
		},
	} as unknown as SdkModule;
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	await rejects(() => host.acquire("/work"), FffUnavailableError);
	await rejects(() => host.acquire("/work"), /native binary missing/);
	strictEqual(attempts, 1);
	strictEqual(host.lastError, "native binary missing");
	host.reset();
	await rejects(() => host.acquire("/work"), FffUnavailableError);
	strictEqual(attempts, 2);
});

test("rescan 未建索引时清空错误，已建索引时触发 scanFiles", async () => {
	let rescans = 0;
	const finder = fakeFinder({ scanFiles: () => (rescans++, { ok: true, value: undefined }) });
	const { sdk } = sdkWith(() => finder);
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	deepStrictEqual(host.rescan(), { ok: true });
	strictEqual(rescans, 0);
	await host.acquire("/work");
	deepStrictEqual(host.rescan(), { ok: true });
	strictEqual(rescans, 1);
	host.destroy();
	strictEqual(rescans, 1);
});

test("health 只报告已存在的实例", async () => {
	const finder = fakeFinder({ healthCheck: () => ({ ok: true, value: { version: "0.11.0" } as never }) });
	const { sdk } = sdkWith(() => finder);
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	strictEqual(host.health(), undefined);
	await host.acquire("/work");
	strictEqual(host.health()?.ok, true);
	host.destroy();
	strictEqual(host.health(), undefined);
});
