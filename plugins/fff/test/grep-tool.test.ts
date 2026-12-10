import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrepCursor, GrepMatch, GrepOptions } from "@ff-labs/fff-node";
import { createGrepTool } from "../extensions/grep-tool.ts";
import { contextWith, detailsOf, fakeFinder, grepMatch, grepResult, runtimeWith, textOf } from "./helpers.ts";

function workspace(): string {
	const cwd = mkdtempSync(join(tmpdir(), "fff-grep-"));
	mkdirSync(join(cwd, ".git"));
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src", "a.ts"), "const beta = 1;\n");
	return cwd;
}

function recordingFinder(items: GrepMatch[], nextCursor: GrepCursor | null = null) {
	const calls: { query: string; options: GrepOptions }[] = [];
	const finder = fakeFinder({
		grep(query: string, options?: GrepOptions) {
			calls.push({ query, options: options ?? {} });
			return { ok: true, value: grepResult(items, nextCursor) };
		},
	});
	return { finder, calls };
}

test("ffgrep 走 FFF：git-aware 文件头、行号、分组树", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([
		grepMatch("src/a.ts", 2, "const beta = 1;", { gitStatus: "modified" }),
		grepMatch("docs/b.md", 1, "beta doc"),
	]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("# src/"));
	ok(text.includes("## a.ts  [modified in git]"));
	ok(text.includes("*2|const beta = 1;"));
	ok(text.includes("## b.md"));
	ok(text.indexOf("# src/") < text.indexOf("# docs/"));
	strictEqual(detailsOf(result).engine, "fff");
	strictEqual(detailsOf(result).fileCount, 2);
});

test("ffgrep 上下文行号从匹配行回推", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([
		grepMatch("src/a.ts", 5, "hit", { contextBefore: ["a", "b"], contextAfter: ["c"] }),
	]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "hit", context: 1 }, undefined, undefined, ctx));
	ok(text.includes(" 3|a"));
	ok(text.includes(" 4|b"));
	ok(text.includes("*5|hit"));
	ok(text.includes(" 6|c"));
});

test("ffgrep 发送 regex 模式、大小写与排除约束", async () => {
	const cwd = workspace();
	const { finder, calls } = recordingFinder([grepMatch("src/a.ts", 1, "beta")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "beta", path: "src", case: false, exclude: ["test/"], context: 2, limit: 5 },
		undefined,
		undefined,
		ctx,
	);
	strictEqual(calls.length, 1);
	strictEqual(calls[0]!.options.mode, "regex");
	strictEqual(calls[0]!.options.smartCase, false);
	strictEqual(calls[0]!.options.beforeContext, 2);
	strictEqual(calls[0]!.options.afterContext, 2);
	strictEqual(calls[0]!.query, "src/ !test/ (?i)beta");
});

test("ffgrep skip 按文件窗口分页，且单页内每文件截断", async () => {
	const cwd = workspace();
	const { finder, calls } = recordingFinder([
		grepMatch("src/a.ts", 1, "beta"),
		grepMatch("src/a.ts", 2, "beta again"),
		grepMatch("docs/b.md", 1, "beta"),
	]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta", skip: 1 }, undefined, undefined, ctx);
	const text = textOf(result);
	ok(!text.includes("a.ts"));
	ok(text.includes("b.md"));
	strictEqual(detailsOf(result).fileCount, 1);
	ok((calls[0]!.options.pageSize ?? 0) >= 201);
});

test("ffgrep cursor 续页复用查询与分页参数", async () => {
	const cwd = workspace();
	const hashes = { __brand: "GrepCursor", _offset: 3 } as unknown as GrepCursor;
	const pages = [[grepMatch("src/a.ts", 1, "beta")], [grepMatch("src/b.ts", 1, "beta")]];
	const calls: { query: string; options: GrepOptions }[] = [];
	const finder = fakeFinder({
		grep(query: string, options?: GrepOptions) {
			calls.push({ query, options: options ?? {} });
			const index = options?.cursor == null ? 0 : 1;
			const next = index === 0 ? hashes : null;
			return { ok: true, value: grepResult(pages[index] ?? [], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const first = await createGrepTool(runtime).execute("t1", { pattern: "beta", limit: 1 }, undefined, undefined, ctx);
	const firstText = textOf(first);
	const token = /cursor="([^"]+)"/.exec(firstText)?.[1];
	ok(token, `cursor token missing in: ${firstText}`);
	ok(firstText.includes("Showing files 1-1"));
	await createGrepTool(runtime).execute("t2", { pattern: "beta", cursor: token }, undefined, undefined, ctx);
	const last = calls.at(-1)!;
	deepStrictEqual(last.options.cursor, hashes);
	strictEqual(last.options.pageSize, calls[0]!.options.pageSize);
	strictEqual(last.query, calls[0]!.query);
});

test("ffgrep 分页保留已取回但未展示的文件，不跳号", async () => {
	const cwd = workspace();
	const files = Array.from({ length: 201 }, (_, index) => grepMatch(`src/f${String(index).padStart(3, "0")}.ts`, 1, "beta"));
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const start = (options?.cursor as unknown as number | undefined) ?? 0;
			const size = options?.pageSize ?? 200;
			const items = files.slice(start, start + size);
			const next = start + size < files.length ? ((start + size) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(items, next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const seen: string[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 20; page++) {
		const result = await createGrepTool(runtime).execute("t", { pattern: "beta", limit: 20, cursor }, undefined, undefined, ctx);
		const details = detailsOf(result);
		seen.push(...(details.files ?? []));
		cursor = /cursor="([^"]+)"/.exec(textOf(result))?.[1];
		if (cursor === undefined) break;
	}
	deepStrictEqual(seen, files.map((file) => file.relativePath));
});

test("ffgrep cursor 绑定工作区", async () => {
	const cursor = { __brand: "GrepCursor", _offset: 3 } as unknown as GrepCursor;
	const { finder } = recordingFinder([grepMatch("src/a.ts", 1, "beta")], cursor);
	const { runtime } = runtimeWith(finder);
	const first = contextWith(workspace()).ctx;
	const token = /cursor="([^"]+)"/.exec(
		textOf(await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, first)),
	)?.[1];
	ok(token);
	const other = contextWith(workspace()).ctx;
	const continued = await createGrepTool(runtime).execute("t2", { pattern: "beta", cursor: token }, undefined, undefined, other);
	ok(textOf(continued).includes("Unknown cursor"));
});

test("ffgrep 对未知 cursor 报错而不是静默重查", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "beta", cursor: "nope" }, undefined, undefined, ctx));
	ok(text.includes("Unknown cursor"));
});

test("ffgrep 对内部 URL 提示改用内置 grep，不触碰索引", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, acquired } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "beta", path: "skill://foo", case: true, skip: 2 },
		undefined,
		undefined,
		ctx,
	);
	ok(textOf(result).includes("built-in grep"), textOf(result));
	strictEqual(acquired.length, 0);
});

test("ffgrep 对 gitignore:false 与排除条目提示改用内置 grep", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, acquired } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const gitignore = await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "beta", gitignore: false, exclude: ["test/"], context: 3, limit: 5 },
		undefined,
		undefined,
		ctx,
	);
	ok(textOf(gitignore).includes("built-in grep"), textOf(gitignore));
	const excluded = await createGrepTool(runtime).execute("t2", { pattern: "beta", path: "!test" }, undefined, undefined, ctx);
	ok(textOf(excluded).includes("built-in grep"), textOf(excluded));
	strictEqual(acquired.length, 0);
});

test("ffgrep 拒绝 `!` exclude 与尾随分号的多目标", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([grepMatch("src/a.ts", 1, "beta")]);
	const { runtime, acquired } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	for (const params of [{ pattern: "beta", exclude: "!test/" }, { pattern: "beta", path: "src;" }]) {
		const text = textOf(await tool.execute("t", params, undefined, undefined, ctx));
		ok(text.includes("built-in grep"), `${JSON.stringify(params)}: ${text}`);
	}
	strictEqual(acquired.length, 0);
});

test("ffgrep 索引不可用时返回错误提示并记录原因", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, logs } = runtimeWith(finder, { failWith: new Error("native binary missing") });
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	ok(textOf(result).includes("fff index unavailable"), textOf(result));
	ok(textOf(result).includes("built-in grep"), textOf(result));
	ok(logs[0]?.includes("native binary missing"));
});

test("ffgrep FFF 调用报错时返回错误提示", async () => {
	const cwd = workspace();
	const finder = fakeFinder({ grep: () => ({ ok: false, error: "query parse error" }) });
	const { runtime, logs } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	ok(textOf(result).includes("built-in grep"), textOf(result));
	ok(logs[0]?.includes("query parse error"));
});

test("ffgrep 空模式直接报错，不触碰索引", async () => {
	const cwd = workspace();
	const { runtime, acquired } = runtimeWith(fakeFinder());
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "  " }, undefined, undefined, ctx));
	ok(text.includes("Pattern must not be empty"));
	strictEqual(acquired.length, 0);
});

test("ffgrep 显式文件只保留该文件的结果，未收录时提示内置 grep", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([grepMatch("src/other.ts", 1, "beta")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const fallback = await tool.execute("t1", { pattern: "beta", path: "src/a.ts" }, undefined, undefined, ctx);
	const fallbackText = textOf(fallback);
	ok(!fallbackText.includes("other.ts"), fallbackText);
	ok(fallbackText.includes("built-in grep"), fallbackText);
	ok(fallbackText.includes("src/a.ts"), fallbackText);
});

test("ffgrep 显式文件尚未取到时先提示续页，取回后返回命中", async () => {
	const cwd = workspace();
	writeFileSync(join(cwd, "Makefile"), "all:\n\tbeta\n");
	const decoys = [grepMatch("a/Makefile", 1, "beta"), grepMatch("b/Makefile", 1, "beta")];
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const cursor = (options?.cursor as unknown as number | undefined) ?? 0;
			const items = cursor < 4 ? decoys : [grepMatch("Makefile", 2, "beta")];
			const next = cursor < 4 ? ((cursor + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(items, next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", path: "Makefile" }, undefined, undefined, ctx);
	const firstText = textOf(first);
	ok(!firstText.includes("may not be indexed"), firstText);
	ok(!firstText.includes("built-in grep"), firstText);
	ok(!firstText.includes("No matches found"), firstText);
	ok(firstText.includes("more index pages remain"), firstText);
	const token = /cursor="([^"]+)"/.exec(firstText)?.[1];
	ok(token, firstText);
	const second = await tool.execute("t2", { pattern: "beta", cursor: token }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(second).files, ["Makefile"]);
	ok(textOf(second).includes("*2|beta"), textOf(second));
	ok(!textOf(second).includes("may not be indexed"), textOf(second));
});

test("ffgrep 续页不拆分跨页文件的剩余匹配", async () => {
	const cwd = workspace();
	const pages = [
		[grepMatch("src/a.ts", 1, "beta"), grepMatch("src/a.ts", 2, "beta")],
		[grepMatch("src/a.ts", 3, "beta"), grepMatch("src/b.ts", 1, "beta")],
	];
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const index = (options?.cursor as unknown as number | undefined) ?? 0;
			const next = index + 1 < pages.length ? ((index + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(pages[index] ?? [], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", limit: 1 }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(first).files, ["src/a.ts"]);
	strictEqual(detailsOf(first).matchCount, 3);
	const token = /cursor="([^"]+)"/.exec(textOf(first))?.[1];
	ok(token, textOf(first));
	const second = await tool.execute("t2", { pattern: "beta", limit: 1, cursor: token }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(second).files, ["src/b.ts"]);
});

test("ffgrep 大 skip 跨多次取页时不会丢失剩余跳过数量", async () => {
	const cwd = workspace();
	const files = Array.from({ length: 10050 }, (_, index) => grepMatch(`src/f${String(index).padStart(5, "0")}.ts`, 1, "beta"));
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const start = (options?.cursor as unknown as number | undefined) ?? 0;
			const size = options?.pageSize ?? 200;
			const items = files.slice(start, start + size);
			const next = start + size < files.length ? ((start + size) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(items, next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", skip: 10000, limit: 20 }, undefined, undefined, ctx);
	const token = /cursor="([^"]+)"/.exec(textOf(first))?.[1];
	ok(token, textOf(first));
	const second = await tool.execute("t2", { pattern: "beta", limit: 20, cursor: token }, undefined, undefined, ctx);
	strictEqual(detailsOf(second).files?.[0], "src/f10000.ts");
	strictEqual(detailsOf(second).fileCount, 20);
});

test("ffgrep 重试同一 cursor 得到相同页面且不污染已签发状态", async () => {
	const cwd = workspace();
	const pages = [
		[grepMatch("src/a.ts", 1, "beta")],
		[grepMatch("src/b.ts", 1, "beta")],
		[grepMatch("src/b.ts", 2, "beta")],
	];
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const index = (options?.cursor as unknown as number | undefined) ?? 0;
			const next = index + 1 < pages.length ? ((index + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(pages[index] ?? [], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", limit: 1 }, undefined, undefined, ctx);
	const token = /cursor="([^"]+)"/.exec(textOf(first))?.[1];
	ok(token, textOf(first));
	const retried = await tool.execute("t2", { pattern: "beta", limit: 1, cursor: token }, undefined, undefined, ctx);
	const again = await tool.execute("t3", { pattern: "beta", limit: 1, cursor: token }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(retried), detailsOf(again));
	deepStrictEqual(detailsOf(again).files, ["src/b.ts"]);
	strictEqual(detailsOf(again).matchCount, 2);
});

test("ffgrep 拒绝把 ssh:// 目标交给任何工具", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, acquired } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "secret", path: "ssh://host/etc/shadow" },
		undefined,
		undefined,
		ctx,
	);
	ok(textOf(result).includes("built-in grep"), textOf(result));
	strictEqual(acquired.length, 0);
});

test("ffgrep cursor 保留原始 context 与单文件 perFile", async () => {
	const cwd = workspace();
	const calls: { query: string; options: GrepOptions }[] = [];
	const finder = fakeFinder({
		grep(query: string, options?: GrepOptions) {
			calls.push({ query, options: options ?? {} });
			const cursor = (options?.cursor as unknown as number | undefined) ?? 0;
			const next = cursor < 4 ? ((cursor + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult([grepMatch("src/a.ts", cursor + 1, "beta")], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", path: "src/a.ts", context: 2 }, undefined, undefined, ctx);
	const token = /cursor="([^"]+)"/.exec(textOf(first))?.[1];
	ok(token, textOf(first));
	await tool.execute("t2", { pattern: "beta", cursor: token }, undefined, undefined, ctx);
	const last = calls.at(-1)!;
	strictEqual(last.options.beforeContext, 2);
	strictEqual(last.options.afterContext, 2);
	strictEqual(last.options.maxMatchesPerFile, 50);
	strictEqual(last.query, calls[0]!.query);
});

test("ffgrep 到达单文件上限后的续页不重复输出已展示文件", async () => {
	const cwd = workspace();
	const pages = [
		Array.from({ length: 10 }, (_, index) => grepMatch("src/a.ts", index + 1, "beta")),
		[grepMatch("src/a.ts", 11, "beta"), grepMatch("src/b.ts", 1, "beta")],
	];
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const index = (options?.cursor as unknown as number | undefined) ?? 0;
			const next = index + 1 < pages.length ? ((index + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(pages[index] ?? [], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", limit: 1 }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(first).files, ["src/a.ts"]);
	strictEqual(detailsOf(first).matchCount, 10);
	const token = /cursor="([^"]+)"/.exec(textOf(first))?.[1];
	ok(token, textOf(first));
	const second = await tool.execute("t2", { pattern: "beta", limit: 1, cursor: token }, undefined, undefined, ctx);
	deepStrictEqual(detailsOf(second).files, ["src/b.ts"]);
	strictEqual(detailsOf(second).matchCount, 1);
});

test("ffgrep 输出保留 FFF 排序而不是按目录重排", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([
		grepMatch("src/a.ts", 1, "beta"),
		grepMatch("docs/b.md", 1, "beta"),
		grepMatch("src/c.ts", 1, "beta"),
	]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx));
	const positions = ["## a.ts", "## b.md", "## c.ts"].map((name) => text.indexOf(name));
	ok(positions.every((position) => position >= 0), text);
	deepStrictEqual(positions, [...positions].sort((left, right) => left - right));
	strictEqual(text.split("# src/").length - 1, 2);
});

test("ffgrep 大 skip 跨页时不重复计算已跳过的半文件", async () => {
	const cwd = workspace();
	const total = 10050;
	const matches = Array.from({ length: total }, (_, index) =>
		Array.from({ length: index === 0 ? 7 : 10 }, (_, line) =>
			grepMatch(`src/f${String(index).padStart(5, "0")}.ts`, line + 1, "beta"),
		),
	).flat();
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const start = (options?.cursor as unknown as number | undefined) ?? 0;
			const size = options?.pageSize ?? 200;
			const items = matches.slice(start, start + size);
			const next = start + size < matches.length ? ((start + size) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult(items, next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const seen: string[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 60; page++) {
		const params = page === 0 ? { pattern: "beta", skip: 10000, limit: 20 } : { pattern: "beta", cursor };
		const result = await tool.execute("t", params, undefined, undefined, ctx);
		seen.push(...(detailsOf(result).files ?? []));
		cursor = /cursor="([^"]+)"/.exec(textOf(result))?.[1];
		if (cursor === undefined) break;
	}
	const expected = Array.from({ length: total - 10000 }, (_, index) => `src/f${String(10000 + index).padStart(5, "0")}.ts`);
	deepStrictEqual(seen, expected);
});

test("ffgrep 续页文件序号累计且提示中没有重复句点", async () => {
	const cwd = workspace();
	const files = [grepMatch("src/a.ts", 1, "beta"), grepMatch("src/b.ts", 1, "beta"), grepMatch("README.md", 1, "beta")];
	const finder = fakeFinder({
		grep(_query: string, options?: GrepOptions) {
			const cursor = (options?.cursor as unknown as number | undefined) ?? 0;
			const next = cursor + 1 < files.length ? ((cursor + 1) as unknown as GrepCursor) : null;
			return { ok: true, value: grepResult([files[cursor]!], next) };
		},
	});
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGrepTool(runtime);
	const first = await tool.execute("t1", { pattern: "beta", limit: 1 }, undefined, undefined, ctx);
	const firstText = textOf(first);
	ok(firstText.includes("Showing files 1-1 of 3"), firstText);
	ok(!firstText.includes(".."), firstText);
	const token = /cursor="([^"]+)"/.exec(firstText)?.[1];
	ok(token, firstText);
	const second = await tool.execute("t2", { pattern: "beta", limit: 1, cursor: token }, undefined, undefined, ctx);
	const secondText = textOf(second);
	ok(secondText.includes("Showing files 2-2 of 3"), secondText);
	ok(!secondText.includes(".."), secondText);
});
