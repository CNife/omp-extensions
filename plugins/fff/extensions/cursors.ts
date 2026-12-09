interface CursorEntry {
	scope: string;
	value: unknown;
}

export class CursorStore {
	readonly #map = new Map<string, CursorEntry>();
	readonly #prefix: string;
	readonly #max: number;
	#counter = 0;

	constructor(prefix: string, max = 200) {
		this.#prefix = prefix;
		this.#max = max;
	}

	store(scope: string, value: unknown): string {
		const id = `${this.#prefix}${++this.#counter}`;
		this.#map.set(id, { scope, value });
		if (this.#map.size > this.#max) {
			const oldest = this.#map.keys().next().value;
			if (oldest !== undefined) this.#map.delete(oldest);
		}
		return id;
	}

	get<T>(scope: string, id: string): T | undefined {
		const entry = this.#map.get(id);
		return entry !== undefined && entry.scope === scope ? (entry.value as T) : undefined;
	}

	clear(): void {
		this.#map.clear();
	}
}
