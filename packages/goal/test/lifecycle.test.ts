import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GoalControlResult, GoalControlSnapshot } from "../src/control.ts";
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

describe.skipIf(!runtimeSupported)(`observation and lifecycle${runtimeSupported ? "" : ` (${runtimeSkipReason})`}`, () => {
  it("readiness follows reconstruction, and precedes every autonomous delivery", async () => {
    const original = goalRecord({ status: "active" });
    const h = host([setRecord(original)]);
    const observed: GoalControlSnapshot[] = [];
    await h.start({ onReady(controller) {
      expect(controller.snapshot().goal).toEqual(original);
      expect(h.queue).toHaveLength(0);
      controller.subscribe((snapshot: GoalControlSnapshot) => observed.push(snapshot));
      controller.pause(); // A host can install policy before any startup work runs.
    } });
    expect(h.ready).toHaveLength(1);
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(observed.length).toBeGreaterThan(0);
    expect(h.queue).toHaveLength(0);
  });

  it("a host create during readiness does not become an initial autonomous model turn", async () => {
    const h = host();
    await h.start({ onReady(controller) { controller.create("Host-created goal"); } });
    expect(h.snapshot().goal?.objective).toBe("Host-created goal");
    expect(h.queue).toHaveLength(0);
  });

  it("a throwing readiness callback fails closed without automatic continuation", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    const onReady = vi.fn(() => { throw new Error("host initialization failed"); });
    const onDispose = vi.fn();
    await h.start({ onReady, onDispose }).catch(() => undefined);
    expect(onReady).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.queue).toHaveLength(0);
    expect(h.providerInputs).toHaveLength(0);
    await h.shutdown();
    expect(h.snapshot().lifecycle).toBe("disposed");
    expect(onDispose).toHaveBeenCalledOnce();
  });

  it("subscriptions are non-immediate, isolated, deep-cloned and safely removable", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const seen: GoalControlSnapshot[] = [];
    const broken = vi.fn(() => { throw new Error("listener failed"); });
    const removeBroken = h.controller().subscribe(broken);
    h.controller().subscribe((snapshot: GoalControlSnapshot) => {
      try { (snapshot.goal!.usage as { tokensUsed: number }).tokensUsed = 999_999; } catch { /* freezing is allowed */ }
    });
    const listener = vi.fn((snapshot: GoalControlSnapshot) => seen.push(snapshot));
    const unsubscribe = h.controller().subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    const read = h.snapshot();
    try { (read.goal!.usage as { tokensUsed: number }).tokensUsed = 888_888; } catch { /* freezing is allowed */ }
    expect(h.snapshot().goal?.usage.tokensUsed).toBe(1234);
    expect(h.controller().editObjective("First observed edit").ok).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
    expect(seen[0]?.goal?.usage.tokensUsed).toBe(1234);
    expect(h.snapshot().goal?.usage.tokensUsed).toBe(1234);
    const first = structuredClone(seen[0]);
    expect(h.controller().editObjective("Second observed edit").ok).toBe(true);
    expect(seen[0]).toEqual(first);
    removeBroken(); removeBroken(); unsubscribe(); unsubscribe();
    expect(h.controller().editObjective("Unsubscribed edit").ok).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(h.writes).toHaveLength(3);
  });

  it("serializes reentrant listener edits without mixing revisions between listeners", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const seen: GoalControlSnapshot[] = [];
    h.controller().subscribe((snapshot) => {
      if (snapshot.goal?.objective === "First edit") h.controller().editObjective("Reentrant edit");
    });
    h.controller().subscribe((snapshot) => seen.push(snapshot));
    h.controller().editObjective("First edit");
    expect(seen.map((snapshot) => snapshot.goal?.objective)).toEqual(["First edit", "Reentrant edit"]);
    expect(seen[1]!.revision).toBeGreaterThan(seen[0]!.revision);
    expect(h.snapshot().goal?.objective).toBe("Reentrant edit");
  });

  it("explicit reads interpolate time without changing stored usage, revision or scheduling subscriber ticks", async () => {
    const original = goalRecord({ status: "active" });
    const h = host([setRecord(original)]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    const timers = vi.getTimerCount();
    const listener = vi.fn();
    h.controller().subscribe(listener);
    const before = h.snapshot();
    expect(vi.getTimerCount()).toBe(timers);
    vi.setSystemTime(NOW + 2500); // Sample the clock without delivering unrelated native timers.
    const sampled = h.snapshot();
    expect(sampled.liveActiveSeconds).toBe(original.usage.activeSeconds + 2);
    expect(sampled.goal?.usage).toEqual(original.usage);
    expect(sampled.revision).toBe(before.revision);
    expect(h.writes).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("deferred in-memory accounting is observed before flush and is flushed on shutdown", async () => {
    const original = goalRecord({ status: "active" });
    const h = host([setRecord(original)]);
    h.contextState.idle = false;
    await h.start();
    // Establish the native persistence throttle before sampling further active time.
    expect(h.controller().editObjective("Accounting objective").ok).toBe(true);
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    const listener = vi.fn();
    h.controller().subscribe(listener);
    const writes = h.writes.length;
    vi.setSystemTime(NOW + 2000);
    await h.emit("tool_execution_end", { toolCallId: "work", toolName: "bash", args: {}, result: {}, isError: false });
    expect(h.snapshot().goal?.usage.activeSeconds).toBe(39);
    expect(listener).toHaveBeenCalled();
    expect(h.writes).toHaveLength(writes);
    await h.shutdown();
    expect((await h.replay())?.usage.activeSeconds).toBe(39);
    expect(h.snapshot().lifecycle).toBe("disposed");
  });

  it("tree rebuild uses the new context atomically and rejects reentrant mutation as not_ready", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const next = goalRecord({ goalId: "other-branch-goal", objective: "Selected branch" });
    h.contextState.branch = [setRecord(next)];
    const fresh = h.makeContext();
    h.setContext(fresh);
    let during: GoalControlResult | undefined;
    vi.mocked(fresh.sessionManager.getBranch).mockImplementationOnce(() => {
      during = h.controller().editObjective("Must not write during reconstruction");
      return h.contextState.branch;
    });
    const listener = vi.fn();
    h.controller().subscribe(listener);
    await h.emit("session_tree", { oldLeafId: null, newLeafId: h.contextState.branch[0]!.id });
    expect(during).toMatchObject({ ok: false, code: "not_ready" });
    expect(h.snapshot().goal).toEqual(next);
    expect(listener).toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
    expect(h.controller().editObjective("Edit selected branch").ok).toBe(true);
    expect((await h.replay())?.goalId).toBe(next.goalId);
    expect((await h.replay())?.objective).toBe("Edit selected branch");
    expect(h.ready).toHaveLength(1); // Tree navigation retains the controller.
  });

  it("late events from a retired tree context cannot reconstruct or mutate the selected branch", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const previousContext = h.ctx();
    const previousBranch = structuredClone(h.contextState.branch);
    h.contextState.branch = [setRecord(goalRecord({ goalId: "selected-goal", objective: "Selected branch" }))];
    const selectedContext = h.makeContext();
    h.setContext(selectedContext);
    await h.emit("session_tree");
    const selectedSnapshot = h.snapshot();
    vi.mocked(previousContext.sessionManager.getBranch).mockReturnValue(previousBranch);
    await h.emit("session_tree", {}, previousContext);
    await h.emit("turn_end", { turnIndex: 0, message: { role: "assistant", usage: { input: 99, output: 99 } } }, previousContext);
    expect(h.snapshot()).toEqual(selectedSnapshot);
    expect(h.writes).toHaveLength(0);
  });

  it("irrecoverably changed session identity disposes the controller rather than writing to the replacement", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    h.contextState.sessionId = "a-replaced-session-without-lifecycle-event";
    expect(h.controller().editObjective("Wrong session")).toMatchObject({ ok: false, code: "disposed" });
    expect(h.snapshot().lifecycle).toBe("disposed");
    expect(h.writes).toHaveLength(0);
  });

  it("dispose invalidates old controls/listeners once, and a new instance supplies a new controller", async () => {
    const h = host([setRecord(goalRecord())]);
    const onDispose = vi.fn();
    await h.start({ onDispose });
    const old = h.controller();
    const listener = vi.fn();
    const unsubscribe = old.subscribe(listener);
    await h.shutdown();
    expect(onDispose).toHaveBeenCalledOnce();
    const notificationsAtDisposal = listener.mock.calls.length;
    const disposedSnapshot = old.snapshot();
    expect(disposedSnapshot.lifecycle).toBe("disposed");
    for (const mutate of [() => old.create("No"), () => old.editObjective("No"), () => old.pause(), () => old.clear()]) {
      expect(mutate()).toMatchObject({ ok: false, code: "disposed" });
    }
    old.subscribe(listener)(); unsubscribe(); unsubscribe();
    await h.emit("agent_end", { messages: [] });
    await vi.advanceTimersByTimeAsync(5000);
    expect(old.snapshot()).toEqual(disposedSnapshot);
    expect(listener).toHaveBeenCalledTimes(notificationsAtDisposal);
    expect(onDispose).toHaveBeenCalledOnce();
    const resumed = host(structuredClone(h.contextState.branch));
    await resumed.start({}, false, "resume");
    expect(resumed.controller()).not.toBe(old);
    expect(resumed.ready).toHaveLength(1);
    expect(resumed.snapshot().lifecycle).toBe("ready");
  });

  it.each([false, "throw"] as const)("continuationAllowed=%s blocks startup and command resume without starting provider work", async (decision) => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    const guard = vi.fn(() => { if (decision === "throw") throw new Error("policy unavailable"); return decision; });
    await h.start({ continuationAllowed: guard });
    expect(guard).toHaveBeenCalled();
    expect(h.snapshot().goal?.status).toBe("paused");
    await h.command("resume");
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.queue).toHaveLength(0);
    expect(h.providerInputs).toHaveLength(0);
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("guard is rechecked at delivery, and clear cancels an already queued delivery", async () => {
    for (const operation of ["deny", "clear"] as const) {
      let allowed = true;
      const h = host([setRecord(goalRecord({ status: "active" }))]);
      await h.start({ continuationAllowed: () => allowed });
      expect(h.queue).toHaveLength(1);
      if (operation === "clear") expect(h.controller().clear().ok).toBe(true);
      else allowed = false;
      await h.dispatchNext();
      expect(h.providerInputs).toHaveLength(0);
      expect(h.snapshot().goal?.status ?? null).toBe(operation === "clear" ? null : "paused");
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.queue).toHaveLength(0);
    }
  });

  it("clear does not abort current work; a late completion cannot resurrect cleared state", async () => {
    const h = host();
    await h.start();
    await h.command("Original objective");
    await h.dispatchNext();
    expect(h.snapshot().continuation.running).toBe(true);
    expect(h.controller().clear().ok).toBe(true);
    expect(h.snapshot().goal).toBeNull();
    expect(h.snapshot().liveActiveSeconds).toBe(0);
    expect(h.snapshot().continuation.running).toBe(true);
    expect(h.abort).not.toHaveBeenCalled();
    h.contextState.idle = true;
    await h.emit("agent_end", { messages: [] });
    expect(h.snapshot().continuation.running).toBe(false);
    expect(h.snapshot().goal).toBeNull();
    expect(h.queue).toHaveLength(0);
    expect(h.providerInputs).toHaveLength(1);
  });

  it.each(["reload", "resume", "fork"])("%s reconstructs an undelivered edit from history and satisfies its refresh exactly once", async (reason) => {
    const original = host();
    await original.start();
    await original.command("Original objective");
    await original.dispatchNext(); // Establish an actually delivered full-objective baseline.
    expect(original.controller().editObjective("First same-second edit").ok).toBe(true);
    expect(original.controller().editObjective("Surviving edited objective").ok).toBe(true);
    expect(original.queue).toHaveLength(0); // Restoration must not invent an edit turn.
    await original.shutdown();
    const restored = host(structuredClone(original.contextState.branch));
    await restored.start({}, false, reason);
    expect(restored.queue).toHaveLength(1); // Only native active-goal continuation.
    const delivery = await restored.dispatchNext();
    expect(providerText(restored)).toContain("<untrusted_objective>\nSurviving edited objective\n</untrusted_objective>");
    expect(providerText(restored)).not.toContain("Original objective");
    expect(delivery.details.objectiveRefresh).toBe(true);
    await restored.shutdown();
    const satisfied = host(structuredClone(restored.contextState.branch));
    await satisfied.start({}, false, reason);
    const ordinary = await satisfied.dispatchNext();
    expect(providerText(satisfied)).not.toContain("<untrusted_objective>");
    expect(ordinary.details.objectiveRefresh).not.toBe(true);
  });

  it("publishes owned queue changes before dispatch, and listener changes cannot skip other listeners", async () => {
    const h = host();
    const seen: GoalControlSnapshot[] = [];
    const queueNotificationSendCounts: number[] = [];
    await h.start({ onReady(controller) {
      controller.subscribe((snapshot) => {
        if (snapshot.continuation.queued) queueNotificationSendCounts.push(h.pi.sendMessage.mock.calls.length);
      });
      controller.subscribe((snapshot) => seen.push(snapshot));
    } });
    await h.command("Observed objective");
    expect(queueNotificationSendCounts[0]).toBe(0);
    expect(seen.some((snapshot) => snapshot.continuation.queued)).toBe(true);
    const queuedRevision = h.snapshot().revision;
    await h.dispatchNext();
    expect(h.snapshot().revision).toBeGreaterThan(queuedRevision);
    expect(seen.at(-1)?.continuation).toMatchObject({ queued: false, running: true });
  });

  it("denied policy preserves inactive states and blocks tool/command starts and waiting reactivation", async () => {
    for (const status of ["paused", "blocked", "budgetLimited", "complete", "waiting"] as const) {
      const h = host([setRecord(goalRecord({ status }))]);
      await h.start({ continuationAllowed: () => false });
      expect(h.snapshot().goal?.status).toBe(status === "waiting" ? "paused" : status);
      await h.command("resume");
      expect(h.queue).toHaveLength(0);
      expect(h.snapshot().goal?.status).toBe(status === "waiting" ? "paused" : status);
    }
    const h = host();
    await h.start({ continuationAllowed: () => false });
    await h.command("Must not dispatch");
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.queue).toHaveLength(0);
    await h.tool("create_goal", { objective: "Tool start", replace_existing: true });
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.queue).toHaveLength(0);
  });

  it("denial at an existing continuation timer or provider-limit retry prevents future work", async () => {
    for (const recovery of [false, true]) {
      let allowed = true;
      const h = host([setRecord(goalRecord({ status: "active" }))]);
      h.contextState.idle = false;
      await h.start({ continuationAllowed: () => allowed });
      if (recovery) {
        await h.emit("agent_end", { messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "Monthly usage limit reached" }] });
        expect(h.snapshot().continuation.autoResumeScheduled).toBe(true);
      }
      allowed = false;
      h.contextState.idle = true;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(h.snapshot().goal?.status).toBe("paused");
      expect(h.snapshot().continuation.autoResumeScheduled).toBe(false);
      expect(h.queue).toHaveLength(0);
      expect(h.providerInputs).toHaveLength(0);
      expect(h.abort).not.toHaveBeenCalled();
    }
  });

  it("notifies recovery-schedule changes independently of persisted goal changes", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    const seen: GoalControlSnapshot[] = [];
    h.controller().subscribe((snapshot) => seen.push(snapshot));
    await h.emit("agent_end", { messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "Monthly usage limit reached" }] });
    expect(seen.at(-1)?.continuation.autoResumeScheduled).toBe(true);
    const before = h.snapshot();
    const writes = h.writes.length;
    await h.command("resume cancel");
    expect(h.writes).toHaveLength(writes);
    expect(h.snapshot().revision).toBeGreaterThan(before.revision);
    expect(seen.at(-1)?.continuation.autoResumeScheduled).toBe(false);
  });

  it("denial prevents compaction fallback and waiting reactivation without aborting external input", async () => {
    let allowed = true;
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start({ continuationAllowed: () => allowed });
    await h.dispatchNext();
    await h.emit("session_compact", { willRetry: true });
    allowed = false;
    h.contextState.idle = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.queue).toHaveLength(0);
    expect(h.abort).not.toHaveBeenCalled();

    allowed = true;
    await h.command("resume");
    await h.dispatchNext();
    await h.tool("update_goal", { status: "waiting", reason: "Named child will deliver its result" });
    expect(h.snapshot().goal?.status).toBe("waiting");
    allowed = false;
    await h.emit("message_start", { message: { role: "custom", customType: "external-result", content: "Result", timestamp: NOW } });
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("session_tree restores only the selected branch and combines edit with compaction refresh", async () => {
    const original = host();
    await original.start();
    await original.command("Original objective");
    await original.dispatchNext();
    const baseline = structuredClone(original.contextState.branch);
    original.controller().editObjective("Abandoned edit");
    const selectedGoal = goalRecord({ ...original.snapshot().goal!, objective: "Selected branch edit", status: "paused" });
    const compaction = {
      type: "compaction", id: "compact-one", parentId: baseline.at(-1)!.id,
      timestamp: new Date(NOW).toISOString(), summary: "Summary", firstKeptEntryId: baseline[0]!.id, tokensBefore: 100,
    } as const;
    original.contextState.branch = [...baseline, compaction, setRecord(selectedGoal)];
    original.contextState.idle = true;
    await original.emit("session_tree");
    expect(original.queue).toHaveLength(0); // Restoring an edit never starts a paused goal.
    await original.command("resume");
    const delivered = await original.dispatchNext();
    expect(delivered.details.objectiveRefresh).toBe(true);
    expect(providerText(original)).toContain("Selected branch edit");
    expect(providerText(original)).not.toContain("Abandoned edit");
    await original.shutdown();
    const rebuilt = host(structuredClone(original.contextState.branch));
    await rebuilt.start();
    const compact = await rebuilt.dispatchNext();
    expect(compact.details.objectiveRefresh).not.toBe(true);
  });

  it("conservatively refreshes with no reliable delivery baseline and ignores cleared/other-ID history", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start();
    const first = await h.dispatchNext();
    expect(first.details.objectiveRefresh).toBe(true);
    expect(providerText(h)).toContain("Original objective");
    h.controller().editObjective("Discarded edit");
    h.controller().clear();
    h.controller().create("Unrelated objective");
    await h.shutdown();
    const restored = host(structuredClone(h.contextState.branch));
    await restored.start();
    await restored.dispatchNext();
    expect(providerText(restored)).toContain("Unrelated objective");
    expect(providerText(restored)).not.toContain("Discarded edit");
    expect(providerText(restored)).not.toContain("Original objective");
  });

  it("rechecks policy at the provider boundary after delivery observers run", async () => {
    let allowed = true;
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start({ continuationAllowed: () => allowed });
    h.controller().subscribe((snapshot) => {
      if (!snapshot.continuation.queued && snapshot.continuation.running) allowed = false;
    });
    await h.dispatchNext();
    expect(h.providerInputs).toHaveLength(0);
    expect(h.snapshot().goal?.status).toBe("paused");
  });

  it("rechecks policy between finalized message persistence and the first provider call", async () => {
    let allowed = true;
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start({ continuationAllowed: () => allowed });
    await h.dispatchNext(() => { allowed = false; });
    expect(h.providerInputs).toHaveLength(0);
    expect(h.snapshot().goal?.status).toBe("paused");
  });

  it.each(["clear", "deny", "failure"] as const)("%s at the provider boundary never aborts unrelated input batched before the owned message", async (operation) => {
    let allowed = true;
    const h = host();
    await h.start({ continuationAllowed: () => allowed });
    await h.command("Owned objective");
    const owned = h.queue.shift()!;
    const external = { role: "user", content: "Keep the unrelated user task", timestamp: NOW };
    await h.emit("agent_start");
    await h.emit("message_start", { message: external });
    await h.emit("message_end", { message: external });
    await h.emit("message_start", { message: owned });
    const finalized = await h.emit("message_end", { message: owned });
    if (operation === "clear") h.controller().clear();
    if (operation === "deny") allowed = false;
    if (operation === "failure") {
      h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("storage unavailable"); });
      expect(h.controller().editObjective("Failed edit")).toMatchObject({ ok: false, code: "operation_failed" });
    }
    const messages = [external, finalized.message];
    expect(await h.emit("context", { messages })).toBeUndefined();
    expect(messages[0]).toEqual(external);
    expect(h.abort).not.toHaveBeenCalled();
    await h.emit("agent_end", { messages: [] });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.queue).toHaveLength(0);
  });

  it("observer edits at delivery finalization reach the provider and survive a rebuild as satisfied", async () => {
    const h = host();
    await h.start();
    await h.command("Before observer edit");
    const unsubscribe = h.controller().subscribe((snapshot) => {
      if (!snapshot.continuation.queued && snapshot.continuation.running && snapshot.goal?.objective !== "Observer edit") {
        h.controller().editObjective("Observer edit");
      }
    });
    await h.dispatchNext();
    unsubscribe();
    expect(providerText(h)).toContain("Observer edit");
    expect(providerText(h)).not.toContain("Before observer edit");
    await h.shutdown();
    const restored = host(structuredClone(h.contextState.branch));
    await restored.start();
    const delivery = await restored.dispatchNext();
    expect(delivery.details.objectiveRefresh).not.toBe(true);
  });

  it.each([false, "throw"] as const)("policy %s denies new continuation, not native budget wrap-up steering of current work", async (decision) => {
    let allowed = true;
    const h = host([setRecord(goalRecord({ status: "active", usage: { tokensUsed: 499_999, activeSeconds: 37 } }))]);
    h.contextState.idle = false;
    await h.start({ continuationAllowed: () => {
      if (!allowed && decision === "throw") throw new Error("policy unavailable");
      return allowed;
    } });
    await h.emit("agent_start");
    await h.emit("turn_start", { turnIndex: 0, timestamp: NOW });
    allowed = false;
    await h.emit("turn_end", { turnIndex: 0, message: { role: "assistant", stopReason: "toolUse", usage: { input: 1, output: 1 } } });
    expect(h.snapshot().goal?.status).toBe("budgetLimited");
    expect(h.pi.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ details: { kind: "budget_limit", goalId: "goal-original" } }),
      { triggerTurn: true, deliverAs: "steer" },
    );
    await h.emit("agent_end", { messages: [] });
    await h.command("resume");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(h.pi.sendMessage).toHaveBeenCalledOnce();
    expect(h.snapshot().continuation).toMatchObject({ queued: false, autoResumeScheduled: false });
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("a denied policy never aborts current work", async () => {
    let allowed = true;
    const h = host();
    await h.start({ continuationAllowed: () => allowed });
    await h.command("Current work");
    await h.dispatchNext();
    allowed = false;
    await h.emit("tool_execution_end", { toolCallId: "work", toolName: "bash", args: {}, result: {}, isError: false });
    expect(h.abort).not.toHaveBeenCalled();
    await h.emit("agent_end", { messages: [] });
    expect(h.snapshot().goal?.status).toBe("paused");
    expect(h.abort).not.toHaveBeenCalled();
    expect(h.queue).toHaveLength(0);
  });

  it.each(["queued", "other-goal", "old-payload"] as const)("does not mistake %s full-objective metadata for a satisfied selected objective", async (variant) => {
    const original = host();
    await original.start();
    await original.command("Original <objective> & data");
    await original.dispatchNext();
    const branch = structuredClone(original.contextState.branch);
    const delivered = branch.findLast((entry) => entry.type === "custom_message");
    if (!delivered || delivered.type !== "custom_message") throw new Error("missing native delivery fixture");
    if (variant === "queued") (delivered.details as { lifecycle: string }).lifecycle = "queued";
    if (variant === "other-goal") (delivered.details as { goalId: string }).goalId = "an-unrelated-goal";
    if (variant === "old-payload") branch.push(setRecord(goalRecord({ ...original.snapshot().goal!, objective: "Edited <objective> & data" })));
    const h = host(branch);
    await h.start();
    const refreshed = await h.dispatchNext();
    expect(refreshed.details.objectiveRefresh).toBe(true);
    expect(providerText(h)).toContain(variant === "old-payload" ? "Edited &lt;objective&gt; &amp; data" : "Original &lt;objective&gt; &amp; data");
  });

  it("does not repeat a restored refresh when multiple same-second edits return to the delivered objective", async () => {
    const original = host();
    await original.start();
    await original.command("Original <objective> & data");
    await original.dispatchNext();
    original.controller().editObjective("Temporary edit");
    original.controller().editObjective("Original <objective> & data");
    const h = host(structuredClone(original.contextState.branch));
    await h.start();
    const delivery = await h.dispatchNext();
    expect(delivery.details.objectiveRefresh).not.toBe(true);
    expect(providerText(h)).not.toContain("<untrusted_objective>");
  });

  it("shutdown disposes in finally even if deferred persistence fails", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    const onDispose = vi.fn();
    await h.start({ onDispose });
    vi.setSystemTime(NOW + 2000);
    h.pi.appendEntry.mockImplementation(() => { throw new Error("storage unavailable"); });
    await expect(h.shutdown()).rejects.toThrow("storage unavailable");
    expect(h.snapshot().lifecycle).toBe("disposed");
    expect(h.controller().clear()).toMatchObject({ ok: false, code: "disposed" });
    expect(onDispose).toHaveBeenCalledOnce();
  });

  it("stale events and queued deliveries after shutdown cannot mutate or revive the disposed controller", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    const onDispose = vi.fn();
    await h.start({ onDispose });
    expect(h.queue).toHaveLength(1);
    await h.shutdown();
    const snapshot = h.snapshot();
    await h.dispatchNext();
    await h.emit("session_tree");
    expect(h.snapshot()).toEqual(snapshot);
    // A forced old-runner drain is inert, not grounds for aborting a native run.
    expect(providerText(h)).not.toContain("Original objective");
    expect(h.abort).not.toHaveBeenCalled();
    expect(onDispose).toHaveBeenCalledOnce();
  });

  it("a disposed queued message cannot abort unrelated native work in the same context", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start();
    const queued = h.queue.shift()!;
    await h.shutdown();
    const snapshot = h.snapshot();
    await h.emit("message_start", { message: queued });
    const cancelled = await h.emit("message_end", { message: queued });
    expect(cancelled.message.content).not.toContain("Original objective");
    expect(cancelled.message.details).toMatchObject({ kind: "stale_continuation", lifecycle: "cancelled" });
    const external = { role: "user", content: "Keep the user's current work", timestamp: NOW };
    await h.emit("message_start", { message: external });
    const messages = [cancelled.message, external];
    expect(await h.emit("context", { messages })).toBeUndefined();
    expect(messages[1]).toEqual(external);
    expect(h.abort).not.toHaveBeenCalled();
    expect(h.snapshot()).toEqual(snapshot);
  });

  it("external work without an owned goal delivery is not reported as running continuation", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    await h.emit("agent_start");
    await h.emit("message_start", { message: { role: "user", content: "An ordinary user task", timestamp: NOW } });
    expect(h.snapshot().continuation.running).toBe(false);
  });

  it("independent extension instances have no global controller/state/subscription singleton", async () => {
    const left = host();
    const right = host();
    await left.start(); await right.start();
    const listener = vi.fn();
    right.controller().subscribe(listener);
    expect(left.controller().create("Left goal").ok).toBe(true);
    expect(right.snapshot().goal).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    expect(right.writes).toHaveLength(0);
    await left.shutdown();
    expect(right.controller().create("Right still ready").ok).toBe(true);
    expect(right.snapshot().goal?.objective).toBe("Right still ready");
  });
});
