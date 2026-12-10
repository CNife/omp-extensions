import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert";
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
	await new Promise((resolve) => setTimeout(resolve, 0));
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

test("acquire 在初始扫描完成后才发布实例", async () => {
	let release!: (value: { ok: true; value: boolean }) => void;
	const gate = new Promise<{ ok: true; value: boolean }>((resolve) => {
		release = resolve;
	});
	const finder = fakeFinder({ waitForScan: () => gate });
	const { sdk, calls } = sdkWith(() => finder);
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	let firstSettled = false;
	const first = host.acquire("/work").then((value) => {
		firstSettled = true;
		return value;
	});
	const second = host.acquire("/work");
	await new Promise((resolve) => setTimeout(resolve, 10));
	strictEqual(firstSettled, false);
	strictEqual(host.current, null);
	release({ ok: true, value: true });
	strictEqual(await first, finder);
	strictEqual(await second, finder);
	strictEqual(calls.length, 1);
	host.destroy();
});

test("初始扫描超时时销毁实例、拒绝并缓存原因", async () => {
	const finder = fakeFinder({ waitForScan: async () => ({ ok: true, value: false }) });
	const { sdk, calls } = sdkWith(() => finder);
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	await rejects(() => host.acquire("/work"), /index scan did not finish/);
	strictEqual(host.current, null);
	strictEqual(finder.isDestroyed, true);
	ok(host.lastError?.includes("did not finish"));
	await rejects(() => host.acquire("/work"), /did not finish/);
	strictEqual(calls.length, 1);
});

test("初始扫描期间 destroy 令在途实例失效并释放", async () => {
	let release!: (value: { ok: true; value: boolean }) => void;
	const gate = new Promise<{ ok: true; value: boolean }>((resolve) => {
		release = resolve;
	});
	const finder = fakeFinder({ waitForScan: () => gate });
	const { sdk } = sdkWith(() => finder);
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	const pending = host.acquire("/work");
	await new Promise((resolve) => setTimeout(resolve, 10));
	host.destroy();
	release({ ok: true, value: true });
	await rejects(() => pending, /superseded/);
	strictEqual(finder.isDestroyed, true);
	strictEqual(host.current, null);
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

test("shutdown 期间的双等待者统一抛 FffUnavailableError，不重建索引", async () => {
	const gate = Promise.withResolvers<{ ok: true; value: boolean }>();
	const started = Promise.withResolvers<void>();
	const { sdk, calls, created } = sdkWith(() => {
		started.resolve();
		return fakeFinder({ waitForScan: () => gate.promise });
	});
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	const first = host.acquire("/work");
	const second = host.acquire("/work");
	await started.promise;
	host.destroy();
	gate.resolve({ ok: true, value: true });
	const settled = await Promise.allSettled([first, second]);
	for (const outcome of settled) {
		ok(outcome.status === "rejected", JSON.stringify(outcome));
		if (outcome.status === "rejected") ok(outcome.reason instanceof FffUnavailableError, String(outcome.reason));
	}
	strictEqual(calls.length, 1);
	strictEqual(host.current, null);
	ok(created.every((finder) => finder.isDestroyed));
});

test("并发切换工作区时等待者共享新索引，不误报被取代", async () => {
	const gate = Promise.withResolvers<{ ok: true; value: boolean }>();
	const started = Promise.withResolvers<void>();
	const finders: ReturnType<typeof fakeFinder>[] = [];
	const { sdk, calls } = sdkWith(() => {
		const finder =
			finders.length === 0
				? fakeFinder({
						waitForScan: () => {
							started.resolve();
							return gate.promise;
						},
					})
				: fakeFinder();
		finders.push(finder);
		return finder;
	});
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	const first = host.acquire("/work/a");
	await started.promise;
	const second = host.acquire("/work/b");
	const third = host.acquire("/work/b");
	gate.resolve({ ok: true, value: true });
	await first;
	const results = await Promise.all([second, third]);
	strictEqual(results[0], finders[1]);
	strictEqual(results[1], finders[1]);
	strictEqual(calls.length, 2);
	host.destroy();
});

test("并发切换工作区时已被取得的索引在调用方用完前不被销毁", async () => {
	const gate = Promise.withResolvers<{ ok: true; value: boolean }>();
	const started = Promise.withResolvers<void>();
	const finders: ReturnType<typeof fakeFinder>[] = [];
	const { sdk } = sdkWith(() => {
		const finder =
			finders.length === 0
				? fakeFinder({
						waitForScan: () => {
							started.resolve();
							return gate.promise;
						},
					})
				: fakeFinder();
		finders.push(finder);
		return finder;
	});
	const host = new FinderHost({ config: testConfig(), loadSdk: async () => sdk });
	const first = host.acquire("/work/a");
	await started.promise;
	const used: boolean[] = [];
	const observe = (finder: ReturnType<typeof fakeFinder>) => {
		used.push(finder.isDestroyed);
		return finder;
	};
	const second = host.acquire("/work/b").then(observe);
	const third = host.acquire("/work/b").then(observe);
	const fourth = host.acquire("/work/c");
	gate.resolve({ ok: true, value: true });
	await Promise.all([first, second, third, fourth]);
	deepStrictEqual(used, [false, false]);
	await new Promise((resolve) => setTimeout(resolve, 0));
	strictEqual(finders[1]!.isDestroyed, true);
	strictEqual(finders[2]!.isDestroyed, false);
	host.destroy();
	strictEqual(finders[2]!.isDestroyed, true);
});

test("SDK 加载期间 shutdown 不创建索引也不启动扫描", async () => {
	const sdkGate = Promise.withResolvers<SdkModule>();
	const sdkStarted = Promise.withResolvers<void>();
	const { sdk, calls } = sdkWith(() => fakeFinder());
	const host = new FinderHost({
		config: testConfig(),
		loadSdk: () => {
			sdkStarted.resolve();
			return sdkGate.promise;
		},
	});
	const pending = host.acquire("/work");
	await sdkStarted.promise;
	host.destroy();
	sdkGate.resolve(sdk);
	await rejects(() => pending, /superseded/);
	strictEqual(calls.length, 0);
	strictEqual(host.current, null);
});
