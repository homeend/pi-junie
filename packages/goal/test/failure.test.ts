import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

function expectFailed(h: GoalHarness) {
  const before = h.snapshot();
  for (const mutate of [() => h.controller().create("No"), () => h.controller().editObjective("No"), () => h.controller().pause(), () => h.controller().clear()]) {
    expect(mutate()).toMatchObject({ ok: false, code: "operation_failed" });
  }
  expect(h.snapshot()).toEqual(before);
  expect(h.snapshot().continuation).toMatchObject({ queued: false, autoResumeScheduled: false });
  expect(h.notify.mock.calls.filter(([text]) => text === "Goal operation failed; owned continuation is disabled until reload.")).toHaveLength(1);
  expect(h.notify.mock.calls.some(([text]) => String(text).includes("private storage detail"))).toBe(false);
  expect(h.abort).not.toHaveBeenCalled();
}

async function expectNoFutureDispatch(h: GoalHarness) {
  const sends = h.pi.sendMessage.mock.calls.length;
  h.contextState.idle = true;
  await h.emit("agent_end", { messages: [] });
  await vi.advanceTimersByTimeAsync(300_000);
  expect(h.pi.sendMessage).toHaveBeenCalledTimes(sends);
  expect(h.providerInputs).toHaveLength(0);
  expectFailed(h);
}

describe.skipIf(!runtimeSupported)(`native failure boundaries${runtimeSupported ? "" : ` (${runtimeSkipReason})`}`, () => {
  it.each(["create", "pause", "resume", "edit", "clear"] as const)("native command %s persistence failure fails closed without success feedback", async (operation) => {
    const h = host(operation === "create" ? [] : [setRecord(goalRecord({ status: operation === "pause" ? "active" : "paused" }))]);
    h.contextState.idle = false;
    await h.start();
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    await expect(h.command(operation === "create" ? "Native new objective" : operation === "edit" ? "edit Native edit" : operation)).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expectFailed(h);
    await expectNoFutureDispatch(h);
    await expect(h.command("edit Must stay disabled")).rejects.toThrow();
    expectFailed(h);
  });

  it.each(["create", "replace", "complete", "blocked", "waiting"] as const)("native tool %s persistence failure fails closed", async (operation) => {
    const h = host(operation === "create" ? [] : [setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    const call = operation === "create" || operation === "replace"
      ? h.tool("create_goal", { objective: "Native tool objective", replace_existing: operation === "replace" })
      : h.tool("update_goal", { status: operation, reason: "Named child will deliver the result" });
    await expect(call).rejects.toThrow();
    expect(h.writes).toHaveLength(0);
    expectFailed(h);
    await expectNoFutureDispatch(h);
    await expect(h.tool("create_goal", { objective: "Must stay disabled", replace_existing: true })).rejects.toThrow();
    expectFailed(h);
  });

  it.each(["command", "tool"] as const)("%s create cannot report success when the policy-denied pause fails to persist", async (path) => {
    const h = host();
    await h.start({ continuationAllowed: () => false });
    const append = h.pi.appendEntry.getMockImplementation()!;
    h.pi.appendEntry.mockImplementationOnce(append).mockImplementationOnce(() => { throw new Error("private storage detail"); });
    await expect(path === "command" ? h.command("Denied native goal") : h.tool("create_goal", { objective: "Denied native goal" })).rejects.toThrow();
    expect(h.writes).toHaveLength(1); // The native create succeeded; its consequent pause did not.
    expectFailed(h);
    await expectNoFutureDispatch(h);
  });

  it("a failed API edit emits only one failure diagnostic", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    expect(h.controller().editObjective("Failed API edit")).toMatchObject({ ok: false, code: "operation_failed" });
    expectFailed(h);
  });

  it("native edit checks session validity before mutation", async () => {
    const h = host([setRecord(goalRecord())]);
    await h.start();
    const before = h.snapshot().goal;
    h.contextState.sessionId = "replacement-session";
    await expect(h.command("edit Must not cross sessions")).rejects.toThrow("replaced");
    expect(h.snapshot().goal).toEqual(before);
    expect(h.snapshot().lifecycle).toBe("disposed");
    expect(h.writes).toHaveLength(0);
    expect(h.controller().clear()).toMatchObject({ ok: false, code: "disposed" });
  });

  it("native command dispatch failure disables future owned work", async () => {
    const h = host();
    await h.start();
    h.pi.sendMessage.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    await expect(h.command("Native dispatch failure")).rejects.toThrow();
    expectFailed(h);
    await expectNoFutureDispatch(h);
  });

  it.each(["continuation", "compaction", "provider-limit"] as const)("%s timer dispatch failure fails closed without an uncaught timer error", async (path) => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    if (path === "compaction") await h.emit("session_compact", { willRetry: true });
    if (path === "provider-limit") {
      await h.emit("agent_end", { messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "Monthly usage limit reached" }] });
    }
    h.pi.sendMessage.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    h.contextState.idle = true;
    await vi.advanceTimersByTimeAsync(300_000); // A thrown timer error must fail the test.
    expect(h.pi.sendMessage).toHaveBeenCalledOnce();
    expectFailed(h);
    await expectNoFutureDispatch(h);
  });

  it("provider-limit timer resume persistence failure fails closed without rescheduling", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    h.contextState.idle = false;
    await h.start();
    await h.emit("agent_end", { messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "Monthly usage limit reached" }] });
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    h.contextState.idle = true;
    await vi.advanceTimersByTimeAsync(300_000);
    expectFailed(h);
    await expectNoFutureDispatch(h);
  });

  it("failure invalidates an already queued owned message without aborting unrelated work", async () => {
    const h = host([setRecord(goalRecord({ status: "active" }))]);
    await h.start();
    expect(h.queue).toHaveLength(1);
    h.pi.appendEntry.mockImplementationOnce(() => { throw new Error("private storage detail"); });
    await expect(h.command("edit Failed edit")).rejects.toThrow();
    expectFailed(h);
    const queued = h.queue.shift()!;
    await h.emit("message_start", { message: queued });
    const cancelled = await h.emit("message_end", { message: queued });
    expect(cancelled.message.content).not.toContain("Original objective");
    expect(cancelled.message.details).toMatchObject({ kind: "stale_continuation", lifecycle: "cancelled" });
    const external = { role: "user", content: "Keep unrelated work running", timestamp: NOW };
    await h.emit("message_start", { message: external });
    await h.emit("context", { messages: [cancelled.message, external] });
    expect(h.abort).not.toHaveBeenCalled();
    expectFailed(h);
  });
});
