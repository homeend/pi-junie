// P5 contract-derived presentation cases complement the recorded setup/state wire replay in goal.test.ts.
// Real-copy cases use only the offline proxy. Native CLI renderers are never changed by this projection.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent } from "../src/acp/agent.ts";
import type { GoalSnapshot } from "../src/core/goal.ts";
import { silentLogger } from "../src/core/log.ts";
import type { ToolUpdate, TurnEvent } from "../src/core/types.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { TranscriptStream } from "../src/pi/transcript.ts";
import { SubagentRelay } from "../src/pi/subagents.ts";
import { startFakeProxy } from "./fake-proxy.ts";
import { MemoryWire } from "./harness.ts";

type Obj = Record<string, any>;
const supported = Number(process.versions.node.split(".")[0]) >= 24;
const copy = fileURLToPath(new URL("../../goal", import.meta.url));
const cleanup: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
function temp() {
	const path = mkdtempSync(join(tmpdir(), "pi-goal-projection-"));
	cleanup.push(() => rmSync(path, { recursive: true, force: true }));
	return path;
}
function snapshot(status: GoalSnapshot["status"] = "active"): GoalSnapshot {
	return {
		goalId: "root-goal", objective: "Root objective", status,
		createdAtMs: 1000, updatedAtMs: 2000, elapsedActiveSeconds: 1,
		llmTokensUsed: 500, goalCostUsd: .4, generation: 1, revision: 1,
		policyState: status === "complete" ? "complete" : status === "budgetLimited" ? "limited" : status === "active" ? "running" : "paused",
	};
}
function result(state = snapshot(), extra: Obj = {}) {
	return {
		content: [{ type: "text", text: `Native goal text: ${state.status}` }],
		details: { error: null, goal: { goalId: state.goalId, objective: state.objective, status: state.status }, ...extra },
	};
}
function toolEvents(stream: Pick<TranscriptStream, "handle">, name: string, value: unknown, isError = false, finish = true) {
	stream.handle({ type: "tool_execution_start", toolCallId: "tool-1", toolName: name, args: {} } as AgentSessionEvent);
	if (finish) stream.handle({ type: "tool_execution_end", toolCallId: "tool-1", toolName: name, result: value, isError } as AgentSessionEvent);
}
const rows = (events: TurnEvent[]): ToolUpdate[] => events.flatMap(e => e.kind === "tool" ? [e.update] : []);

describe("goal live projection safety", () => {
	it.each(["get_goal", "create_goal", "update_goal"])("holds %s until success is known, then uses the functioning panel", name => {
		const events: TurnEvent[] = [];
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => snapshot() });
		toolEvents(stream, name, result(), false, false);
		expect(rows(events)).toEqual([]);
		stream.handle({ type: "tool_execution_end", toolCallId: "tool-1", toolName: name, result: result(), isError: false } as AgentSessionEvent);
		stream.flush();
		expect(rows(events)).toEqual([]);
	});
	it.each(["paused", "waiting", "blocked"] as const)("keeps successful native %s output even if an older parent panel is still present", status => {
		const events: TurnEvent[] = [];
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => snapshot() });
		toolEvents(stream, "update_goal", result(snapshot(status)));
		expect(rows(events).at(-1)).toMatchObject({ name: "update_goal", status: "completed", output: `Native goal text: ${status}` });
	});
	it.each([
		["failed tool", true, result(), snapshot()],
		["result diagnostic", false, result(snapshot(), { error: "Cannot update goal" }), snapshot()],
		["native token-limit diagnostic", false, result(snapshot("budgetLimited")), snapshot("budgetLimited")],
		["missing structured result", false, { content: [{ type: "text", text: "Goal diagnostic" }] }, snapshot()],
		["different goal identity", false, result({ ...snapshot(), goalId: "child-goal" }), snapshot()],
		["old objective", false, result({ ...snapshot(), objective: "Old objective" }), snapshot()],
		["retracted panel", false, result(), undefined],
		["hidden panel", false, result(), snapshot("waiting")],
		["failed policy", false, result(), { ...snapshot(), policyState: "disabled" }],
	] as const)("never suppresses %s", (_name, isError, value, panel) => {
		const events: TurnEvent[] = [];
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => panel });
		toolEvents(stream, "get_goal", value, isError);
		expect(rows(events).at(-1)).toMatchObject({ name: "get_goal", status: isError ? "failed" : "completed" });
		expect(rows(events).at(-1)!.output).toBeTruthy();
	});
	it("rechecks the panel at completion so clear during a tool cannot silently drop its result", () => {
		const events: TurnEvent[] = [];
		let panel: GoalSnapshot | undefined = snapshot();
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => panel });
		toolEvents(stream, "get_goal", undefined, false, false);
		expect(rows(events)).toEqual([]);
		panel = undefined;
		stream.handle({ type: "tool_execution_end", toolCallId: "tool-1", toolName: "get_goal", result: result(), isError: false } as AgentSessionEvent);
		stream.flush();
		expect(rows(events)).toEqual([expect.objectContaining({ title: "get_goal", input: {}, status: "completed", output: "Native goal text: active" })]);
	});
	it("flushes interrupted goal calls and retains other tools unchanged", () => {
		const events: TurnEvent[] = [];
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => snapshot() });
		toolEvents(stream, "get_goal", undefined, false, false);
		stream.flush();
		expect(rows(events).at(-1)).toMatchObject({ name: "get_goal", status: "in_progress", input: {} });
		events.length = 0;
		toolEvents(stream, "mcp__other__get_goal", result());
		expect(rows(events).map(r => r.status)).toEqual(["in_progress", "completed"]);
	});
	it("adopted child rows remain visible even with the parent's identical functioning goal panel", () => {
		const events: TurnEvent[] = [];
		const parent = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false, goalPanel: () => snapshot() });
		toolEvents(parent, "get_goal", result());
		expect(rows(events)).toEqual([]);
		let emit!: (event: AgentSessionEvent) => void;
		const child = {
			sessionId: "child", sessionManager: { getCwd: () => "." }, agent: {},
			subscribe(listener: typeof emit) { emit = listener; return () => {}; },
		} as unknown as AgentSession;
		const relay = new SubagentRelay({ parentId: "parent", cwd: ".", sink: e => events.push(e), gate: async () => undefined, needsApproval: () => false, log: silentLogger });
		relay.agentCallStarted("launch", { prompt: "Child task" });
		relay.adopt(child);
		emit({ type: "message_start", message: { role: "user", content: "Child task" } } as AgentSessionEvent);
		toolEvents({ handle: event => emit(event) }, "get_goal", result());
		relay.close(false);
		const childRows = events.flatMap(e => e.kind === "subagent_update" ? rows([e.event]) : []);
		expect(childRows.map(r => r.status)).toEqual(["in_progress", "completed"]);
		expect(childRows.at(-1)!.output).toBe("Native goal text: active");
	});
	it("does not give child/non-panel streams the parent's projection", () => {
		const events: TurnEvent[] = [];
		const stream = new TranscriptStream(e => events.push(e), { cwd: ".", needsApproval: () => false });
		toolEvents(stream, "get_goal", result());
		expect(rows(events).map(r => r.status)).toEqual(["in_progress", "completed"]);
		expect(rows(events).at(-1)!.output).toBe("Native goal text: active");
	});
});

async function chat(script: (string | { tool: string; input: unknown })[]) {
	const proxy = await startFakeProxy({
		listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
		reply: () => script.shift() ?? "Acknowledged.",
	});
	cleanup.push(() => proxy.close());
	const stateDir = temp(), cwd = temp();
	const connect = async (goalPackageDirectory: string | undefined = copy, form = true) => {
		const backend = await PiBackend.create({ stateDir, goalPackageDirectory });
		const wire = new MemoryWire();
		wire.clientHandler = () => ({ action: "accept", content: { braveMode: "auto" } });
		new AcpAgent(wire.agentTransport, backend);
		let id = 0;
		const call = (method: string, params: Obj = {}) => wire.send({ jsonrpc: "2.0", id: ++id, method, params }, 15000) as Promise<Obj>;
		const initialized = await call("initialize", { protocolVersion: 1, clientCapabilities: form ? { elicitation: { form: {} } } : {} });
		await call("providers/set", { providerId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
		const updates = () => wire.sent.filter(m => m.method === "session/update").map(m => (m.params as Obj).update);
		return { call, updates, initialized };
	};
	const live = await connect();
	const { result: created } = await live.call("session/new", { cwd });
	const sessionId = created.sessionId;
	cleanup.push(() => live.call("session/close", { sessionId }));
	const prompt = await live.call("session/prompt", { sessionId, prompt: [{ type: "text", text: "/goal Root objective" }] });
	expect(prompt.result?.stopReason).toBe("end_turn");
	const load = async (directory = copy, form = true) => {
		await live.call("session/close", { sessionId });
		const reopened = await connect(directory, form);
		await reopened.call("session/load", { sessionId, cwd });
		cleanup.push(() => reopened.call("session/close", { sessionId }));
		return reopened;
	};
	return { ...live, load, sessionId };
}
const toolRows = (updates: Obj[]) => updates.filter(u => u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update");
const goalState = (updates: Obj[]) => updates.filter(u => Object.hasOwn(u._meta ?? {}, "goal")).at(-1)?._meta.goal;

describe.skipIf(!supported)(`goal live/history wire projection${supported ? "" : " (SKIPPED: requires Node >=24)"}`, () => {
	it("uses the complete panel instead of successful native rows live and on load, but preserves errors and other tools", async () => {
		const client = await chat([
			{ tool: "get_goal", input: {} },
			{ tool: "create_goal", input: { objective: "Model replacement", replace_existing: true } },
			{ tool: "ls", input: { path: "." } },
			{ tool: "update_goal", input: { status: "complete" } }, "Finished.",
		]);
		const live = client.updates();
		expect(goalState(live)).toMatchObject({ objective: "Root objective", status: "complete" });
		expect(toolRows(live).filter(u => ["get_goal", "update_goal"].includes(u.title))).toEqual([]);
		expect(toolRows(live)).toContainEqual(expect.objectContaining({ title: "create_goal", status: "failed" }));
		expect(toolRows(live).some(u => u.title === "List .")).toBe(true);
		const reopened = await client.load();
		await expect.poll(() => goalState(reopened.updates())).toMatchObject({ status: "complete" });
		expect(toolRows(reopened.updates()).map(u => u.title)).toEqual(["create_goal", "List ."]);
	});
	it.each(["waiting", "blocked"])("shows %s and its reason rather than falsely labeling it active, live and on load", async status => {
		const client = await chat([{ tool: "update_goal", input: { status, reason: "Requires external input" } }, "Waiting for input."]);
		expect(goalState(client.updates())).toBeNull();
		expect(JSON.stringify(toolRows(client.updates()))).toContain("Requires external input");
		const reopened = await client.load();
		expect(JSON.stringify(toolRows(reopened.updates()))).toContain("Requires external input");
		await expect.poll(() => reopened.updates().filter(u => u.sessionUpdate === "agent_message_chunk").map(u => u.content.text).join("")).toContain("/goal clear");
	});
	it("clear retracts the panel and loaded history falls back to native rows rather than erasing the transcript", async () => {
		const client = await chat([{ tool: "get_goal", input: {} }, { tool: "update_goal", input: { status: "complete" } }, "Done."]);
		expect(toolRows(client.updates())).toEqual([]);
		expect((await client.call("_session/goal", { sessionId: client.sessionId, action: "clear" })).result).toEqual({});
		const reopened = await client.load();
		expect(toolRows(reopened.updates()).map(u => u.title)).toEqual(["get_goal", "update_goal"]);
	});
	it.each(["non-panel client", "missing runtime"])("restores native rows on load for %s", async mode => {
		const client = await chat([{ tool: "get_goal", input: {} }, { tool: "update_goal", input: { status: "complete" } }, "Done."]);
		const reopened = await client.load(mode === "missing runtime" ? join(temp(), "missing") : copy, mode !== "non-panel client");
		expect(reopened.initialized.result._meta.goal).toBeUndefined();
		expect(toolRows(reopened.updates()).map(u => u.title)).toEqual(["get_goal", "update_goal"]);
	});
});
