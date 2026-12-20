#!/usr/bin/env bun
import { createWriteStream, existsSync, mkdirSync, writeFileSync, type WriteStream } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

interface ToolCallSpec {
	name: string;
	arguments: Record<string, unknown>;
}

interface Options {
	entry: string;
	prompts: string[];
	cwd: string;
	home: string;
	artifacts: string;
	selects: string[];
	toolCalls: ToolCallSpec[];
	timeoutSeconds: number;
	fixtureSkill: string | undefined;
}

function usage(): never {
	process.stderr.write(
		"usage: bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry <file> " +
			"(--command </slash> | --prompt <text>)... [--cwd <dir>] [--home <dir>] [--artifacts <dir>] " +
			"[--select <label>]... [--tool-call '<json>']... [--timeout <seconds>] [--fixture-skill <name>]\n" +
			"note: --tool-call entries form a FIFO queue consumed by model turns (--prompt).\n",
	);
	process.exit(2);
}

function parseToolCall(raw: string): ToolCallSpec {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		process.stderr.write(`invalid --tool-call JSON: ${raw}\n`);
		process.exit(2);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		process.stderr.write(`--tool-call requires {"name": "...", "arguments": {...}}: ${raw}\n`);
		process.exit(2);
	}
	const record = parsed as Record<string, unknown>;
	if (typeof record.name !== "string" || record.name.trim() === "") {
		process.stderr.write(`--tool-call requires a non-empty string "name": ${raw}\n`);
		process.exit(2);
	}
	if (
		record.arguments !== undefined &&
		(typeof record.arguments !== "object" || record.arguments === null || Array.isArray(record.arguments))
	) {
		process.stderr.write(`--tool-call "arguments" must be a JSON object: ${raw}\n`);
		process.exit(2);
	}
	const args = record.arguments === undefined ? {} : (record.arguments as Record<string, unknown>);
	return { name: record.name, arguments: args };
}

function parse(): Options {
	const argv = process.argv.slice(2);
	const options: Options = {
		entry: "",
		prompts: [],
		cwd: process.cwd(),
		home: "",
		artifacts: "",
		selects: [],
		toolCalls: [],
		timeoutSeconds: 60,
		fixtureSkill: undefined,
	};
	for (let index = 0; index < argv.length; index++) {
		const flag = argv[index]!;
		const value = argv[index + 1];
		if (!flag.startsWith("--") || flag === "--help" || value === undefined) usage();
		index++;
		switch (flag) {
			case "--entry":
				options.entry = value;
				break;
			case "--command":
				if (!value.startsWith("/")) usage();
				options.prompts.push(value);
				break;
			case "--prompt":
				if (value === "") usage();
				options.prompts.push(value);
				break;
			case "--cwd":
				options.cwd = resolve(value);
				break;
			case "--home":
				options.home = resolve(value);
				break;
			case "--artifacts":
				options.artifacts = resolve(value);
				break;
			case "--select":
				options.selects.push(value);
				break;
			case "--tool-call":
				options.toolCalls.push(parseToolCall(value));
				break;
			case "--timeout":
				options.timeoutSeconds = Number(value);
				break;
			case "--fixture-skill":
				options.fixtureSkill = value;
				break;
			default:
				usage();
		}
	}
	if (options.entry === "" || options.prompts.length === 0) usage();
	if (!Number.isFinite(options.timeoutSeconds) || options.timeoutSeconds <= 0) usage();
	if (options.artifacts === "") {
		options.artifacts = join(
			"/tmp",
			"verify-omp-extensions",
			new Date().toISOString().replace(/[:.]/g, "-"),
		);
	}
	if (options.home === "") options.home = join(options.artifacts, "home");
	options.entry = resolve(options.entry);
	return options;
}

function findRealOmp(): string | null {
	const repoRoot = resolve(dirname(import.meta.path), "../../../..");
	const shimBin = resolve(repoRoot, "node_modules", ".bin");
	const cleanPath = (process.env.PATH ?? "")
		.split(delimiter)
		.filter((dir) => dir !== "" && resolve(dir) !== shimBin)
		.join(delimiter);
	return Bun.which("omp", { PATH: cleanPath });
}

function extractMessageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (typeof part === "string") return part;
			if (typeof part === "object" && part !== null && typeof (part as Record<string, unknown>).text === "string") {
				return (part as Record<string, unknown>).text as string;
			}
			return "";
		})
		.filter((part) => part !== "")
		.join("\n");
}

function closeStream(stream: WriteStream): Promise<void> {
	return new Promise((resolveDone) => {
		if (stream.writableFinished) {
			resolveDone();
			return;
		}
		stream.once("finish", resolveDone);
		stream.once("error", resolveDone);
		stream.end();
	});
}

const options = parse();
if (!existsSync(options.entry)) {
	process.stderr.write(`entry not found: ${options.entry}\n`);
	process.exit(1);
}

const omp = findRealOmp();
if (omp === null) {
	process.stderr.write("omp not found on PATH (excluding node_modules/.bin)\n");
	process.exit(1);
}

if (options.fixtureSkill !== undefined) {
	const dir = join(options.cwd, ".agents", "skills", options.fixtureSkill);
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "SKILL.md"),
		`---\nname: ${options.fixtureSkill}\ndescription: Fixture skill for verification.\n---\n\n# ${options.fixtureSkill}\n`,
	);
}

const agentDir = join(options.home, ".omp", "agent");
mkdirSync(join(agentDir, "config.d"), { recursive: true });
const machine = join(agentDir, "config.d", "machine.yml");
if (!existsSync(machine)) writeFileSync(machine, "{}\n");
mkdirSync(options.artifacts, { recursive: true });

const requestsLog = createWriteStream(join(options.artifacts, "requests.jsonl"));
const pendingToolCalls = [...options.toolCalls];
const toolResults: Array<{ toolCallId: string; content: string }> = [];
const recordedToolCallIds = new Set<string>();
let toolCallCounter = 0;

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(request) {
		const url = new URL(request.url);
		if (url.pathname.endsWith("/models")) {
			return Response.json({
				object: "list",
				data: [{ id: "fake-model", object: "model", owned_by: "fake" }],
			});
		}
		if (!url.pathname.endsWith("/chat/completions")) {
			return new Response("not found", { status: 404 });
		}
		const body = (await request.json()) as {
			stream?: boolean;
			messages?: Array<{ role?: string; tool_call_id?: string; content?: unknown }>;
			tools?: Array<{ function?: { name?: string } }>;
		};
		requestsLog.write(`${JSON.stringify(body)}\n`);

		const messages = Array.isArray(body.messages) ? body.messages : [];
		for (const message of messages) {
			if (message.role === "tool" && typeof message.tool_call_id === "string" && !recordedToolCallIds.has(message.tool_call_id)) {
				recordedToolCallIds.add(message.tool_call_id);
				toolResults.push({
					toolCallId: message.tool_call_id,
					content: extractMessageText(message.content),
				});
			}
		}

		const lastMessage = messages[messages.length - 1];
		const nextToolCall = lastMessage?.role !== "tool" && pendingToolCalls.length > 0 ? pendingToolCalls.shift()! : undefined;
		const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: 0, model: "fake-model" };

		if (nextToolCall !== undefined) {
			toolCallCounter++;
			const callId = `call_fake_${toolCallCounter}`;
			const argsJson = JSON.stringify(nextToolCall.arguments);
			if (body.stream !== true) {
				return Response.json({
					id: "chatcmpl-fake",
					object: "chat.completion",
					created: 0,
					model: "fake-model",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [{ id: callId, type: "function", function: { name: nextToolCall.name, arguments: argsJson } }],
							},
							finish_reason: "tool_calls",
						},
					],
					usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
				});
			}
			const first = {
				...base,
				choices: [
					{
						index: 0,
						delta: {
							role: "assistant",
							tool_calls: [{ index: 0, id: callId, type: "function", function: { name: nextToolCall.name, arguments: argsJson } }],
						},
						finish_reason: null,
					},
				],
			};
			const last = { ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] };
			return new Response(
				`data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`,
				{ headers: { "content-type": "text/event-stream" } },
			);
		}

		if (body.stream !== true) {
			return Response.json({
				id: "chatcmpl-fake",
				object: "chat.completion",
				created: 0,
				model: "fake-model",
				choices: [{ index: 0, message: { role: "assistant", content: "pong" }, finish_reason: "stop" }],
				usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
			});
		}
		const first = {
			...base,
			choices: [{ index: 0, delta: { role: "assistant", content: "pong" }, finish_reason: null }],
		};
		const last = { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };
		return new Response(
			`data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`,
			{ headers: { "content-type": "text/event-stream" } },
		);
	},
});

writeFileSync(
	join(agentDir, "models.yml"),
	[
		"providers:",
		"  fake:",
		`    baseUrl: http://127.0.0.1:${server.port}/v1`,
		"    auth: none",
		"    api: openai-completions",
		"    models:",
		"      - id: fake-model",
		"        name: Fake Model",
		"        reasoning: false",
		"",
	].join("\n"),
);

const proc = Bun.spawn(
	[
		omp,
		"--no-session",
		"--no-extensions",
		"-e",
		options.entry,
		"--mode",
		"rpc-ui",
		"--model",
		"fake/fake-model",
		"--offline",
	],
	{
		cwd: options.cwd,
		env: {
			...process.env,
			HOME: options.home,
			PI_CODING_AGENT_DIR: agentDir,
			PI_NO_TITLE: "1",
		},
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
	},
);

const frames = createWriteStream(join(options.artifacts, "frames.jsonl"));
const stderrLog = createWriteStream(join(options.artifacts, "stderr.log"));
const stderrTask = (async () => {
	for await (const chunk of proc.stderr) stderrLog.write(chunk);
})();

const decoder = new TextDecoder();
const send = (frame: unknown): void => {
	proc.stdin.write(`${JSON.stringify(frame)}\n`);
};
const selects: Array<{ title: string; options: string[]; pick: string | null }> = [];
const notifications: Array<{ message: string; notifyType: string }> = [];
const promptResults: Array<{ agentInvoked?: boolean; status?: string }> = [];
const remainingPrompts = [...options.prompts];
let ready = false;
let promptResult: { agentInvoked?: boolean; status?: string } | null = null;
let promptError: string | null = null;
let timedOut = false;
let interrupted = false;
let buffer = "";
let graceTimer: ReturnType<typeof setTimeout> | null = null;
let killEscalationTimer: ReturnType<typeof setTimeout> | null = null;

const stopProc = (): void => {
	try {
		proc.kill();
	} catch {}
	if (killEscalationTimer === null) {
		killEscalationTimer = setTimeout(() => {
			try {
				proc.kill("SIGKILL");
			} catch {}
		}, 2000);
	}
};

const onSignal = (): void => {
	interrupted = true;
	stopProc();
	server.stop(true);
};
process.once("SIGINT", onSignal);
process.once("SIGTERM", onSignal);

const sendNextPrompt = (): boolean => {
	const next = remainingPrompts.shift();
	if (next === undefined) return false;
	send({ type: "prompt", message: next });
	return true;
};

const timer = setTimeout(() => {
	timedOut = true;
	stopProc();
}, options.timeoutSeconds * 1000);

for await (const chunk of proc.stdout) {
	buffer += decoder.decode(chunk, { stream: true });
	let newline: number;
	while ((newline = buffer.indexOf("\n")) >= 0) {
		const line = buffer.slice(0, newline);
		buffer = buffer.slice(newline + 1);
		if (line.trim() === "") continue;
		frames.write(`${line}\n`);
		let frame: Record<string, unknown>;
		try {
			frame = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue;
		}
		if (frame.type === "ready") {
			if (!ready) {
				ready = true;
				sendNextPrompt();
			}
			continue;
		}
		if (frame.type === "extension_ui_request") {
			const method = frame.method;
			if (method === "notify") {
				notifications.push({
					message: String(frame.message ?? ""),
					notifyType: String(frame.notifyType ?? "info"),
				});
			} else if (method === "select") {
				const pick = options.selects.length > 0 ? options.selects.shift()! : null;
				selects.push({
					title: String(frame.title ?? ""),
					options: Array.isArray(frame.options) ? frame.options.map(String) : [],
					pick,
				});
				if (pick === null) {
					send({ type: "extension_ui_response", id: frame.id, cancelled: true });
				} else {
					send({ type: "extension_ui_response", id: frame.id, value: pick });
				}
			} else if (
				method === "confirm" ||
				method === "input" ||
				method === "editor" ||
				method === "ask" ||
				method === "form"
			) {
				send({ type: "extension_ui_response", id: frame.id, cancelled: true });
			}
			continue;
		}
		if (frame.type === "response" && frame.command === "prompt" && frame.success === false) {
			promptError = String(frame.error ?? "prompt failed");
			stopProc();
			continue;
		}
		if (frame.type === "prompt_result") {
			const current = frame as { agentInvoked?: boolean; status?: string };
			promptResult = current;
			promptResults.push(current);
			if (current.status === "completed" && sendNextPrompt()) continue;
			if (graceTimer !== null) clearTimeout(graceTimer);
			graceTimer = setTimeout(() => stopProc(), 250);
		}
	}
}

clearTimeout(timer);
if (graceTimer !== null) clearTimeout(graceTimer);
if (killEscalationTimer !== null) clearTimeout(killEscalationTimer);
process.off("SIGINT", onSignal);
process.off("SIGTERM", onSignal);
await stderrTask;
const exitCode = await proc.exited;
server.stop(true);
await Promise.all([closeStream(frames), closeStream(requestsLog), closeStream(stderrLog)]);

const summary = {
	entry: options.entry,
	command: options.prompts[0] ?? "",
	prompts: options.prompts,
	cwd: options.cwd,
	home: options.home,
	artifacts: options.artifacts,
	ready,
	selects,
	notifications,
	toolResults,
	promptResult,
	promptResults,
	promptError,
	timedOut,
	interrupted,
	exitCode,
};
writeFileSync(join(options.artifacts, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

console.log(`ready: ${ready}`);
console.log(`selects: ${selects.length}`);
for (const select of selects) console.log(`  pick ${JSON.stringify(select.pick)} in ${JSON.stringify(select.title)}`);
console.log(`notifications: ${notifications.length}`);
console.log(`tool_results: ${toolResults.length}`);
console.log(`prompt_result: ${promptResult?.status ?? "none"}`);
console.log(`artifacts: ${options.artifacts}`);

const allCompleted =
	promptResults.length === options.prompts.length &&
	promptResults.every((result) => result.status === "completed");
const allToolCallsConsumed =
	pendingToolCalls.length === 0 && toolResults.length === options.toolCalls.length;
if (!allToolCallsConsumed) {
	process.stderr.write(
		`unconsumed --tool-call entries: expected ${options.toolCalls.length}, received ${toolResults.length} results (${pendingToolCalls.length} pending)\n`,
	);
}
const ok = ready && promptError === null && allCompleted && allToolCallsConsumed && !timedOut && !interrupted;
process.exit(ok ? 0 : 1);
