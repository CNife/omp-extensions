export class CursorStore {
	readonly #map = new Map<string, unknown>();
	readonly #prefix: string;
	readonly #max: number;
	#counter = 0;

	constructor(prefix: string, max = 200) {
		this.#prefix = prefix;
		this.#max = max;
	}

	store(value: unknown): string {
		const id = `${this.#prefix}${++this.#counter}`;
		this.#map.set(id, value);
		if (this.#map.size > this.#max) {
			const oldest = this.#map.keys().next().value;
			if (oldest !== undefined) this.#map.delete(oldest);
		}
		return id;
	}

	get<T>(id: string): T | undefined {
		return this.#map.get(id) as T | undefined;
	}

	clear(): void {
		this.#map.clear();
	}
}
