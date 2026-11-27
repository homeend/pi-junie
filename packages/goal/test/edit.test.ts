import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goalHarness, goalRecord, NOW, providerText, runtimeSkipReason, runtimeSupported, setRecord, type GoalHarness } from "./harness.ts";

const hosts: GoalHarness[] = [];
function host(...args: Parameters<typeof goalHarness>) {
  const value = goalHarness(...args);
  hosts.push(value);
  return value;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PI_CODEX_GOAL_TOKEN_BUDGET_POLICY", "500000");
});
afterEach(async () => {
  try { for (const value of hosts.splice(0)) await value.shutdown(); }
  finally { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); }
});

describe.skipIf(!runtimeSupported)(`objective-only edits${runtimeSupported ? "" : ` (${runtimeSkipReason})`}`, () => {
  // P1's first regression intentionally exercises the actual native entry, before a control module exists.
  it("FIRST: editing preserves identity/accounting; native replacement resets both", async () => {
    const original = goalRecord();
    const h = host([setRecord(original)]);
    await h.start({}, true);
    await h.command("edit  Revised objective  ");
    expect(await h.replay()).toEqual({ ...original, objective: "Revised objective", updatedAt: NOW / 1000 });
    expect(h.writes).toEqual([{ version: 1, kind: "set", source: "command", goal: { ...original, objective: "Revised objective", updatedAt: NOW / 1000 }, at: NOW / 1000 }]);
    expect(h.queue).toHaveLength(0);
    await h.tool("create_goal", { objective: "A different goal", replace_existing: true });
    const replacement = await h.replay();
    expect(replacement?.goalId).not.toBe(original.goalId);
    expect(replacement?.usage).toEqual({ tokensUsed: 0, activeSeconds: 0 });
    expect(replacement?.createdAt).toBe(NOW / 1000);
  });

  it("native tools/replacement and provider-input harness work on the unmodified copy", async () => {
    const original = goalRecord();
    const h = host([setRecord(original)]);
    await h.start({}, true);
    await h.tool("create_goal", { objective: "Native replacement", replace_existing: true });
    const replaced = await h.replay();
    expect(replaced?.goalId).not.toBe(original.goalId);
    expect(replaced?.usage).toEqual({ tokensUsed: 0, activeSeconds: 0 });
    expect((await h.tool("get_goal")).details.goal.objective).toBe("Native replacement");
    await h.command("clear");
    await h.command("A native dispatched objective");
    expect(h.queue).toHaveLength(1);
    const delivered = await h.dispatchNext();
    expect(delivered.details.lifecycle).toBe("delivered");
    expect(h.providerInputs).toHaveLength(1);
    expect(providerText(h)).toContain("<untrusted_objective>\nA native dispatched objective\n</untrusted_objective>");
  });

  it.each(["active", "paused", "blocked", "waiting", "budgetLimited", "complete"] as const)("API edit preserves all %s fields, native reasons and owned scheduling", async (status) => {
    const original = goalRecord({
      status,
      ...(status === "blocked" ? { blockedReason: "Owner must supply input" } : {}),
      ...(status === "waiting" ? { waitingReason: "Named child will deliver its result" } : {}),
      ...(status === "budgetLimited" ? { usage: { tokensUsed: 500_000, activeSeconds: 37 } } : {}),
    });
    const h = host([setRecord(original)]);
    h.contextState.idle = false;
    await h.start();
    const before = h.snapshot();
    const listener = vi.fn();
    h.controller().subscribe(listener);
    expect(h.controller().editObjective("  Revised objective  ")).toEqual({ ok: true, snapshot: h.snapshot() });
    expect(h.snapshot().goal).toEqual({ ...original, objective: "Revised objective", updatedAt: NOW / 1000 });
    expect(h.snapshot().revision).toBe(before.revision + 1);
    expect(h.snapshot().continuation).toEqual(before.continuation);
    expect(h.writes).toEqual([{ version: 1, kind: "set", source: "runtime", goal: { ...original, objective: "Revised objective", updatedAt: NOW / 1000 }, at: NOW / 1000 }]);
    expect(listener).toHaveBeenCalledOnce();
    expect(h.queue).toHaveLength(0);
    expect(h.abort).not.toHaveBeenCalled();
    expect(h.forbiddenDialog).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", ""], ["whitespace", " \n\t "], ["over limit", "x".repeat(8001)],
  ])("rejects %s edit without persistence, notification or revision", async (_label, objective) => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const listener = vi.fn();
    h.controller().subscribe(listener);
    const before = h.snapshot();
    expect(h.controller().editObjective(objective)).toMatchObject({ ok: false, code: "invalid_objective" });
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("uses native Unicode character counting at MAX_OBJECTIVE_CHARS", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    expect(h.controller().editObjective("\u{1F680}".repeat(8000)).ok).toBe(true);
    expect(h.controller().editObjective("\u{1F680}".repeat(8001))).toMatchObject({ ok: false, code: "invalid_objective" });
    expect(h.writes).toHaveLength(1);
  });

  it("same-second edits use revisions, and clock rollback never rewinds set/usage timestamps", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    const firstRevision = h.snapshot().revision;
    expect(h.controller().editObjective("First").ok).toBe(true);
    expect(h.controller().editObjective("Second").ok).toBe(true);
    expect(h.snapshot().revision).toBe(firstRevision + 2);
    expect(h.writes.map((entry) => entry.kind === "set" ? entry.goal.updatedAt : null)).toEqual([NOW / 1000, NOW / 1000]);
    vi.setSystemTime(NOW - 60_000);
    expect(h.controller().editObjective("Third").ok).toBe(true);
    expect(h.snapshot().goal?.updatedAt).toBe(NOW / 1000);
    await h.emit("turn_end", {
      turnIndex: 0, toolResults: [],
      message: { role: "assistant", content: [], stopReason: "toolUse", usage: { input: 20, output: 4 } },
    });
    expect(h.snapshot().goal?.updatedAt).toBe(NOW / 1000);
    expect((await h.replay())?.updatedAt).toBe(NOW / 1000);
    expect(h.snapshot().goal?.usage.tokensUsed).toBe(1258);
    expect(h.controller().pause().ok).toBe(true);
    expect(h.snapshot().goal?.updatedAt).toBe(NOW / 1000);
  });

  it.each(["paused", "complete", "waiting", "blocked", "active"] as const)("native %s status writers never rewind a goal timestamp", async (status) => {
    const { updateGoalStatus } = await import("../src/state.ts");
    const current = goalRecord({ status: status === "active" ? "paused" : "active", updatedAt: NOW / 1000 });
    vi.setSystemTime(NOW - 60_000);
    const result = updateGoalStatus(current, status, "A named dependency");
    expect(result.ok).toBe(true);
    expect(result.goal?.updatedAt).toBe(NOW / 1000);
  });

  it.each(["abort_pause", "recovery_pause", "recovery_shutdown_pause", "resume_active", "resume_waiting"] as const)("derived %s transitions never rewind a goal timestamp", async (kind) => {
    const { planGoalTransition } = await import("../src/goal-transition.ts");
    const status = kind === "resume_waiting" ? "waiting" : kind === "resume_active" ? "paused" : "active";
    const current = goalRecord({ status, updatedAt: NOW / 1000 });
    vi.setSystemTime(NOW - 60_000);
    const plan = planGoalTransition(current, { kind, recoveryReason: "Native recovery" });
    expect(plan.nextGoal?.updatedAt).toBe(NOW / 1000);
  });

  it("native /goal edit works without dialogs, reserves bare edit and leaves replacement semantics alone", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const before = h.snapshot();
    await h.command("edit");
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toHaveLength(0);
    expect(h.notify.mock.calls.at(-1)?.[0]).toMatch(/edit.*objective/i);
    await h.command("edit New user objective");
    expect(h.snapshot().goal?.objective).toBe("New user objective");
    const edited = h.snapshot();
    await h.command("A replacement without UI");
    expect(h.snapshot()).toEqual(edited);
    expect(h.notify.mock.calls.at(-1)?.[0]).toMatch(/clear.*before replacing/i);
    expect(h.tools.has("edit_goal")).toBe(false);
    expect(h.forbiddenDialog).not.toHaveBeenCalled();
  });

  it("native interactive replacement still asks for confirmation and resets identity", async () => {
    const original = goalRecord();
    const h = host([setRecord(original)], true);
    await h.start();
    await h.command("Replacement through native UI");
    expect(h.confirm).toHaveBeenCalledOnce();
    expect(h.snapshot().goal?.goalId).not.toBe(original.goalId);
    expect(h.snapshot().goal?.usage).toEqual({ tokensUsed: 0, activeSeconds: 0 });
    expect(h.queue).toHaveLength(1);
  });

  it.each(["command_start", "command_resume", "continuation"] as const)("an edited queued %s dispatches the latest full objective exactly once, with no extra turn", async (kind) => {
    const branch = kind === "command_start" ? [] : [setRecord(goalRecord({ status: kind === "continuation" ? "active" : "paused" }))];
    const h = host(branch);
    await h.start();
    if (kind === "command_start") await h.command("Original objective");
    if (kind === "command_resume") await h.command("resume");
    expect(h.queue).toHaveLength(1);
    expect(h.queue[0]?.details.kind).toBe(kind);
    const flags = h.snapshot().continuation;
    expect(h.controller().editObjective("Intermediate objective").ok).toBe(true);
    expect(h.controller().editObjective("Latest objective").ok).toBe(true);
    expect(h.snapshot().continuation).toEqual(flags);
    expect(h.queue).toHaveLength(1);
    await h.dispatchNext();
    expect(h.providerInputs).toHaveLength(1);
    expect(providerText(h)).toContain("<untrusted_objective>\nLatest objective\n</untrusted_objective>");
    expect(providerText(h)).not.toContain("Original objective");
    expect(providerText(h)).not.toContain("Intermediate objective");
    expect(h.queue).toHaveLength(0);
  });

  it("editing an in-flight turn neither recalls delivered context nor schedules another turn", async () => {
    const h = host();
    await h.start();
    await h.command("Original objective");
    await h.dispatchNext();
    const delivered = structuredClone(h.providerInputs);
    expect(h.controller().editObjective("Next-run objective").ok).toBe(true);
    expect(h.providerInputs).toEqual(delivered);
    expect(providerText(h)).toContain("Original objective");
    expect(h.queue).toHaveLength(0);
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("a status tool from a pre-edit response cannot overwrite the intervening objective", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    expect(h.controller().editObjective("Intervening user edit").ok).toBe(true);
    const edited = h.snapshot();
    await expect(h.tool("update_goal", { status: "complete" }, "old-response-tool")).rejects.toThrow(/changed|stale|inspect/i);
    expect(h.snapshot()).toEqual(edited);
    expect(h.snapshot().goal?.status).toBe("active");
  });

  it("edit preserves uncommitted active-time anchors without persisting an interpolated display snapshot", async () => {
    const original = goalRecord({ status: "active" });
    const h = host([setRecord(original)]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    vi.setSystemTime(NOW + 2500);
    expect(h.snapshot().liveActiveSeconds).toBe(39);
    expect(h.controller().editObjective("Edited during work").ok).toBe(true);
    expect(h.snapshot().goal?.usage).toEqual(original.usage);
    expect(h.snapshot().liveActiveSeconds).toBe(39);
    expect((await h.replay())?.usage).toEqual(original.usage);
    vi.setSystemTime(NOW + 3000);
    await h.emit("tool_execution_end", { toolCallId: "work", toolName: "bash", args: {}, result: {}, isError: false });
    expect(h.snapshot().goal?.usage.activeSeconds).toBe(40);
  });

  it("edit preserves the existing continuation retry deadline rather than cancelling or restarting it", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    expect(h.queue).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(25);
    const timers = vi.getTimerCount();
    expect(h.controller().editObjective("Keep the existing deadline").ok).toBe(true);
    expect(vi.getTimerCount()).toBe(timers);
    h.contextState.idle = true;
    await vi.advanceTimersByTimeAsync(25);
    expect(h.queue).toHaveLength(1);
    await h.dispatchNext();
    expect(providerText(h)).toContain("<untrusted_objective>\nKeep the existing deadline\n</untrusted_objective>");
  });

  it("edit preserves provider-limit recovery and its original auto-resume deadline", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("agent_end", { messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "Monthly usage limit reached" }] });
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.snapshot().continuation.autoResumeScheduled).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    const before = h.snapshot();
    const timers = vi.getTimerCount();
    expect(h.controller().editObjective("New objective after provider limit").ok).toBe(true);
    expect(h.snapshot().continuation).toEqual(before.continuation);
    expect(vi.getTimerCount()).toBe(timers);
    h.contextState.idle = true;
    await vi.advanceTimersByTimeAsync(240_000);
    expect(h.queue).toHaveLength(1);
    await h.dispatchNext();
    expect(providerText(h)).toContain("<untrusted_objective>\nNew objective after provider limit\n</untrusted_objective>");
  });

  it("a full-objective edited delivery satisfies refresh without changing subsequent compact continuation", async () => {
    const h = host();
    await h.start();
    await h.command("Original objective");
    expect(h.controller().editObjective("Latest objective").ok).toBe(true);
    await h.dispatchNext();
    h.contextState.idle = true;
    await h.emit("agent_end", { messages: [] });
    expect(h.queue).toHaveLength(1);
    const next = await h.dispatchNext();
    expect(next.content).not.toContain("<untrusted_objective>");
    expect(next.details.objectiveRefresh).not.toBe(true);
  });

  it("original version-1 records replay into the copy and edits replay through the original full-set format", async () => {
    const original = goalRecord({ blockedReason: "External dependency", status: "blocked" });
    const h = host([setRecord(original)]);
    await h.start();
    expect(h.snapshot().goal).toEqual(original);
    expect(h.controller().editObjective("Persisted edit").ok).toBe(true);
    expect(await h.replay()).toEqual(h.snapshot().goal);
    expect(h.writes.every((entry) => entry.version === 1 && entry.kind === "set")).toBe(true);
    const restored = host(structuredClone(h.contextState.branch));
    await restored.start({}, false, "reload");
    expect(restored.snapshot().goal).toEqual(h.snapshot().goal);
    expect(restored.queue).toHaveLength(0);
  });
});
