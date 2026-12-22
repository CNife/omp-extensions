#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { realOmp } from "./host.ts";
import { plugins, ROOT } from "./plugins.ts";

const LOAD_FAILURE = "Failed to load extension";
const TIMEOUT_MS = 60_000;

function requireOmp(): string {
  const omp = realOmp();
  if (omp === null) {
    console.error("失败 未在 PATH 上找到 omp（已排除 node_modules/.bin）：冒烟需要用户实际安装的 omp。");
    process.exit(1);
  }
  return omp;
}

interface LoadResult {
  ok: boolean;
  reason?: string;
}

interface RpcFrame {
  type?: string;
  commands?: { name?: string }[];
}

function parseFrames(stdout: string): RpcFrame[] {
  const frames: RpcFrame[] = [];
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const frame = JSON.parse(line) as RpcFrame;
      if (frame !== null && typeof frame === "object") frames.push(frame);
    } catch {
      continue;
    }
  }
  return frames;
}

async function smokeEntry(omp: string, entryPath: string): Promise<LoadResult> {
  const proc = Bun.spawn([omp, "--no-extensions", "-e", entryPath, "--mode", "rpc", "--no-ui"], {
    cwd: ROOT,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), TIMEOUT_MS);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).finally(() => clearTimeout(timer));

  if (exitCode !== 0) return { ok: false, reason: `omp 退出码 ${exitCode}` };
  const frames = parseFrames(stdout);
  if (!frames.some((frame) => frame.type === "ready")) return { ok: false, reason: "stdout 没有 rpc ready" };
  if (stderr.includes(LOAD_FAILURE)) {
    return { ok: false, reason: stderr.split("\n").find((line) => line.includes(LOAD_FAILURE)) ?? LOAD_FAILURE };
  }

  const available = new Set<string>();
  for (const frame of frames) {
    if (frame.type !== "available_commands_update") continue;
    for (const command of frame.commands ?? []) {
      if (typeof command.name === "string") available.add(command.name);
    }
  }
  const source = readFileSync(entryPath, "utf8");
  const missing = [...source.matchAll(/registerCommand\(\s*["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((command) => !available.has(command));
  if (missing.length > 0) {
    return { ok: false, reason: `命令未注册：${missing.join(", ")}` };
  }
  return { ok: true };
}

const failures: string[] = [];
let checked = 0;
const omp = requireOmp();

for (const plugin of plugins()) {
  if (plugin.extensionEntries.length === 0) {
    console.log(`跳过 plugins/${plugin.name}（仅技能插件，无扩展入口）`);
    continue;
  }
  for (const entry of plugin.extensionEntries) {
    const entryPath = resolve(join(plugin.dir, entry));
    const label = `plugins/${plugin.name} ${entry}`;
    if (!existsSync(entryPath)) {
      failures.push(`${label}: 入口文件不存在`);
      console.error(`失败 ${label}: 入口文件不存在`);
      continue;
    }
    const started = Bun.nanoseconds();
    const result = await smokeEntry(omp, entryPath);
    const elapsed = ((Bun.nanoseconds() - started) / 1e6).toFixed(0);
    checked++;
    if (result.ok) {
      console.log(`通过 ${label}（${elapsed}ms）`);
    } else {
      failures.push(`${label}: ${result.reason}`);
      console.error(`失败 ${label}: ${result.reason}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`\n冒烟未通过（${failures.length} 项）。`);
  process.exit(1);
}
console.log(`\n冒烟通过（${checked} 个入口）。`);
