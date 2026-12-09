import type { GrepMatch } from "@ff-labs/fff-node";
import { formatGroupedPaths, formatGroupedSections, type GroupedSection } from "./path-tree.ts";

const MAX_LINE_LENGTH = 500;
const HOT_FRECENCY = 25;
const WARM_FRECENCY = 20;

export interface FrecencyItem {
	gitStatus?: string;
	totalFrecencyScore?: number;
	accessFrecencyScore?: number;
}

export interface GrepFileGroup {
	path: string;
	matches: readonly GrepMatch[];
}

export function fileAnnotation(item: FrecencyItem): string {
	const git = item.gitStatus;
	if (git !== undefined && git !== "" && git !== "clean" && git !== "unknown") {
		return `  [${git} in git]`;
	}
	const frecency = item.totalFrecencyScore ?? item.accessFrecencyScore ?? 0;
	if (frecency >= HOT_FRECENCY) return "  [VERY often touched file]";
	if (frecency >= WARM_FRECENCY) return "  [often touched file]";
	return "";
}

function rowText(line: string): string {
	const trimmed = line.replace(/\r$/, "");
	return trimmed.length <= MAX_LINE_LENGTH ? trimmed : `${trimmed.slice(0, MAX_LINE_LENGTH)}...`;
}

export function matchRow(match: GrepMatch): string[] {
	const rows: string[] = [];
	const before = match.contextBefore ?? [];
	const firstBefore = match.lineNumber - before.length;
	before.forEach((line, index) => rows.push(` ${firstBefore + index}|${rowText(line)}`));
	rows.push(`*${match.lineNumber}|${rowText(match.lineContent)}`);
	(match.contextAfter ?? []).forEach((line, index) => rows.push(` ${match.lineNumber + 1 + index}|${rowText(line)}`));
	return rows;
}

export function formatGrepMatches(groups: readonly GrepFileGroup[]): string {
	const sections: GroupedSection[] = groups.map((group) => {
		const body: string[] = [];
		for (const match of group.matches) body.push(...matchRow(match));
		return { path: group.path, suffix: fileAnnotation(group.matches[0]!), body };
	});
	return formatGroupedSections(sections);
}

export function formatGlobPaths(paths: readonly string[], annotate?: (path: string) => string): string {
	if (paths.length === 0) return "";
	return formatGroupedPaths(paths, annotate);
}
