import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROOT } from "./plugins.ts";

const dirs: string[] = [];

const FAKE_OMP = `#!/usr/bin/env bun
import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
const index = args.indexOf("-e");
const entry = index === -1 ? "" : args[index + 1];
const source = entry === "" ? "" : readFileSync(entry, "utf8");
const names = [...source.matchAll(/registerCommand\\(\\s*["']([^"']+)["']/g)].map((match) => match[1]);
const mode = process.env.FAKE_OMP_MODE ?? "ok";
if (mode === "no-ready") {
  process.stdout.write(JSON.stringify({ type: "available_commands_update", commands: names.map((name) => ({ name })) }) + "\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({ type: "ready", protocolVersion: 1 }) + "\\n");
if (mode === "load-failure") process.stderr.write("Failed to load extension fake\\n");
if (mode === "commands-elsewhere") {
  for (const name of names) process.stdout.write(JSON.stringify({ type: "other", name }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "available_commands_update", commands: [] }) + "\\n");
  process.exit(0);
}
const commands = mode === "missing-command" ? [] : names.map((name) => ({ name }));
process.stdout.write(JSON.stringify({ type: "available_commands_update", commands }) + "\\n");
`;

function fakeBin(): string {
  const dir = mkdtempSync(join(tmpdir(), "omp-smoke-"));
  dirs.push(dir);
  const script = join(dir, "omp");
  writeFileSync(script, FAKE_OMP);
  chmodSync(script, 0o755);
  return dir;
}

function runSmoke(mode: string): { exitCode: number; stdout: string; stderr: string } {
  const bin = fakeBin();
  const proc = Bun.spawnSync(["bun", join(ROOT, "scripts/smoke.ts")], {
    cwd: ROOT,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, FAKE_OMP_MODE: mode },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

test("冒烟通过：ready 帧且命令出现在 available_commands_update", () => {
  const result = runSmoke("ok");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain("冒烟通过（");
  expect(result.stdout).toContain("跳过 plugins/howto-skills");
});

test("命令只在非命令帧出现时失败", () => {
  const result = runSmoke("commands-elsewhere");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("命令未注册");
  expect(result.stdout).not.toContain("冒烟通过");
});

test("命令缺失时失败", () => {
  const result = runSmoke("missing-command");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("命令未注册");
});

test("加载失败时即使 ready 与命令齐全也失败", () => {
  const result = runSmoke("load-failure");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("Failed to load extension");
});

test("缺少 ready 帧时失败", () => {
  const result = runSmoke("no-ready");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("stdout 没有 rpc ready");
});
