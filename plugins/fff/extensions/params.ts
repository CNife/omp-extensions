import { isAbsolute } from "node:path";

export interface GrepParams {
	pattern: string;
	path?: string;
	case?: boolean;
	gitignore?: boolean;
	skip?: number | null;
	exclude?: string | string[];
	context?: number;
	limit?: number;
	cursor?: string;
}

export interface GlobParams {
	pattern?: string;
	path?: string;
	hidden?: boolean;
	gitignore?: boolean;
	limit?: number;
	cursor?: string;
}

export const GLOB_META = /[*?[{]/;
export const INTERNAL_URL = /^[a-z][a-z0-9+.-]*:\/\//i;
export const LINE_SELECTOR = /:(?:\d+(?:[-+,]\d*)?(?::(?:raw|conflicts))?|raw|conflicts)$/i;

export function isStandaloneTarget(value: string): boolean {
	return INTERNAL_URL.test(value) || isAbsolute(value) || /^~(?=$|[\\/])/.test(value);
}

export function pathEntries(value: string | readonly string[] | undefined | null): string[] {
	if (value === undefined || value === null) return [];
	const raw = Array.isArray(value) ? value : [value as string];
	const entries: string[] = [];
	for (const item of raw) {
		for (const part of item.split(";")) {
			const trimmed = part.trim();
			if (trimmed.length > 0) entries.push(trimmed);
		}
	}
	return entries;
}

export function excludes(value: string | readonly string[] | undefined | null): string[] {
	return pathEntries(value).map((entry) => (entry.startsWith("!") ? entry.slice(1) : entry));
}

export function hasHiddenSegment(entry: string): boolean {
	for (const segment of entry.replace(/\\/g, "/").split("/")) {
		if (segment.startsWith(".") && segment !== "." && segment !== "..") return true;
	}
	return false;
}

export function hasBraceAlternation(value: string): boolean {
	return /\{[^}]*,[^}]*\}/.test(value);
}

export function looksLikeMultipleGlobs(value: string): boolean {
	const parts = value.trim().split(/\s+/);
	if (parts.length < 2) return false;
	return parts.every((part) => part.includes("/") || GLOB_META.test(part));
}
