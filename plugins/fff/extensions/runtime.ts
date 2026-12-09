import type { FffConfig } from "./config.ts";
import type { CursorStore } from "./cursors.ts";
import type { FinderHost } from "./finder-host.ts";

export interface FffRuntime {
	host: FinderHost;
	config: () => FffConfig;
	homeDir: () => string;
	cursors: CursorStore;
	log: (message: string) => void;
}
