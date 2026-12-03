import { delimiter, join, resolve } from "node:path";

import { ROOT } from "./plugins.ts";

export function realOmp(): string | null {
  const bin = resolve(join(ROOT, "node_modules", ".bin"));
  const path = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((dir) => dir !== "" && resolve(dir) !== bin)
    .join(delimiter);
  return Bun.which("omp", { PATH: path });
}

export function ompVersion(omp: string): string | undefined {
  const proc = Bun.spawnSync([omp, "--version"], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) return undefined;
  return /(\d+\.\d+\.\d+)/.exec(proc.stdout.toString())?.[1];
}
