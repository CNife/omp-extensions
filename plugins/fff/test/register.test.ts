import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, ToolDefinition } from "@oh-my-pi/pi-coding-agent";
import type { FileFinderApi } from "@ff-labs/fff-node";
import { createPlugin } from "../extensions/index.ts";
import type { SdkModule } from "../extensions/sdk.ts";
import { fakeFinder } from "./helpers.ts";

interface Recorder {
	pi: ExtensionAPI;
	tools: ToolDefinition[];
	commands: { name: string; description?: string; handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }[];
	events: string[];
	handlers: Record<string, () => void | Promise<void>>;
}

function recorder(): Recorder {
	const tools: ToolDefinition[] = [];
	const commands: Recorder["commands"] = [];
	const events: string[] = [];
	const handlers: Record<string, () => void | Promise<void>> = {};
	const pi = {
		registerTool: (tool: ToolDefinition) => tools.push(tool),
		registerCommand: (name: string, options: { description?: string; handler: Recorder["commands"][number]["handler"] }) =>
			commands.push({ name, description: options.description, handler: options.handler }),
		on: (event: string, handler: () => void | Promise<void>) => {
			events.push(event);
			handlers[event] = handler;
		},
	} as unknown as ExtensionAPI;
	return { pi, tools, commands, events, handlers };
}

function sdk(find: ReturnType<typeof fakeFinder>): SdkModule {
	return { FileFinder: { create: () => ({ ok: true, value: find }) } } as unknown as SdkModule;
}

function setup(finder: FileFinderApi = fakeFinder()) {
	const rec = recorder();
	const plugin = createPlugin(rec.pi, {
		agentDir: mkdtempSync(join(tmpdir(), "fff-register-")),
		homeDir: "/home/fixture",
		env: {},
		loadSdk: async () => sdk(finder),
	});
	return { rec, finder, plugin };
}

test("只注册 ffgrep 与 fffind，均为 essential + read，绝不覆盖内置 grep/glob/find", () => {
	const { rec } = setup();
	deepStrictEqual(
		rec.tools.map((tool) => tool.name),
		["ffgrep", "fffind"],
	);
	for (const tool of rec.tools) {
		strictEqual(tool.loadMode, "essential");
		strictEqual(tool.approval, "read");
	}
	ok(!rec.tools.some((tool) => ["grep", "glob", "find"].includes(tool.name)));
});

test("ffgrep 注册的参数校验接受只传 pattern", () => {
	const { rec } = setup();
	const grep = rec.tools.find((tool) => tool.name === "ffgrep")!;
	const parsed = (grep.parameters as { parse(value: unknown): { pattern: string; path?: string } }).parse({
		pattern: "beta",
	});
	strictEqual(parsed.pattern, "beta");
	strictEqual(parsed.path, undefined);
});

test("注册 /fff-health 与 /fff-rescan，并订阅 session_shutdown", () => {
	const { rec } = setup();
	deepStrictEqual(
		rec.commands.map((command) => command.name),
		["fff-health", "fff-rescan"],
	);
	ok(rec.events.includes("session_shutdown"));
});

test("/fff-health 报告配置、数据路径与索引状态", async () => {
	const { rec, plugin } = setup();
	const notify = rec.commands[0]!;
	const messages: string[] = [];
	const ctx = { ui: { notify: (text: string) => messages.push(text) } } as unknown as ExtensionCommandContext;
	await notify.handler("", ctx);
	const text = messages.join("\n");
	ok(text.includes("fff: enabled"));
	ok(text.includes(plugin.config.frecencyDb));
	ok(text.includes("not built yet"));
});

test("/fff-rescan 在无索引时清空错误，有索引时触发重扫", async () => {
	let rescans = 0;
	const finder = fakeFinder({ scanFiles: () => (rescans++, { ok: true, value: undefined }) });
	const { rec, plugin } = setup(finder);
	const messages: string[] = [];
	const ctx = { ui: { notify: (text: string) => messages.push(text) } } as unknown as ExtensionCommandContext;
	const rescan = rec.commands[1]!;
	await rescan.handler("", ctx);
	strictEqual(messages.at(-1), "fff: rescan started");
	strictEqual(rescans, 0);
	await plugin.host.acquire("/work");
	await rescan.handler("", ctx);
	strictEqual(messages.at(-1), "fff: rescan started");
	strictEqual(rescans, 1);
});

test("session_shutdown 释放原生实例并清空 cursor", async () => {
	const { rec, plugin } = setup();
	const finder = await plugin.host.acquire("/work");
	strictEqual(finder.isDestroyed, false);
	const token = plugin.cursors.store("ffgrep:/work", { demo: true });
	deepStrictEqual(plugin.cursors.get("ffgrep:/work", token), { demo: true });
	await rec.handlers.session_shutdown?.();
	strictEqual(finder.isDestroyed, true);
	strictEqual(plugin.cursors.get("ffgrep:/work", token), undefined);
	strictEqual(plugin.host.current, null);
});

test("命令上下文没有 notify 时退回 stdout 而不抛错", async () => {
	const { rec } = setup();
	const ctx = {} as unknown as ExtensionCommandContext;
	const original = console.log;
	const lines: string[] = [];
	console.log = (line: string) => lines.push(line);
	try {
		await rec.commands[0]!.handler("", ctx);
		await rec.commands[1]!.handler("", ctx);
	} finally {
		console.log = original;
	}
	ok(lines[0]?.includes("fff: enabled"));
	strictEqual(lines.at(-1), "fff: rescan started");
});
