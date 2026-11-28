// P1 wire-first oracles. These drive the real ACP driver, not a goal codec or a Pi runtime stand-in.
// Local neutral test ports below are provisional until P2 adds the production contracts.
// P1 observed every .fails case fail without that marker; P2/P3 must remove each marker as it is implemented.
// Expected failures keep this test-only phase's workspace checks green; they are not feature acceptance.
// No Junie clear exchange was recorded: the separate clear/error group is contract-derived.
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent } from "../src/acp/agent.ts";
import type { BackendSession, SessionContext } from "../src/core/ports.ts";
import type { PlanReview, PromptInput } from "../src/core/types.ts";
import { FakeBackend, loadFixture, MemoryWire, type Fixture } from "./harness.ts";

type Obj = Record<string, any>;
const fixtures = ["junie-goal-setup-state-control", "junie-goal-setup-start"];
const descriptor = { version: 1, controlMethod: "_session/goal", actions: ["set", "clear"] };
const recorded = loadFixture(fixtures[0]);
const referenceRequest = (fixture: Fixture, method: string): Obj => fixture.reference.find((m) => m.method === method)!;
const referenceAnswer = (fixture: Fixture, request: Obj): Obj => fixture.client.find((m) => m.id === request.id && m.result)!.result as Obj;
const recordedStates = recorded.reference
	.filter((m: Obj) => m.method === "session/update" && Object.hasOwn(m.params.update._meta ?? {}, "goal"))
	.map((m: Obj) => m.params.update._meta);

interface TestGoalSnapshot {
	goalId: string;
	objective: string;
	status: "active" | "complete" | "paused" | "waiting" | "blocked";
	createdAtMs: number;
	updatedAtMs: number;
	elapsedActiveSeconds: number;
	llmTokensUsed: number;
	llmTokenBudget?: number;
	goalCostUsd: number;
	costLimitUsd?: number;
	policyState: "running";
	generation: number;
}

// Deliberately different native tokens and USD: directly forwarding the runtime's token fields is wrong.
function neutralSnapshot(index = 0): TestGoalSnapshot {
	const state = recordedStates[index].goal;
	return {
		goalId: "test-goal-1", objective: state.objective, status: state.status,
		createdAtMs: state.createdAt, updatedAtMs: state.updatedAt,
		elapsedActiveSeconds: state.timeUsedSeconds, llmTokensUsed: 12345,
		goalCostUsd: state.tokensUsed, costLimitUsd: state.tokenBudget,
		policyState: "running", generation: 1,
	};
}

/** Observable neutral fake: no ACP fields, JSON Schema, timers, provider calls or plugin internals. */
class TestGoalControl {
	readonly available = true;
	readonly listeners = new Set<(snapshot: TestGoalSnapshot | undefined) => void>();
	readonly edits: string[] = [];
	clears = 0;
	failure?: Error;
	private state?: TestGoalSnapshot;
	constructor(state?: TestGoalSnapshot) { this.state = state; }
	snapshot() { return this.state; }
	subscribe(listener: (snapshot: TestGoalSnapshot | undefined) => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
	publish(state: TestGoalSnapshot | undefined) {
		this.state = state;
		for (const listener of this.listeners) listener(state);
	}
	async editObjective(objective: string) {
		this.edits.push(objective);
		if (this.failure) throw this.failure;
		if (!this.state) throw new Error("No saved goal");
		this.publish({ ...this.state, objective, updatedAtMs: this.state.updatedAtMs + 1 });
	}
	async clear() {
		this.clears++;
		if (this.failure) throw this.failure;
		this.publish(undefined);
	}
}

type TestSetupResult = { action: "accept"; approval: "auto" | "brave"; costLimitUsd?: number; reviewPlan?: boolean } | { action: "decline" | "cancel" };
type TestSetupAsk = (request: { reviewPlanAvailable: boolean }, signal: AbortSignal) => Promise<TestSetupResult>;
type TestReviewAsk = (review: PlanReview & { goal: boolean }, signal: AbortSignal) => Promise<string>;

/**
 * Only asks the driver for presentation services and exposes a neutral control port. The production Pi goal
 * orchestration, availability preflight and real copied factory are P2/P3 work, not implemented in this test.
 * P2 may adapt these local port spellings when introducing core types; keep the wire assertions unchanged.
 */
class GoalWireBackend extends FakeBackend {
	readonly goal: TestGoalControl;
	readonly inputs: PromptInput[] = [];
	readonly setupResults: TestSetupResult[] = [];
	readonly decisions: string[] = [];
	executions = 0;
	planningAvailable = true;
	readonly enabled: boolean;
	constructor(state?: TestGoalSnapshot, enabled = true) {
		super();
		this.enabled = enabled;
		this.goal = new TestGoalControl(state);
	}
	goalAvailable() { return this.enabled; }
	override installedPlugins() { return this.enabled ? [{ name: "pi-junie-goal", version: "0.7.8" }] : []; }
	override async openSession(request: SessionContext): Promise<BackendSession> {
		const session = await super.openSession(request);
		if (!this.enabled) return session;
		const commands = session.commands.bind(session);
		session.commands = async () => [...await commands(), { name: "goal", kind: "builtin", description: "Set a goal to keep pursuing.", hint: "describe the goal, or use 'clear'" }];
		Object.assign(session, { goal: this.goal });
		const ordinaryPrompt = session.prompt.bind(session);
		session.prompt = async (input, sink, signal, ask, askUser, reviewPlan, setup?: TestSetupAsk) => {
			this.inputs.push(structuredClone(input));
			if (input.command?.name !== "goal") return ordinaryPrompt(input, sink, signal, ask, askUser, reviewPlan);
			if (!setup) return { stop: "error", error: "Goal setup service unavailable" };
			const settings = await setup({ reviewPlanAvailable: this.planningAvailable }, signal);
			this.setupResults.push(settings);
			if (settings.action !== "accept") return { stop: "end_turn" };
			if (settings.reviewPlan && reviewPlan) {
				const plan = referenceRequest(recorded, "session/request_permission").params.toolCall.rawInput.plan;
				sink({ kind: "plan", plan: { kind: "markdown", id: "junie-design", content: plan } });
				const decision = await (reviewPlan as TestReviewAsk)({ planId: "junie-design", markdown: plan, goal: true }, signal);
				this.decisions.push(decision);
				if (decision !== "start-goal") return { stop: "end_turn" };
			}
			this.executions++;
			return { stop: "end_turn" };
		};
		return session;
	}
}

const opened: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
	for (const client of opened.splice(0)) await client.close();
});

async function connect(options: { state?: TestGoalSnapshot; enabled?: boolean; fixture?: string; planningAvailable?: boolean } = {}) {
	const fixture = loadFixture(options.fixture ?? fixtures[0]);
	const backend = new GoalWireBackend(options.state, options.enabled);
	backend.planningAvailable = options.planningAvailable ?? true;
	const wire = new MemoryWire();
	wire.clientHandler = (method) => {
		const request = referenceRequest(fixture, method);
		return request ? referenceAnswer(fixture, request) : { outcome: { outcome: "cancelled" } };
	};
	new AcpAgent(wire.agentTransport, backend);
	let id = 100;
	const call = (method: string, params: Obj = {}) => wire.send({ jsonrpc: "2.0", id: ++id, method, params }) as Promise<Obj>;
	const initialized = await call("initialize", fixture.client.find((m) => m.method === "initialize")!.params as Obj);
	const created = await call("session/new", fixture.client.find((m) => m.method === "session/new")!.params as Obj);
	const sessionId: string = created.result.sessionId;
	const close = () => call("session/close", { sessionId });
	opened.push({ close });
	const prompt = () => call("session/prompt", { ...(fixture.client.find((m) => m.method === "session/prompt")!.params as Obj), sessionId });
	const control = (params: Obj) => call("_session/goal", { sessionId, ...params });
	const metas = () => wire.updates("session_info_update")
		.filter((p: Obj) => p.sessionId === sessionId && Object.hasOwn(p.update._meta ?? {}, "goal"))
		.map((p: Obj) => p.update._meta);
	return { fixture, backend, wire, call, initialized, sessionId, prompt, control, metas, close };
}

// P1's first ordinary assertion failed because initialize had no descriptor. See p1-first-wire-failures.log
// in the spec's ignored run folder. No production implementation is introduced in this phase.
describe("goal wire: recorded initialize/setup/plan/start", () => {
	it.fails("advertises the recorded v1 descriptor in both initialize metadata locations", async () => {
		const { initialized } = await connect();
		expect(initialized.result._meta.goal).toEqual(descriptor);
		expect(initialized.result._meta.jetbrains.air.goal).toEqual(descriptor);
		expect(initialized.result._meta.jetbrains.air.capabilities).not.toContain("goal");
	});

	it.fails.each(fixtures)("sends the typed setup from %s rather than generic question_N fields", async (fixture) => {
		const client = await connect({ fixture });
		await client.prompt();
		const setup = client.wire.notifications("elicitation/create")[0] as Obj | undefined;
		expect(setup?.params).toEqual({ ...referenceRequest(client.fixture, "elicitation/create").params, sessionId: client.sessionId });
	});

	it.fails("returns typed neutral settings and strips the invocation prefix exactly once", async () => {
		const { backend, prompt } = await connect();
		await prompt();
		expect(backend.setupResults).toEqual([{ action: "accept", approval: "brave", costLimitUsd: 5, reviewPlan: true }]);
		expect(backend.inputs[0].command).toEqual({ name: "goal", args: "Example goal" });
	});

	it.fails("omits interactivePlan and its requirement when plan review is unavailable (contract-derived variant)", async () => {
		const { backend, wire, prompt } = await connect({ planningAvailable: false });
		wire.clientHandler = () => ({ action: "accept", content: { braveMode: "auto" } });
		await prompt();
		const schema = (wire.notifications("elicitation/create")[0] as Obj | undefined)?.params.requestedSchema;
		const expected = structuredClone(referenceRequest(recorded, "elicitation/create").params.requestedSchema);
		delete expected.properties.interactivePlan;
		expected.required = ["braveMode"];
		expect(schema).toEqual(expected);
		expect(backend.setupResults).toEqual([{ action: "accept", approval: "auto" }]);
	});

	it.fails("publishes a plan and asks the four recorded goal-specific review choices before execution", async () => {
		const { backend, fixture, wire, sessionId, prompt } = await connect();
		const executionsAtReview: number[] = [];
		wire.clientHandler = (method) => {
			if (method === "session/request_permission") executionsAtReview.push(backend.executions);
			return referenceAnswer(fixture, referenceRequest(fixture, method));
		};
		await prompt();
		const expected = referenceRequest(fixture, "session/request_permission").params;
		const review = wire.notifications("session/request_permission")[0] as Obj | undefined;
		expect(review?.params.options).toEqual(expected.options);
		expect(review?.params).toMatchObject({ sessionId, toolCall: { rawInput: { plan: expected.toolCall.rawInput.plan } } });
		expect(wire.updates("plan_update").some((p: Obj) => p.update.plan.content === expected.toolCall.rawInput.plan)).toBe(true);
		expect(executionsAtReview).toEqual([0]);
		expect(backend.decisions).toEqual(["start-goal"]);
		expect(backend.executions).toBe(1);
	});
});

describe("goal wire: recorded set/state and independent retraction", () => {
	it.fails("publishes an initial snapshot with dual aliases, epoch-ms times and credits, not LLM tokens", async () => {
		const { metas } = await connect({ state: neutralSnapshot(1) });
		await expect.poll(() => metas().at(-1), { timeout: 200, interval: 5 }).toEqual(recordedStates[1]);
	});

	it.fails("acknowledges each recorded set by id and later publishes the edited objective without a prompt", async () => {
		const client = await connect({ state: neutralSnapshot(1) });
		const before = client.backend.goal.snapshot()!;
		for (const request of client.fixture.client.filter((m) => m.method === "_session/goal") as Obj[]) {
			const response = await client.wire.send({ ...request, params: { ...request.params, sessionId: client.sessionId } });
			expect(response).toEqual({ jsonrpc: "2.0", id: request.id, result: {} });
			await expect.poll(() => client.metas().at(-1)?.goal?.objective, { timeout: 200, interval: 5 }).toBe(request.params.objective);
		}
		const after = client.backend.goal.snapshot()!;
		expect(after).toEqual({ ...before, objective: "Example goal edit 1", updatedAtMs: before.updatedAtMs + 2 });
		expect(client.backend.inputs).toEqual([]);
		expect(client.backend.executions).toBe(0);
		for (const meta of client.metas()) expect(meta.jetbrains.air.goal).toEqual(meta.goal);
	});

	it.fails("publishes the recorded dual-key null shape on observer retraction, without claiming its cause was clear", async () => {
		const { backend, metas } = await connect({ state: neutralSnapshot() });
		await expect.poll(() => metas().at(-1), { timeout: 200, interval: 5 }).toEqual(recordedStates[0]);
		backend.goal.publish(undefined); // A neutral observed transition; NOT a fabricated Junie clear request.
		await expect.poll(() => metas().at(-1), { timeout: 200, interval: 5 }).toEqual(recordedStates.at(-1));
	});
});

// No recorded clear, failed control or absent/unloaded goal oracle exists. These assertions are derived from
// docs/acp-air-communication.md, "Goal setup, state, and control", plus the approved bridge spec's refinements.
// They are deliberately NOT appended to either recorded Junie fixture.
describe("goal wire: contract-derived clear/idempotence/invalid parameters", () => {
	it.fails("clear acknowledges with {} and retracts both metadata aliases", async () => {
		const { backend, control, metas } = await connect({ state: neutralSnapshot() });
		expect((await control({ action: "clear" })).result).toEqual({});
		await expect.poll(() => metas().at(-1), { timeout: 200, interval: 5 }).toEqual(recordedStates.at(-1));
		expect(backend.goal.clears).toBe(1);
		expect(backend.goal.snapshot()).toBeUndefined();
		expect(backend.inputs).toEqual([]);
	});

	it.fails("repeated clear succeeds even when the supported loaded session has no goal", async () => {
		const { backend, control } = await connect();
		for (let n = 0; n < 2; n++) expect((await control({ action: "clear" })).result).toEqual({});
		expect(backend.goal.clears).toBe(2);
		expect(backend.inputs).toEqual([]);
	});

	it.fails.each(["paused", "waiting", "blocked"] as const)("clear remains reachable for a hidden %s record", async (status) => {
		const { backend, control } = await connect({ state: { ...neutralSnapshot(), status } });
		expect((await control({ action: "clear" })).result).toEqual({});
		expect(backend.goal.snapshot()).toBeUndefined();
	});

	it.fails.each(["set", "clear"])("validates loaded session first for %s", async (action) => {
		const { control } = await connect();
		const response = await control({ sessionId: "not-loaded", action, objective: "" });
		expect(response.error).toMatchObject({ code: -32002, data: { type: "session_not_loaded" } });
	});

	it.fails("controls reject a previously closed session", async () => {
		const { control, close } = await connect({ state: neutralSnapshot() });
		await close();
		expect((await control({ action: "clear" })).error).toMatchObject({ code: -32002, data: { type: "session_not_loaded" } });
	});

	it.fails.each([undefined, "pause", "resume", 1])("rejects unsupported action %s", async (action) => {
		const { backend, control } = await connect({ state: neutralSnapshot() });
		expect((await control({ action })).error?.code).toBe(-32602);
		expect(backend.goal.edits).toEqual([]);
		expect(backend.goal.clears).toBe(0);
	});

	it.fails.each([
		["missing", undefined], ["non-string", 42], ["empty", ""], ["blank", " \n "], ["too long", "x".repeat(8001)],
	])("rejects a %s set objective", async (_label, objective) => {
		const { backend, control } = await connect({ state: neutralSnapshot() });
		expect((await control({ action: "set", objective })).error?.code).toBe(-32602);
		expect(backend.goal.edits).toEqual([]);
	});

	it.fails.each([undefined, "complete", "paused", "waiting", "blocked"] as const)("rejects set for an uneditable %s record", async (status) => {
		const { backend, control } = await connect({ state: status ? { ...neutralSnapshot(), status } : undefined });
		expect((await control({ action: "set", objective: "New objective" })).error?.code).toBe(-32602);
		expect(backend.goal.edits).toEqual([]);
	});

	it.fails.each(["set", "clear"])("never acknowledges false success when the %s API fails", async (action) => {
		const { backend, control } = await connect({ state: neutralSnapshot() });
		backend.goal.failure = new Error("Goal controller unavailable");
		const response = await control({ action, objective: "New objective" });
		expect(action === "set" ? backend.goal.edits : backend.goal.clears).toEqual(action === "set" ? ["New objective"] : 1);
		expect(response).toHaveProperty("error");
		expect(response).not.toHaveProperty("result");
		expect(backend.goal.snapshot()?.objective).toBe("Example goal");
	});

	it("disabled integration has no descriptor, goal command or installed extension route", async () => {
		const { initialized, wire, control } = await connect({ enabled: false });
		expect(initialized.result._meta.goal).toBeUndefined();
		expect(initialized.result._meta.jetbrains.air.goal).toBeUndefined();
		expect((await control({ action: "clear" })).error.code).toBe(-32601);
		await expect.poll(() => wire.updates("available_commands_update").length, { timeout: 200, interval: 5 }).toBeGreaterThan(0);
		expect(wire.updates("available_commands_update").flatMap((p: Obj) => p.update.availableCommands).some((c: Obj) => c.name === "goal")).toBe(false);
	});
});
