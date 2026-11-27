import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { DeepReadonly, GoalController, GoalControlSnapshot, ThreadGoal } from "../src/control.ts";
import { goalHarness, goalRecord, NOW, runtimeSkipReason, runtimeSupported, setRecord, type GoalHarness } from "./harness.ts";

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

describe.skipIf(!runtimeSupported)(`public control contracts${runtimeSupported ? "" : ` (${runtimeSkipReason})`}`, () => {
  it("exports version 1 and the exact controller/snapshot types", async () => {
    const path = "../src/control.ts";
    const api = await import(/* @vite-ignore */ path);
    expect(api.GOAL_CONTROL_API_VERSION).toBe(1);
    expectTypeOf<GoalController["create"]>().toEqualTypeOf<(objective: string, tokenBudget?: number | null) => ReturnType<GoalController["editObjective"]>>();
    expectTypeOf<GoalControlSnapshot["goal"]>().toEqualTypeOf<DeepReadonly<ThreadGoal> | null>();
    expectTypeOf<GoalControlSnapshot["continuation"]>().toEqualTypeOf<Readonly<{ queued: boolean; running: boolean; autoResumeScheduled: boolean }>>();
    expectTypeOf<DeepReadonly<ThreadGoal>["usage"]>().toEqualTypeOf<{ readonly tokensUsed: number; readonly activeSeconds: number }>();
  });

  it("creates, inspects, edits, pauses and clears headlessly without an initial model turn", async () => {
    const h = host();
    await h.start();
    const initial = h.snapshot();
    expect(initial).toEqual({ revision: 0, lifecycle: "ready", goal: null, liveActiveSeconds: 0, continuation: { queued: false, running: false, autoResumeScheduled: false } });
    const created = h.controller().create("  Ship a tested feature  ", 500_000);
    expect(created).toEqual({ ok: true, snapshot: h.snapshot() });
    expect(h.snapshot().goal).toMatchObject({ objective: "Ship a tested feature", tokenBudget: 500_000, usage: { tokensUsed: 0, activeSeconds: 0 }, status: "active" });
    expect(h.controller().editObjective("Updated task").ok).toBe(true);
    expect(h.controller().pause().ok).toBe(true);
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.controller().clear()).toEqual({ ok: true, snapshot: h.snapshot() });
    expect(h.snapshot().goal).toBeNull();
    expect(h.queue).toHaveLength(0);
    expect(h.providerInputs).toHaveLength(0);
    expect(h.forbiddenDialog).not.toHaveBeenCalled();
    expect(h.tools.has("edit_goal")).toBe(false);
    expect([...h.tools.keys()].sort()).toEqual(["create_goal", "get_goal", "update_goal"]);
  });

  it.each([undefined, null])("omitted/null budget %s means native unlimited tokens, not money", async (budget) => {
    const h = host();
    await h.start();
    expect(h.controller().create("Unlimited native goal", budget).ok).toBe(true);
    expect(h.snapshot().goal?.tokenBudget).toBeNull();
    expect(h.snapshot().goal?.usage).toEqual({ tokensUsed: 0, activeSeconds: 0 });
  });

  it.each([0, -1, 1, 499_999, 500_000.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])("rejects invalid native budget %s without writes/events/revision", async (budget) => {
    const h = host();
    await h.start();
    const listener = vi.fn();
    h.controller().subscribe(listener);
    const before = h.snapshot();
    expect(h.controller().create("Task", budget)).toMatchObject({ ok: false, code: "invalid_budget" });
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", ""], ["whitespace", " \n\t "], ["over limit", "x".repeat(8001)],
  ])("rejects %s objective without mutation", async (_label, objective) => {
    const h = host();
    await h.start();
    const before = h.snapshot();
    expect(h.controller().create(objective)).toMatchObject({ ok: false, code: "invalid_objective" });
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toHaveLength(0);
  });

  it("honors the native environment token-budget policy, including disabled", async () => {
    vi.stubEnv("PI_CODEX_GOAL_TOKEN_BUDGET_POLICY", "disabled");
    const h = host();
    await h.start();
    expect(h.controller().create("Explicit budget", 500_000)).toMatchObject({ ok: false, code: "invalid_budget" });
    expect(h.controller().create("No explicit budget").ok).toBe(true);
    expect(h.snapshot().goal?.tokenBudget).toBeNull();
  });

  it.each(["active", "paused", "blocked", "waiting", "budgetLimited", "complete"] as const)("API create refuses any existing %s record; native create still replaces complete", async (status) => {
    const original = goalRecord({ status });
    const h = host([setRecord(original)]);
    h.contextState.idle = false;
    await h.start();
    const before = h.snapshot();
    expect(h.controller().create("New identity")).toMatchObject({ ok: false, code: "goal_exists" });
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toHaveLength(0);
    if (status === "complete") {
      await h.tool("create_goal", { objective: "Native replacement" });
      expect(h.snapshot().goal?.goalId).not.toBe(original.goalId);
      expect(h.snapshot().goal?.usage).toEqual({ tokensUsed: 0, activeSeconds: 0 });
    }
  });

  it.each(["active", "waiting"] as const)("pauses %s and cancels future owned work", async (status) => {
    const h = host([setRecord(goalRecord({ status }))]);
    h.contextState.idle = false;
    await h.start();
    expect(h.controller().pause()).toEqual({ ok: true, snapshot: h.snapshot() });
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.snapshot().continuation).toEqual({ queued: false, running: false, autoResumeScheduled: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.queue).toHaveLength(0);
  });

  it.each(["paused", "blocked", "budgetLimited", "complete"] as const)("pause rejects %s without changing state", async (status) => {
    const h = host([setRecord(goalRecord({ status }))]);
    await h.start();
    const before = h.snapshot();
    expect(h.controller().pause()).toMatchObject({ ok: false, code: "invalid_transition" });
    expect(h.snapshot()).toEqual(before);
    expect(h.writes).toHaveLength(0);
  });

  it("reports no_goal for edit/pause while clear is a write-free success", async () => {
    const h = host();
    await h.start();
    expect(h.controller().editObjective("Nothing to edit")).toMatchObject({ ok: false, code: "no_goal" });
    expect(h.controller().pause()).toMatchObject({ ok: false, code: "no_goal" });
    expect(h.controller().clear()).toEqual({ ok: true, snapshot: h.snapshot() });
    expect(h.snapshot().revision).toBe(0);
    expect(h.writes).toHaveLength(0);
  });

  it("clear emits/persists once, API repetition is silent, native repetition warns without writing", async () => {
    const original = goalRecord();
    const h = host([setRecord(original)]);
    await h.start();
    const listener = vi.fn();
    h.controller().subscribe(listener);
    const before = h.snapshot().revision;
    expect(h.controller().clear().ok).toBe(true);
    expect(h.writes).toEqual([{ version: 1, kind: "clear", source: "runtime", clearedGoalId: original.goalId, at: NOW / 1000 }]);
    expect(h.snapshot().revision).toBe(before + 1);
    expect(listener).toHaveBeenCalledOnce();
    const cleared = h.snapshot();
    expect(h.controller().clear()).toEqual({ ok: true, snapshot: cleared });
    expect(h.snapshot()).toEqual(cleared);
    expect(listener).toHaveBeenCalledOnce();
    await h.command("clear");
    await h.command("clear");
    expect(h.notify.mock.calls.filter(([text]) => /no goal/i.test(text))).toHaveLength(2);
    expect(h.writes).toHaveLength(1);
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("unexpected persistence failure returns operation_failed and fails closed on continuation", async () => {
    const h = host();
    await h.start();
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("transcript unavailable"); });
    expect(h.controller().create("Must not dispatch")).toMatchObject({ ok: false, code: "operation_failed", message: expect.any(String) });
    await h.emit("agent_end", { messages: [] });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.queue).toHaveLength(0);
    expect(h.providerInputs).toHaveLength(0);
  });
});
