// Pi plugins (pi packages) the bridge knows how to use. The user installs them with Pi itself
// (`pi install npm:<name>`); the bridge only detects them in the user's Pi agent dir and loads them into its
// sessions by path. Bridge sessions otherwise load no extensions from disk (isolated agent dir).

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { Logger } from "../core/log.ts";
import { PLAN_MODE_PLUGIN, PLAN_MODE_TOOLS } from "./plan-mode.ts";
import { WEB_ACCESS_PLUGIN, WEB_ACCESS_TOOLS } from "./web-access.ts";

/** Subagents: in-process child Pi sessions (`Agent` tool), https://github.com/tintinweb/pi-subagents */
export const SUBAGENTS_PLUGIN = "@tintinweb/pi-subagents";
/** Tools the subagents plugin registers that bridge sessions enable (workflows stay off for now). */
export const SUBAGENT_TOOLS = ["Agent", "get_subagent_result", "steer_subagent"];

/** Todo list (`todo` tool), shown as the session's plan: https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-todo */
export const TODO_PLUGIN = "@juicesharp/rpiv-todo";
/** Tools the todo plugin registers. */
export const TODO_TOOLS = ["todo"];

/** Plan mode (read-only planning, then a reviewed plan): https://www.npmjs.com/package/@narumitw/pi-plan-mode */
export { PLAN_MODE_PLUGIN } from "./plan-mode.ts";

/** Web search and fetching (`web_search`, `fetch_content`, ...): https://github.com/nicobailon/pi-web-access */
export { WEB_ACCESS_PLUGIN } from "./web-access.ts";

/**
 * Junie Cost (Junie's cost savings for Pi: tool-output limits and summaries, cache-aware history thinning, task-journal
 * compaction, accounted cheap-model requests, bash timeout guidance). Built in: `packages/junie-cost` in this
 * repository, a copy of junie-pi's `pi-extension-junie-cost` adapted for the bridge, loaded by path (see main.ts).
 */
export const JUNIE_COST_PLUGIN = "pi-junie-cost";
/** Junie Cost's Eco planning tools; its planner keeps them inactive unless the session's model is an Eco model. */
export const ECO_PLANNING_TOOLS = ["create_plan", "report_plan"];

/** Goals are loaded only through the trusted copy's public factory, never by generic package discovery. */
export const GOAL_PLUGIN = "pi-junie-goal";
export const ORIGINAL_GOAL_PLUGIN = "pi-codex-goal";
export const GOAL_TOOLS = ["get_goal", "create_goal", "update_goal"];

/** Neither package may enter generic path loading, even via bundledPlugins in an embedding. */
export function genericBridgePlugins(plugins: DetectedPlugin[]): DetectedPlugin[] {
	return plugins.filter((p) => p.name !== GOAL_PLUGIN && p.name !== ORIGINAL_GOAL_PLUGIN);
}

const KNOWN_PLUGINS = [SUBAGENTS_PLUGIN, TODO_PLUGIN, PLAN_MODE_PLUGIN, WEB_ACCESS_PLUGIN];

/** How the welcome message tells the user to install a plugin that is missing. */
const INSTALL_HINT: Record<string, string> = {};

/** Tools of the detected plugins that bridge sessions enable. */
export function pluginTools(detected: DetectedPlugin[], options: { goalReady?: boolean } = {}): string[] {
	return [
		...(has(detected, SUBAGENTS_PLUGIN) ? SUBAGENT_TOOLS : []),
		...(has(detected, TODO_PLUGIN) ? TODO_TOOLS : []),
		...(has(detected, PLAN_MODE_PLUGIN) ? PLAN_MODE_TOOLS : []),
		...(has(detected, WEB_ACCESS_PLUGIN) ? WEB_ACCESS_TOOLS : []),
		...(has(detected, JUNIE_COST_PLUGIN) ? ECO_PLANNING_TOOLS : []),
		...(options.goalReady && has(detected, GOAL_PLUGIN) ? GOAL_TOOLS : []),
	];
}

export function has(detected: DetectedPlugin[], name: string): boolean {
	return detected.some((p) => p.name === name);
}

/** Welcome lines about the plugins (Markdown list items). */
export function pluginWelcomeLines(detected: DetectedPlugin[]): string[] {
	const line = (label: string, name: string) => {
		const plugin = detected.find((p) => p.name === name);
		return plugin
			? `- **${label}: available** (\`${name}\` ${plugin.version ?? "unknown version"})`
			: `- **${label}: not available** (${INSTALL_HINT[name] ?? `install with \`pi install npm:${name}\``}, then restart the agent)`;
	};
	return [
		line("Subagents", SUBAGENTS_PLUGIN),
		line("Todo list", TODO_PLUGIN),
		line("Plan mode", PLAN_MODE_PLUGIN),
		line("Web access", WEB_ACCESS_PLUGIN),
		has(detected, JUNIE_COST_PLUGIN)
			? `- **Junie Cost: on** (built in, \`${JUNIE_COST_PLUGIN}\` ${detected.find((p) => p.name === JUNIE_COST_PLUGIN)?.version ?? ""})`
			: "- **Junie Cost: off** (`PI_AIR_JUNIE_COST=0`)",
	];
}

export interface DetectedPlugin {
	name: string;
	version?: string;
	/** Package directory, loadable as a Pi extension source. */
	path: string;
}

/**
 * Known plugins installed in the user's Pi agent dir. Looks where `pi install npm:<name>` puts packages
 * (`<agentDir>/npm/node_modules/<name>`) and at the local packages `pi install <path>` lists in the agent dir's
 * `settings.json` (`packages`, relative to the agent dir), matched by their package.json name.
 */
export function detectPlugins(piAgentDir: string, log?: Logger): DetectedPlugin[] {
	const { local, off } = settingsPackages(piAgentDir, log);
	const found: DetectedPlugin[] = [];
	for (const name of KNOWN_PLUGINS) {
		// Switched off in Pi itself (`/plugins off`, `pi config`): the entry loads none of its extensions.
		if (off.has(name)) {
			log?.info(`plugin ${name} switched off in ${join(piAgentDir, "settings.json")}; not loaded`);
			continue;
		}
		const npmPath = join(piAgentDir, "npm", "node_modules", name);
		const path = existsSync(join(npmPath, "package.json")) ? npmPath : local.get(name);
		if (!path) {
			log?.info(`plugin ${name} not installed in ${piAgentDir} (${INSTALL_HINT[name] ?? `install with: pi install npm:${name}`})`);
			continue;
		}
		const version = readManifest(path, log)?.version;
		log?.info(`plugin ${name} ${version ?? "<unknown version>"} found at ${path}`);
		found.push({ name, version, path });
	}
	return found;
}

/** A plugin that ships with the bridge (a package directory of this repository), described by its package.json. */
export function bundledPlugin(dir: string, log?: Logger): DetectedPlugin | undefined {
	const manifest = readManifest(dir, log);
	if (!manifest?.name) {
		log?.warn(`built-in plugin at ${dir}: no package.json name; not loaded`);
		return undefined;
	}
	log?.info(`plugin ${manifest.name} ${manifest.version ?? "<unknown version>"} built in at ${dir}`);
	return { name: manifest.name, version: manifest.version, path: dir };
}

function readManifest(dir: string, log?: Logger): { name?: string; version?: string } | undefined {
	const manifest = join(dir, "package.json");
	if (!existsSync(manifest)) return undefined;
	try {
		const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown; version?: unknown };
		return { name: typeof pkg.name === "string" ? pkg.name : undefined, version: typeof pkg.version === "string" ? pkg.version : undefined };
	} catch (err) {
		log?.warn(`plugin at ${dir}: unreadable package.json (${(err as Error).message})`);
		return undefined;
	}
}

/** Respects Pi's named disabled-package setting even for a bundle loaded through an explicit factory. */
export function pluginDisabled(piAgentDir: string, name: string, log?: Logger): boolean {
	return settingsPackages(piAgentDir, log).off.has(name);
}

/**
 * From the agent dir's settings.json: local package directories by package name, and the names of the packages that
 * are switched off (an entry with `extensions: []`, how `pi config` and the plugin manager's `/plugins off` mark it).
 */
function settingsPackages(piAgentDir: string, log?: Logger): { local: Map<string, string>; off: Set<string> } {
	const out = new Map<string, string>();
	const off = new Set<string>();
	const result = { local: out, off };
	const settingsFile = join(piAgentDir, "settings.json");
	if (!existsSync(settingsFile)) return result;
	let packages: unknown;
	try {
		packages = (JSON.parse(readFileSync(settingsFile, "utf8")) as { packages?: unknown }).packages;
	} catch (err) {
		log?.warn(`plugins: unreadable ${settingsFile} (${(err as Error).message})`);
		return result;
	}
	if (!Array.isArray(packages)) return result;
	for (const entry of packages) {
		// An entry is a source string or {source, ...filters}; npm: and git sources live elsewhere.
		const source = typeof entry === "string" ? entry : (entry as { source?: unknown } | null)?.source;
		if (typeof source !== "string") continue;
		const extensions = typeof entry === "object" && entry !== null ? (entry as { extensions?: unknown }).extensions : undefined;
		const switchedOff = Array.isArray(extensions) && extensions.length === 0;
		if (source.startsWith("npm:")) {
			if (switchedOff) off.add(source.slice(4).replace(/(.)@[^/]*$/, "$1"));
			continue;
		}
		if (/^(git|https?|ssh):/.test(source) || source.startsWith("git@")) continue;
		const expanded = source === "~" || source.startsWith("~/") ? join(homedir(), source.slice(1)) : source;
		const dir = isAbsolute(expanded) ? expanded : resolve(piAgentDir, expanded);
		const name = readManifest(dir, log)?.name;
		if (name && switchedOff) off.add(name);
		else if (name && !out.has(name)) out.set(name, dir);
	}
	return result;
}
