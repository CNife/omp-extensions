import type { FileFinderApi, InitOptions, Result } from "@ff-labs/fff-node";

export interface FileFinderStatic {
	create(options: InitOptions): Result<FileFinderApi>;
}

export interface SdkModule {
	FileFinder: FileFinderStatic;
}

const SDK_CACHE_KEY = "__ompFffSdkModule";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function loadSdk(): Promise<SdkModule> {
	const global = globalThis as Record<string, unknown>;
	const cached = global[SDK_CACHE_KEY];
	if (cached !== undefined) return cached as Promise<SdkModule>;
	const pending = import("@ff-labs/fff-node").then(
		(module) => ({ FileFinder: (module as unknown as SdkModule).FileFinder }),
		(error: unknown) => {
			delete global[SDK_CACHE_KEY];
			throw new Error(`cannot load @ff-labs/fff-node: ${errorMessage(error)}`);
		},
	);
	global[SDK_CACHE_KEY] = pending;
	return pending;
}

export function resetSdkCache(): void {
	delete (globalThis as Record<string, unknown>)[SDK_CACHE_KEY];
}
