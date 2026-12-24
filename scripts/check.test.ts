import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runChecks } from "./check.ts";

const roots: string[] = [];

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "omp-check-"));
  roots.push(root);
  write(join(root, "AGENTS.md"), "# AGENTS\n\n[demo](plugins/demo/README.md) skill://demo-skill\n");
  write(
    join(root, ".omp-plugin/marketplace.json"),
    JSON.stringify({
      name: "omp-extensions",
      plugins: [{ name: "demo", source: "./plugins/demo", version: "1.0.0", description: "demo" }],
    }),
  );
  write(
    join(root, "plugins/demo/package.json"),
    JSON.stringify({
      name: "demo",
      version: "1.0.0",
      omp: { extensions: ["./extensions/index.ts"], skills: ["./skills"] },
    }),
  );
  write(join(root, "plugins/demo/README.md"), "# demo\n");
  write(join(root, "plugins/demo/extensions/index.ts"), "export default function demo(): void {}\n");
  write(
    join(root, "plugins/demo/skills/demo-skill/SKILL.md"),
    "---\nname: demo-skill\ndescription: demo skill\n---\n# Demo\n",
  );
  return root;
}

function updateJson(path: string, mutate: (value: Record<string, any>) => void): void {
  const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
  mutate(value);
  writeFileSync(path, JSON.stringify(value));
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

test("完整夹具通过全部检查", () => {
  const result = runChecks(fixture());
  expect(result.errors).toEqual([]);
});

test("缺少 README 报错", () => {
  const root = fixture();
  rmSync(join(root, "plugins/demo/README.md"));
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("README.md"))).toBe(true);
});

test("包名与目录名不一致报错", () => {
  const root = fixture();
  updateJson(join(root, "plugins/demo/package.json"), (value) => {
    value.name = "other";
  });
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("package.json 的 name other"))).toBe(true);
});

test("未注册插件或 source 指向别处报错", () => {
  const root = fixture();
  updateJson(join(root, ".omp-plugin/marketplace.json"), (value) => {
    value.plugins[0].source = "./plugins/elsewhere";
  });
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("应指向 plugins/demo"))).toBe(true);
  expect(result.errors.some((error) => error.includes("未注册的插件目录"))).toBe(true);
});

test("扩展入口缺失报错", () => {
  const root = fixture();
  rmSync(join(root, "plugins/demo/extensions/index.ts"));
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("扩展入口 ./extensions/index.ts 不存在"))).toBe(true);
});

test("技能目录未声明或技能缺 SKILL.md 报错", () => {
  const root = fixture();
  updateJson(join(root, "plugins/demo/package.json"), (value) => {
    delete value.omp.skills;
  });
  let result = runChecks(root);
  expect(result.errors.some((error) => error.includes("未声明 omp.skills"))).toBe(true);

  const missing = fixture();
  rmSync(join(missing, "plugins/demo/skills/demo-skill/SKILL.md"));
  result = runChecks(missing);
  expect(result.errors.some((error) => error.includes("缺少 SKILL.md"))).toBe(true);
});

test("不存在的 skill:// 引用与子路径报错", () => {
  const root = fixture();
  writeFileSync(join(root, "AGENTS.md"), "# AGENTS\n\nskill://missing skill://demo-skill/nope.md\n");
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("不存在的技能 skill://missing"))).toBe(true);
  expect(result.errors.some((error) => error.includes("skill://demo-skill/nope.md 指向不存在的文件"))).toBe(true);
});

test("相对文档死链报错且忽略代码块", () => {
  const root = fixture();
  writeFileSync(
    join(root, "AGENTS.md"),
    "# AGENTS\n\n[dead](docs/missing.md)\n[ok](plugins/demo/README.md)\n```md\n[fenced](docs/also-missing.md)\n```\n",
  );
  const result = runChecks(root);
  expect(result.errors.some((error) => error.includes("docs/missing.md"))).toBe(true);
  expect(result.errors.some((error) => error.includes("docs/also-missing.md"))).toBe(false);
});

test("插件退役删除后不再要求递增 version", () => {
  const root = fixture();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore", env });
  git("init", "-q");
  git("add", "-A");
  git("-c", "core.hooksPath=/dev/null", "-c", "user.email=test@example.com", "-c", "user.name=test", "-c", "commit.gpgsign=false", "commit", "-qm", "base");
  writeFileSync(join(root, "AGENTS.md"), "# AGENTS\n");
  updateJson(join(root, ".omp-plugin/marketplace.json"), (value) => {
    value.plugins = [];
  });
  rmSync(join(root, "plugins/demo"), { recursive: true, force: true });
  git("add", "-A");
  git("-c", "core.hooksPath=/dev/null", "-c", "user.email=test@example.com", "-c", "user.name=test", "-c", "commit.gpgsign=false", "commit", "-qm", "retire");
  const result = runChecks(root, { base: "HEAD~1" });
  expect(result.errors).toEqual([]);
});
