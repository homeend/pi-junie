// Recording integrity checks: Junie baseline excerpts and a separately labeled attended pi-junie clear.
// MemoryWire implementation assertions live in goal.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadFixture } from "./harness.ts";

type Obj = Record<string, any>;
const names = ["junie-goal-setup-state-control", "junie-goal-setup-start"];
const descriptor = { version: 1, controlMethod: "_session/goal", actions: ["set", "clear"] };
const goalUpdates = (reference: Obj[]) => reference
	.filter((m) => m.method === "session/update" && Object.hasOwn(m.params.update._meta ?? {}, "goal"))
	.map((m) => m.params.update._meta);

describe.each(names)("recorded goal evidence: %s", (name) => {
	it("preserves initialize descriptors and the typed setup/accepted settings", () => {
		const fixture = loadFixture(name);
		const initialize = fixture.client.find((m) => m.method === "initialize")!;
		const result = fixture.reference.find((m) => m.id === initialize.id && m.result)!.result as Obj;
		expect(result.protocolVersion).toBe(1);
		expect(result._meta.goal).toEqual(descriptor);
		expect(result._meta.jetbrains.air.goal).toEqual(descriptor);

		const setup = fixture.reference.find((m) => m.method === "elicitation/create")! as Obj;
		expect(setup.params.mode).toBe("form");
		expect(setup.params.message).toBe("Goal Mode is designed for working on very large projects. For instance, it can be used to port a product to an alternative technology. Goal work may run asynchronously for a long time.");
		expect(setup.params.requestedSchema).toEqual({
			type: "object",
			title: "Configure Goal Mode",
			properties: {
				maxSessionCostUsd: { type: "number", title: "Maximum session cost (USD)", description: "Optional spending limit; leave empty for no limit", minimum: 1, default: 50 },
				braveMode: { type: "string", title: "Brave Mode", description: "Required for Goal Mode", default: "auto", oneOf: [{ const: "auto", title: "Auto" }, { const: "on", title: "Brave" }] },
				interactivePlan: { type: "boolean", title: "Interactive Plan", description: "Pause for plan review before starting the goal", default: true },
			},
			required: ["braveMode", "interactivePlan"],
		});
		expect(fixture.client.find((m) => m.id === setup.id && m.result)?.result).toEqual({
			action: "accept", content: { maxSessionCostUsd: 5, braveMode: "on", interactivePlan: true },
		});
	});

	it("keeps recorded goal plan-review choices and the selected start-goal reply", () => {
		const fixture = loadFixture(name);
		const review = fixture.reference.find((m) => m.method === "session/request_permission")! as Obj;
		expect(review.params.options).toEqual([
			{ optionId: "start-goal", name: "Confirm and start goal", kind: "allow_once" },
			{ optionId: "revise", name: "Not yet — I'll revise it", kind: "reject_once" },
			{ optionId: "stop", name: "Save the plan and stop", kind: "reject_once" },
			{ optionId: "back-to-goal-setup", name: "Back to goal setup", kind: "reject_once" },
		]);
		expect(fixture.client.find((m) => m.id === review.id && m.result)?.result).toEqual({ outcome: { outcome: "selected", optionId: "start-goal" } });
		expect(fixture.reference.some((m: Obj) => m.params?.update?.sessionUpdate === "plan_update")).toBe(true);
	});

	it("keeps dual-key snapshots, finite credit fields and epoch-ms timestamps", () => {
		const snapshots = goalUpdates(loadFixture(name).reference);
		expect(snapshots.length).toBeGreaterThan(0);
		for (const meta of snapshots) {
			expect(meta.jetbrains.air.goal).toEqual(meta.goal);
			if (meta.goal === null) continue;
			expect(meta.goal).toMatchObject({ status: "active", tokenBudget: 5, controlMethod: "_session/goal" });
			expect(meta.goal.tokensUsed).toBeGreaterThanOrEqual(0);
			expect(meta.goal.createdAt).toBeGreaterThan(1e12);
			expect(meta.goal.updatedAt).toBeGreaterThanOrEqual(meta.goal.createdAt);
			expect(meta.goal).not.toHaveProperty("version");
			expect(meta.goal).not.toHaveProperty("actions");
		}
	});

	it("contains neither invented clear requests nor private paths/credentials/unrelated content", () => {
		const fixture = loadFixture(name);
		expect(fixture.client.filter((m: Obj) => m.method === "_session/goal" && m.params.action === "clear")).toEqual([]);
		const text = readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8");
		expect(text).not.toMatch(/[A-Z]:[\\/]|\/(?:home|Users)\//i);
		expect(text).not.toMatch(/"(?:headers|authorization|env|apiKey|baseUrl|displayText|additionalRoots)"/i);
		expect(text).not.toContain("com.agentclientprotocol");
		expect(text).not.toContain("<truncated");
		const prompt = fixture.client.find((m) => m.method === "session/prompt")! as Obj;
		expect(prompt.params.prompt).toEqual([{ type: "text", text: "/goal Example goal" }]);
	});
});

it("preserves only the attended pi-junie clear exchange with normalized identifiers and no private content", () => {
	const fixture = loadFixture("pi-junie-goal-clear");
	expect(fixture.name).toBe("pi-junie-goal-clear");
	expect(fixture.source).toBe("pi-junie-goal-clear");
	expect(fixture.client).toEqual([
		{ jsonrpc: "2.0", id: 1, method: "_session/goal", params: { sessionId: "session-1", action: "clear" } },
	]);
	expect(fixture.reference).toEqual([
		{ jsonrpc: "2.0", method: "session/update", params: {
			sessionId: "session-1", update: { sessionUpdate: "session_info_update", _meta: { goal: null, jetbrains: { air: { goal: null } } } },
		} },
		{ jsonrpc: "2.0", id: 1, result: {} },
	]);
	const text = readFileSync(new URL("./fixtures/pi-junie-goal-clear.json", import.meta.url), "utf8");
	expect(text).not.toMatch(/[A-Z]:[\\/]|\/(?:home|Users)\//i);
	expect(text).not.toMatch(/"(?:headers|authorization|env|apiKey|baseUrl|prompt|objective|cwd)"/i);
});

it("records successful sets, preserved start/accounting and an unexplained retraction — not a clear round trip", () => {
	const fixture = loadFixture("junie-goal-setup-state-control");
	const sets = fixture.client.filter((m) => m.method === "_session/goal") as Obj[];
	expect(sets).toHaveLength(2);
	for (const request of sets) {
		expect(request.params.action).toBe("set");
		expect(fixture.reference.find((m) => m.id === request.id)?.result).toEqual({});
	}
	const snapshots = goalUpdates(fixture.reference).map((meta) => meta.goal);
	expect(snapshots).toHaveLength(4);
	const [initial, firstEdit, secondEdit, retraction] = snapshots;
	expect([firstEdit.createdAt, secondEdit.createdAt]).toEqual([initial.createdAt, initial.createdAt]);
	expect([initial.tokensUsed, firstEdit.tokensUsed, secondEdit.tokensUsed]).toEqual([0, 1, 1]);
	expect([initial.timeUsedSeconds, firstEdit.timeUsedSeconds, secondEdit.timeUsedSeconds]).toEqual([0, 340, 347]);
	expect(firstEdit.objective).toBe(sets[0].params.objective);
	expect(secondEdit.objective).toBe(sets[1].params.objective);
	expect(retraction).toBeNull();
});
