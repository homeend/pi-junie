// P2: actual maintained-copy factory + Pi session + offline fake proxy, not a stand-in runtime.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveGoalAvailability } from "../src/compat/goal.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { GoalRuntimeHost, preflightGoalRuntime } from "../src/pi/goal-runtime.ts";
import { GOAL_PLUGIN, ORIGINAL_GOAL_PLUGIN, pluginTools } from "../src/pi/plugins.ts";
import { startFakeProxy } from "./fake-proxy.ts";

const goalDirectory = fileURLToPath(new URL("../../goal", import.meta.url));
const supported = Number(process.versions.node.split(".")[0]) >= 24;
const cleanup: (() => unknown | Promise<unknown>)[] = [];
function temp() {
	const path = mkdtempSync(join(tmpdir(), "pi-goal-bridge-"));
	cleanup.push(() => rmSync(path, { recursive: true, force: true }));
	return path;
}
afterEach(async () => {
	for (const action of cleanup.splice(0).reverse()) await action();
	vi.unstubAllEnvs();
});

const ready = { nodeVersion: "24.0.0", pluginsEnabled: true, goalEnabled: true, packageEnabled: true, packageFound: true, apiVersion: 1, factoryAvailable: true, implementationAvailable: true };
describe("goal availability contracts", () => {
	it("requires supported Node, switches, package, public API and completed bridge implementation", () => {
		expect(resolveGoalAvailability(ready)).toEqual({ available: true });
		for (const patch of [
			{ nodeVersion: "22.19.0" }, { nodeVersion: "invalid" }, { pluginsEnabled: false }, { goalEnabled: false },
			{ packageEnabled: false }, { packageFound: false }, { apiVersion: 2 }, { factoryAvailable: false }, { implementationAvailable: false },
		]) expect(resolveGoalAvailability({ ...ready, ...patch })).toMatchObject({ available: false, reason: expect.any(String) });
	});

	it.each([
		{ nodeVersion: "22.19.0" }, { goalEnabled: false }, { pluginsEnabled: false }, { packageEnabled: false },
	])("does not even import optional runtime when gated off: %j", async (patch) => {
		const loadControl = vi.fn();
		const result = await preflightGoalRuntime({ packageDirectory: goalDirectory, loadControl, ...patch });
		expect(result.available).toBe(false);
		expect(loadControl).not.toHaveBeenCalled();
	});

	it("fails closed for missing/wrong package, import failure and incompatible API", async () => {
		const missing = temp();
		const loadControl = vi.fn();
		expect((await preflightGoalRuntime({ nodeVersion: "24.0.0", packageDirectory: missing, loadControl })).available).toBe(false);
		expect(loadControl).not.toHaveBeenCalled();
		writeFileSync(join(missing, "package.json"), JSON.stringify({ name: ORIGINAL_GOAL_PLUGIN }));
		expect((await preflightGoalRuntime({ nodeVersion: "24.0.0", packageDirectory: missing, loadControl })).available).toBe(false);
		for (const load of [
			async () => { throw new Error("private import error"); },
			async () => ({ GOAL_CONTROL_API_VERSION: 2, createGoalExtension: () => {} }),
			async () => ({ GOAL_CONTROL_API_VERSION: 1 }),
		]) {
			const result = await preflightGoalRuntime({ nodeVersion: "24.0.0", packageDirectory: goalDirectory, loadControl: load });
			expect(result).toMatchObject({ available: false, reason: expect.any(String) });
			expect(JSON.stringify(result)).not.toContain("private import error");
		}
	});

	it("never generically loads either copy or original, and respects named npm/local disabled settings", async () => {
		const agentDir = temp();
		const original = temp();
		writeFileSync(join(original, "package.json"), JSON.stringify({ name: ORIGINAL_GOAL_PLUGIN, version: "0.7.8" }));
		const backend = await PiBackend.create({ stateDir: temp(), piAgentDir: agentDir, bundledPlugins: [original, goalDirectory] });
		expect(backend.installedPlugins().map((p) => p.name)).not.toContain(ORIGINAL_GOAL_PLUGIN);
		expect(backend.installedPlugins().map((p) => p.name)).not.toContain(GOAL_PLUGIN);
		const { resourceLoader } = await backend.resources(temp(), { cwd: temp() });
		expect(resourceLoader.getExtensions().extensions).toEqual([]);
		for (const source of ["npm:pi-junie-goal@0.7.8", goalDirectory]) {
			writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [{ source, extensions: [] }] }));
			const disabled = await PiBackend.create({ stateDir: temp(), piAgentDir: agentDir, goalPackageDirectory: goalDirectory });
			expect(disabled.goalRuntimeSupport().available).toBe(false);
		}
	});

	it.each(["PI_AIR_GOAL", "PI_AIR_PLUGINS"])("backend respects %s=0 even with an explicit copy path", async (flag) => {
		vi.stubEnv(flag, "0");
		const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: goalDirectory });
		expect(backend.goalRuntimeSupport().available).toBe(false);
		const session = await backend.openSession({ cwd: temp(), questionForms: true });
		expect(session.goal).toBeUndefined();
		expect((await session.commands()).some((c) => c.name === "goal")).toBe(false);
		await session.close();
	});

	it("only allowlists native goal tools for a ready explicit factory; never edit_goal", () => {
		const plugins = [{ name: GOAL_PLUGIN, path: goalDirectory }];
		expect(pluginTools(plugins)).toEqual([]);
		expect(pluginTools(plugins, { goalReady: true })).toEqual(["get_goal", "create_goal", "update_goal"]);
		expect(pluginTools([{ name: ORIGINAL_GOAL_PLUGIN, path: "unused" }], { goalReady: true })).toEqual([]);
	});
});

describe.skipIf(!supported)(`real copied goal factory in bridge${supported ? "" : " (SKIPPED: requires Node >=24)"}`, () => {
	it("preflights the public API, observes idle edits/clear and uses the bridge fake-proxy model without native UI", async () => {
		const support = await preflightGoalRuntime({ packageDirectory: goalDirectory });
		expect(support.available).toBe(true);
		if (!support.available) throw new Error(support.reason);
		const host = new GoalRuntimeHost(support, { continuationAllowed: () => false });
		cleanup.push(() => host.dispose());
		const proxy = await startFakeProxy({
			listing: (path) => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
			reply: () => "Ordinary response.",
		});
		cleanup.push(() => proxy.close());
		const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: goalDirectory });
		expect(backend.goalRuntimeSupport().available).toBe(true);
		backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
		await backend.modelsSettled(5000);
		const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
		expect(model).toBeDefined();
		const cwd = temp();
		const pi = await backend.createPiSession("goal-real-runtime", cwd, model, "off", () => {}, { cwd }, undefined, host);
		cleanup.push(() => pi.dispose());
		expect(host.available).toBe(true);
		expect(host.snapshot()?.goal).toBeNull();
		expect(pi.getAllTools().map((t) => t.name)).not.toContain("edit_goal");
		expect(pi.getActiveToolNames()).toEqual(expect.arrayContaining(["get_goal", "create_goal", "update_goal"]));
		const otherHost = new GoalRuntimeHost(support);
		cleanup.push(() => otherHost.dispose());
		const other = await backend.createPiSession("goal-other-runtime", cwd, model, "off", () => {}, { cwd }, undefined, otherHost);
		cleanup.push(() => other.dispose());
		const updates: string[] = [];
		const unsubscribe = host.subscribe((s) => updates.push(s.goal?.objective ?? "cleared"));
		expect(host.controller().create("Original", null).ok).toBe(true);
		const original = host.snapshot()!.goal!;
		expect(host.controller().editObjective("Edited").ok).toBe(true);
		expect(host.snapshot()!.goal).toMatchObject({ ...original, objective: "Edited", updatedAt: expect.any(Number) });
		expect(otherHost.snapshot()!.goal).toBeNull();
		expect(proxy.requests.filter((r) => r.method === "POST")).toHaveLength(0);
		expect(host.controller().clear().ok).toBe(true);
		expect(updates).toEqual(["Original", "Edited", "cleared"]);
		unsubscribe();
		await pi.prompt("Say hello without creating a goal.");
		expect(proxy.requests.filter((r) => r.method === "POST")).toHaveLength(1);
		const declaredTools = proxy.requests.find((r) => r.method === "POST")!.body.tools.map((t: { name: string }) => t.name);
		expect(declaredTools).toEqual(expect.arrayContaining(["get_goal", "create_goal", "update_goal"]));
		expect(declaredTools).not.toContain("edit_goal");
		expect(host.snapshot()!.goal).toBeNull();
		const entries = pi.sessionManager.getEntries().filter((e) => e.type === "custom");
		expect(entries.some((e) => e.type === "custom" && e.customType === "pi-codex-goal")).toBe(true);
		expect(entries.some((e) => e.type === "custom" && e.customType === "pi-junie-goal-policy")).toBe(false);
		const controller = host.controller();
		const afterDispose = vi.fn();
		host.subscribe(afterDispose);
		host.dispose();
		controller.create("Late native event must not restore disposed host", null);
		expect(afterDispose).not.toHaveBeenCalled();
		expect(host.snapshot()).toBeUndefined();
		expect(host.available).toBe(false);
		expect(() => host.controller()).toThrow(/unavailable/i);
	}, 30000);

	it("keeps ordinary chat working after a throwing, unready or malformed-controller factory", async () => {
		const proxy = await startFakeProxy({
			listing: (path) => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
			reply: () => "Ordinary chat still works.",
		});
		cleanup.push(() => proxy.close());
		const backend = await PiBackend.create({ stateDir: temp() });
		backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
		await backend.modelsSettled(5000);
		const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
		const actual = await preflightGoalRuntime({ packageDirectory: goalDirectory });
		if (!actual.available) throw new Error(actual.reason);
		const creators: (typeof actual.control.createGoalExtension)[] = [
			() => () => { throw new Error("private load failure"); },
			() => () => {},
			(options) => () => { options?.onReady?.({} as never); },
			(options) => async (pi) => {
				await actual.control.createGoalExtension(options)(pi);
				throw new Error("Failure after actual copy registered its tools and hooks");
			},
		];
		for (const [index, createGoalExtension] of creators.entries()) {
			const support = await preflightGoalRuntime({ packageDirectory: goalDirectory, loadControl: async () => ({ GOAL_CONTROL_API_VERSION: 1, createGoalExtension }) });
			if (!support.available) throw new Error(support.reason);
			const host = new GoalRuntimeHost(support);
			cleanup.push(() => host.dispose());
			const cwd = temp();
			const pi = await backend.createPiSession(`failed-goal-${index}`, cwd, model, "off", () => {}, { cwd }, undefined, host);
			cleanup.push(() => pi.dispose());
			expect(host.available).toBe(false);
			expect(() => host.controller()).toThrow(/unavailable/i);
			expect(pi.getActiveToolNames().some((name) => ["get_goal", "create_goal", "update_goal"].includes(name))).toBe(false);
			expect(pi.getCallableToolNames().some((name) => ["get_goal", "create_goal", "update_goal"].includes(name))).toBe(false);
			await pi.prompt("Say hello.");
		}
		expect(proxy.requests.filter((r) => r.method === "POST")).toHaveLength(creators.length);
	});
});
