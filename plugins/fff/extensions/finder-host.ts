import type { FileFinderApi, HealthCheck, InitOptions, Result, ScanProgress } from "@ff-labs/fff-node";
import type { FffConfig } from "./config.ts";
import { loadSdk, type SdkModule } from "./sdk.ts";

export class FffUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "FffUnavailableError";
	}
}

export interface FinderHostOptions {
	config: FffConfig;
	loadSdk?: () => Promise<SdkModule>;
	log?: (message: string) => void;
}

function destroyQuietly(finder: FileFinderApi | null): void {
	if (finder === null || finder.isDestroyed) return;
	try {
		finder.destroy();
	} catch {}
}

export class FinderHost {
	readonly #config: FffConfig;
	readonly #loadSdk: () => Promise<SdkModule>;
	readonly #log: ((message: string) => void) | undefined;
	#finder: FileFinderApi | null = null;
	#cwd: string | null = null;
	#pending: Promise<FileFinderApi> | null = null;
	#error: string | undefined;
	#generation = 0;
	#retired: FileFinderApi[] = [];
	#retireTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(options: FinderHostOptions) {
		this.#config = options.config;
		this.#loadSdk = options.loadSdk ?? loadSdk;
		this.#log = options.log;
	}

	get cwd(): string | null {
		return this.#cwd;
	}

	get lastError(): string | undefined {
		return this.#error;
	}

	get current(): FileFinderApi | null {
		return this.#finder !== null && !this.#finder.isDestroyed ? this.#finder : null;
	}

	async acquire(cwd: string): Promise<FileFinderApi> {
		const ready = this.current;
		const generation = this.#generation;
		if (ready !== null && this.#cwd === cwd) return ready;
		while (this.#pending !== null) {
			try {
				await this.#pending;
			} catch {}
			if (generation !== this.#generation) {
				throw new FffUnavailableError("index initialization was superseded");
			}
			const settled = this.current;
			if (settled !== null && this.#cwd === cwd) return settled;
		}
		if (this.#error !== undefined && this.#cwd === cwd) throw new FffUnavailableError(this.#error);
		const pending = this.#create(cwd);
		this.#pending = pending;
		try {
			return await pending;
		} finally {
			this.#pending = null;
		}
	}

	async #create(cwd: string): Promise<FileFinderApi> {
		this.#teardown();
		const generation = this.#generation;
		this.#error = undefined;
		this.#cwd = cwd;
		const sdk = await this.#loadSdk();
		if (generation !== this.#generation) {
			throw new FffUnavailableError("index initialization was superseded");
		}
		const init: InitOptions = {
			basePath: cwd,
			aiMode: true,
			frecencyDbPath: this.#config.frecencyDb,
			historyDbPath: this.#config.historyDb,
			enableFsRootScanning: false,
			enableHomeDirScanning: false,
		};
		const created: Result<FileFinderApi> = sdk.FileFinder.create(init);
		if (!created.ok) {
			this.#error = created.error;
			throw new FffUnavailableError(created.error);
		}
		const scanned = await created.value.waitForScan(this.#config.scanTimeoutMs);
		if (generation !== this.#generation) {
			destroyQuietly(created.value);
			throw new FffUnavailableError("index initialization was superseded");
		}
		if (!scanned.ok || scanned.value !== true) {
			destroyQuietly(created.value);
			const message = scanned.ok
				? `index scan did not finish within ${this.#config.scanTimeoutMs}ms`
				: `index scan did not finish within ${this.#config.scanTimeoutMs}ms: ${scanned.error}`;
			this.#error = message;
			this.#log?.(message);
			throw new FffUnavailableError(message);
		}
		this.#finder = created.value;
		return created.value;
	}

	progress(): ScanProgress | undefined {
		const finder = this.current;
		if (finder === null) return undefined;
		const progress = finder.getScanProgress();
		return progress.ok ? progress.value : undefined;
	}

	health(): Result<HealthCheck> | undefined {
		const finder = this.current;
		return finder === null ? undefined : finder.healthCheck();
	}

	rescan(): { ok: boolean; error?: string } {
		const finder = this.current;
		if (finder === null) {
			this.reset();
			return { ok: true };
		}
		const result = finder.scanFiles();
		return result.ok ? { ok: true } : { ok: false, error: result.error };
	}

	destroy(): void {
		this.#generation++;
		if (this.#retireTimer !== null) {
			clearTimeout(this.#retireTimer);
			this.#retireTimer = null;
		}
		this.#collect(this.#finder);
		this.#finder = null;
		this.#cwd = null;
		this.#disposeRetired();
	}

	#teardown(): void {
		this.#retire(this.#finder);
		this.#finder = null;
		this.#cwd = null;
	}

	#collect(finder: FileFinderApi | null): void {
		if (finder !== null && !finder.isDestroyed) this.#retired.push(finder);
	}

	#retire(finder: FileFinderApi | null): void {
		this.#collect(finder);
		if (this.#retired.length === 0 || this.#retireTimer !== null) return;
		this.#retireTimer = setTimeout(() => {
			this.#retireTimer = null;
			this.#disposeRetired();
		}, 0);
	}

	#disposeRetired(): void {
		const retired = this.#retired;
		this.#retired = [];
		for (const finder of retired) destroyQuietly(finder);
	}

	reset(): void {
		this.destroy();
		this.#error = undefined;
	}
}
