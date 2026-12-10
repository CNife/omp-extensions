import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileItem, SearchOptions } from "@ff-labs/fff-node";
import { createGlobTool } from "../extensions/glob-tool.ts";
import { createGrepTool } from "../extensions/grep-tool.ts";
import { contextWith, detailsOf, fakeFinder, fileItem, runtimeWith, searchResult, textOf } from "./helpers.ts";

function workspace(): string {
	const cwd = mkdtempSync(join(tmpdir(), "fff-glob-"));
	mkdirSync(join(cwd, ".git"));
	mkdirSync(join(cwd, "src"));
	mkdirSync(join(cwd, "docs"));
	writeFileSync(join(cwd, "src", "a.ts"), "export const a = 1;\n");
	writeFileSync(join(cwd, "docs", "b.md"), "# b\n");
	return cwd;
}

function recordingFinder(items: FileItem[], totalMatched = items.length) {
	const globCalls: { pattern: string; options: SearchOptions }[] = [];
	const searchCalls: { query: string; options: SearchOptions }[] = [];
	const finder = fakeFinder({
		glob(pattern: string, options?: SearchOptions) {
			globCalls.push({ pattern, options: options ?? {} });
			return { ok: true, value: searchResult(items, totalMatched) };
		},
		fileSearch(query: string, options?: SearchOptions) {
			searchCalls.push({ query, options: options ?? {} });
			return { ok: true, value: searchResult(items, totalMatched) };
		},
	});
	return { finder, globCalls, searchCalls };
}

test("fffind 通配符走 FFF glob 并按目录树输出", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "*.ts" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "*.ts");
	strictEqual(globCalls[0]!.options.pageSize, 200);
	const text = textOf(result);
	ok(text.includes("# src/"));
	ok(text.includes("a.ts"));
	strictEqual(detailsOf(result).engine, "fff");
});

test("fffind 目录路径展开为递归通配符", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { path: "src" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "src/**/*");
});

test("fffind pattern + path 组合成受限通配符", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("docs/b.md")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { pattern: "*.md", path: "docs" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "docs/*.md");
});

test("fffind 裸片段走 FFF 模糊查找", async () => {
	const cwd = workspace();
	const { finder, searchCalls, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { pattern: "aaa" }, undefined, undefined, ctx);
	strictEqual(searchCalls[0]!.query, "aaa");
	strictEqual(globCalls.length, 0);
});

test("fffind fuzzy 弱命中仍保留整页结果", async () => {
	const cwd = workspace();
	const items = Array.from({ length: 8 }, (_, index) => fileItem(`src/file${index}.ts`));
	const finder = fakeFinder({ fileSearch: () => ({ ok: true, value: searchResult(items) }) });
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "xyz" }, undefined, undefined, ctx);
	strictEqual(detailsOf(result).fileCount, 8);
});

test("fffind hidden:false 过滤点文件", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts"), fileItem("src/.secret.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { path: "src", hidden: false }, undefined, undefined, ctx);
	const files = detailsOf(result).files;
	deepStrictEqual(files, ["src/a.ts"]);
});

test("fffind 分页产生 cursor 并记录 total", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts"), fileItem("src/b.ts")], 5);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "*.ts", limit: 2 }, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("More files available (5 total)"));
	ok(/cursor="([^"]+)"/.test(text));
	strictEqual(detailsOf(result).truncated, true);
});

test("fffind 当前页过滤后为空且仍有结果时提示继续而非最终零结果", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/.secret.ts")], 1_000_000);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute(
		"t1",
		{ pattern: "*.ts", hidden: false, limit: 2 },
		undefined,
		undefined,
		ctx,
	);
	const text = textOf(result);
	ok(!text.includes("No files found matching pattern"), text);
	ok(text.includes("more index pages remain"), text);
	ok(/cursor="([^"]+)"/.test(text), text);
	strictEqual(detailsOf(result).truncated, true);
});

test("fffind 非 git 工作区默认请求隐藏文件时提示内置 glob", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "fff-nogit-"));
	writeFileSync(join(cwd, ".env"), "SECRET=1\n");
	const { finder, globCalls, searchCalls } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGlobTool(runtime);
	const hidden = await tool.execute("t1", { pattern: "**/*" }, undefined, undefined, ctx);
	ok(textOf(hidden).includes("built-in glob"), textOf(hidden));
	strictEqual(globCalls.length, 0);
	await tool.execute("t2", { pattern: "guide" }, undefined, undefined, ctx);
	strictEqual(searchCalls.length, 1);
});

test("fffind cursor 绑定工具与工作区", async () => {
	const first = workspace();
	const second = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts")], 5);
	const { runtime } = runtimeWith(finder);
	const firstCtx = contextWith(first).ctx;
	const result = await createGlobTool(runtime).execute("t1", { pattern: "*.ts", limit: 1 }, undefined, undefined, firstCtx);
	const token = /cursor="([^"]+)"/.exec(textOf(result))?.[1];
	ok(token);
	const { ctx: otherCtx } = contextWith(second);
	const continued = await createGlobTool(runtime).execute("t2", { pattern: "*.ts", cursor: token }, undefined, undefined, otherCtx);
	ok(textOf(continued).includes("Unknown cursor"));
	const { ctx: grepCtx } = contextWith(first);
	const grepResult = await createGrepTool(runtime).execute("t3", { pattern: "beta", cursor: token }, undefined, undefined, grepCtx);
	ok(textOf(grepResult).includes("Unknown cursor"));
});

test("fffind 多模式与 brace 交替提示内置 glob", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGlobTool(runtime);
	for (const params of [
		{ path: "src;docs" },
		{ path: "src;" },
		{ pattern: "*.{ts,tsx}" },
		{ pattern: "*.ts;*.md" },
		{ pattern: "src/a.ts:10-20" },
		{ pattern: "src/a.ts:raw" },
	]) {
		const text = textOf(await tool.execute("t", params, undefined, undefined, ctx));
		ok(text.includes("built-in glob"), `${JSON.stringify(params)}: ${text}`);
	}
	strictEqual(globCalls.length, 0);
});

test("fffind gitignore:false 提示内置 glob", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute(
		"t1",
		{ pattern: "*.md", path: "docs", gitignore: false },
		undefined,
		undefined,
		ctx,
	);
	ok(textOf(result).includes("built-in glob"), textOf(result));
	strictEqual(globCalls.length, 0);
});

test("fffind 空结果给出明确文案", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGlobTool(runtime).execute("t1", { pattern: "*.rs" }, undefined, undefined, ctx));
	strictEqual(text, "No files found matching pattern");
});

test("fffind 显式文件无结果时提示可能未收录并指向内置 glob", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { path: "src/a.ts" }, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("built-in glob"), text);
	ok(text.includes("src/a.ts"), text);
});

test("fffind 独立目标在工作区外时提示内置 glob", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGlobTool(runtime);
	const absolute = await tool.execute("t1", { path: "src", pattern: "/tmp/elsewhere/*.ts" }, undefined, undefined, ctx);
	ok(textOf(absolute).includes("built-in glob"), textOf(absolute));
	const tilde = await tool.execute("t2", { path: "src", pattern: "~/shared/*.ts" }, undefined, undefined, ctx);
	ok(textOf(tilde).includes("built-in glob"), textOf(tilde));
	strictEqual(globCalls.length, 0);
});

test("fffind 拒绝把 ssh:// 目标交给任何工具", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const tool = createGlobTool(runtime);
	for (const params of [{ path: "ssh://host/etc" }, { pattern: "ssh://host/*.ts" }]) {
		const text = textOf(await tool.execute("t1", params, undefined, undefined, ctx));
		ok(text.includes("built-in glob"), `${JSON.stringify(params)}: ${text}`);
	}
});

test("fffind 索引不可用时返回错误提示并记录原因", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime, logs } = runtimeWith(finder, { failWith: new Error("native binary missing") });
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "*.ts" }, undefined, undefined, ctx);
	ok(textOf(result).includes("fff index unavailable"), textOf(result));
	ok(textOf(result).includes("built-in glob"), textOf(result));
	ok(logs[0]?.includes("native binary missing"));
});

test("fffind 输出保留 FFF 排序而不是按目录重排", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts"), fileItem("docs/b.md"), fileItem("src/c.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGlobTool(runtime).execute("t1", { pattern: "*.ts" }, undefined, undefined, ctx));
	const positions = ["a.ts", "b.md", "c.ts"].map((name) => text.indexOf(name));
	ok(positions.every((position) => position >= 0), text);
	deepStrictEqual(positions, [...positions].sort((left, right) => left - right));
});

test("fffind 根目录文件跟在子目录之后时有显式根标题", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts"), fileItem("README.md")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGlobTool(runtime).execute("t1", { pattern: "**/*" }, undefined, undefined, ctx));
	const rootMarker = text.indexOf("# ./");
	ok(rootMarker >= 0, text);
	ok(text.indexOf("# src/") < rootMarker, text);
	ok(text.indexOf("README.md") > rootMarker, text);
	ok(!text.slice(text.indexOf("# src/"), rootMarker).includes("README.md"), text);
});
