import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";

import { continuationPrompt, escapeXmlText } from "./prompts.ts";
import { goalDeliveryDetails, type GoalDeliveries } from "./goal-delivery.ts";
import { isGoalCustomEntry } from "./state.ts";
import { CUSTOM_ENTRY_TYPE } from "./types.ts";
import {
  recoveryPhaseBlocksContinuation,
  type GoalRecoveryMachineState,
} from "./recovery-machine.ts";
import { isRecoveryPendingAttention } from "./recovery.ts";
import { CONTINUATION_RETRY_MS } from "./runtime-config.ts";
import type { StaleQueuedWorkGuard } from "./stale-queued-work-guard.ts";
import type { ThreadGoal } from "./types.ts";

interface ContinuationSchedulerDeps {
  deliveries: Pick<GoalDeliveries, "send">;
  getGoal: () => ThreadGoal | null;
  getRecoveryState: () => GoalRecoveryMachineState;
  staleQueuedWorkGuard: StaleQueuedWorkGuard;
  getCurrentTurnIndex: () => number | null;
  getAgentRunSequence: () => number;
  continuationAllowed?: () => boolean;
  onError: (error: unknown) => void;
}

interface PostCompactContinuationOptions {
  turnIndex: number | null;
  agentRunSequence: number;
  prepareContinuation?: () => boolean;
}

function deliveredObjective(entry: SessionEntry, goalId: string): string | null {
  if (entry.type !== "custom_message") return null;
  const details = goalDeliveryDetails({
    role: "custom", customType: entry.customType, details: entry.details,
  });
  if (
    !details || details.kind === "stale_continuation" ||
    details.lifecycle !== "delivered" || details.goalId !== goalId ||
    (details.kind === "continuation" && details.objectiveRefresh !== true)
  ) return null;
  const text = typeof entry.content === "string" ? entry.content
    : entry.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
  // Read the delivered payload, not updatedAt: multiple edits can share a second,
  // and a set may have changed after an old prompt was captured upstream.
  return /(?:^|\n)<untrusted_objective>\n([\s\S]*?)\n<\/untrusted_objective>(?:\n|$)/.exec(text)?.[1] ?? null;
}

export function createContinuationScheduler(
  deps: ContinuationSchedulerDeps,
): ContinuationScheduler {
  return new ContinuationScheduler(deps);
}

class ContinuationScheduler {
  private readonly deps: ContinuationSchedulerDeps;

  constructor(deps: ContinuationSchedulerDeps) {
    this.deps = deps;
  }

  private continuationQueuedFor: string | null = null;
  private fullGoalNeededFor: string | null = null;
  private continuationScheduledFor: string | null = null;
  private continuationScheduledDelayMs: number | null = null;
  private continuationTimer: ReturnType<typeof setTimeout> | null = null;
  private postCompactContinuationTimer: ReturnType<typeof setTimeout> | null = null;

  clearContinuationTimer = (): void => {
    if (this.continuationTimer) {
      clearTimeout(this.continuationTimer);
      this.continuationTimer = null;
    }
    this.continuationScheduledFor = null;
    this.continuationScheduledDelayMs = null;
  };

  clearPostCompactContinuationFallback = (): void => {
    if (!this.postCompactContinuationTimer) {
      return;
    }
    clearTimeout(this.postCompactContinuationTimer);
    this.postCompactContinuationTimer = null;
  };

  clearContinuationState = (): void => {
    this.clearContinuationTimer();
    this.continuationQueuedFor = null;
  };

  clearContinuationStateFor = (goalId: string): void => {
    if (this.continuationQueuedFor === goalId) {
      this.continuationQueuedFor = null;
    }
    if (this.continuationScheduledFor === goalId) {
      this.clearContinuationTimer();
    }
  };

  markContinuationQueued = (goalId: string): void => {
    this.continuationQueuedFor = goalId;
  };

  requireFullGoal = (): void => {
    this.fullGoalNeededFor = this.deps.getGoal()?.goalId ?? null;
  };

  forgetFullGoal = (): void => {
    this.fullGoalNeededFor = null;
  };

  restoreCompactionRefresh = (branch: readonly SessionEntry[]): void => {
    let goal: ThreadGoal | null = null;
    let baseline: string | null = null;
    let compacted = false;
    // Only selected-branch history is authoritative. Clear and replacement retire
    // both causes; an actually delivered full objective satisfies both together.
    for (const entry of branch) {
      if (entry.type === "custom" && entry.customType === CUSTOM_ENTRY_TYPE && isGoalCustomEntry(entry.data)) {
        if (entry.data.kind === "clear") {
          goal = null;
          baseline = null;
          compacted = false;
        } else if (entry.data.kind === "set") {
          if (goal?.goalId !== entry.data.goal.goalId) {
            baseline = null;
            compacted = false;
          }
          goal = entry.data.goal;
        }
      } else if (entry.type === "compaction" && goal) {
        compacted = true;
      } else if (goal) {
        const objective = deliveredObjective(entry, goal.goalId);
        if (objective !== null) {
          baseline = objective;
          compacted = false;
        }
      }
    }
    this.fullGoalNeededFor = goal && (compacted || baseline !== escapeXmlText(goal.objective))
      ? goal.goalId : null;
  };

  // Consume at delivery, not enqueue: compaction may occur with a continuation
  // already queued, and a native retry must not discard the pending refresh.
  fullPromptForDelivery = (goalId: string, fullObjective = false): string | null => {
    const goal = this.deps.getGoal();
    if (
      (!fullObjective && this.fullGoalNeededFor !== goalId) ||
      !goal ||
      goal.goalId !== goalId ||
      goal.status !== "active"
    ) {
      return null;
    }
    this.fullGoalNeededFor = null;
    return continuationPrompt(goal);
  };

  hasPendingRecoveryAttention = (): boolean => {
    const goal = this.deps.getGoal();
    return (
      goal?.status === "active" &&
      isRecoveryPendingAttention(this.deps.getRecoveryState().attention)
    );
  };

  sendContinuation = (goalToContinue: ThreadGoal): void => {
    this.continuationQueuedFor = goalToContinue.goalId;
    this.deps.deliveries.send(goalToContinue, "continuation");
  };

  canPlanContinuationFor = (goal: ThreadGoal | null): goal is ThreadGoal => {
    return Boolean(
      (this.deps.continuationAllowed?.() ?? true) &&
      !this.deps.staleQueuedWorkGuard.isBlockingContinuation() &&
      goal &&
      goal.status === "active" &&
      this.continuationQueuedFor !== goal.goalId &&
      !this.hasPendingRecoveryAttention() &&
      !recoveryPhaseBlocksContinuation(this.deps.getRecoveryState().phase),
    );
  };

  scheduleContinuationCheck = (goalId: string, ctx: ExtensionContext, delayMs: number): void => {
    if (this.continuationTimer && this.continuationScheduledFor === goalId) {
      if (
        this.continuationScheduledDelayMs !== null &&
        delayMs >= this.continuationScheduledDelayMs
      ) {
        return;
      }
      this.clearContinuationTimer();
    } else if (this.continuationTimer) {
      this.clearContinuationTimer();
    }

    this.continuationScheduledFor = goalId;
    this.continuationScheduledDelayMs = delayMs;
    this.continuationTimer = setTimeout(() => {
      this.continuationTimer = null;
      this.continuationScheduledFor = null;
      this.continuationScheduledDelayMs = null;
      try { this.maybeContinue(ctx); }
      catch (error) { this.deps.onError(error); }
    }, delayMs);
    this.continuationTimer.unref();
  };

  maybeContinue = (ctx: ExtensionContext, duringAgentEnd = false): void => {
    const goal = this.deps.getGoal();
    if (!this.canPlanContinuationFor(goal)) {
      return;
    }

    const goalId = goal.goalId;
    if ((!duringAgentEnd && !ctx.isIdle()) || ctx.hasPendingMessages()) {
      this.scheduleContinuationCheck(goalId, ctx, CONTINUATION_RETRY_MS);
      return;
    }

    this.clearContinuationTimer();
    const currentGoal = this.deps.getGoal();
    if (!currentGoal || currentGoal.status !== "active" || currentGoal.goalId !== goalId) {
      return;
    }
    this.sendContinuation(currentGoal);
  };

  maybeContinueAfterCurrentEvent = (ctx: ExtensionContext): void => {
    const goal = this.deps.getGoal();
    if (!this.canPlanContinuationFor(goal)) {
      return;
    }
    this.scheduleContinuationCheck(goal.goalId, ctx, 0);
  };

  canSchedulePostCompactFallbackFor = (
    goal: ThreadGoal | null,
    prepareContinuation?: () => boolean,
  ): goal is ThreadGoal => {
    return Boolean(
      (this.deps.continuationAllowed?.() ?? true) &&
      !this.deps.staleQueuedWorkGuard.isBlockingContinuation() &&
      goal &&
      goal.status === "active" &&
      this.continuationQueuedFor !== goal.goalId &&
      !this.hasPendingRecoveryAttention() &&
      (prepareContinuation || !recoveryPhaseBlocksContinuation(this.deps.getRecoveryState().phase)),
    );
  };

  maybeContinueAfterPostCompactFallback = (
    ctx: ExtensionContext,
    options: PostCompactContinuationOptions,
  ): void => {
    this.clearPostCompactContinuationFallback();
    const goal = this.deps.getGoal();
    if (!this.canSchedulePostCompactFallbackFor(goal, options.prepareContinuation)) {
      return;
    }

    const goalId = goal.goalId;
    const runFallback = (): void => {
      try { this.runPostCompactFallback(ctx, goalId, options, runFallback); }
      catch (error) { this.deps.onError(error); }
    };

    this.postCompactContinuationTimer = setTimeout(runFallback, CONTINUATION_RETRY_MS);
    this.postCompactContinuationTimer.unref();
  };

  private runPostCompactFallback(
    ctx: ExtensionContext,
    goalId: string,
    options: PostCompactContinuationOptions,
    runFallback: () => void,
  ): void {
    this.postCompactContinuationTimer = null;
    if (!(this.deps.continuationAllowed?.() ?? true)) return;
    const currentGoal = this.deps.getGoal();
    if (!currentGoal || currentGoal.status !== "active" || currentGoal.goalId !== goalId) {
      return;
    }
    if (this.deps.getCurrentTurnIndex() !== options.turnIndex) {
      return;
    }
    if (this.deps.getAgentRunSequence() !== options.agentRunSequence) {
      return;
    }
    if (!ctx.isIdle() || ctx.hasPendingMessages()) {
      this.postCompactContinuationTimer = setTimeout(runFallback, CONTINUATION_RETRY_MS);
      this.postCompactContinuationTimer.unref();
      return;
    }
    if (options.prepareContinuation && !options.prepareContinuation()) {
      return;
    }
    this.maybeContinue(ctx);
  }
}
