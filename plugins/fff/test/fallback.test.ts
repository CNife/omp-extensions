import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { globFallbackReason, grepFallbackReason, type FallbackContext } from "../extensions/fallback.ts";

function workspace(): { cwd: string; ctx: FallbackContext } {
	const cwd = mkdtempSync(join(tmpdir(), "fff-fallback-"));
	mkdirSync(join(cwd, ".git"));
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src", "a.ts"), "export const alpha = 1;\n");
	writeFileSync(join(cwd, "README.md"), "# demo\n");
	mkdirSync(join(cwd, "my docs"));
	writeFileSync(join(cwd, "my docs", "file.md"), "# spaced\n");
	return { cwd, ctx: { cwd, homeDir: "/home/someone-else", enabled: true } };
}

test("grep: 内部 URL 回落", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "skill://foo" }, ctx), "internal-url");
	strictEqual(grepFallbackReason({ pattern: "x", path: "help://read/urls" }, ctx), "internal-url");
});

test("grep: 行范围选择器回落", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "src/a.ts:10-20" }, ctx), "line-selector");
	strictEqual(grepFallbackReason({ pattern: "x", path: "src/a.ts:7" }, ctx), "line-selector");
	strictEqual(grepFallbackReason({ pattern: "x", path: "src/a.ts:raw" }, ctx), "line-selector");
});

test("grep: 多路径与排除条目回落", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "src;!" }, ctx), "multi-path");
	strictEqual(grepFallbackReason({ pattern: "x", path: "src;README.md" }, ctx), "multi-path");
	strictEqual(grepFallbackReason({ pattern: "x", path: "!src" }, ctx), "exclude-entry");
});

test("grep: gitignore:false 与跨行模式回落", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "src", gitignore: false }, ctx), "gitignore-off");
	strictEqual(grepFallbackReason({ pattern: "alpha\\nbeta" }, ctx), "multiline");
});

test("grep: 工作区外、缺失路径、隐藏路径回落", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "../outside" }, ctx), "outside-workspace");
	strictEqual(grepFallbackReason({ pattern: "x", path: "/etc" }, ctx), "outside-workspace");
	strictEqual(grepFallbackReason({ pattern: "x", path: "src/missing.ts" }, ctx), "missing-path");
	strictEqual(grepFallbackReason({ pattern: "x", path: ".github" }, ctx), "hidden-path");
});

test("grep: 普通查询、glob 路径与禁用状态", () => {
	const { cwd, ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "alpha" }, ctx), undefined);
	strictEqual(grepFallbackReason({ pattern: "alpha", path: "src" }, ctx), undefined);
	strictEqual(grepFallbackReason({ pattern: "alpha", path: "*.ts" }, ctx), undefined);
	strictEqual(grepFallbackReason({ pattern: "alpha" }, { ...ctx, enabled: false }), "disabled");
	strictEqual(grepFallbackReason({ pattern: "alpha" }, { ...ctx, cwd: "/" }), "fs-root");
	strictEqual(grepFallbackReason({ pattern: "alpha" }, { ...ctx, cwd, homeDir: cwd }), "home-dir");
});

test("grep: 非 git 工作区回落原生，避免漏掉点文件", () => {
	const cwd = mkdtempSync(join(tmpdir(), "fff-nogit-"));
	const ctx: FallbackContext = { cwd, homeDir: "/home/someone-else", enabled: true };
	strictEqual(grepFallbackReason({ pattern: "secret" }, ctx), "hidden-not-indexed");
});

test("exec-tier URL 不在 read 审批下回落原生", () => {
	const { ctx } = workspace();
	strictEqual(grepFallbackReason({ pattern: "x", path: "ssh://host/etc" }, ctx), "exec-tier-url");
	strictEqual(grepFallbackReason({ pattern: "x", path: "src;ssh://host/etc" }, ctx), "exec-tier-url");
	strictEqual(globFallbackReason({ path: "ssh://host/etc" }, ctx), "exec-tier-url");
	strictEqual(globFallbackReason({ pattern: "ssh://host/*.ts" }, ctx), "exec-tier-url");
	strictEqual(globFallbackReason({ path: "src;docs", pattern: "ssh://host/*.ts" }, ctx), "exec-tier-url");
});

test("glob: 多模式、brace、隐藏模式与普通模式", () => {
	const { ctx } = workspace();
	strictEqual(globFallbackReason({ path: "src;docs" }, ctx), "multi-path");
	strictEqual(globFallbackReason({ pattern: "*.{ts,tsx}" }, ctx), "brace-alternation");
	strictEqual(globFallbackReason({ pattern: ".env*" }, ctx), "hidden-path");
	strictEqual(globFallbackReason({ pattern: "*.ts" }, ctx), undefined);
	strictEqual(globFallbackReason({ path: "src/*.ts docs/*.md" }, ctx), "multi-path");
	strictEqual(globFallbackReason({ path: "my docs/file.md" }, ctx), undefined);
	strictEqual(globFallbackReason({ path: "src" }, ctx), undefined);
	strictEqual(globFallbackReason({}, ctx), undefined);
	deepStrictEqual(
		globFallbackReason({ path: "skill://x" }, ctx),
		"internal-url",
	);
});

test("exec-tier URL 优先于禁用、根目录与家目录原因", () => {
	const { cwd, ctx } = workspace();
	const scopes: FallbackContext[] = [
		{ ...ctx, enabled: false },
		{ ...ctx, cwd: "/" },
		{ ...ctx, homeDir: cwd },
	];
	for (const scope of scopes) {
		strictEqual(grepFallbackReason({ pattern: "x", path: "ssh://host/etc" }, scope), "exec-tier-url");
		strictEqual(globFallbackReason({ path: "ssh://host/etc" }, scope), "exec-tier-url");
	}
});
