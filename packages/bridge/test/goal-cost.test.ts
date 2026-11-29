// P4: bridge USD accounting, deliberately independent of AIR's rounded credit display and native tokens.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GOAL_POLICY_ENTRY, GoalCostLedger, goalModelPriced } from "../src/pi/goal-cost.ts";
import { GoalCostPolicy } from "../src/pi/goal-cost-policy.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { startFakeProxy } from "./fake-proxy.ts";

const usage = (total: number) => ({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10, cost: { input: total / 4, output: total / 4, cacheRead: total / 4, cacheWrite: total / 4, total } });
const assistant = (id: string, cost: number) => ({ role: "assistant", provider: "test", model: "priced", responseId: id, timestamp: 100, usage: usage(cost), stopReason: "stop" });
const entry = (id: string, cost: number) => ({ type: "message", id, message: assistant(id, cost) });
const fresh = (baseline: unknown[] = [], cap = 1) => new GoalCostLedger("goal", 1, cap, "parent", baseline);

describe("goal cost ledger", () => {
 it("excludes planning, counts all usage categories and preserves unrounded cap arithmetic", () => {
  const old = entry("planning", 15);
  const ledger = fresh([old]);
  ledger.refresh("parent", [old, entry("a", .49), { type: "usage", id: "helper", provider: "test", model: "priced", usage: usage(.21) }, { type: "compaction", id: "compact", usage: usage(.1) }, { type: "branch_summary", id: "branch", usage: usage(.19) }]);
  expect(ledger.costUsd).toBeCloseTo(.99);
  expect(Math.round(ledger.costUsd)).toBe(1); // panel rounding is not enforcement
  expect(ledger.state).toBe("running");
  ledger.refresh("parent", [entry("last", .01)]);
  expect(ledger.state).toBe("limited");
 });
 it("deduplicates pending/stored assistants and helper responses, not distinct equal-priced requests", () => {
  const ledger = fresh();
  const message = assistant("response", .2);
  ledger.observe("parent", "request", message);
  ledger.refresh("parent", [{ type: "message", id: "stored", message: structuredClone(message) }]);
  ledger.observe("parent", "helper-request", assistant("helper-response", .1));
  ledger.refresh("parent", [{ type: "usage", id: "helper-entry", provider: "test", model: "priced", usage: usage(.1) }]);
  ledger.refresh("parent", [{ type: "usage", id: "another-helper", provider: "test", model: "priced", usage: usage(.1) }]);
  expect(ledger.costUsd).toBeCloseTo(.4);
  const restored = GoalCostLedger.restore(structuredClone(ledger.serialize()));
  restored.refresh("parent", [{ type: "message", id: "stored", message }, { type: "usage", id: "helper-entry", usage: usage(.1) }]);
  expect(restored.costUsd).toBeCloseTo(.4);
 });
 it("links multi-request summary usage without counting its provider responses twice", () => {
  const ledger = fresh();
  ledger.observe("parent", "summary-part-a", assistant("part-a", .1));
  ledger.observe("parent", "summary-part-b", assistant("part-b", .2));
  const combined = usage(.3); combined.input *= 2; combined.output *= 2; combined.cacheRead *= 2; combined.cacheWrite *= 2;
  ledger.refresh("parent", [{ id: "summary", type: "compaction", usage: combined }]);
  expect(ledger.costUsd).toBeCloseTo(.3);
 });
 it("checkpoints pre-existing children and accumulates child/grandchild final charges after a latch", () => {
  const ledger = fresh();
  ledger.register("child", [entry("before", 100)]);
  ledger.register("grandchild", []);
  ledger.refresh("parent", [entry("parent-response", .4)]);
  ledger.refresh("child", [entry("before", 100), entry("child-response", .4)]);
  ledger.refresh("grandchild", [entry("grandchild-response", .4)]);
  expect(ledger.state).toBe("limited");
  ledger.refresh("child", [entry("in-flight-final", .3)]);
  expect(ledger.costUsd).toBeCloseTo(1.5);
  expect(GoalCostLedger.restore(ledger.serialize()).costUsd).toBeCloseTo(1.5);
 });
 it("restores the selected fork checkpoint, not entries/costs on an abandoned branch", () => {
  const ledger = fresh();
  ledger.refresh("parent", [entry("a", .2)]);
  const selected = ledger.serialize();
  ledger.refresh("parent", [entry("abandoned", .7)]);
  const fork = GoalCostLedger.restore(selected);
  fork.register("fork-session", [entry("a", .2)]);
  fork.refresh("fork-session", [entry("a", .2), entry("new-fork-response", .3)]);
  expect(fork.costUsd).toBeCloseTo(.5);
  expect(ledger.costUsd).toBeCloseTo(.9);
 });
 it("replays hash-linked compact policy updates, preserving live/stored aliases and rejecting broken chains", () => {
  const ledger = fresh([entry("planning", 99)]);
  const history: unknown[] = [];
  const save = () => ledger.persist(update => { history.push(update); });
  save();
  ledger.observe("parent", "live", assistant("reply", .2)); save();
  ledger.refresh("parent", [entry("planning", 99), { id: "stored", type: "message", message: assistant("reply", .2) }]); save();
  ledger.register("child", [entry("old-child", 88)]); save();
  ledger.refresh("child", [entry("old-child", 88), entry("child-work", .3)]); save();
  const restored = GoalCostLedger.restoreHistory(history);
  expect(restored.serialize()).toEqual(ledger.serialize());
  restored.refresh("parent", [entry("planning", 99), { id: "stored", type: "message", message: assistant("reply", .2) }]);
  expect(restored.costUsd).toBeCloseTo(.5);
  expect(() => GoalCostLedger.restoreHistory(history.filter((_, i) => i !== 1))).toThrow("chain");
  const corrupt = structuredClone(history) as any[];
  corrupt.at(-1).version = 9;
  expect(() => GoalCostLedger.restoreHistory(corrupt)).toThrow("unsupported");
  // Fork restore consumes only its selected branch's policy chain.
  const selected = history.slice();
  ledger.refresh("child", [entry("abandoned", .4)]); save();
  expect(GoalCostLedger.restoreHistory(selected).costUsd).toBeCloseTo(.5);
 });
 it("saves and restores thousands of live/stored updates with linear full-record hashing/cloning work", () => {
  const ledger = fresh(); const history: unknown[] = []; const requests = 2500;
  const stringify = JSON.stringify; const clone = structuredClone;
  let work = 0;
  const count = (value: any) => {
   const sources = Array.isArray(value) ? value : value?.sources;
   if (Array.isArray(sources)) work += sources.reduce((n, s) => n + (s?.observations?.length ?? 0), 0);
  };
  const encoded = vi.spyOn(JSON, "stringify").mockImplementation(((value: any, ...args: any[]) => { count(value); return (stringify as any)(value, ...args); }) as typeof JSON.stringify);
  const cloned = vi.spyOn(globalThis, "structuredClone").mockImplementation((value, options) => { count(value); return clone(value, options); });
  try {
   const save = () => ledger.persist(update => { JSON.stringify(update); history.push(update); });
   save();
   for (let i = 0; i < requests; i++) {
    const message = assistant(`response-${i}`, .000001);
    ledger.observe("parent", `request-${i}`, message); save();
    ledger.refresh("parent", [{ id: `entry-${i}`, type: "message", message }]); save();
    expect(save()).toBe(false); // Unchanged timer/tool/boundary notifications do no serialization.
   }
   expect(history).toHaveLength(2 * requests + 1);
   expect(work).toBeLessThan(requests * 20);
   work = 0;
   const restored = GoalCostLedger.restoreHistory(history);
   expect(work).toBeLessThan(requests * 20);
   expect(restored.serialize()).toEqual(ledger.serialize());
   expect(restored.persist(() => { throw new Error("Unchanged restored ledger"); })).toBe(false);
   restored.observe("parent", "after-load", assistant("after-load", .1));
   restored.persist(update => { history.push(update); });
   expect(GoalCostLedger.restoreHistory(history).costUsd).toBeCloseTo(.1025);
  } finally { encoded.mockRestore(); cloned.mockRestore(); }
 });
 it("retains pending deltas when persistence fails, and keeps serialized history immutable", () => {
  const ledger = fresh(); const history: unknown[] = [];
  ledger.persist(update => { history.push(update); });
  ledger.observe("parent", "live", assistant("reply", .2));
  expect(() => ledger.persist(() => { throw new Error("disk unavailable"); })).toThrow("disk unavailable");
  ledger.persist(update => { history.push(update); });
  const before = JSON.stringify(history);
  ledger.refresh("parent", [{ id: "stored", type: "message", message: assistant("reply", .2) }]);
  expect(JSON.stringify(history)).toBe(before);
  ledger.persist(update => { history.push(update); });
  expect(GoalCostLedger.restoreHistory(history).serialize()).toEqual(ledger.serialize());
 });
 it("reads legacy state-hash deltas and checkpoints once before extending them with entry-hash deltas", () => {
  const ledger = fresh();
  const previous = ledger.serialize();
  ledger.observe("parent", "live", assistant("reply", .2));
  const current = ledger.serialize();
  const legacy = { ...current, delta: true, previous: createHash("sha256").update(JSON.stringify(previous)).digest("hex") };
  const restored = GoalCostLedger.restoreHistory([previous, legacy]);
  expect(restored.serialize()).toEqual(current);
  const history: any[] = [previous, legacy];
  restored.persist(update => { history.push(update); });
  expect(history.at(-1).delta).toBeUndefined(); // Retire the legacy chain at the next successful save.
  restored.refresh("parent", [{ id: "stored", type: "message", message: assistant("reply", .2) }]);
  restored.persist(update => { history.push(update); });
  expect(history.at(-1).chain).toBe("entry");
  expect(GoalCostLedger.restoreHistory(history).serialize()).toEqual(restored.serialize());
 });
 it("does not infer unknown prices/usage as zero; explicit free pricing is valid", () => {
  expect(goalModelPriced({ cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })).toBe(true);
  for (const cost of [undefined, { input: 1, output: 1 }, { input: 1, output: NaN, cacheRead: 0, cacheWrite: 0 }]) expect(goalModelPriced({ cost })).toBe(false);
  const ledger = fresh();
  ledger.refresh("parent", [{ type: "message", id: "missing", message: { role: "assistant" } }]);
  expect(ledger.state).toBe("disabled");
  expect(ledger.cause).toContain("usage");
  expect(() => GoalCostLedger.restore({ version: 9 })).toThrow();
 });
});

describe("goal helper rejection accounting", () => {
 it.each([undefined, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }])("retains a safe causal provider diagnostic with missing/empty usage (%j)", reported => {
  const runtime = Object.fromEntries(["stream", "streamSimple", "streamDeferred", "generateImages", "classify"].map(name => [name, vi.fn()]));
  const history: unknown[] = [];
  const source = { sessionId: "parent", modelRuntime: runtime, subscribe: () => () => {}, prompt: vi.fn(), compact: vi.fn(), abort: vi.fn(async () => {}), sessionManager: { getBranch: () => [], appendCustomEntry: (_kind: string, data: unknown) => history.push(data) } };
  const policy = new GoalCostPolicy(runtime as any); policy.attachRoot(source as any); policy.start("goal", 1, 5);
  const message = '400 ' + JSON.stringify({ error: { message: "Unsupported parameter: 'temperature' is not supported with this model.", headers: { authorization: "Bearer fake-helper-secret" }, token: "fake-body-secret" }, headers: { "x-api-key": "fake-header-secret" } });
  policy.response(policy.ledger!, source as any, "helper", { errorMessage: message, usage: reported }, { cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } as any);
  expect(policy.ledger!.state).toBe("disabled");
  expect(policy.ledger!.cause).toContain("Unsupported parameter: 'temperature'");
  expect(policy.ledger!.cause).toContain("400");
  expect(policy.ledger!.cause).not.toContain("priced model");
  expect(policy.ledger!.costUsd).toBe(0); // No usage invented for the rejected request.
  const original = policy.ledger!.cause;
  policy.response(policy.ledger!, source as any, "aborted-parent", { errorMessage: "Request was aborted" }, {} as any);
  policy.ledger!.refresh("parent", [{ id: "missing", type: "message", message: { role: "assistant" } }]);
  expect(policy.ledger!.cause).toBe(original); // Secondary abort/missing-usage cleanup must not erase the first cause.
  expect(() => policy.beforeRequest(policy.ledger!, source as any, {} as any)).toThrow("Unsupported parameter");
  expect(JSON.stringify(history)).not.toMatch(/fake-(?:helper|body|header)-secret|authorization|x-api-key/i);
  expect(GoalCostLedger.restoreHistory(history).cause).toBe(original);
  policy.dispose();
 });
});

const cleanup: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
function temp() { const path = mkdtempSync(join(tmpdir(), "pi-goal-cost-")); cleanup.push(() => rmSync(path, { recursive: true, force: true })); return path; }
const supported = Number(process.versions.node.split(".")[0]) >= 24;
describe.skipIf(!supported)(`goal cost real runtime/provider${supported ? "" : " (SKIPPED: requires Node >=24)"}`, () => {
 it.each(["stop", "waiting", "blocked", "reopen", "limited"])("keeps ordinary chat outside a retained %s goal and its ledger", async mode => {
  let requests = 0; let ordinary = false; let ordinaryTool = false;
  const proxy = await startFakeProxy({
   usage: { input_tokens: mode === "limited" ? 1000000 : 200000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => {
    requests++;
    if (ordinary) {
     if (!ordinaryTool) { ordinaryTool = true; return { tool: "bash", input: { command: "printf ordinary-chat" } }; }
     return "Ordinary answer.";
    }
    return requests === 1 ? { tool: "update_goal", input: { status: mode === "blocked" ? "blocked" : "waiting", reason: "External work" } } : "Stopped.";
   },
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp(); let session = await backend.openSession({ cwd, questionForms: true }); cleanup.push(() => session.close());
  const controller = new AbortController();
  await session.prompt({ text: "/goal Retained", command: { name: "goal", args: "Retained" }, images: [] }, e => {
   if (mode === "stop" && e.kind === "tool" && e.update.status === "completed") controller.abort();
  }, controller.signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "brave", costLimitUsd: 1 }));
  if (mode === "reopen") {
   await session.close(); session = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session;
  }
  const before = requests; const cost = session.goal!.snapshot()!.goalCostUsd;
  ordinary = true;
  const events: any[] = [];
  const result = await session.prompt({ text: "Ordinary chat", images: [] }, e => events.push(e), new AbortController().signal, async () => "allow_once");
  expect(result.stop).toBe("end_turn");
  expect(requests).toBe(before + 2);
  expect(events.some(e => e.kind === "tool" && e.update.status === "completed" && e.update.output?.includes("ordinary-chat"))).toBe(true);
  expect(session.goal!.snapshot()!.goalCostUsd).toBe(cost);
  expect(session.goal!.snapshot()!.policyState).not.toBe("running");
  const after = requests;
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(requests).toBe(after); // Ordinary input never resumes the saved goal's continuation.
 });
 it("retains completed accounting across ordinary chat and close/resume, even if later chat crosses the old cap", async () => {
  let requests = 0;
  const proxy = await startFakeProxy({
   usage: { input_tokens: 200000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => ++requests === 1 ? { tool: "update_goal", input: { status: "complete" } } : "Answer.",
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp(); const session = await backend.openSession({ cwd, questionForms: true }); cleanup.push(() => session.close());
  await session.prompt({ text: "/goal Finish", command: { name: "goal", args: "Finish" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "auto", costLimitUsd: 1 }));
  expect(session.goal!.snapshot()!.policyState).toBe("complete");
  expect(session.goal!.snapshot()!.goalCostUsd).toBeCloseTo(.8); // Includes the final goal answer.
  await session.prompt({ text: "Ordinary answer", images: [] }, () => {}, new AbortController().signal, async () => "reject");
  expect(requests).toBe(3);
  expect(session.goal!.snapshot()!.policyState).toBe("complete");
  expect(session.goal!.snapshot()!.goalCostUsd).toBeCloseTo(.8);
  await session.close();
  const loaded = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session; cleanup.push(() => loaded.close());
  expect(loaded.goal!.snapshot()!.policyState).toBe("complete");
  expect(loaded.goal!.snapshot()!.goalCostUsd).toBeCloseTo(.8);
  expect(requests).toBe(3);
 });
 it("drains a delayed owned helper after completion without sweeping later ordinary-chat spend into the goal", async () => {
  const proxy = await startFakeProxy({
   usage: { input_tokens: 200000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => "Answer.",
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp() });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp(); const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
  const pi = await backend.createPiSession("late-helper", cwd, model, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
  const child = await backend.createPiSession("ordinary-child", cwd, model, "off", () => {}, { cwd }); cleanup.push(() => child.dispose());
  const policy = new GoalCostPolicy(pi.modelRuntime); policy.attachRoot(pi); policy.start("goal", 1, 1); cleanup.push(() => policy.dispose());
  await pi.prompt("Owned goal work");
  let entered = false; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const helper = policy.inSource(pi, () => pi.modelRuntime.complete(model, { messages: [{ role: "user", content: "Owned helper", timestamp: 0 }] }, { onPayload: async () => { entered = true; await gate; } }));
  try {
   await expect.poll(() => entered).toBe(true);
   policy.lifecycle("complete");
   await pi.prompt("Later ordinary chat");
   await policy.bindChild(child, () => child.prompt("Ordinary chat's child, not goal work"));
   expect(policy.ledger!.costUsd).toBeCloseTo(.4);
  } finally { release(); await helper; }
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(4);
  expect(policy.ledger!.costUsd).toBeCloseTo(.8);
  expect(policy.ledger!.state).toBe("complete");
  policy.restore("goal");
  expect(policy.ledger!.costUsd).toBeCloseTo(.8);
 });
 it("persists policy bytes linearly across requests, not a full baseline and cumulative ledger every time", async () => {
  const proxy = await startFakeProxy({ listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp() });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp();
  const pi = await backend.createPiSession("policy-growth", cwd, backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
  for (let i = 0; i < 2000; i++) pi.sessionManager.appendCustomEntry("old-context", { i });
  const policy = new GoalCostPolicy(pi.modelRuntime); policy.attachRoot(pi); cleanup.push(() => policy.dispose());
  policy.start("long-goal", 1);
  const bytes = () => pi.sessionManager.getBranch().filter(e => e.type === "custom" && e.customType === GOAL_POLICY_ENTRY).reduce((n, e) => n + JSON.stringify(e).length, 0);
  const initial = bytes();
  expect(initial).toBeLessThan(2000);
  const snapshots = vi.spyOn(policy.ledger!, "serialize");
  const batch = (from: number, to: number) => {
   for (let i = from; i < to; i++) {
    const message = assistant(`response-${i}`, .001);
    policy.response(policy.ledger!, pi, `request-${i}`, message, { cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } } as any);
    pi.sessionManager.appendMessage(message as any);
    policy.refresh();
   }
  };
  batch(0, 40); const first = bytes() - initial;
  batch(40, 80); const second = bytes() - initial - first;
  expect(second).toBeLessThan(first * 1.15);
  expect(policy.ledger!.costUsd).toBeCloseTo(.08);
  expect(snapshots).not.toHaveBeenCalled(); // Policy.save must not clone/stringify cumulative state.
  snapshots.mockRestore();
  policy.restore("long-goal");
  expect(policy.ledger!.costUsd).toBeCloseTo(.08);
 });
 it.each(["descendants", "parallel", "unknown", "external"])("accounts and guards managed children before their first request: %s", async mode => {
  const dir = temp();
  const pkg = join(dir, "npm", "node_modules", "@tintinweb/pi-subagents"); mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@tintinweb/pi-subagents", version: "0.26.0", pi: { extensions: ["./index.ts"] } }));
  writeFileSync(join(pkg, "index.ts"), `import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
   export default function extension(pi) {
    pi.registerTool({ name: "Agent", label: "Agent", description: "Child", parameters: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] }, execute: async (_id, p, _s, _u, ctx) => {
     const settingsManager = SettingsManager.inMemory({});
     const loader = new DefaultResourceLoader({ cwd: ctx.cwd, agentDir: ${JSON.stringify(dir)}, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, extensionFactories: [extension] });
     await loader.reload();
     const model = ${JSON.stringify(mode)} === "unknown" ? { ...ctx.model, cost: {} } : ctx.model;
     const runtime = ${JSON.stringify(mode)} === "external" ? Object.create(ctx.modelRegistry.runtime) : ctx.modelRegistry.runtime;
     const { session } = await createAgentSession({ cwd: ctx.cwd, model, modelRuntime: runtime, resourceLoader: loader, settingsManager, sessionManager: SessionManager.inMemory(ctx.cwd), tools: ["Agent"] });
     try { await session.bindExtensions({}); await session.prompt(p.prompt); return { content: [{ type: "text", text: "Child finished" }] }; }
     finally { session.dispose(); }
    } });
   }`);
  let requests = 0;
  const proxy = await startFakeProxy({
   usage: { input_tokens: 200000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: req => {
    requests++;
    const first = JSON.stringify(req.body.messages[0]);
    if (first.includes("parent-work")) return { tool: "Agent", input: { prompt: "child-work" }, ...(mode === "parallel" ? { also: [{ tool: "Agent", input: { prompt: "sibling-work" } }] } : {}) };
    if (first.includes("child-work") && mode === "descendants") return { tool: "Agent", input: { prompt: "grandchild-work" } };
    return "Child done.";
   },
  });
  cleanup.push(() => proxy.close());
  const stateDir = temp();
  const backend = await PiBackend.create({ stateDir, piAgentDir: dir, goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp(); const session = await backend.openSession({ cwd, questionForms: true }); cleanup.push(() => session.close());
  await session.prompt({ text: "/goal parent-work", command: { name: "goal", args: "parent-work" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "brave", costLimitUsd: 1 }));
  const failsClosed = mode === "unknown" || mode === "external";
  expect(requests).toBe(failsClosed ? 1 : 3);
  expect(session.goal!.snapshot()!.goalCostUsd).toBeCloseTo(failsClosed ? .4 : 1.2);
  expect(session.goal!.snapshot()!.policyState).toBe(failsClosed ? "disabled" : "limited");
  await session.close();
  const resumed = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session; cleanup.push(() => resumed.close());
  expect(resumed.goal!.snapshot()!.goalCostUsd).toBeCloseTo(failsClosed ? .4 : 1.2);
  expect(requests).toBe(failsClosed ? 1 : 3);
 });
 it("disables corrupt saved goal execution on reopen but not ordinary chat", async () => {
  let requests = 0;
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => ++requests === 1 ? { tool: "update_goal", input: { status: "waiting", reason: "External work" } } : "Ordinary answer.",
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const cwd = temp(); const session = await backend.openSession({ cwd, questionForms: true }); cleanup.push(() => session.close());
  await session.prompt({ text: "/goal Recover", command: { name: "goal", args: "Recover" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "auto", costLimitUsd: 1 }));
  await session.close();
  const path = backend.store.transcriptPath(session.id, cwd)!;
  writeFileSync(path, readFileSync(path, "utf8").split("\n").map(line => {
   if (!line) return line; const e = JSON.parse(line);
   if (e.customType === "pi-junie-goal-policy") e.data.version = 9;
   return JSON.stringify(e);
  }).join("\n"));
  const before = proxy.requests.filter(r => r.method === "POST").length;
  const loaded = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session; cleanup.push(() => loaded.close());
  expect(loaded.goal!.snapshot()).toMatchObject({ policyState: "disabled", reason: expect.stringContaining("unsupported") });
  await loaded.prompt({ text: "Ordinary chat, not goal recovery", images: [] }, () => {}, new AbortController().signal, async () => "reject");
  expect(proxy.requests.filter(r => r.method === "POST").length).toBeGreaterThan(before);
  expect(loaded.goal!.snapshot()!.policyState).toBe("disabled");
  await loaded.goal!.clear(); expect(loaded.goal!.snapshot()).toBeUndefined();
 });
 it.each(["storage", "classifier", "image"])("fails closed before an untracked or unpersistable path: %s", async failure => {
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => "Must not be requested.",
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp() });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
  const cwd = temp(); const pi = await backend.createPiSession("unsupported-cost", cwd, model, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
  const policy = new GoalCostPolicy(pi.modelRuntime); policy.attachRoot(pi); cleanup.push(() => policy.dispose());
  if (failure === "storage") {
   const append = vi.spyOn(pi.sessionManager, "appendCustomEntry").mockImplementation(() => { throw new Error("Unavailable storage"); });
   policy.onBlocked = () => { throw new Error("Observer failure must not undo the latch"); };
   policy.start("goal", 1, 1); append.mockRestore();
  } else {
   policy.start("goal", 1, 1);
   expect(() => policy.inSource(pi, () => failure === "classifier" ? pi.modelRuntime.classify(model as any, {} as any) : pi.modelRuntime.generateImages(model as any, {} as any))).toThrow("accounting is unavailable");
  }
  await policy.inSource(pi, () => pi.modelRuntime.complete(model, { messages: [{ role: "user", content: "helper", timestamp: 0 }] }));
  expect(policy.ledger!.state).toBe("disabled");
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(0);
 });
 it("rechecks the cap after asynchronous provider payload work, before HTTP dispatch", async () => {
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => "Must not be requested.",
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp() });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
  const cwd = temp(); const pi = await backend.createPiSession("payload-race", cwd, model, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
  const policy = new GoalCostPolicy(pi.modelRuntime); policy.attachRoot(pi); policy.start("goal", 1, 1); cleanup.push(() => policy.dispose());
  let entered = false; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const response = policy.inSource(pi, () => pi.modelRuntime.complete(model, { messages: [{ role: "user", content: "helper", timestamp: 0 }] }, { onPayload: async () => { entered = true; await gate; } }));
  try {
   await expect.poll(() => entered).toBe(true);
   policy.ledger!.refresh(pi.sessionId, [entry("concurrent-final", 1.2)]); policy.refresh();
  } finally { release(); await response; }
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(0);
 });
 it("guards native compaction and rejects subsequent registry helper requests after its final usage", async () => {
  let requests = 0;
  const proxy = await startFakeProxy({
   usage: () => ({ input_tokens: requests <= 2 ? 12 : 1000000, output_tokens: 0 }),
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => { requests++; return "Summary done."; },
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp() });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
  const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
  const cwd = temp(); const pi = await backend.createPiSession("compact-cost", cwd, model, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
  const costs = new GoalCostPolicy(pi.modelRuntime); costs.attachRoot(pi); costs.start("goal", 1, 1); cleanup.push(() => costs.dispose());
  await pi.prompt("Prior work " + "a ".repeat(45000));
  await pi.prompt("More work " + "b ".repeat(45000));
  expect(costs.ledger!.state).toBe("running");
  await pi.compact().catch(() => {}); // The cap aborts compaction after its billed response.
  expect(requests).toBeGreaterThanOrEqual(3);
  expect(costs.ledger!.state).toBe("limited");
  const before = requests;
  await costs.inSource(pi, () => pi.modelRuntime.complete(model, { messages: [{ role: "user", content: "untracked helper", timestamp: 0 }] }));
  expect(requests).toBe(before);
  expect(costs.ledger!.costUsd).toBeGreaterThanOrEqual(2);
 });
 it("counts explicit free models as zero and disables missing provider usage before another request", async () => {
  for (const free of [false, true]) {
   const proxy = await startFakeProxy({
    usage: { input_tokens: 0, output_tokens: 0 },
    listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
    reply: req => req.body.messages.some((m: any) => Array.isArray(m.content) && m.content.some((p: any) => p.type === "tool_result")) ? "Done." : { tool: "update_goal", input: { status: "complete" } },
   }); cleanup.push(() => proxy.close());
   const backend = await PiBackend.create({ stateDir: temp() });
   backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000);
   const model = backend.resolveModel({ slotId: "anthropic", modelId: "claude-sonnet-5-5" })!;
   const cwd = temp();
   const pi = await backend.createPiSession(`free-${free}`, cwd, free ? { ...model, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } : model, "off", () => {}, { cwd }); cleanup.push(() => pi.dispose());
   const policy = new GoalCostPolicy(pi.modelRuntime); policy.attachRoot(pi); policy.start("goal", 1, 1); cleanup.push(() => policy.dispose());
   await pi.prompt("Get a zero-usage response");
   expect(policy.ledger!.state).toBe(free ? "running" : "disabled");
   expect(policy.ledger!.costUsd).toBe(0);
  }
 });
 it("counts actual Junie Cost helper responses exactly once and aborts before the next parent request", async () => {
  let requests = 0;
  const proxy = await startFakeProxy({
   usage: { input_tokens: 300000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => ++requests === 1 ? { tool: "bash", input: { command: "printf '%012000d' 0" } } : "Large output summarized.",
  });
  cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)), bundledPlugins: [fileURLToPath(new URL("../../junie-cost", import.meta.url))] });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
  await backend.modelsSettled(5000);
  const cwd = temp();
  const session = await backend.openSession({ cwd, questionForms: true });
  cleanup.push(() => session.close());
  await session.prompt({ text: "/goal Output helper", command: { name: "goal", args: "Output helper" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "brave", costLimitUsd: 1 }));
  expect(requests).toBe(2); // main response + cheap helper, no post-latch model request
  expect(session.goal!.snapshot()).toMatchObject({ policyState: "limited", goalCostUsd: 1.2 });
  const transcript = readFileSync(backend.store.transcriptPath(session.id, cwd)!, "utf8");
  expect(transcript).toContain('"type":"usage"');
  expect(transcript).toContain('"customType":"pi-junie-goal-policy"');
 });
 it("rejects unknown parent pricing before planning/execution", async () => {
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: req => req.body.messages.some((m: any) => Array.isArray(m.content) && m.content.some((p: any) => p.type === "tool_result")) ? "Done." : { tool: "update_goal", input: { status: "complete" } },
  });
  cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
  await backend.modelsSettled(5000);
  const session = await backend.openSession({ cwd: temp(), questionForms: true }); cleanup.push(() => session.close());
  const resolve = backend.resolveModel.bind(backend);
  vi.spyOn(backend, "resolveModel").mockImplementation(ref => { const m = resolve(ref); return m ? { ...m, cost: undefined as any } : undefined; });
  const result = await session.prompt({ text: "/goal Unknown price", command: { name: "goal", args: "Unknown price" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "auto", costLimitUsd: 1 }));
  expect(result).toMatchObject({ stop: "error", error: expect.stringContaining("pricing is unknown") });
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(0);
  vi.mocked(backend.resolveModel).mockRestore();
 });
 it("latches before another provider request/tool, survives edit/reopen, and starts fresh only after clear", async () => {
  const proxy = await startFakeProxy({
   usage: { input_tokens: 1000000, output_tokens: 0 },
   listing: path => path.endsWith("/v1/models") ? [200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }] : undefined,
   reply: () => ({ tool: "bash", input: { command: "printf must-not-run" } }),
  });
  cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({ stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)) });
  backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} });
  await backend.modelsSettled(5000);
  // One million input tokens costs $2; the approved setup's minimum cap is $1.
  const cwd = temp();
  const session = await backend.openSession({ cwd, questionForms: true });
  cleanup.push(() => session.close());
  const events: unknown[] = [];
  const start = () => session.prompt({ text: "/goal Capped goal", command: { name: "goal", args: "Capped goal" }, images: [] }, e => events.push(e), new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "brave", costLimitUsd: 1 }));
  await start();
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(1);
  expect(session.goal!.snapshot()).toMatchObject({ policyState: "limited", goalCostUsd: 2, costLimitUsd: 1 });
  expect(JSON.stringify(events)).not.toContain('"status":"completed","output":"must-not-run');
  await session.goal!.editObjective("Edited limited goal");
  expect(session.goal!.snapshot()!.policyState).toBe("limited");
  await session.close();
  const reopened = (await backend.resumeSession({ sessionId: session.id, cwd, questionForms: true }))!.session;
  cleanup.push(() => reopened.close());
  expect(reopened.goal!.snapshot()).toMatchObject({ objective: "Edited limited goal", policyState: "limited", goalCostUsd: 2, costLimitUsd: 1 });
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(1);
  const old = reopened.goal!.snapshot()!;
  await reopened.goal!.clear();
  expect(reopened.goal!.snapshot()).toBeUndefined();
  await reopened.prompt({ text: "/goal Fresh budget", command: { name: "goal", args: "Fresh budget" }, images: [] }, () => {}, new AbortController().signal, async () => "reject", undefined, undefined, async () => ({ action: "accept", approval: "auto", costLimitUsd: 1 }));
  expect(reopened.goal!.snapshot()).toMatchObject({ goalCostUsd: 2, costLimitUsd: 1, policyState: "limited" });
  expect(reopened.goal!.snapshot()!.goalId).not.toBe(old.goalId);
  expect(reopened.goal!.snapshot()!.generation).toBeGreaterThan(old.generation);
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(2);
 });
});
