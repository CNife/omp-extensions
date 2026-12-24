#!/usr/bin/env bun

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { countCommentLines } from "./comments.ts";
import { ompVersion, realOmp } from "./host.ts";
import { plugins, pluginDirNames, ROOT, type PluginManifest } from "./plugins.ts";

interface MarketplacePlugin {
  name: string;
  source: string;
  version: string;
}

export interface CheckOptions {
  base?: string;
  staged?: boolean;
  updateCommentBudget?: boolean;
}

export interface CheckResult {
  errors: string[];
  warnings: string[];
}

function git(root: string, args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function isInside(parent: string, child: string): boolean {
  return child.startsWith(`${parent}${sep}`);
}

function checkManifests(root: string, errors: string[], warnings: string[]): void {
  const marketplacePath = join(root, ".omp-plugin/marketplace.json");
  if (!existsSync(marketplacePath)) {
    errors.push("缺少 .omp-plugin/marketplace.json");
    return;
  }
  const marketplace = readJson<{ plugins?: MarketplacePlugin[] }>(marketplacePath);
  const registered = new Set<string>();
  const seen = new Set<string>();

  for (const entry of marketplace.plugins ?? []) {
    if (seen.has(entry.name)) {
      errors.push(`清单条目重复：${entry.name}`);
    }
    seen.add(entry.name);
    const pluginRoot = join(root, "plugins", entry.name);
    const sourceDir = resolve(root, entry.source);
    if (sourceDir !== pluginRoot) {
      errors.push(`清单条目 ${entry.name} 的 source ${entry.source} 应指向 plugins/${entry.name}`);
    }
    const manifestPath = join(sourceDir, "package.json");
    if (!existsSync(manifestPath)) {
      errors.push(`清单条目 ${entry.name} 指向的目录没有 package.json：${entry.source}`);
      continue;
    }
    registered.add(entry.name);
    const manifest = readJson<PluginManifest>(manifestPath);
    if (manifest.name !== entry.name) {
      errors.push(`${entry.name}: package.json 的 name ${manifest.name ?? "(缺失)"} 与目录名不一致`);
    }
    if (manifest.version !== entry.version) {
      errors.push(
        `${entry.name}: package.json 的 version ${manifest.version ?? "(缺失)"} 与 marketplace.json 的 ${entry.version} 不一致`,
      );
    }
  }

  const known = new Set(plugins(root).map((plugin) => plugin.name));
  for (const name of pluginDirNames(root)) {
    if (!known.has(name)) {
      warnings.push(`残留目录（无 package.json）：plugins/${name} —— 用 trash 清理，或补上清单条目`);
    } else if (!registered.has(name)) {
      errors.push(`未注册的插件目录：plugins/${name} 有 package.json 却不在 .omp-plugin/marketplace.json`);
    }
  }
}

function checkPluginStructure(root: string, errors: string[]): void {
  for (const plugin of plugins(root)) {
    const label = `plugins/${plugin.name}`;
    const manifest = plugin.manifest;
    if (!existsSync(join(plugin.dir, "README.md"))) {
      errors.push(`${label}: 缺少 README.md`);
    }
    const extensions = manifest.omp?.extensions ?? [];
    const skills = manifest.omp?.skills ?? [];
    if (extensions.length === 0 && skills.length === 0) {
      errors.push(`${label}: package.json 未声明 omp.extensions 或 omp.skills`);
    }
    if (existsSync(join(plugin.dir, "skills")) && skills.length === 0) {
      errors.push(`${label}: 存在 skills/ 但 package.json 未声明 omp.skills`);
    }
    for (const entry of extensions) {
      const entryPath = resolve(plugin.dir, entry);
      if (!isInside(plugin.dir, entryPath)) {
        errors.push(`${label}: 扩展入口 ${entry} 越出插件目录`);
      } else if (!existsSync(entryPath) || !statSync(entryPath).isFile()) {
        errors.push(`${label}: 扩展入口 ${entry} 不存在`);
      }
    }
    for (const entry of skills) {
      const skillPath = resolve(plugin.dir, entry);
      if (!isInside(plugin.dir, skillPath)) {
        errors.push(`${label}: 技能目录 ${entry} 越出插件目录`);
      } else if (!existsSync(skillPath) || !statSync(skillPath).isDirectory()) {
        errors.push(`${label}: 技能目录 ${entry} 不存在`);
      }
    }
  }
}

function checkSkills(root: string, errors: string[]): void {
  for (const plugin of plugins(root)) {
    for (const rootEntry of plugin.manifest.omp?.skills ?? []) {
      const skillsPath = resolve(plugin.dir, rootEntry);
      if (!isInside(plugin.dir, skillsPath) || !existsSync(skillsPath) || !statSync(skillsPath).isDirectory()) {
        continue;
      }
      const skillDirs: string[] = [];
      if (existsSync(join(skillsPath, "SKILL.md"))) skillDirs.push(skillsPath);
      for (const entry of readdirSync(skillsPath, { withFileTypes: true })) {
        if (entry.isDirectory()) skillDirs.push(join(skillsPath, entry.name));
      }
      if (skillDirs.length === 0) {
        errors.push(`${relative(root, skillsPath)}: 技能目录为空`);
        continue;
      }
      for (const skillDir of skillDirs) {
        const skillPath = join(skillDir, "SKILL.md");
        const label = relative(root, skillDir);
        const expectedName = basename(skillDir);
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
        if (name !== expectedName) {
          errors.push(`${label}: frontmatter name ${name ?? "(缺失)"} 与目录名不一致`);
        }
        if (description === undefined || description === "") {
          errors.push(`${label}: frontmatter description 为空`);
        }
      }
    }
  }
}

function markdownFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return filesUnder(root, "", (name) => name === "node_modules" || name === ".git")
    .filter((file) => file.endsWith(".md"))
    .sort();
}

function checkSkillLinks(root: string, errors: string[]): void {
  const targets = new Map<string, string>();
  for (const plugin of plugins(root)) {
    for (const rootEntry of plugin.manifest.omp?.skills ?? []) {
      const skillsPath = resolve(plugin.dir, rootEntry);
      if (!isInside(plugin.dir, skillsPath) || !existsSync(skillsPath) || !statSync(skillsPath).isDirectory()) {
        continue;
      }
      if (existsSync(join(skillsPath, "SKILL.md"))) targets.set(basename(skillsPath), skillsPath);
      for (const entry of readdirSync(skillsPath, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = join(skillsPath, entry.name);
        if (existsSync(join(dir, "SKILL.md"))) targets.set(entry.name, dir);
      }
    }
  }
  const agentsSkills = join(root, ".agents", "skills");
  if (existsSync(agentsSkills)) {
    for (const entry of readdirSync(agentsSkills, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(agentsSkills, entry.name);
      if (existsSync(join(dir, "SKILL.md"))) targets.set(entry.name, dir);
    }
  }

  for (const file of markdownFiles(root)) {
    const text = readFileSync(join(root, file), "utf8");
    for (const match of text.matchAll(/skill:\/\/([A-Za-z0-9_-]+)(\/[^\s`)"'<>，。；、]*)?/g)) {
      const [, name, sub] = match;
      const target = targets.get(name);
      if (target === undefined) {
        errors.push(`${file}: 引用了不存在的技能 skill://${name}`);
        continue;
      }
      if (sub !== undefined && !existsSync(join(target, sub.slice(1)))) {
        errors.push(`${file}: skill://${name}${sub} 指向不存在的文件`);
      }
    }
  }
}

function stripCodeFences(text: string): string {
  return text.replace(/^```[\s\S]*?^```/gm, "");
}

function checkDocLinks(root: string, errors: string[]): void {
  for (const file of markdownFiles(root)) {
    const text = stripCodeFences(readFileSync(join(root, file), "utf8"));
    const fileDir = dirname(join(root, file));
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = match[1];
      if (/^(?:https?:|mailto:|#)/.test(target)) continue;
      const pathPart = target.split("#")[0];
      if (pathPart === "") continue;
      if (!existsSync(resolve(fileDir, pathPart))) {
        errors.push(`${file}: 链接 ${target} 指向不存在的文件`);
      }
    }
  }
}

const OPTIONAL_HOST_APIS = [
  { name: "ctx.ui.select", call: /ctx\.ui\.select\s*\(/, guard: /typeof\s+(?:ctx\.)?ui\.select\b/ },
];

function checkHostApiGuards(root: string, errors: string[]): void {
  for (const plugin of plugins(root)) {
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

function checkHostVersion(root: string, warnings: string[]): void {
  const omp = realOmp();
  if (omp === null) return;
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) return;
  const expected = readJson<{ devDependencies?: Record<string, string> }>(packagePath).devDependencies?.[
    "@oh-my-pi/pi-coding-agent"
  ];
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

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const plugin of plugins(root)) {
    for (const dir of ["extensions", "test"]) {
      const base = join(plugin.dir, dir);
      if (!existsSync(base)) continue;
      for (const file of filesUnder(base, "", (name) => name === "node_modules" || name === "fixtures")) {
        if (!file.endsWith(".ts")) continue;
        files.push(`plugins/${plugin.name}/${dir}/${file}`);
      }
    }
  }
  const scriptsDir = join(root, "scripts");
  if (existsSync(scriptsDir)) {
    for (const file of filesUnder(scriptsDir)) {
      if (file.endsWith(".ts")) files.push(`scripts/${file}`);
    }
  }
  return files.sort();
}

function checkComments(root: string, errors: string[], update: boolean): void {
  const budgetPath = join(root, "scripts/comment-budget.json");
  const budget = existsSync(budgetPath)
    ? readJson<{ budgets?: Record<string, number> }>(budgetPath)
    : {};
  const budgets = budget.budgets ?? {};
  const current: Record<string, number> = {};
  for (const file of sourceFiles(root)) {
    const count = countCommentLines(readFileSync(join(root, file), "utf8"));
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

  if (!update || violation || !existsSync(budgetPath)) return;
  const next: Record<string, number> = {};
  for (const [file, count] of Object.entries(current)) {
    if (count <= (budgets[file] ?? 0)) next[file] = count;
  }
  const nextJson = `${JSON.stringify({ budgets: next }, null, 2)}\n`;
  if (nextJson !== readFileSync(budgetPath, "utf8")) {
    writeFileSync(budgetPath, nextJson);
    console.log(`注释预算基线已收紧：${budgetPath}`);
  }
}

function compareVersion(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function checkVersions(root: string, base: string, staged: boolean, errors: string[]): void {
  const changed = git(root, [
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
  const manifestAt = (ref: string, path: string): string | undefined => {
    try {
      return git(root, ["show", `${ref}:${path}`]);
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
    const manifestPath = manifestPathOf(name);
    const baseVersion = manifestAt(staged ? "HEAD" : base, manifestPath)?.match(/"version"[ \t]*:[ \t]*"([^"]+)"/)?.[1];
    if (baseVersion === undefined) continue;
    const headManifest = staged
      ? manifestAt("", manifestPath)
      : existsSync(join(root, manifestPath))
        ? readFileSync(join(root, manifestPath), "utf8")
        : undefined;
    if (headManifest === undefined) continue;
    const headVersion = headManifest.match(/"version"[ \t]*:[ \t]*"([^"]+)"/)?.[1];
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

export function runChecks(root: string, options: CheckOptions = {}): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  checkManifests(root, errors, warnings);
  checkPluginStructure(root, errors);
  checkSkills(root, errors);
  checkSkillLinks(root, errors);
  checkDocLinks(root, errors);
  checkHostApiGuards(root, errors);
  checkHostVersion(root, warnings);
  checkComments(root, errors, options.updateCommentBudget ?? false);
  if (options.base !== undefined || options.staged) {
    checkVersions(root, options.base ?? "HEAD", options.staged ?? false, errors);
  }
  return { errors, warnings };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const staged = args.includes("--staged");
  const baseIndex = args.indexOf("--base");
  const base = baseIndex === -1 ? undefined : args[baseIndex + 1];
  if (baseIndex !== -1 && base === undefined) throw new Error("--base 需要一个 git ref 参数");
  if (base !== undefined && staged) throw new Error("--base 与 --staged 互斥");

  const { errors, warnings } = runChecks(ROOT, {
    base,
    staged,
    updateCommentBudget: process.env.COMMENT_BUDGET_UPDATE === "1",
  });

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
}
