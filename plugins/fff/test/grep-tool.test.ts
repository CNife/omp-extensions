import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrepCursor, GrepOptions } from "@ff-labs/fff-node";
import { createGrepTool } from "../extensions/grep-tool.ts";
import { contextWith, detailsOf, fakeFinder, grepMatch, grepResult, runtimeWith, textOf } from "./helpers.ts";

function workspace(): string {
	const cwd = mkdtempSync(join(tmpdir(), "fff-grep-"));
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src", "a.ts"), "const beta = 1;\n");
	return cwd;
}

function recordingFinder(items: ReturnType<typeof grepMatch>[], nextCursor: GrepCursor | null = null) {
	const calls: { query: string; options: GrepOptions }[] = [];
	const finder = fakeFinder({
		grep(query: string, options?: GrepOptions) {
			calls.push({ query, options: options ?? {} });
			return { ok: true, value: grepResult(items, nextCursor) };
		},
	});
	return { finder, calls };
}

test("grep 走 FFF：git-aware 文件头、行号、分组树", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([
		grepMatch("src/a.ts", 2, "const beta = 1;", { gitStatus: "modified" }),
		grepMatch("docs/b.md", 1, "beta doc"),
	]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("# src/"));
	ok(text.includes("## a.ts  [modified in git]"));
	ok(text.includes("*2|const beta = 1;"));
	ok(text.includes("## b.md"));
	ok(text.indexOf("# src/") < text.indexOf("# docs/"));
	strictEqual(nativeCalls.length, 0);
	strictEqual(detailsOf(result).engine, "fff");
	strictEqual(detailsOf(result).fileCount, 2);
});

test("grep 上下文行号从匹配行回推", async () => {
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

test("grep 发送 regex 模式、大小写与排除约束", async () => {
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

test("grep skip 按文件窗口分页，且单页内每文件截断", async () => {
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

test("grep cursor 续页复用查询与分页参数", async () => {
	const cwd = workspace();
	const cursor = { __brand: "GrepCursor", _offset: 3 } as unknown as GrepCursor;
	const { finder, calls } = recordingFinder([grepMatch("src/a.ts", 1, "beta")], cursor);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const first = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	const firstText = textOf(first);
	const token = /cursor="([^"]+)"/.exec(firstText)?.[1];
	ok(token, `cursor token missing in: ${firstText}`);
	ok(firstText.includes("Showing files 1-1"));
	await createGrepTool(runtime).execute("t2", { pattern: "beta", cursor: token }, undefined, undefined, ctx);
	const last = calls.at(-1)!;
	deepStrictEqual(last.options.cursor, cursor);
	strictEqual(last.options.pageSize, calls[0]!.options.pageSize);
	strictEqual(last.query, calls[0]!.query);
});

test("grep 分页保留已取回但未展示的文件，不跳号", async () => {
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

test("grep cursor 绑定工作区", async () => {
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

test("grep 对未知 cursor 报错而不是静默重查", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "beta", cursor: "nope" }, undefined, undefined, ctx));
	ok(text.includes("Unknown cursor"));
});

test("grep 内部 URL 无损回落原生，参数原样传递", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "beta", path: "skill://foo", case: true, skip: 2 },
		undefined,
		undefined,
		ctx,
	);
	strictEqual(textOf(result), "native result");
	deepStrictEqual(nativeCalls, [{ pattern: "beta", path: "skill://foo", case: true, skip: 2 }]);
});

test("grep 回落时把 exclude 映射成原生 ! 条目，并丢弃 FFF 专属参数", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	await createGrepTool(runtime).execute(
		"t1",
		{ pattern: "beta", gitignore: false, exclude: ["test/"], context: 3, limit: 5 },
		undefined,
		undefined,
		ctx,
	);
	deepStrictEqual(nativeCalls, [{ pattern: "beta", path: "!test/", gitignore: false }]);
});

test("grep 索引不可用时回落原生并记录一次原因", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, logs } = runtimeWith(finder, { failWith: new Error("native binary missing") });
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	strictEqual(textOf(result), "native result");
	strictEqual(nativeCalls.length, 1);
	ok(logs[0]?.includes("native binary missing"));
});

test("grep FFF 调用报错时回落原生", async () => {
	const cwd = workspace();
	const finder = fakeFinder({ grep: () => ({ ok: false, error: "query parse error" }) });
	const { runtime, logs } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	await createGrepTool(runtime).execute("t1", { pattern: "beta" }, undefined, undefined, ctx);
	strictEqual(nativeCalls.length, 1);
	ok(logs[0]?.includes("query parse error"));
});

test("grep 空模式直接报错，不触碰索引", async () => {
	const cwd = workspace();
	const { runtime, acquired } = runtimeWith(fakeFinder());
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGrepTool(runtime).execute("t1", { pattern: "  " }, undefined, undefined, ctx));
	ok(text.includes("Pattern must not be empty"));
	strictEqual(acquired.length, 0);
});

test("grep 显式文件在 FFF 零命中时回落原生", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGrepTool(runtime).execute("t1", { pattern: "beta", path: "src/a.ts" }, undefined, undefined, ctx);
	strictEqual(textOf(result), "native result");
	deepStrictEqual(nativeCalls, [{ pattern: "beta", path: "src/a.ts" }]);
});
