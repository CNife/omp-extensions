import { isAbsolute, relative, resolve, sep } from "node:path";

export function normalizePathConstraint(value: string, cwd: string, isFile = false): string | null {
	let trimmed = value.trim();
	if (trimmed.length === 0) return trimmed;
	if (isAbsolute(trimmed)) {
		const relativePath = relative(cwd, trimmed).split(sep).join("/");
		if (relativePath.length === 0) return null;
		trimmed = relativePath;
	}
	if (trimmed === "." || trimmed === "./") return null;
	if (trimmed.startsWith("./")) trimmed = trimmed.slice(2);
	if (trimmed === "**" || trimmed === "**/" || trimmed === "**/*") return null;
	const recursiveDir = trimmed.match(/^(.*)\/\*\*(?:\/\*)?$/);
	if (recursiveDir !== null) {
		const dir = recursiveDir[1];
		if (dir !== undefined && dir.length > 0 && !/[*?[{]/.test(dir)) return `${dir}/`;
	}
	if (trimmed.startsWith("/") || trimmed.endsWith("/")) return trimmed;
	if (/[*?[{]/.test(trimmed)) return trimmed;
	if (isFile) return `**/${trimmed}`;
	const lastSegment = trimmed.split("/").pop() ?? "";
	if (/\.[a-zA-Z][a-zA-Z0-9]{0,9}$/.test(lastSegment)) return trimmed;
	return `${trimmed}/`;
}

export function normalizeExcludes(value: string | readonly string[] | undefined, cwd: string): string[] {
	if (value === undefined) return [];
	const list = Array.isArray(value) ? value : [value as string];
	const out: string[] = [];
	for (const raw of list) {
		for (const part of raw.split(/[,\s]+/)) {
			const trimmed = part.trim();
			if (trimmed.length === 0) continue;
			const normalized = normalizePathConstraint(trimmed, cwd);
			if (normalized !== null && normalized.length > 0) out.push(`!${normalized}`);
		}
	}
	return out;
}

export function buildGrepQuery(
	path: string | undefined,
	pattern: string,
	exclude: string | readonly string[] | undefined,
	cwd: string,
	pathIsFile = false,
): string {
	const parts: string[] = [];
	if (path !== undefined) {
		const constraint = normalizePathConstraint(path, cwd, pathIsFile);
		if (constraint !== null && constraint.length > 0) parts.push(constraint);
	}
	parts.push(...normalizeExcludes(exclude, cwd));
	parts.push(pattern);
	return parts.join(" ");
}

export function relativeToWorkspace(entry: string, cwd: string): string | undefined {
	const absolute = isAbsolute(entry) ? resolve(entry) : resolve(cwd, entry);
	const rel = relative(cwd, absolute).split(sep).join("/");
	if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
	return rel;
}
