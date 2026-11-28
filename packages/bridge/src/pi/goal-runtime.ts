// The only bridge boundary to the maintained goal copy. Runtime imports stay dynamic and Node-gated.
// This owns factory/readiness/observation only; setup, USD policy and AIR projection live above it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { GoalController, GoalControlSnapshot, GoalExtensionOptions } from "pi-junie-goal/control";
import { resolveGoalAvailability, type GoalAvailability } from "../compat/goal.ts";
import { GOAL_PLUGIN } from "./plugins.ts";

type ControlModule = Pick<typeof import("pi-junie-goal/control"), "GOAL_CONTROL_API_VERSION" | "createGoalExtension">;
export type GoalRuntimeSupport =
	| { available: false; reason: string }
	| { available: true; packageDirectory: string; version?: string; control: ControlModule };

export interface GoalRuntimePreflightOptions {
	packageDirectory?: string;
	nodeVersion?: string;
	goalEnabled?: boolean;
	pluginsEnabled?: boolean;
	packageEnabled?: boolean;
	/** Import seam for deterministic failure/API tests. Production imports only the explicit copy path. */
	loadControl?: (specifier: string) => Promise<unknown>;
}

/** Preflight before initialize; does not instantiate a runtime or register any tools/commands. */
export async function preflightGoalRuntime(options: GoalRuntimePreflightOptions): Promise<GoalRuntimeSupport> {
	const facts = {
		nodeVersion: options.nodeVersion ?? process.versions.node,
		pluginsEnabled: options.pluginsEnabled ?? process.env.PI_AIR_PLUGINS !== "0",
		goalEnabled: options.goalEnabled ?? process.env.PI_AIR_GOAL !== "0",
		packageEnabled: options.packageEnabled ?? true,
		packageFound: !!options.packageDirectory,
		apiVersion: 1, factoryAvailable: true, implementationAvailable: true,
	};
	const gate = resolveGoalAvailability(facts);
	if (!gate.available) return gate;
	let version: string | undefined;
	try {
		const manifest = JSON.parse(readFileSync(join(options.packageDirectory!, "package.json"), "utf8"));
		if (manifest.name !== GOAL_PLUGIN) return { available: false, reason: "The bundled pi-junie-goal package is unavailable." };
		version = typeof manifest.version === "string" ? manifest.version : undefined;
	} catch {
		return { available: false, reason: "The bundled pi-junie-goal package is unavailable." };
	}
	try {
		// No Node-24 runtime is evaluated before all Node/switch/disabled checks above pass.
		const load = options.loadControl ?? ((specifier: string) => import(/* @vite-ignore */ specifier));
		const module = await load(pathToFileURL(join(options.packageDirectory!, "src", "control.ts")).href) as Partial<ControlModule> | null;
		const compatible = resolveGoalAvailability({ ...facts, apiVersion: module?.GOAL_CONTROL_API_VERSION, factoryAvailable: typeof module?.createGoalExtension === "function" });
		if (!compatible.available) return compatible;
		return { available: true, packageDirectory: options.packageDirectory!, version, control: module as ControlModule };
	} catch {
		// No stack/error interpolation: import errors may contain local paths or host configuration.
		return { available: false, reason: "The bundled goal control API could not be loaded." };
	}
}

/** Full AIR support additionally requires setup/control/policy wiring; factory presence alone is insufficient. */
export function goalAdapterAvailability(support: GoalRuntimeSupport, implementationAvailable: boolean): GoalAvailability {
	if (!support.available) return support;
	return implementationAvailable ? { available: true } : { available: false, reason: "The AIR goal adapter is not available." };
}

/**
 * One host per loaded Pi session. Observation outlives prompts. Disposal invalidates callbacks from old factories
 * before detaching, so an already queued notification cannot restore a closed session's state.
 * Continuation is denied by default, including startup recovery; policy must explicitly authorize it.
 */
export class GoalRuntimeHost {
	readonly extensionFactory: ExtensionFactory;
	private current?: GoalController;
	private detach?: () => void;
	private readonly listeners = new Set<(snapshot: GoalControlSnapshot) => void>();
	private disposed = false;
	private failed = false;
	private started = false;
	private generation = 0;
	private revision = -1;

	constructor(support: Extract<GoalRuntimeSupport, { available: true }>, options: Pick<GoalExtensionOptions, "continuationAllowed"> = {}) {
		this.extensionFactory = async (pi) => {
			if (this.disposed || this.failed) return;
			// Sharing one host between sessions would expose the wrong controller during readiness.
			if (this.started) { this.fail(); return; }
			this.started = true;
			const generation = ++this.generation;
			const valid = () => !this.disposed && !this.failed && generation === this.generation;
			try {
				const factory = support.control.createGoalExtension({
					continuationAllowed: () => valid() && (options.continuationAllowed?.() ?? false),
					onReady: (controller) => {
						if (!valid()) return;
						try {
							if (!validController(controller)) { this.fail(); return; }
							this.detach?.();
							this.current = controller;
							this.revision = controller.snapshot().revision;
							this.detach = controller.subscribe((snapshot) => {
								if (!valid() || snapshot.revision < this.revision) return;
								this.revision = snapshot.revision;
								if (snapshot.lifecycle === "disposed") { this.fail(); return; }
								for (const listener of this.listeners) {
									try { listener(snapshot); } catch { /* observers must not break runtime mutations */ }
								}
							});
						} catch { this.fail(); }
					},
					onDispose: () => { if (valid()) this.fail(); },
				});
				await factory(pi);
			} catch { this.fail(); }
		};
	}

	get available(): boolean { return !this.disposed && !this.failed && !!this.current; }
	get unavailableReason(): string | undefined { return this.failed ? "Goal controller unavailable. Ordinary chat remains enabled; reload the session before using /goal." : undefined; }
	controller(): GoalController {
		if (!this.available) throw new Error("Goal controller unavailable.");
		return this.current!;
	}
	snapshot(): GoalControlSnapshot | undefined { return this.available ? this.current!.snapshot() : undefined; }
	subscribe(listener: (snapshot: GoalControlSnapshot) => void): () => void {
		if (this.disposed || this.failed) return () => {};
		this.listeners.add(listener);
		return () => { this.listeners.delete(listener); };
	}
	private fail(notify = true): void {
		if (this.failed) return;
		this.failed = true;
		this.generation++;
		try { this.detach?.(); } catch { /* teardown must still invalidate all session references */ }
		this.detach = undefined;
		this.current = undefined;
		const terminal: GoalControlSnapshot = { revision: Math.max(this.revision + 1, 0), lifecycle: "disposed", goal: null, liveActiveSeconds: 0, continuation: { queued: false, running: false, autoResumeScheduled: false } };
		if (notify) for (const listener of this.listeners) { try { listener(terminal); } catch { /* failure notification cannot prevent teardown */ } }
		this.listeners.clear();
	}
	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.fail(false);
	}
}

function validController(value: GoalController): boolean {
	return !!value && ["snapshot", "subscribe", "create", "editObjective", "pause", "clear"].every((key) => typeof value[key as keyof GoalController] === "function")
		&& value.snapshot()?.lifecycle === "ready" && Number.isSafeInteger(value.snapshot().revision);
}
