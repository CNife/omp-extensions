import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SearchOptions } from "@ff-labs/fff-node";
import { createGlobTool } from "../extensions/glob-tool.ts";
import { contextWith, detailsOf, fakeFinder, fileItem, runtimeWith, searchResult, textOf } from "./helpers.ts";

function workspace(): string {
	const cwd = mkdtempSync(join(tmpdir(), "fff-glob-"));
	mkdirSync(join(cwd, "src"));
	mkdirSync(join(cwd, "docs"));
	writeFileSync(join(cwd, "src", "a.ts"), "export const a = 1;\n");
	writeFileSync(join(cwd, "docs", "b.md"), "# b\n");
	return cwd;
}

function recordingFinder(items: ReturnType<typeof fileItem>[], totalMatched = items.length) {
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

test("glob 通配符走 FFF glob 并按目录树输出", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "*.ts" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "*.ts");
	strictEqual(globCalls[0]!.options.pageSize, 200);
	strictEqual(nativeCalls.length, 0);
	const text = textOf(result);
	ok(text.includes("# src/"));
	ok(text.includes("a.ts"));
	strictEqual(detailsOf(result).engine, "fff");
});

test("glob 目录路径展开为递归通配符", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { path: "src" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "src/**/*");
});

test("glob pattern + path 组合成受限通配符", async () => {
	const cwd = workspace();
	const { finder, globCalls } = recordingFinder([fileItem("docs/b.md")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { pattern: "*.md", path: "docs" }, undefined, undefined, ctx);
	strictEqual(globCalls[0]!.pattern, "docs/*.md");
});

test("glob 裸片段走 FFF 模糊查找", async () => {
	const cwd = workspace();
	const { finder, searchCalls, globCalls } = recordingFinder([fileItem("src/a.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { pattern: "aaa" }, undefined, undefined, ctx);
	strictEqual(searchCalls[0]!.query, "aaa");
	strictEqual(globCalls.length, 0);
});

test("glob fuzzy 弱命中时只保留少量样本", async () => {
	const cwd = workspace();
	const items = Array.from({ length: 8 }, (_, index) => fileItem(`src/file${index}.ts`));
	const finder = fakeFinder({ fileSearch: () => ({ ok: true, value: searchResult(items) }) });
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { pattern: "xyz" }, undefined, undefined, ctx);
	strictEqual(detailsOf(result).fileCount, 5);
});

test("glob hidden:false 过滤点文件", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([fileItem("src/a.ts"), fileItem("src/.secret.ts")]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { path: "src", hidden: false }, undefined, undefined, ctx);
	const files = detailsOf(result).files;
	deepStrictEqual(files, ["src/a.ts"]);
});

test("glob 分页产生 cursor 并记录 total", async () => {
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

test("glob 多模式/brace 回落原生，参数映射到 path", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	await createGlobTool(runtime).execute("t1", { path: "src;docs" }, undefined, undefined, ctx);
	deepStrictEqual(nativeCalls, [{ path: "src;docs" }]);
	await createGlobTool(runtime).execute("t2", { pattern: "*.{ts,tsx}" }, undefined, undefined, ctx);
	deepStrictEqual(nativeCalls[1], { path: "*.{ts,tsx}" });
});

test("glob pattern 与 path 在回落时合并", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	await createGlobTool(runtime).execute(
		"t1",
		{ pattern: "*.md", path: "docs", gitignore: false },
		undefined,
		undefined,
		ctx,
	);
	deepStrictEqual(nativeCalls, [{ path: "docs/*.md", gitignore: false }]);
});

test("glob 空结果给出明确文案", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx } = contextWith(cwd);
	const text = textOf(await createGlobTool(runtime).execute("t1", { pattern: "*.rs" }, undefined, undefined, ctx));
	strictEqual(text, "No files found matching pattern");
});

test("glob 显式文件在 FFF 无结果时回落原生", async () => {
	const cwd = workspace();
	const { finder } = recordingFinder([]);
	const { runtime } = runtimeWith(finder);
	const { ctx, nativeCalls } = contextWith(cwd);
	const result = await createGlobTool(runtime).execute("t1", { path: "src/a.ts" }, undefined, undefined, ctx);
	strictEqual(textOf(result), "native result");
	deepStrictEqual(nativeCalls, [{ path: "src/a.ts" }]);
});
