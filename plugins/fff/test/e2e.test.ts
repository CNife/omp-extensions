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
	const git = spawnSync("git", ["init", "-q", root]);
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

test("真实 fff-node：grep 命中文件内容并按 frecency 顺序输出", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const { ctx, nativeCalls } = contextWith(root);
	const grep = tools.get("grep")!;
	const result = await grep.execute("e2e-grep", { pattern: "beta" } as never, undefined, undefined, ctx);
	const text = textOf(result);
	ok(text.includes("beta"), text);
	ok(text.includes("src/deep/beta.ts") || text.includes("beta.ts"), text);
	strictEqual(nativeCalls.length, 0);
	strictEqual(detailsOf(result).engine, "fff");
	ok((detailsOf(result).fileCount ?? 0) >= 1);
	await plugin.host.acquire(root);
	strictEqual(plugin.host.current?.isDestroyed, false);
	plugin.host.destroy();
});

test("真实 fff-node：glob 通配符与模糊查找都返回路径", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const glob = tools.get("glob")!;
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

test("真实 fff-node：grep 上下文与 skip 分页可用", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const grep = tools.get("grep")!;
	const { ctx } = contextWith(root);
	const withContext = await grep.execute("e2e-context", { pattern: "betaAgain", context: 1 } as never, undefined, undefined, ctx);
	const text = textOf(withContext);
	ok(text.includes("*2|const betaAgain = 3;"), text);
	ok(text.includes(" 1|const beta = 2;"), text);
	const skipped = await grep.execute("e2e-skip", { pattern: "beta", skip: 5 } as never, undefined, undefined, ctx);
	strictEqual(textOf(skipped), "No matches found");
	plugin.host.destroy();
});

test("真实 fff-node：内部 URL 与不可用参数回落原生实现", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const { plugin, tools } = setup(root);
	const grep = tools.get("grep")!;
	const { ctx, nativeCalls } = contextWith(root);
	const result = await grep.execute("e2e-fallback", { pattern: "beta", path: "help://read/urls" } as never, undefined, undefined, ctx);
	strictEqual(textOf(result), "native result");
	strictEqual(nativeCalls.length, 1);
	plugin.host.destroy();
});

test("真实 fff-node：cwd 为 $HOME 时直接回落，不建索引", { skip: !binaryExists() }, async () => {
	const root = fixtureRepo();
	const tools = new Map<string, ToolDefinition>();
	const pi = {
		registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
		registerCommand: () => {},
		on: () => {},
	} as unknown as ExtensionAPI;
	const plugin = createPlugin(pi, { agentDir: join(root, "agent"), homeDir: root, env: {} });
	const { ctx, nativeCalls } = contextWith(root);
	const grep = tools.get("grep")!;
	await grep.execute("e2e-home", { pattern: "beta" } as never, undefined, undefined, ctx);
	strictEqual(nativeCalls.length, 1);
	strictEqual(plugin.host.current, null);
});
