const URL_LIKE_PATH = /^[a-z][a-z0-9+.-]*:\/\//i;

export interface PathTreeNode {
	files: { name: string; key: string }[];
	fileNames: Set<string>;
	subdirs: { name: string; node: PathTreeNode }[];
	dirIndex: Map<string, PathTreeNode>;
}

export interface PathTreeInput {
	path: string;
	isDir: boolean;
	key?: string;
}

export type PathTreeEvent =
	| { kind: "dir"; depth: number; name: string; key: "" }
	| { kind: "file"; depth: number; name: string; key: string };

export interface GroupedSection {
	path: string;
	suffix?: string;
	body: readonly string[];
}

function createNode(): PathTreeNode {
	return { files: [], fileNames: new Set(), subdirs: [], dirIndex: new Map() };
}

function addFile(node: PathTreeNode, name: string, key: string): void {
	if (node.fileNames.has(name)) return;
	node.fileNames.add(name);
	node.files.push({ name, key });
}

export function buildPathTree(entries: Iterable<PathTreeInput>): PathTreeNode {
	const root = createNode();
	for (const { path: rawPath, isDir, key } of entries) {
		const normalized = rawPath.replace(/\\/g, "/");
		const fileKey = key ?? rawPath;
		if (URL_LIKE_PATH.test(normalized)) {
			addFile(root, normalized, fileKey);
			continue;
		}
		const trimmed = normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
		if (trimmed.length === 0) continue;
		const segments = trimmed.split("/");
		const dirCount = isDir ? segments.length : segments.length - 1;
		let node = root;
		for (let index = 0; index < dirCount; index++) {
			const segment = segments[index]!;
			let child = node.dirIndex.get(segment);
			if (!child) {
				child = createNode();
				node.dirIndex.set(segment, child);
				node.subdirs.push({ name: segment, node: child });
			}
			node = child;
		}
		if (!isDir) addFile(node, segments[segments.length - 1]!, fileKey);
	}
	return root;
}

export function* walkPathTree(node: PathTreeNode, depth = 0): Generator<PathTreeEvent> {
	for (const file of node.files) yield { kind: "file", depth, name: file.name, key: file.key };
	for (const subdir of node.subdirs) {
		let dirNode = subdir.node;
		const parts = [subdir.name];
		while (dirNode.files.length === 0 && dirNode.subdirs.length === 1) {
			const only = dirNode.subdirs[0]!;
			parts.push(only.name);
			dirNode = only.node;
		}
		yield { kind: "dir", depth, name: parts.join("/"), key: "" };
		yield* walkPathTree(dirNode, depth + 1);
	}
}

function header(depth: number, name: string): string {
	return `${"#".repeat(depth + 1)} ${name}`;
}

export function formatGroupedPaths(paths: readonly string[], annotate?: (path: string) => string): string {
	if (paths.length === 0) return "";
	const tree = buildPathTree(paths.map((entry) => ({ path: entry, isDir: entry.endsWith("/") })));
	const lines: string[] = [];
	for (const event of walkPathTree(tree)) {
		if (event.kind === "dir") {
			lines.push(`${header(event.depth, event.name)}/`);
			continue;
		}
		lines.push(annotate ? `${event.name}${annotate(event.key)}` : event.name);
	}
	return lines.join("\n");
}

export function formatGroupedSections(sections: readonly GroupedSection[]): string {
	if (sections.length === 0) return "";
	const byPath = new Map(sections.map((section) => [section.path, section]));
	const tree = buildPathTree(sections.map((section) => ({ path: section.path, isDir: false })));
	const lines: string[] = [];
	for (const event of walkPathTree(tree)) {
		if (lines.length > 0 && (event.depth === 0 || event.kind === "dir")) lines.push("");
		if (event.kind === "dir") {
			lines.push(`${header(event.depth, event.name)}/`);
			continue;
		}
		const section = byPath.get(event.key);
		lines.push(`${header(event.depth, event.name)}${section?.suffix ?? ""}`);
		if (section) lines.push(...section.body);
	}
	return lines.join("\n");
}
