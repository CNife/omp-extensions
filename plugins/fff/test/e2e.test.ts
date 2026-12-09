import { ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@oh-my-pi/pi-coding-agent";
import { binaryExists } from "@ff-labs/fff-node";
import { createPlugin } from "../extensions/index.ts";
import { contextWith, detailsOf, textOf } from "./helpers.ts";

function fixtureRepo(): string {
	const root = mkdtempSync(join(tmpdir(), "fff-e2e-"));
	mkdirSync(join(root, "src", "deep"), { recursive: true });
	mkdirSync(join(root, "docs"), { recursive: true });
	writeFileSync(join(root, "src", "alpha.ts"), "export function alpha() {\n\treturn 1;\n}\n");
	writeFileSync(join(root, "src", "deep", "beta.ts"), "const beta = 2;\nconst betaAgain = 3;\n");
	writeFileSync(join(root, "docs", "guide.md"), "# guide\nbeta example\n");
	writeFileSync(join(root, ".env"), "SECRET=1\n");
	const env = { ...process.env };
	for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) delete env[key];
	const git = spawnSync("git", ["init", "-q", root], { env });
	if (git.status !== 0) throw new Error(`git init failed: ${git.stderr.toString()}`);
	return root;
}

function setup(root: string) {
	const tools = new Map<string, ToolDefinition>();
	const pi = {
		registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
		registerCommand: () => {},
		on: () => {},
	} as unknown as ExtensionAPI;
	const plugin = createPlugin(pi, {
		agentDir: join(root, "agent"),
		homeDir: "/home/unrelated-fixture",
		env: {},
	});
	return { plugin, tools };
}

test("真实 fff-node：ffgrep 命中文件内容并按 frecency 顺序输出", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const { ctx } = contextWith(root);
	const grep = tools.get("ffgrep")!;
	const result = await grep.execute("e2e-grep", { pattern: "beta" } as never, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("beta"), text);
	ok(text.includes("src/deep/beta.ts") || text.includes("beta.ts"), text);
	strictEqual(detailsOf(result).engine, "fff");
	ok((detailsOf(result).fileCount ?? 0) >= 1);
	await plugin.host.acquire(root);
	strictEqual(plugin.host.current?.isDestroyed, false);
	plugin.host.destroy();
});

test("真实 fff-node：fffind 通配符与模糊查找都返回路径", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const glob = tools.get("fffind")!;
	const { ctx } = contextWith(root);
	const wildcard = await glob.execute("e2e-glob", { pattern: "**/*.ts" } as never, undefined, undefined, ctx);
	const wildcardText = textOf(wildcard);
	ok(wildcardText.includes("alpha.ts"), wildcardText);
	ok(wildcardText.includes("beta.ts"), wildcardText);
	const fuzzy = await glob.execute("e2e-glob-fuzzy", { pattern: "guide" } as never, undefined, undefined, ctx);
	ok(textOf(fuzzy).includes("guide.md"), textOf(fuzzy));
	const hidden = await glob.execute("e2e-glob-hidden", { pattern: "**/*" } as never, undefined, undefined, ctx);
	ok(textOf(hidden).includes(".env"), textOf(hidden));
	plugin.host.destroy();
});

test("真实 fff-node：ffgrep 上下文与 skip 分页可用", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const grep = tools.get("ffgrep")!;
	const { ctx } = contextWith(root);
	const withContext = await grep.execute("e2e-context", { pattern: "betaAgain", context: 1 } as never, undefined, undefined, ctx);
	const text = textOf(withContext);
	ok(text.includes("*2|const betaAgain = 3;"), text);
	ok(text.includes(" 1|const beta = 2;"), text);
	const skipped = await grep.execute("e2e-skip", { pattern: "beta", skip: 5 } as never, undefined, undefined, ctx);
	strictEqual(textOf(skipped), "No matches found");
	plugin.host.destroy();
});

test("真实 fff-node：内部 URL 提示改用内置 grep", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const grep = tools.get("ffgrep")!;
	const { ctx } = contextWith(root);
	const result = await grep.execute("e2e-unsupported", { pattern: "beta", path: "help://read/urls" } as never, undefined, undefined, ctx);
	ok(textOf(result).includes("built-in grep"), textOf(result));
	strictEqual(plugin.host.current, null);
	plugin.host.destroy();
});

test("真实 fff-node：cwd 为 $HOME 时提示内置工具，不建索引", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const tools = new Map<string, ToolDefinition>();
	const pi = {
		registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
		registerCommand: () => {},
		on: () => {},
	} as unknown as ExtensionAPI;
	const plugin = createPlugin(pi, { agentDir: join(root, "agent"), homeDir: root, env: {} });
	const { ctx } = contextWith(root);
	const grep = tools.get("ffgrep")!;
	const result = await grep.execute("e2e-home", { pattern: "beta" } as never, undefined, undefined, ctx);
	ok(textOf(result).includes("built-in grep"), textOf(result));
	strictEqual(plugin.host.current, null);
});

test("真实 fff-node：无扩展名显式文件只返回该文件命中", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	writeFileSync(join(root, "Makefile"), "beta target\n");
	writeFileSync(join(root, "src", "other.ts"), "const beta = 9;\n");
	const { plugin, tools } = setup(root);
	const { ctx } = contextWith(root);
	const grep = tools.get("ffgrep")!;
	const text = textOf(await grep.execute("e2e-noext", { pattern: "beta", path: "Makefile" } as never, undefined, undefined, ctx));
	ok(text.includes("Makefile"), text);
	ok(text.includes("beta target"), text);
	ok(!text.includes("other.ts"), text);
	ok(!text.includes("beta.ts"), text);
	ok(!text.includes("built-in grep"), text);
	plugin.host.destroy();
});

test("真实 fff-node：显式指定被 ignore 的文件时提示内置工具", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	writeFileSync(join(root, ".gitignore"), "generated.txt\n");
	writeFileSync(join(root, "generated.txt"), "beta from generated\n");
	const { plugin, tools } = setup(root);
	const { ctx } = contextWith(root);
	const grep = tools.get("ffgrep")!;
	const grepText = textOf(
		await grep.execute("e2e-unindexed-grep", { pattern: "beta", path: "generated.txt" } as never, undefined, undefined, ctx),
	);
	ok(!grepText.includes("beta from generated"), grepText);
	ok(grepText.includes("built-in grep"), grepText);
	const scoped = textOf(
		await grep.execute("e2e-single-file", { pattern: "beta", path: "src/deep/beta.ts" } as never, undefined, undefined, ctx),
	);
	ok(scoped.includes("const beta = 2;"), scoped);
	ok(!scoped.includes("guide.md"), scoped);
	ok(!scoped.includes("built-in grep"), scoped);
	const glob = tools.get("fffind")!;
	const globText = textOf(await glob.execute("e2e-unindexed-glob", { path: "generated.txt" } as never, undefined, undefined, ctx));
	ok(globText.includes("built-in glob"), globText);
	plugin.host.destroy();
});
