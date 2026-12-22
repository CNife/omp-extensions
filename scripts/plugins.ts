import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "..");

export interface PluginManifest {
  name?: string;
  version?: string;
  omp?: { extensions?: string[]; skills?: string[] };
}

export interface Plugin {
  name: string;
  dir: string;
  manifest: PluginManifest;
  extensionEntries: string[];
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function plugins(root = ROOT): Plugin[] {
  const found: Plugin[] = [];
  const base = join(root, "plugins");
  if (!existsSync(base)) return found;
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(base, entry.name, "package.json");
    if (!existsSync(manifestPath)) continue;
    const dir = join(base, entry.name);
    const manifest = readJson<PluginManifest>(manifestPath);
    found.push({ name: entry.name, dir, manifest, extensionEntries: manifest.omp?.extensions ?? [] });
  }
  return found;
}

export function pluginDirNames(root = ROOT): string[] {
  const base = join(root, "plugins");
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}
