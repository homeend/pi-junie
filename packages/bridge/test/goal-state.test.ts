// P3/P4: real maintained runtime, real Pi session, offline provider and bridge-owned USD accounting.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackendSession } from "../src/core/ports.ts";
import type { GoalSetupResult } from "../src/core/goal.ts";
import type { TurnEvent } from "../src/core/types.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { AcpAgent } from "../src/acp/agent.ts";
import { MemoryWire } from "./harness.ts";
import { startFakeProxy, type FakeProxyOptions } from "./fake-proxy.ts";

const supported = Number(process.versions.node.split(".")[0]) >= 24;
const cleanup: (() => unknown | Promise<unknown>)[] = [];
function temp() {
 const path = mkdtempSync(join(tmpdir(), "pi-goal-state-"));
 cleanup.push(() => rmSync(path, { recursive: true, force: true }));
 return path;
}
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
function planPlugin(): string {
 const dir = temp();
 const pkg = join(dir, "npm", "node_modules", "@narumitw/pi-plan-mode");
 mkdirSync(pkg, { recursive: true });
 writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@narumitw/pi-plan-mode", version: "0.60.2", pi: { extensions: ["./index.ts"] } }));
 writeFileSync(join(pkg, "index.ts"), `export default pi => {
  let enabled = false;
  const save = extra => pi.appendEntry("plan-mode-state", { enabled, ...extra });
  pi.registerCommand("plan", { description: "Plan", handler: async args => { enabled = args === "start"; save({}); if (args === "implement") throw new Error("Goal must not dispatch /plan implement"); } });
  pi.on("before_agent_start", e => ({ systemPrompt: e.systemPrompt + (enabled ? "\\nTEST READ ONLY PLAN" : "") }));
  pi.registerTool({ name: "plan_mode_question", description: "Question", label: "Question", parameters: { type: "object", properties: {} }, execute: async () => ({content: []}) });
  pi.registerTool({ name: "plan_mode_complete", description: "Plan", label: "Plan", parameters: { type: "object", properties: { plan: { type: "string" } }, required: ["plan"] }, execute: async (_id, p) => { save({ awaitingAction: true, latestPlan: p.plan }); return { content: [{type: "text", text: "Plan saved"}], details: {}, terminate: true }; } });
 };`);
 return dir;
}
async function connect(reply?: FakeProxyOptions["reply"], planning = false) {
 const proxy = await startFakeProxy({
  listing: (path) => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
  reply: req => {
   const last = req.body.messages.findLast((m: {role: string}) => m.role !== "system");
   if (Array.isArray(last?.content) && last.content.some((p: { type: string }) => p.type === "tool_result")) return "Acknowledged.";
   return reply?.(req) ?? { tool: "update_goal", input: { status: "complete" } };
  },
 });
 cleanup.push(() => proxy.close());
 const stateDir = temp(); const cwd = temp();
 const backend = await PiBackend.create({ stateDir, ...(planning ? { piAgentDir: planPlugin() } : {}), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
 backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
 await backend.modelsSettled(5000);
 const session = await backend.openSession({ cwd, questionForms: true });
 cleanup.push(() => session.close());
 const events: TurnEvent[] = [];
 const start = (objective: string, settings: GoalSetupResult = { action: "accept", approval: "auto" }, target: BackendSession = session) =>
  target.prompt({ text: `/goal ${objective}`, images: [], command: { name: "goal", args: objective } }, e => events.push(e), new AbortController().signal, async () => "reject", undefined, undefined, async () => settings);
 return { backend, session, proxy, start, events, cwd };
}

describe.skipIf(!supported)(`goal setup and lifecycle${supported ? "" : " (SKIPPED: requires Node >=24)"}`, () => {
 it("runs recorded-shape setup through ACP and the real copied runtime with production availability", async () => {
  const { backend, proxy, cwd } = await connect();
  expect(backend.goalAvailable()).toBe(true);
  const wire = new MemoryWire();
  wire.clientHandler = () => ({ action: "accept", content: { braveMode: "auto" } });
  new AcpAgent(wire.agentTransport, backend);
  let id = 0;
  const call = (method: string, params: Record<string, unknown> = {}) => wire.send({ jsonrpc: "2.0", id: ++id, method, params }) as Promise<Record<string, any>>;
  await call("initialize", { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } });
  const created = await call("session/new", { cwd });
  const sessionId = created.result.sessionId;
  cleanup.push(() => call("session/close", { sessionId }));
  const result = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "/goal End to end objective" }] });
  expect(result.result.stopReason).toBe("end_turn");
  const states = wire.updates("session_info_update").map(p => (p.update as Record<string, any>)._meta?.goal).filter(Boolean);
  expect(states.some(s => s.status === "active")).toBe(true);
  expect(states.at(-1)).toMatchObject({ objective: "End to end objective", status: "complete" });
  expect((await call("_session/goal", { sessionId, action: "clear" })).result).toEqual({});
  expect((wire.updates("session_info_update").at(-1)!.update as Record<string, any>)._meta.goal).toBeNull();
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(2);
 });
 it.each([
  { decision: "start-goal" as const, handoff: "/plan exit" },
  { decision: "back-to-goal-setup" as const, handoff: "/plan exit" },
  { decision: "start-goal" as const, handoff: "/plan start" },
 ].flatMap(entry => (["clear", "cancel", "close"] as const).map(action => ({ ...entry, action }))))("invalidates an asynchronous $handoff ($decision) on $action", async ({ decision, handoff, action }) => {
  const { session, proxy } = await connect(req => JSON.stringify(req.body.system).includes("TEST READ ONLY PLAN") ? { tool: "plan_mode_complete", input: { plan: "# Safe plan" } } : { tool: "update_goal", input: { status: "complete" } }, true);
  const pi = (session as any).pi;
  const original = pi.prompt.bind(pi);
  let entered = false; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const prompt = vi.spyOn(pi, "prompt").mockImplementation(async (...args: any[]) => {
   if (args[0] === handoff) { entered = true; await gate; }
   return original(...args);
  });
  const controller = new AbortController();
  const events: TurnEvent[] = []; let setups = 0;
  const running = session.prompt({ text: "/goal Planned", command: { name: "goal", args: "Planned" }, images: [] }, e => events.push(e), controller.signal, async () => "reject", undefined, async () => decision, async () => { setups++; return { action: "accept", approval: "brave", reviewPlan: true, costLimitUsd: 1 }; });
  let before = 0;
  try {
   await expect.poll(() => entered).toBe(true);
   before = proxy.requests.filter(r => r.method === "POST").length;
   if (action === "clear") await session.goal!.clear();
   else if (action === "cancel") controller.abort();
   else await session.close();
   expect(session.goal!.snapshot()).toBeUndefined();
  } finally { release(); await running; prompt.mockRestore(); }
  expect(session.goal!.snapshot()).toBeUndefined();
  expect((session as any).goalState.braveOverride).toBe(false);
  expect(setups).toBe(1);
  expect(events.some(e => e.kind === "text" && e.delta.includes("Goal started"))).toBe(false);
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(before);
 });
 it.each([
  { status: 402, type: "billing_error", message: "Monthly usage limit reached", limited: true },
  { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.", limited: true },
  { status: 429, type: "rate_limit_error", message: "Quota exceeded for metric 'Generate Content requests per minute' and limit 'GenerateRequestsPerMinutePerProjectPerModel'. Please retry in 20 seconds.", limited: false },
  { status: 400, type: "invalid_request_error", message: "Invalid parameter", limited: false },
 ])("distinguishes provider depletion from transient/request failures ($status: $message)", async ({ status, type, message, limited }) => {
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => "Never reached",
   failure: { status, error: { type, message } },
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp();
  const wire = new MemoryWire(); wire.clientHandler = () => ({ action: "accept", content: { braveMode: "on" } });
  new AcpAgent(wire.agentTransport, backend);
  let id = 0;
  const call = (method: string, params: Record<string, unknown> = {}) => wire.send({ jsonrpc: "2.0", id: ++id, method, params }) as Promise<Record<string, any>>;
  await call("initialize", { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } });
  const sessionId = (await call("session/new", { cwd })).result.sessionId;
  cleanup.push(() => call("session/close", { sessionId }));
  await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "/goal Provider limit" }] });
  const states = wire.updates("session_info_update").filter(p => "goal" in ((p.update as any)._meta ?? {})).map(p => (p.update as any)._meta);
  expect(states.at(-1).jetbrains.air.goal).toEqual(states.at(-1).goal);
  if (limited) {
   expect(states.at(-1).goal).toMatchObject({ status: "limited", objective: "Provider limit" });
   expect(states.at(-1).goal.tokenBudget).toBeUndefined(); // Provider limit is not a USD budget.
  } else expect(states.at(-1).goal).toBeNull();
  await call("session/close", { sessionId });
  const loaded = (await backend.resumeSession({ sessionId, cwd, questionForms: true }))!.session; cleanup.push(() => loaded.close());
  expect(loaded.goal!.snapshot()!.policyState).toBe(limited ? "limited" : "paused");
  if (limited) expect(loaded.goal!.snapshot()).toMatchObject({ limitKind: "provider", reason: expect.stringContaining("provider") });
  else expect(loaded.goal!.snapshot()!.limitKind).toBeUndefined();
  expect((loaded as any).goalState.braveOverride).toBe(false);
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(1);
 });
 it.each([{ action: "decline" }, { action: "cancel" }] as const)("%j starts no model work or goal", async (settings) => {
  const { session, start, proxy } = await connect();
  expect(session.goal?.available).toBe(true);
  expect((await start("Small objective", settings)).stop).toBe("end_turn");
  expect(session.goal?.snapshot()).toBeUndefined();
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(0);
 });
 it("activates once without a token/USD conversion, projects completion and never offers edit_goal", async () => {
  const { session, start, proxy } = await connect();
  const seen: string[] = [];
  session.goal!.subscribe(s => seen.push(s?.status ?? "absent"));
  expect((await start("Small objective")).stop).toBe("end_turn");
  expect(seen).toContain("active");
  expect(session.goal!.snapshot()).toMatchObject({ objective: "Small objective", status: "complete", policyState: "complete", goalCostUsd: expect.any(Number) });
  expect(session.goal!.snapshot()!.goalCostUsd).toBeGreaterThan(0);
  const finalCost = session.goal!.snapshot()!.goalCostUsd;
  await session.prompt({ text: "Ordinary chat after completion", images: [] }, () => {}, new AbortController().signal, async () => "reject");
  expect(session.goal!.snapshot()!.goalCostUsd).toBe(finalCost);
  expect(session.goal!.snapshot()!.llmTokenBudget).toBeUndefined();
  const requests = proxy.requests.filter(r => r.method === "POST");
  expect(requests.length).toBeGreaterThan(0);
  expect(requests[0].body.tools.some((t: {name: string}) => t.name === "edit_goal")).toBe(false);
  expect(JSON.stringify(requests[0].body)).toContain("Small objective");
 });
 it.each(["waiting", "blocked"])("keeps hidden %s clear reachable and permits a fresh setup", async status => {
  const { session, start } = await connect(() => ({ tool: "update_goal", input: { status, reason: "Requires external input" } }));
  await start("First objective");
  const first = session.goal!.snapshot()!;
  expect(first.status).toBe(status);
  await start("Not a replacement");
  expect(session.goal!.snapshot()!.goalId).toBe(first.goalId);
  await session.goal!.clear(); await session.goal!.clear();
  expect(session.goal!.snapshot()).toBeUndefined();
  await start("Fresh objective");
  expect(session.goal!.snapshot()!.goalId).not.toBe(first.goalId);
  expect(session.goal!.snapshot()!.generation).toBeGreaterThan(first.generation);
 });
 it("restores unfinished goals paused before recovery, without any paid auto-resume", async () => {
  const { session, start, backend, cwd, proxy } = await connect(() => ({ tool: "update_goal", input: { status: "waiting", reason: "External work" } }));
  await start("Waiting objective");
  const before = proxy.requests.filter(r => r.method === "POST").length;
  await session.close();
  const resumed = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session;
  cleanup.push(() => resumed.close());
  expect(resumed.goal!.snapshot()).toMatchObject({ status: "paused", policyState: "paused" });
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(before);
  await resumed.goal!.clear();
  expect(resumed.goal!.snapshot()).toBeUndefined();
 });
 it.each(["waiting", "blocked"])("forks retained %s state with execution denied and reachable recovery", async status => {
  const { session, start, backend, cwd, proxy } = await connect(() => ({ tool: "update_goal", input: { status, reason: "External dependency" } }));
  await start("Original fork objective");
  const before = proxy.requests.filter(r => r.method === "POST").length;
  const fork = (await backend.forkSession({ sessionId: session.id, cwd, questionForms: true }))!;
  cleanup.push(() => fork.close());
  expect(fork.goal!.snapshot()).toMatchObject({ objective: "Original fork objective", policyState: "paused", reason: expect.stringContaining("/goal clear") });
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(before);
  await fork.goal!.clear();
  await start("Fresh fork objective", { action: "accept", approval: "auto" }, fork);
  expect(fork.goal!.snapshot()!.objective).toBe("Fresh fork objective");
  expect(session.goal!.snapshot()!.objective).toBe("Original fork objective");
 });
 it.each(["stop", "revise", "back-to-goal-setup", "start-goal"] as const)("planning %s never starts execution before explicit approval", async decision => {
  const { session, proxy } = await connect(req => JSON.stringify(req.body.system).includes("TEST READ ONLY PLAN") ? { tool: "plan_mode_complete", input: { plan: "# Reviewed goal plan" } } : { tool: "update_goal", input: { status: "complete" } }, true);
  let setups = 0, reviews = 0;
  await session.prompt({ text: "/goal Planned objective", command: { name: "goal", args: "Planned objective" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, async review => {
   reviews++;
   expect(review.goal).toBe(true);
   expect(session.goal!.snapshot()).toBeUndefined();
   expect(proxy.requests.filter(r => r.method === "POST").every(r => JSON.stringify(r.body.system).includes("TEST READ ONLY PLAN"))).toBe(true);
   return decision;
  }, async () => { setups++; return setups === 1 ? { action: "accept", approval: "brave", reviewPlan: true } : { action: "decline" }; });
  expect(reviews).toBe(1);
  expect(setups).toBe(decision === "back-to-goal-setup" ? 2 : 1);
  if (decision === "start-goal") {
   expect(session.goal!.snapshot()!.status).toBe("complete");
   // Two execution responses only; earlier planning is in session usage, not the goal baseline.
   expect(session.goal!.snapshot()!.goalCostUsd).toBeCloseTo(.000188, 10);
  } else expect(session.goal!.snapshot()).toBeUndefined();
  expect(session.planMode()).toBe(decision === "revise");
 });
 it("refreshes the latest edit in the already-owned continuation, without an extra provider request", async () => {
  let calls = 0;
  const { session, start, proxy } = await connect(() => ++calls === 1 ? "More work remains." : { tool: "update_goal", input: { status: "complete" } });
  let edited = false;
  let edit: Promise<void> | undefined;
  let original: ReturnType<NonNullable<BackendSession["goal"]>["snapshot"]>;
  session.goal!.subscribe(s => {
   if (s?.status === "active" && s.llmTokensUsed > 0 && !edited) {
    edited = true; original = s; edit = session.goal!.editObjective("Latest user objective");
   }
  });
  await start("Original objective");
  await edit;
  expect(edited).toBe(true);
  expect(session.goal!.snapshot()).toMatchObject({ goalId: original!.goalId, objective: "Latest user objective", createdAtMs: original!.createdAtMs, status: "complete" });
  const requests = proxy.requests.filter(r => r.method === "POST");
  expect(requests).toHaveLength(3); // initial, owned continuation/tool call, tool-result answer; edit adds none
  expect(JSON.stringify(requests[1].body.messages)).toContain("Latest user objective");
 });
 it("ticks only changed elapsed seconds without persisting samples; busy clear does not abort current tools", async () => {
  const { session, backend, cwd, proxy, events } = await connect(() => ({ tool: "bash", input: { command: "printf survived-clear" } }));
  await session.selectApprovalMode("safe");
  const abort = new AbortController();
  let release!: () => void;
  let asked = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const seen: number[] = [];
  session.goal!.subscribe(s => { if (s?.status === "active") seen.push(s.elapsedActiveSeconds); });
  const running = session.prompt({ text: "/goal Tool objective", command: { name: "goal", args: "Tool objective" }, images: [] }, e => events.push(e), abort.signal, async () => { asked = true; await gate; return "allow_once"; }, undefined, undefined, async () => ({ action: "accept", approval: "auto" }));
  try {
   await expect.poll(() => asked).toBe(true);
   const path = backend.store.transcriptPath(session.id, cwd)!;
   const entries = readFileSync(path, "utf8");
   const elapsed = session.goal!.snapshot()!.elapsedActiveSeconds;
   await expect.poll(() => Math.max(...seen), { timeout: 3000, interval: 20 }).toBeGreaterThan(elapsed);
   // The plugin itself may flush accounting at native events, but the host's timer is read-only.
   expect(readFileSync(path, "utf8")).toBe(entries);
   await session.goal!.editObjective("Edited during the existing tool");
   expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(1);
   await session.goal!.clear();
   expect(abort.signal.aborted).toBe(false);
   expect(session.goal!.snapshot()).toBeUndefined();
  } finally { release(); await running; }
  expect(events.some(e => e.kind === "tool" && e.update.status === "completed" && e.update.output?.includes("survived-clear"))).toBe(true);
  expect(session.goal!.snapshot()).toBeUndefined();
  expect(seen.length).toBeGreaterThan(1);
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(2);
 });
 it("blocks model create_goal replacement even with replace_existing, without a filesystem approval", async () => {
  const { session, events } = await connect(() => ({ tool: "create_goal", input: { objective: "Model replacement", replace_existing: true } }));
  const abort = new AbortController();
  let permissions = 0;
  await session.prompt({ text: "/goal User objective", command: { name: "goal", args: "User objective" }, images: [] }, e => {
   events.push(e);
   if (e.kind === "tool" && e.update.status === "failed") abort.abort();
  }, abort.signal, async () => { permissions++; return "allow_once"; }, undefined, undefined, async () => ({ action: "accept", approval: "brave" }));
  expect(session.goal!.snapshot()!.objective).toBe("User objective");
  expect(permissions).toBe(0);
  expect(events.some(e => e.kind === "tool" && e.update.status === "failed" && e.update.output?.includes("panel pencil/control"))).toBe(true);
 });
 it("scopes Brave without persisting or overwriting a later owner policy choice", async () => {
  const { session, proxy } = await connect(() => ({ tool: "bash", input: { command: "printf scoped-brave" } }));
  await session.selectApprovalMode("safe");
  let permissions = 0;
  const controller = new AbortController();
  const result = await session.prompt({ text: "/goal Scoped objective", command: { name: "goal", args: "Scoped objective" }, images: [] }, e => {
   if (e.kind === "tool" && e.update.status === "completed") { void session.selectApprovalMode("auto"); controller.abort(); }
  }, controller.signal, async () => { permissions++; return "reject"; }, undefined, undefined, async () => ({ action: "accept", approval: "brave" }));
  expect(result.stop).toBe("cancelled");
  expect(permissions).toBe(0);
  expect(session.approvalMode()).toBe("auto");
  expect(session.goal!.snapshot()!.policyState).toBe("paused");
  expect(proxy.requests.filter(r => r.method === "POST").length).toBeGreaterThan(0);
 });
 it("rejects blank and oversized objectives before setup or any request", async () => {
  const { session, start, proxy } = await connect();
  for (const text of ["", "  ", "x".repeat(8001)]) expect((await start(text)).stop).toBe("error");
  expect(session.goal!.snapshot()).toBeUndefined();
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(0);
 });
});
