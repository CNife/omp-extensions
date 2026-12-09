import { ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	globUnsupportedReason,
	grepUnsupportedReason,
	indexFailureMessage,
	unsupportedMessage,
	type UnsupportedContext,
} from "../extensions/unsupported.ts";

function workspace(): { cwd: string; ctx: UnsupportedContext } {
	const cwd = mkdtempSync(join(tmpdir(), "fff-unsupported-"));
	mkdirSync(join(cwd, ".git"));
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src", "a.ts"), "export const alpha = 1;\n");
	writeFileSync(join(cwd, "README.md"), "# demo\n");
	mkdirSync(join(cwd, "my docs"));
	writeFileSync(join(cwd, "my docs", "file.md"), "# spaced\n");
	return { cwd, ctx: { cwd, homeDir: "/home/someone-else", enabled: true } };
}

test("grep: 内部 URL 不接管", () => {
	const { ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "skill://foo" }, ctx), "internal-url");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "help://read/urls" }, ctx), "internal-url");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "ssh://host/etc" }, ctx), "internal-url");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "https://example.com/a" }, ctx), "internal-url");
});

test("grep: 行范围选择器不接管", () => {
	const { ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src/a.ts:10-20" }, ctx), "line-selector");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src/a.ts:7" }, ctx), "line-selector");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src/a.ts:raw" }, ctx), "line-selector");
});

test("grep: 多路径与排除条目不接管", () => {
	const { ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src;!" }, ctx), "multi-path");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src;README.md" }, ctx), "multi-path");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src;" }, ctx), "multi-path");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: ";README.md" }, ctx), "multi-path");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "!src" }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: "!test/" }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: ["test/", "!docs/"] }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: "test/,!docs/" }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: "test/ !docs/" }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: ["test/", "docs/ !assets/"] }, ctx), "exclude-entry");
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: "test/" }, ctx), undefined);
	strictEqual(grepUnsupportedReason({ pattern: "x", exclude: ["test/", "*.min.js"] }, ctx), undefined);
});

test("grep: gitignore:false 与跨行模式不接管", () => {
	const { ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src", gitignore: false }, ctx), "gitignore-off");
	strictEqual(grepUnsupportedReason({ pattern: "alpha\\nbeta" }, ctx), "multiline");
});

test("grep: 工作区外、缺失路径、隐藏路径不接管", () => {
	const { ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "../outside" }, ctx), "outside-workspace");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "/etc" }, ctx), "outside-workspace");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src/missing.ts" }, ctx), "missing-path");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: ".github" }, ctx), "hidden-path");
});

test("grep: 普通查询、glob 路径与禁用状态", () => {
	const { cwd, ctx } = workspace();
	strictEqual(grepUnsupportedReason({ pattern: "alpha" }, ctx), undefined);
	strictEqual(grepUnsupportedReason({ pattern: "alpha", path: "src" }, ctx), undefined);
	strictEqual(grepUnsupportedReason({ pattern: "alpha", path: "*.ts" }, ctx), undefined);
	strictEqual(grepUnsupportedReason({ pattern: "alpha" }, { ...ctx, enabled: false }), "disabled");
	strictEqual(grepUnsupportedReason({ pattern: "alpha" }, { ...ctx, cwd: "/" }), "fs-root");
	strictEqual(grepUnsupportedReason({ pattern: "alpha" }, { ...ctx, cwd, homeDir: cwd }), "home-dir");
});

test("grep: 非 git 工作区不接管，避免漏掉点文件", () => {
	const cwd = mkdtempSync(join(tmpdir(), "fff-nogit-"));
	const ctx: UnsupportedContext = { cwd, homeDir: "/home/someone-else", enabled: true };
	strictEqual(grepUnsupportedReason({ pattern: "secret" }, ctx), "hidden-not-indexed");
});

test("ssh:// 与 http(s):// 同属内部 URL，不单独占用 exec 审批理由", () => {
	const { ctx } = workspace();
	strictEqual(globUnsupportedReason({ path: "ssh://host/etc" }, ctx), "internal-url");
	strictEqual(globUnsupportedReason({ pattern: "ssh://host/*.ts" }, ctx), "internal-url");
	strictEqual(globUnsupportedReason({ pattern: "http://host/*.ts" }, ctx), "internal-url");
	strictEqual(grepUnsupportedReason({ pattern: "x", path: "src;ssh://host/etc" }, ctx), "multi-path");
	strictEqual(globUnsupportedReason({ path: "src;docs", pattern: "ssh://host/*.ts" }, ctx), "multi-path");
});

test("glob: 多模式、brace、隐藏模式与普通模式", () => {
	const { ctx } = workspace();
	strictEqual(globUnsupportedReason({ path: "src;docs" }, ctx), "multi-path");
	strictEqual(globUnsupportedReason({ path: "src;" }, ctx), "multi-path");
	strictEqual(globUnsupportedReason({ pattern: "*.{ts,tsx}" }, ctx), "brace-alternation");
	strictEqual(globUnsupportedReason({ pattern: "src/*.ts;docs/*.md" }, ctx), "multi-path");
	strictEqual(globUnsupportedReason({ pattern: "src/a.ts:10-20" }, ctx), "line-selector");
	strictEqual(globUnsupportedReason({ pattern: "src/a.ts:raw" }, ctx), "line-selector");
	strictEqual(globUnsupportedReason({ path: "src/a.ts:7" }, ctx), "line-selector");
	strictEqual(globUnsupportedReason({ pattern: ".env*" }, ctx), "hidden-path");
	strictEqual(globUnsupportedReason({ pattern: "*.ts" }, ctx), undefined);
	strictEqual(globUnsupportedReason({ path: "src/*.ts docs/*.md" }, ctx), "multi-path");
	strictEqual(globUnsupportedReason({ path: "my docs/file.md" }, ctx), undefined);
	strictEqual(globUnsupportedReason({ pattern: "../outside/*.ts" }, ctx), "outside-workspace");
	strictEqual(globUnsupportedReason({ path: "src", pattern: "../../outside/*.ts" }, ctx), "outside-workspace");
	strictEqual(globUnsupportedReason({ path: "src", pattern: "../*.ts" }, ctx), undefined);
	strictEqual(globUnsupportedReason({ path: "src" }, ctx), undefined);
	strictEqual(globUnsupportedReason({}, ctx), undefined);
	strictEqual(globUnsupportedReason({ path: "skill://x" }, ctx), "internal-url");
	strictEqual(globUnsupportedReason({ path: "src", gitignore: false }, ctx), "gitignore-off");
});

test("拒绝提示指向内置工具（含 ssh://）", () => {
	const grep = unsupportedMessage("grep", "internal-url");
	ok(grep.includes("built-in grep"), grep);
	ok(grep.includes("internal URLs"), grep);
	ok(grep.includes("ssh://"), grep);
	const glob = unsupportedMessage("glob", "brace-alternation");
	ok(glob.includes("built-in glob"), glob);
	const globSsh = unsupportedMessage("glob", "internal-url");
	ok(globSsh.includes("built-in glob"), globSsh);
	ok(indexFailureMessage("grep", "boom").includes("built-in grep"));
});
