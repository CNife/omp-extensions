export interface SkillsInjectionConfig {
	excluded: string[];
}

export const DEFAULT_CONFIG: SkillsInjectionConfig = { excluded: [] };

export function parseConfig(parsed: unknown): SkillsInjectionConfig {
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { ...DEFAULT_CONFIG };
	}
	if (!("excluded" in parsed)) {
		return { ...DEFAULT_CONFIG };
	}
	const excluded = parsed.excluded;
	if (!Array.isArray(excluded)) {
		return { ...DEFAULT_CONFIG };
	}
	return {
		excluded: excluded.filter((s): s is string => typeof s === "string"),
	};
}

const SKILLS_BLOCK_RE = /<skills>\n([\s\S]*?)\n<\/skills>/;
const XML_ENTRY_RE = /<skill\s+name="([^"]+)"\s*>\n[\s\S]*?<\/skill>\n?/g;
const COMPACT_ENTRY_RE = /^[ \t]*-[ \t]+([^:\n]+):[^\n]*\n?/gm;

interface SkillEntry {
	start: number;
	end: number;
	name: string;
}

export interface SkillsFilterResult {
	text: string | null;
	formatUnknown: boolean;
}

function parseSkillEntries(content: string): SkillEntry[] {
	const entries: SkillEntry[] = [];
	for (const match of content.matchAll(XML_ENTRY_RE)) {
		entries.push({
			start: match.index,
			end: match.index + match[0].length,
			name: match[1].trim(),
		});
	}
	if (entries.length > 0) return entries;
	for (const match of content.matchAll(COMPACT_ENTRY_RE)) {
		entries.push({
			start: match.index,
			end: match.index + match[0].length,
			name: match[1].trim(),
		});
	}
	return entries;
}

function leadStart(prompt: string, blockStart: number): number {
	let start = blockStart;
	while (start > 1) {
		const previousNewline = prompt.lastIndexOf("\n", start - 2);
		const line = prompt.slice(previousNewline + 1, start - 1);
		if (!/skill:\/\/<name>|skills are specialized knowledge/i.test(line)) break;
		start = previousNewline + 1;
	}
	return start;
}

function collapseBlankLines(text: string): string {
	return text.replace(/\n{3,}/g, "\n\n");
}

export function filterSkillsSection(
	systemPrompt: string,
	excluded: ReadonlySet<string>,
): SkillsFilterResult {
	if (excluded.size === 0) return { text: null, formatUnknown: false };

	const match = SKILLS_BLOCK_RE.exec(systemPrompt);
	if (!match) return { text: null, formatUnknown: false };

	const content = match[1];
	const entries = parseSkillEntries(content);
	if (entries.length === 0) {
		return { text: null, formatUnknown: content.trim() !== "" };
	}

	const dropped = entries.filter((entry) => excluded.has(entry.name));
	if (dropped.length === 0) return { text: null, formatUnknown: false };

	if (dropped.length === entries.length) {
		const start = leadStart(systemPrompt, match.index);
		return {
			text: collapseBlankLines(
				systemPrompt.slice(0, start) + systemPrompt.slice(match.index + match[0].length),
			),
			formatUnknown: false,
		};
	}

	let rebuilt = content;
	for (const entry of [...dropped].sort((a, b) => b.start - a.start)) {
		rebuilt = rebuilt.slice(0, entry.start) + rebuilt.slice(entry.end);
	}
	rebuilt = collapseBlankLines(rebuilt).replace(/^\n+/, "").replace(/\n+$/, "");
	const block = `<skills>\n${rebuilt}\n</skills>`;
	return {
		text:
			systemPrompt.slice(0, match.index) +
			block +
			systemPrompt.slice(match.index + match[0].length),
		formatUnknown: false,
	};
}

export interface SkillLike {
	name: string;
	hide?: boolean;
}

export interface SkillsSummary {
	injected: string[];
	forbidden: string[];
	nonInjectable: string[];
}

function sortedNames(names: string[]): string[] {
	return [...names].sort((a, b) => a.localeCompare(b));
}

export function summarizeSkills(
	skills: readonly SkillLike[],
	excluded: ReadonlySet<string>,
): SkillsSummary {
	const injected: string[] = [];
	const forbidden: string[] = [];
	const nonInjectable: string[] = [];
	for (const s of skills) {
		if (s.hide) {
			nonInjectable.push(s.name);
		} else if (excluded.has(s.name)) {
			forbidden.push(s.name);
		} else {
			injected.push(s.name);
		}
	}
	return {
		injected: sortedNames(injected),
		forbidden: sortedNames(forbidden),
		nonInjectable: sortedNames(nonInjectable),
	};
}

function formatCategory(label: string, names: string[]): string {
	const value = names.length > 0 ? names.join(", ") : "0";
	return `${label} (${names.length}): ${value}`;
}

export function formatStartupSummary(summary: SkillsSummary): string {
	return [
		"Skills injection",
		formatCategory("injected", summary.injected),
		formatCategory("forbidden", summary.forbidden),
		formatCategory("non-injectable", summary.nonInjectable),
	].join("\n");
}

export interface SkillItem {
	name: string;
	notInstalled: boolean;
}

export function formatSkillLabel(item: SkillItem): string {
	return item.notInstalled ? `${item.name} (not installed)` : item.name;
}

export function buildMenuItems(
	skills: readonly SkillLike[],
	excluded: ReadonlySet<string>,
): SkillItem[] {
	const installed = new Set<string>();
	const items: SkillItem[] = [];
	for (const s of skills) {
		installed.add(s.name);
		if (!s.hide) items.push({ name: s.name, notInstalled: false });
	}
	for (const name of excluded) {
		if (!installed.has(name)) items.push({ name, notInstalled: true });
	}
	return items.sort((a, b) => a.name.localeCompare(b.name));
}
