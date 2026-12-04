import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
} from "@oh-my-pi/pi-coding-agent";
import {
	buildMenuItems,
	DEFAULT_CONFIG,
	formatSkillLabel,
	formatStartupSummary,
	parseConfig,
	type SkillLike,
	type SkillsInjectionConfig,
	summarizeSkills,
} from "./skills-logic.ts";

const CONFIG_PATH = join(getAgentDir(), "cnife-skills-injection.json");
const MIN_OMP_VERSION = "19.4.3";

function saveConfig(config: SkillsInjectionConfig): void {
	const dir = dirname(CONFIG_PATH);
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
	}
	writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, "utf-8");
}

function loadConfig(): SkillsInjectionConfig {
	if (!existsSync(CONFIG_PATH)) {
		return { ...DEFAULT_CONFIG };
	}
	let raw: string;
	try {
		raw = readFileSync(CONFIG_PATH, "utf-8");
	} catch {
		return { ...DEFAULT_CONFIG };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		console.warn(
			"[skills-injection] Invalid JSON in config file, using defaults",
		);
		return { ...DEFAULT_CONFIG };
	}
	return parseConfig(parsed);
}

function liveSkills(ctx: ExtensionContext): SkillLike[] {
	return ctx.skills.map((skill) => ({
		name: skill.name,
		hide: skill.hide === true,
	}));
}

function supportsHideApi(ctx: ExtensionContext): boolean {
	return (
		typeof ctx.hideSkill === "function" &&
		typeof ctx.unhideSkill === "function"
	);
}

function warnMissingApi(ctx: ExtensionContext): void {
	const message = `skills-injection: requires omp ${MIN_OMP_VERSION}+ (ctx.hideSkill / ctx.unhideSkill unavailable).`;
	if (ctx.hasUI) ctx.ui.notify(message, "warning");
	else console.warn(message);
}

async function syncHidden(
	ctx: ExtensionContext,
	excluded: ReadonlySet<string>,
	hidden: Set<string>,
): Promise<void> {
	for (const name of [...hidden]) {
		if (excluded.has(name)) continue;
		await ctx.unhideSkill(name);
		hidden.delete(name);
	}
	for (const name of excluded) {
		if (hidden.has(name)) continue;
		await ctx.hideSkill(name);
		hidden.add(name);
	}
}

async function rehideExcluded(
	ctx: ExtensionContext,
	excluded: ReadonlySet<string>,
): Promise<void> {
	for (const name of excluded) {
		await ctx.hideSkill(name);
	}
}

function isCrossSessionSwitch(
	previousSessionFile: string | undefined,
	ctx: ExtensionContext,
): boolean {
	if (previousSessionFile === undefined) return true;
	const current = ctx.sessionManager.getSessionFile();
	return current === undefined || resolve(current) !== resolve(previousSessionFile);
}

export default function (pi: ExtensionAPI) {
	const hidden = new Set<string>();

	const reapplyExcluded = async (
		ctx: ExtensionContext,
		options: { readonly resetMirror?: boolean } = {},
	): Promise<Set<string> | null> => {
		if (!supportsHideApi(ctx)) {
			warnMissingApi(ctx);
			return null;
		}
		if (options.resetMirror) hidden.clear();
		const excluded = new Set(loadConfig().excluded);
		await syncHidden(ctx, excluded, hidden);
		return excluded;
	};

	pi.on("session_start", async (_event, ctx) => {
		const excluded = await reapplyExcluded(ctx);
		if (excluded === null || !ctx.hasUI) return;

		const skills = liveSkills(ctx);
		if (skills.length === 0) return;
		ctx.ui.notify(
			formatStartupSummary(summarizeSkills(skills, excluded)),
			"info",
		);
	});

	pi.on("session_switch", async (event, ctx) => {
		if (event.reason === "new") {
			await reapplyExcluded(ctx, { resetMirror: true });
			return;
		}
		if (
			event.reason === "resume" &&
			isCrossSessionSwitch(event.previousSessionFile, ctx)
		) {
			const excluded = await reapplyExcluded(ctx, { resetMirror: true });
			if (excluded === null) return;
			setTimeout(() => {
				void rehideExcluded(ctx, excluded).catch((error: unknown) => {
					console.warn(
						`[skills-injection] failed to re-hide skills after session switch: ${String(error)}`,
					);
				});
			}, 0);
			return;
		}
		await reapplyExcluded(ctx);
	});

	pi.on("session_branch", async (_event, ctx) => {
		await reapplyExcluded(ctx, { resetMirror: true });
	});

	pi.registerCommand("inject-skills", {
		description: "Configure which skills inject into the system prompt",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) {
				ctx.ui?.notify(
					"inject-skills requires an interactive TUI",
					"warning",
				);
				return;
			}
			const ui = ctx.ui;
			if (ui === undefined || typeof ui.select !== "function") {
				process.stderr.write("inject-skills: requires omp 19.2+ (ctx.ui.select unavailable).\n");
				return;
			}
			if (!supportsHideApi(ctx)) {
				warnMissingApi(ctx);
				return;
			}

			const excluded = new Set(loadConfig().excluded);
			await syncHidden(ctx, excluded, hidden);
			if (buildMenuItems(liveSkills(ctx), excluded).length === 0) {
				ctx.ui.notify("No injectable skills available", "info");
				return;
			}

			let focus: string | undefined;
			for (;;) {
				const items = buildMenuItems(liveSkills(ctx), excluded);
				const labels = items.map(formatSkillLabel);
				const checkedIndices = items.flatMap((it, i) =>
					excluded.has(it.name) ? [] : [i],
				);
				const picked = await ctx.ui.select(
					`Skills Injection — ${checkedIndices.length} of ${items.length} injected`,
					[...labels, "Done selecting"],
					{
						outline: true,
						initialIndex: Math.max(
							0,
							items.findIndex((it) => it.name === focus),
						),
						selectionMarker: "checkbox",
						checkedIndices,
						markableCount: items.length,
					},
				);
				const index = labels.indexOf(picked ?? "");
				if (index < 0) return;
				const item = items[index];
				if (excluded.has(item.name)) {
					excluded.delete(item.name);
					hidden.delete(item.name);
					await ctx.unhideSkill(item.name);
				} else {
					excluded.add(item.name);
					hidden.add(item.name);
					await ctx.hideSkill(item.name);
				}
				saveConfig({ excluded: [...excluded].sort() });
				focus = item.name;
			}
		},
	});
}
