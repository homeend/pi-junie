import { randomUUID } from "node:crypto";
import { isRecord } from "./validation.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { compactContinuationPrompt, continuationPrompt } from "./prompts.ts";
import { CUSTOM_ENTRY_TYPE, type ThreadGoal } from "./types.ts";

export type GoalDeliveryKind = "continuation" | "command_start" | "command_resume";

export interface GoalDeliveryIdentity {
  goalId: string;
  generation: string;
  deliveryId: string;
}

export interface ActiveGoalQueuedDetails extends GoalDeliveryIdentity {
  kind: GoalDeliveryKind;
  lifecycle: "queued" | "delivered";
  objectiveRefresh?: true;
}

export interface CancelledQueuedGoalWorkDetails extends GoalDeliveryIdentity {
  kind: "stale_continuation";
  lifecycle: "cancelled";
}

export type GoalDeliveryDetails =
  | (Omit<ActiveGoalQueuedDetails, "objectiveRefresh"> & { objectiveRefresh?: unknown })
  | CancelledQueuedGoalWorkDetails;
export type GoalDeliveryMessage = { role: string; customType?: string; details?: unknown };

function deliveryIdentity(
  details: unknown,
): details is GoalDeliveryIdentity & Record<string, unknown> {
  return (
    isRecord(details) &&
    typeof details.goalId === "string" &&
    typeof details.generation === "string" &&
    typeof details.deliveryId === "string"
  );
}

function isGoalDeliveryDetails(details: unknown): details is GoalDeliveryDetails {
  if (!deliveryIdentity(details)) {
    return false;
  }
  if (details.kind === "stale_continuation") {
    return details.lifecycle === "cancelled";
  }
  return (
    (details.kind === "continuation" ||
      details.kind === "command_start" ||
      details.kind === "command_resume") &&
    (details.lifecycle === "queued" || details.lifecycle === "delivered")
  );
}

export function goalDeliveryDetails(message: GoalDeliveryMessage): GoalDeliveryDetails | null {
  return message.role === "custom" &&
    message.customType === CUSTOM_ENTRY_TYPE &&
    isGoalDeliveryDetails(message.details)
    ? message.details
    : null;
}

interface GoalDeliveryHooks {
  onChange: () => void;
  continuationAllowed: () => boolean;
  beforeDispatch: () => void;
  onStarted: () => void;
}

/** Own only deliveries this runtime enqueued in the current goal activation. */
export function createGoalDeliveries(
  pi: Pick<ExtensionAPI, "sendMessage">,
  getGoal: () => ThreadGoal | null,
  hooks: GoalDeliveryHooks,
): GoalDeliveries {
  return new DeliveryTracker(pi, getGoal, hooks);
}

class DeliveryTracker implements GoalDeliveries {
  private readonly pi: Pick<ExtensionAPI, "sendMessage">;
  private readonly getGoal: () => ThreadGoal | null;
  private readonly hooks: GoalDeliveryHooks;
  constructor(
    pi: Pick<ExtensionAPI, "sendMessage">,
    getGoal: () => ThreadGoal | null,
    hooks: GoalDeliveryHooks,
  ) {
    this.pi = pi;
    this.getGoal = getGoal;
    this.hooks = hooks;
  }

  private generation = randomUUID();
  private readonly pending = new Map<
    string,
    { details: ActiveGoalQueuedDetails; prompt: string; started: boolean }
  >();

  hasPending = (): boolean => this.pending.size > 0;

  invalidate = (): void => {
    this.generation = randomUUID();
    const changed = this.hasPending();
    this.pending.clear();
    if (changed) this.hooks.onChange();
  };

  send = (goal: ThreadGoal, kind: GoalDeliveryKind): void => {
    if (!this.hooks.continuationAllowed()) return;
    const details: ActiveGoalQueuedDetails = {
      kind,
      goalId: goal.goalId,
      generation: this.generation,
      deliveryId: randomUUID(),
      lifecycle: "queued",
    };
    const prompt =
      kind === "continuation" ? compactContinuationPrompt(goal) : continuationPrompt(goal);
    this.pending.set(details.deliveryId, { details, prompt, started: false });
    this.hooks.onChange();
    this.hooks.beforeDispatch(); // Observe queue ownership before consequent work.
    if (!this.hooks.continuationAllowed() || !this.current(details)) return;
    try {
      this.pi.sendMessage(
        { customType: CUSTOM_ENTRY_TYPE, content: prompt, display: false, details },
        { triggerTurn: true, deliverAs: "followUp" },
      );
    } catch (error) {
      this.pending.delete(details.deliveryId);
      this.hooks.onChange();
      throw error;
    }
  };

  private readonly matching = (details: GoalDeliveryDetails) => {
    const delivery = this.pending.get(details.deliveryId);
    return delivery?.details.goalId === details.goalId &&
      delivery.details.generation === details.generation &&
      delivery.details.kind === details.kind
      ? delivery
      : undefined;
  };

  private readonly current = (details: GoalDeliveryDetails) => {
    if (!this.hooks.continuationAllowed()) return undefined;
    const goal = this.getGoal();
    const delivery = this.matching(details);
    return goal?.status === "active" &&
      goal.goalId === details.goalId &&
      details.generation === this.generation &&
      details.lifecycle === "queued"
      ? delivery
      : undefined;
  };

  start = (details: GoalDeliveryDetails): boolean => {
    const delivery = this.current(details);
    if (!delivery || delivery.started) {
      // A duplicate cannot become another runnable delivery, even before finalization.
      if (this.matching(details)) {
        this.pending.delete(details.deliveryId);
        this.hooks.onChange();
      }
      return false;
    }
    delivery.started = true;
    this.hooks.onStarted();
    this.hooks.onChange();
    return true;
  };

  finish = (details: GoalDeliveryDetails): string | null => {
    const delivery = this.current(details);
    if (this.matching(details)) {
      this.pending.delete(details.deliveryId);
      this.hooks.onChange();
    }
    // Let observers edit/clear/deny before rendering the final persisted payload.
    this.hooks.beforeDispatch();
    const goal = this.getGoal();
    return delivery?.started === true && this.hooks.continuationAllowed() &&
      goal?.status === "active" && goal.goalId === details.goalId &&
      details.generation === this.generation ? delivery.prompt : null;
  };

  retireQueued = (): boolean => {
    let needsFullGoal = false;
    let changed = false;
    // agent_end closes the native run. Any owned delivery that never started
    // (for example discarded by native Alt+Up) cannot keep Goal wedged queued.
    for (const [id, delivery] of this.pending) {
      if (delivery.started) {
        continue;
      }
      needsFullGoal ||= delivery.details.kind !== "continuation";
      this.pending.delete(id);
      changed = true;
    }
    if (changed) this.hooks.onChange();
    return needsFullGoal;
  };
}

export interface GoalDeliveries {
  hasPending: () => boolean;
  send: (goal: ThreadGoal, kind: GoalDeliveryKind) => void;
  start: (details: GoalDeliveryDetails) => boolean;
  finish: (details: GoalDeliveryDetails) => string | null;
  invalidate: () => void;
  retireQueued: () => boolean;
}
