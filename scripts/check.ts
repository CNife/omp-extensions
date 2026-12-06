#!/usr/bin/env bun

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { countCommentLines } from "./comments.ts";
import { ompVersion, realOmp } from "./host.ts";
import { plugins, pluginDirNames, ROOT } from "./plugins.ts";

const MARKETPLACE_PATH = join(ROOT, ".omp-plugin/marketplace.json");

interface MarketplacePlugin {
  name: string;
  source: string;
  version: string;
}

const errors: string[] = [];
const warnings: string[] = [];

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function checkManifests(): void {
  const marketplace = readJson<{ plugins: MarketplacePlugin[] }>(MARKETPLACE_PATH);
  const registered = new Set<string>();

  for (const entry of marketplace.plugins) {
    const manifestPath = join(resolve(ROOT, entry.source), "package.json");
    if (!existsSync(manifestPath)) {
      errors.push(`清单条目 ${entry.name} 指向的目录没有 package.json：${entry.source}`);
      continue;
    }
    registered.add(entry.name);
    const version = readJson<{ version?: string }>(manifestPath).version;
    if (version !== entry.version) {
      errors.push(
        `${entry.name}: package.json 的 version ${version ?? "(缺失)"} 与 marketplace.json 的 ${entry.version} 不一致`,
      );
    }
  }

  const known = new Set(plugins().map((plugin) => plugin.name));
  for (const name of pluginDirNames()) {
    if (!known.has(name)) {
      warnings.push(`残留目录（无 package.json）：plugins/${name} —— 用 trash 清理，或补上清单条目`);
    } else if (!registered.has(name)) {
      errors.push(`未注册的插件目录：plugins/${name} 有 package.json 却不在 .omp-plugin/marketplace.json`);
    }
  }
}

function checkSkills(): void {
  for (const plugin of plugins()) {
    const skillsDir = join(plugin.dir, "skills");
    if (!existsSync(skillsDir)) continue;
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillPath = join(skillsDir, entry.name, "SKILL.md");
      const label = `plugins/${plugin.name}/skills/${entry.name}`;
      if (!existsSync(skillPath)) {
        errors.push(`${label}: 缺少 SKILL.md`);
        continue;
      }
      const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(skillPath, "utf8"));
      if (frontmatter === null) {
        errors.push(`${label}: SKILL.md 缺少 frontmatter`);
        continue;
      }
      const name = /^name:[ \t]*(.+)$/m.exec(frontmatter[1])?.[1].trim();
      const description = /^description:[ \t]*([\s\S]*?)(?=\n[a-zA-Z-]+:|$)/m.exec(frontmatter[1])?.[1].trim();
      if (name !== entry.name) {
        errors.push(`${label}: frontmatter name ${name ?? "(缺失)"} 与目录名不一致`);
      }
      if (description === undefined || description === "") {
        errors.push(`${label}: frontmatter description 为空`);
      }
    }
  }
}

function checkSkillLinks(): void {
  for (const plugin of plugins()) {
    const skillsDir = join(plugin.dir, "skills");
    if (!existsSync(skillsDir)) continue;
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillDir = join(skillsDir, entry.name);
      const label = `plugins/${plugin.name}/skills/${entry.name}`;
      for (const file of filesUnder(skillDir)) {
        const text = readFileSync(join(skillDir, file), "utf8");
        for (const match of text.matchAll(/skill:\/\/([A-Za-z0-9_-]+)(\/[^\s`)"']*)?/g)) {
          const [, name, sub] = match;
          if (name !== entry.name || sub === undefined) continue;
          if (!existsSync(join(skillDir, sub.slice(1)))) {
            errors.push(`${label}: ${file} 里的 skill://${name}${sub} 指向不存在的文件`);
          }
        }
      }
    }
  }
}

const OPTIONAL_HOST_APIS = [
  { name: "ctx.ui.select", call: /ctx\.ui\.select\s*\(/, guard: /typeof\s+(?:ctx\.)?ui\.select\b/ },
];

function checkHostApiGuards(): void {
  for (const plugin of plugins()) {
    const dir = join(plugin.dir, "extensions");
    if (!existsSync(dir)) continue;
    for (const file of filesUnder(dir)) {
      if (!file.endsWith(".ts")) continue;
      const text = readFileSync(join(dir, file), "utf8");
      for (const api of OPTIONAL_HOST_APIS) {
        if (api.call.test(text) && !api.guard.test(text)) {
          errors.push(
            `plugins/${plugin.name}/extensions/${file}: 调用了 ${api.name} 但没有能力守卫；旧版 omp 没有该 API，加 if (typeof ${api.name} !== "function") { …提示并 return }`,
          );
        }
      }
    }
  }
}

function checkHostVersion(): void {
  const omp = realOmp();
  if (omp === null) return;
  const expected = readJson<{ devDependencies?: Record<string, string> }>(join(ROOT, "package.json"))
    .devDependencies?.["@oh-my-pi/pi-coding-agent"];
  if (expected === undefined) return;
  const actual = ompVersion(omp);
  if (actual === undefined) {
    warnings.push(`无法从 omp --version 解析版本：${omp}`);
    return;
  }
  if (actual !== expected) {
    warnings.push(
      `PATH 上的 omp 是 ${actual}，根 devDeps 是 ${expected}：升级 omp 后同步 bump package.json 的 @oh-my-pi/pi-coding-agent / pi-tui，否则 tsc 校验的是旧 API`,
    );
  }
}

function filesUnder(dir: string, prefix = "", skip: (name: string) => boolean = () => false): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!skip(entry.name)) found.push(...filesUnder(join(dir, entry.name), path, skip));
    } else {
      found.push(path);
    }
  }
  return found;
}

const COMMENT_BUDGET_PATH = join(ROOT, "scripts/comment-budget.json");

function sourceFiles(): string[] {
  const files: string[] = [];
  for (const plugin of plugins()) {
    for (const dir of ["extensions", "test"]) {
      const base = join(plugin.dir, dir);
      if (!existsSync(base)) continue;
      for (const file of filesUnder(base, "", (name) => name === "node_modules" || name === "fixtures")) {
        if (!file.endsWith(".ts")) continue;
        files.push(`plugins/${plugin.name}/${dir}/${file}`);
      }
    }
  }
  for (const file of filesUnder(join(ROOT, "scripts"))) {
    if (file.endsWith(".ts")) files.push(`scripts/${file}`);
  }
  return files.sort();
}

function checkComments(): void {
  const budget = existsSync(COMMENT_BUDGET_PATH)
    ? readJson<{ budgets?: Record<string, number> }>(COMMENT_BUDGET_PATH)
    : {};
  const budgets = budget.budgets ?? {};
  const current: Record<string, number> = {};
  for (const file of sourceFiles()) {
    const count = countCommentLines(readFileSync(join(ROOT, file), "utf8"));
    if (count > 0) current[file] = count;
  }

  let violation = false;
  for (const [file, count] of Object.entries(current)) {
    const allowed = budgets[file] ?? 0;
    if (count > allowed) {
      violation = true;
      errors.push(
        `${file}: ${count} 行注释，预算 ${allowed}。注释只有两个去处：删掉，或写进 docs/adr/；删除后可用 COMMENT_BUDGET_UPDATE=1 bun scripts/check.ts 收紧基线`,
      );
    }
  }

  if (process.env.COMMENT_BUDGET_UPDATE !== "1" || violation) return;
  const next: Record<string, number> = {};
  for (const [file, count] of Object.entries(current)) {
    if (count <= (budgets[file] ?? 0)) next[file] = count;
  }
  const nextJson = `${JSON.stringify({ budgets: next }, null, 2)}\n`;
  if (nextJson !== readFileSync(COMMENT_BUDGET_PATH, "utf8")) {
    writeFileSync(COMMENT_BUDGET_PATH, nextJson);
    console.log(`注释预算基线已收紧：${COMMENT_BUDGET_PATH}`);
  }
}

function compareVersion(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function checkVersions(base: string, staged: boolean): void {
  const changed = git([
    "diff",
    ...(staged ? ["--cached"] : [`${base}...HEAD`]),
    "--name-only",
    "--no-renames",
    "--",
    "plugins",
  ])
    .split("\n")
    .filter((line) => line !== "");

  const manifestPathOf = (name: string) => `plugins/${name}/package.json`;
  const versionAt = (ref: string): string | undefined => {
    try {
      return git(["show", ref]).match(/"version"[ \t]*:[ \t]*"([^"]+)"/)?.[1];
    } catch {
      return undefined;
    }
  };
  const parseVersion = (version: string, label: string): [number, number, number] | undefined => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
    if (match === null) {
      errors.push(`${label}: 版本号无法解析：${version}`);
      return undefined;
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };

  for (const name of new Set(changed.map((path) => path.split("/")[1]))) {
    const baseVersion = versionAt(`${staged ? "HEAD" : base}:${manifestPathOf(name)}`);
    if (baseVersion === undefined) continue;
    const headVersion = staged
      ? versionAt(`:${manifestPathOf(name)}`)
      : readJson<{ version?: string }>(join(ROOT, manifestPathOf(name))).version;
    if (headVersion === undefined) {
      errors.push(`${name}: 载荷变更但读不到 version`);
      continue;
    }
    const before = parseVersion(baseVersion, name);
    const after = parseVersion(headVersion, name);
    if (before === undefined || after === undefined) continue;
    const delta = compareVersion(after, before);
    if (delta === 0) {
      errors.push(`${name}: 载荷变更但 version 未递增（仍为 ${headVersion}），omp plugin upgrade 检测不到更新`);
    } else if (delta < 0) {
      errors.push(`${name}: 载荷变更但 version 回退（${baseVersion} → ${headVersion}）`);
    }
  }
}

const args = process.argv.slice(2);
const staged = args.includes("--staged");
const baseIndex = args.indexOf("--base");
const base = baseIndex === -1 ? undefined : args[baseIndex + 1];
if (baseIndex !== -1 && base === undefined) throw new Error("--base 需要一个 git ref 参数");
if (base !== undefined && staged) throw new Error("--base 与 --staged 互斥");

checkManifests();
checkSkills();
checkSkillLinks();
checkHostApiGuards();
checkHostVersion();
checkComments();
if (base !== undefined || staged) {
  checkVersions(base ?? "HEAD", staged);
}

for (const message of warnings) {
  console.log(`警告: ${message}`);
}
if (errors.length > 0) {
  for (const message of errors) {
    console.error(`错误: ${message}`);
  }
  console.error(`\n机械检查未通过（${errors.length} 项）。`);
  process.exit(1);
}
console.log(`机械检查通过${warnings.length > 0 ? `（${warnings.length} 条警告）` : ""}。`);
