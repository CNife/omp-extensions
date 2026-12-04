import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import {
	buildMenuItems,
	DEFAULT_CONFIG,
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

test("summarizeSkills: excluded 里有未加载技能 -> 忽略", () => {
	const summary = summarizeSkills([makeSkill("a")], new Set(["gone"]));
	deepStrictEqual(summary.injected, ["a"]);
	deepStrictEqual(summary.forbidden, []);
	deepStrictEqual(summary.nonInjectable, []);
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
