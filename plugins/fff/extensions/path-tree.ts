const URL_LIKE_PATH = /^[a-z][a-z0-9+.-]*:\/\//i;

export interface GroupedSection {
	path: string;
	suffix?: string;
	body: readonly string[];
}

interface ParsedPath {
	segments: string[];
	isDir: boolean;
}

interface DirMeta {
	files: boolean;
	subdirs: Set<string>;
}

function parsePath(entry: string): ParsedPath | undefined {
	const normalized = entry.replace(/\\/g, "/");
	const isDir = normalized.endsWith("/");
	const trimmed = isDir ? normalized.replace(/\/+$/, "") : normalized;
	if (trimmed.length === 0) return undefined;
	return { segments: trimmed.split("/"), isDir };
}

function header(depth: number, name: string): string {
	return `${"#".repeat(depth + 1)} ${name}`;
}

function collectDirs(entries: readonly ParsedPath[]): Map<string, DirMeta> {
	const dirs = new Map<string, DirMeta>();
	const node = (key: string): DirMeta => {
		let meta = dirs.get(key);
		if (meta === undefined) {
			meta = { files: false, subdirs: new Set() };
			dirs.set(key, meta);
		}
		return meta;
	};
	for (const { segments, isDir } of entries) {
		const depth = isDir ? segments.length : segments.length - 1;
		for (let index = 0; index < depth; index++) {
			node(segments.slice(0, index + 1).join("/"));
			if (index > 0) node(segments.slice(0, index).join("/")).subdirs.add(segments[index]!);
		}
		if (!isDir) node(segments.slice(0, depth).join("/")).files = true;
	}
	return dirs;
}

function commonPrefixLength(a: readonly string[], b: readonly string[]): number {
	const max = Math.min(a.length, b.length);
	let index = 0;
	while (index < max && a[index] === b[index]) index++;
	return index;
}

function chunkDirs(dirs: readonly string[], metadata: Map<string, DirMeta>): string[] {
	const chunks: string[] = [];
	let index = 0;
	while (index < dirs.length) {
		let end = index + 1;
		while (end < dirs.length) {
			const meta = metadata.get(dirs.slice(0, end).join("/"));
			if (meta === undefined || meta.files || meta.subdirs.size !== 1) break;
			end++;
		}
		chunks.push(dirs.slice(index, end).join("/"));
		index = end;
	}
	return chunks;
}

function planHeaders(chunks: readonly string[], previous: readonly string[]): string[] {
	const common = commonPrefixLength(previous, chunks);
	const start = chunks.length < previous.length && common === chunks.length ? 0 : common;
	const lines: string[] = [];
	for (let index = start; index < chunks.length; index++) {
		lines.push(`${header(index, chunks[index]!)}/`);
	}
	return lines;
}

function dirsOf(path: ParsedPath): string[] {
	return path.isDir ? path.segments : path.segments.slice(0, -1);
}

interface Entry {
	raw: string;
	path: ParsedPath | undefined;
}

function parseEntries(raw: readonly string[]): Entry[] {
	return raw.map((entry) => ({
		raw: entry,
		path: URL_LIKE_PATH.test(entry) ? undefined : parsePath(entry),
	}));
}

function metadataOf(entries: readonly Entry[]): Map<string, DirMeta> {
	return collectDirs(entries.flatMap((entry) => (entry.path === undefined ? [] : [entry.path])));
}

export function formatGroupedPaths(paths: readonly string[], annotate?: (path: string) => string): string {
	const entries = parseEntries(paths);
	const metadata = metadataOf(entries);
	const lines: string[] = [];
	let previous: string[] = [];
	for (const { raw, path } of entries) {
		if (path === undefined) {
			const normalized = raw.replace(/\\/g, "/");
			lines.push(annotate ? `${normalized}${annotate(raw)}` : normalized);
			previous = [];
			continue;
		}
		const chunks = chunkDirs(dirsOf(path), metadata);
		lines.push(...planHeaders(chunks, previous));
		if (chunks.length === 0 && previous.length > 0) lines.push("# ./");
		previous = chunks;
		if (path.isDir) continue;
		const name = path.segments[path.segments.length - 1]!;
		lines.push(annotate ? `${name}${annotate(raw)}` : name);
	}
	return lines.join("\n");
}

export function formatGroupedSections(sections: readonly GroupedSection[]): string {
	const entries = parseEntries(sections.map((section) => section.path));
	const metadata = metadataOf(entries);
	const lines: string[] = [];
	let previous: string[] = [];
	for (const [position, section] of sections.entries()) {
		const path = entries[position]!.path;
		const chunks = path === undefined ? [] : chunkDirs(dirsOf(path), metadata);
		const headers = planHeaders(chunks, previous);
		if (lines.length > 0 && (chunks.length === 0 || headers.length > 0)) lines.push("");
		lines.push(...headers);
		previous = chunks;
		const name =
			path === undefined ? entries[position]!.raw.replace(/\\/g, "/") : path.segments[path.segments.length - 1]!;
		lines.push(`${header(chunks.length, name)}${section.suffix ?? ""}`);
		lines.push(...section.body);
	}
	return lines.join("\n");
}
