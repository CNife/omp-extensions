#!/usr/bin/env bun
import { createWriteStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface Options {
	entry: string;
	command: string;
	cwd: string;
	home: string;
	artifacts: string;
	selects: string[];
	timeoutSeconds: number;
	fixtureSkill: string | undefined;
}

function usage(): never {
	process.stderr.write(
		"usage: bun .agents/skills/verify-omp-extensions/helpers/drive-rpc.ts --entry <file> --command </slash> " +
			"[--cwd <dir>] [--home <dir>] [--artifacts <dir>] [--select <label>]... " +
			"[--timeout <seconds>] [--fixture-skill <name>]\n",
	);
	process.exit(2);
}

function parse(): Options {
	const argv = process.argv.slice(2);
	const options: Options = {
		entry: "",
		command: "",
		cwd: process.cwd(),
		home: "",
		artifacts: "",
		selects: [],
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
				options.command = value;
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
	if (options.entry === "" || !options.command.startsWith("/")) usage();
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

const options = parse();
if (!existsSync(options.entry)) {
	process.stderr.write(`entry not found: ${options.entry}\n`);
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
		const body = (await request.json()) as { stream?: boolean };
		const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: 0, model: "fake-model" };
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

const omp = Bun.which("omp");
if (omp === null) {
	server.stop(true);
	process.stderr.write("omp not found on PATH\n");
	process.exit(1);
}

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
let ready = false;
let promptResult: { agentInvoked?: boolean; status?: string } | null = null;
let promptError: string | null = null;
let timedOut = false;
let buffer = "";

const timer = setTimeout(() => {
	timedOut = true;
	proc.kill();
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
			ready = true;
			send({ type: "prompt", message: options.command });
			continue;
		}
		if (frame.type === "extension_ui_request") {
			const method = frame.method;
			if (method === "select") {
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
			proc.kill();
			continue;
		}
		if (frame.type === "prompt_result") {
			promptResult = frame as { agentInvoked?: boolean; status?: string };
			setTimeout(() => proc.kill(), 250);
		}
	}
}

clearTimeout(timer);
frames.end();
await stderrTask;
stderrLog.end();
const exitCode = await proc.exited;
server.stop(true);

const summary = {
	entry: options.entry,
	command: options.command,
	cwd: options.cwd,
	home: options.home,
	artifacts: options.artifacts,
	ready,
	selects,
	promptResult,
	promptError,
	timedOut,
	exitCode,
};
writeFileSync(join(options.artifacts, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

console.log(`ready: ${ready}`);
console.log(`selects: ${selects.length}`);
for (const select of selects) console.log(`  pick ${JSON.stringify(select.pick)} in ${JSON.stringify(select.title)}`);
console.log(`prompt_result: ${promptResult?.status ?? "none"}`);
console.log(`artifacts: ${options.artifacts}`);

const ok = ready && promptError === null && promptResult?.status === "completed" && !timedOut;
process.exit(ok ? 0 : 1);
