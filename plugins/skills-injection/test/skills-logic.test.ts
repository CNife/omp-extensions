import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import {
	buildMenuItems,
	DEFAULT_CONFIG,
	filterSkillsSection,
	formatSkillLabel,
	formatStartupSummary,
	parseConfig,
	summarizeSkills,
	type SkillLike,
} from "../extensions/skills-logic.ts";

function makeSkill(
	name: string,
	opts: { hide?: boolean } = {},
): SkillLike {
	return { name, hide: opts.hide ?? false };
}

function makeCompactPrompt(skillNames: string[]): string {
	const lines = skillNames.map((name) => `- ${name}: description for ${name}`);
	return `⁂ Runtime\n# Skills & Rules\nMatching skill → MUST read skill://<name> first.\n<skills>\n${lines.join("\n")}\n</skills>\n\n# Internal URLs\n- skill://<name>: instructions\n`;
}

function makeXmlPrompt(skillNames: string[]): string {
	const blocks = skillNames.map(
		(name) => `<skill name="${name}">\ndescription for ${name}\n</skill>`,
	);
	return `You are a custom-prompt agent.\nSkills are specialized knowledge. Scan descriptions for your task domain.\nIf a skill applies, you MUST read \`skill://<name>\` before proceeding.\n<skills>\n${blocks.join("\n")}\n</skills>\n\n# Internal URLs\n`;
}

test("parseConfig: 合法配置原样返回", () => {
	deepStrictEqual(parseConfig({ excluded: ["a", "b"] }), {
		excluded: ["a", "b"],
	});
});

test("parseConfig: 空数组", () => {
	deepStrictEqual(parseConfig({ excluded: [] }), { excluded: [] });
});

test("parseConfig: null 回退默认", () => {
	deepStrictEqual(parseConfig(null), DEFAULT_CONFIG);
});

test("parseConfig: 非对象回退默认", () => {
	deepStrictEqual(parseConfig("str"), DEFAULT_CONFIG);
	deepStrictEqual(parseConfig(42), DEFAULT_CONFIG);
});

test("parseConfig: excluded 非数组回退默认", () => {
	deepStrictEqual(parseConfig({ excluded: "x" }), DEFAULT_CONFIG);
	deepStrictEqual(parseConfig({}), DEFAULT_CONFIG);
});

test("parseConfig: 过滤非 string 元素", () => {
	deepStrictEqual(parseConfig({ excluded: ["a", 1, "b", null, true] }), {
		excluded: ["a", "b"],
	});
});

test("filterSkillsSection: compact 格式按名删除，其余保留", () => {
	const result = filterSkillsSection(makeCompactPrompt(["a", "b", "c"]), new Set(["b"]));
	ok(result.text !== null);
	ok(result.text!.includes("- a: description for a"));
	strictEqual(result.text!.includes("- b:"), false);
	ok(result.text!.includes("- c: description for c"));
	ok(result.text!.includes("</skills>"));
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: compact 全排除 -> 块与说明行消失，标题保留", () => {
	const result = filterSkillsSection(makeCompactPrompt(["a", "b"]), new Set(["a", "b"]));
	ok(result.text !== null);
	strictEqual(result.text!.includes("<skills>"), false);
	strictEqual(result.text!.includes("Matching skill"), false);
	ok(result.text!.includes("# Skills & Rules"));
	ok(result.text!.includes("# Internal URLs"));
});

test("filterSkillsSection: XML 格式按名删除", () => {
	const result = filterSkillsSection(makeXmlPrompt(["alpha", "beta"]), new Set(["alpha"]));
	ok(result.text !== null);
	strictEqual(result.text!.includes('<skill name="alpha">'), false);
	ok(result.text!.includes('<skill name="beta">'));
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: XML 全排除 -> 块与说明行消失，自定义提示词保留", () => {
	const result = filterSkillsSection(
		makeXmlPrompt(["alpha", "beta"]),
		new Set(["alpha", "beta"]),
	);
	ok(result.text !== null);
	strictEqual(result.text!.includes("<skills>"), false);
	strictEqual(result.text!.includes("Skills are specialized knowledge"), false);
	ok(result.text!.includes("You are a custom-prompt agent."));
	ok(result.text!.includes("# Internal URLs"));
});

test("filterSkillsSection: 未知条目格式 -> 不改写并标记", () => {
	const result = filterSkillsSection("prefix\n<skills>\n- alpha\n</skills>\n", new Set(["alpha"]));
	strictEqual(result.text, null);
	strictEqual(result.formatUnknown, true);
});

test("filterSkillsSection: 空块 -> 不标记格式未知", () => {
	const result = filterSkillsSection("x\n<skills>\n\n</skills>\n", new Set(["alpha"]));
	strictEqual(result.text, null);
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: 排除集合空 -> 不改写", () => {
	const result = filterSkillsSection(makeCompactPrompt(["a"]), new Set());
	strictEqual(result.text, null);
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: 无 skills 段 -> 不改写", () => {
	const result = filterSkillsSection("no skills section here", new Set(["a"]));
	strictEqual(result.text, null);
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: 无命中 -> 不改写", () => {
	const result = filterSkillsSection(makeCompactPrompt(["a", "b"]), new Set(["zzz"]));
	strictEqual(result.text, null);
	strictEqual(result.formatUnknown, false);
});

test("filterSkillsSection: 多技能保留剩余项原序", () => {
	const result = filterSkillsSection(
		makeCompactPrompt(["a", "b", "c", "d"]),
		new Set(["b", "d"]),
	);
	ok(result.text !== null);
	const block = result.text!.match(/<skills>\n([\s\S]*?)\n<\/skills>/)?.[1];
	deepStrictEqual(block?.split("\n"), [
		"- a: description for a",
		"- c: description for c",
	]);
});

test("summarizeSkills: 三类分类 + 字母序", () => {
	const skills = [makeSkill("z", { hide: true }), makeSkill("b"), makeSkill("a")];
	const summary = summarizeSkills(skills, new Set(["b"]));
	deepStrictEqual(summary.injected, ["a"]);
	deepStrictEqual(summary.forbidden, ["b"]);
	deepStrictEqual(summary.nonInjectable, ["z"]);
});

test("summarizeSkills: 全部 injected", () => {
	const skills = [makeSkill("b"), makeSkill("a")];
	const summary = summarizeSkills(skills, new Set());
	deepStrictEqual(summary.injected, ["a", "b"]);
	deepStrictEqual(summary.forbidden, []);
	deepStrictEqual(summary.nonInjectable, []);
});

test("summarizeSkills: excluded 命中 hide 仍归 non-injectable", () => {
	const skills = [makeSkill("a", { hide: true })];
	const summary = summarizeSkills(skills, new Set(["a"]));
	deepStrictEqual(summary.injected, []);
	deepStrictEqual(summary.forbidden, []);
	deepStrictEqual(summary.nonInjectable, ["a"]);
});

test("formatStartupSummary: 多行英文 + 空类写 0", () => {
	strictEqual(
		formatStartupSummary({
			injected: ["a", "b"],
			forbidden: [],
			nonInjectable: ["z"],
		}),
		"Skills injection\ninjected (2): a, b\nforbidden (0): 0\nnon-injectable (1): z",
	);
});

test("buildMenuItems: 已加载非 hide ∪ 未加载的 excluded，按名字混排", () => {
	const skills = [makeSkill("b"), makeSkill("d")];
	const items = buildMenuItems(skills, new Set(["a", "c"]));
	deepStrictEqual(items, [
		{ name: "a", notInstalled: true },
		{ name: "b", notInstalled: false },
		{ name: "c", notInstalled: true },
		{ name: "d", notInstalled: false },
	]);
});

test("buildMenuItems: hide 技能不进菜单", () => {
	const items = buildMenuItems(
		[makeSkill("a", { hide: true }), makeSkill("b")],
		new Set(),
	);
	deepStrictEqual(items, [{ name: "b", notInstalled: false }]);
});

test("buildMenuItems: excluded 命中已加载技能 -> 不重复出 not-installed 行", () => {
	deepStrictEqual(buildMenuItems([makeSkill("a")], new Set(["a"])), [
		{ name: "a", notInstalled: false },
	]);
});

test("buildMenuItems: excluded 命中已加载的 hide 技能 -> 不出现", () => {
	deepStrictEqual(
		buildMenuItems([makeSkill("a", { hide: true })], new Set(["a"])),
		[],
	);
});

test("buildMenuItems: 空输入 -> 空数组", () => {
	deepStrictEqual(buildMenuItems([], new Set()), []);
});

test("formatSkillLabel: not-installed 加后缀", () => {
	strictEqual(
		formatSkillLabel({ name: "foo", notInstalled: true }),
		"foo (not installed)",
	);
	strictEqual(formatSkillLabel({ name: "foo", notInstalled: false }), "foo");
});
