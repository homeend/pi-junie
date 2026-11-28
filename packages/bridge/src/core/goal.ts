// Neutral goal contracts. Native token accounting and the bridge's USD policy are separate units.
// This file intentionally knows neither the copied runtime API nor ACP metadata / JSON Schema.

export type GoalRuntimeStatus = "active" | "paused" | "blocked" | "waiting" | "budgetLimited" | "complete";
export type GoalPolicyState = "running" | "paused" | "limited" | "complete" | "disabled";

/** A derived display snapshot, not an independent goal state machine. Money is finite and nonnegative. */
export interface GoalSnapshot {
	goalId: string;
	objective: string;
	status: GoalRuntimeStatus;
	reason?: string;
	createdAtMs: number;
	updatedAtMs: number;
	elapsedActiveSeconds: number;
	llmTokensUsed: number;
	/** Omitted means unlimited native tokens. Never derive this from a monetary cap. */
	llmTokenBudget?: number;
	goalCostUsd: number;
	/** Omitted means no monetary cap. Infinity is not a serialized monetary value. */
	costLimitUsd?: number;
	policyState: GoalPolicyState;
	/** Loaded-session generation plus public runtime revision order all observed updates. */
	generation: number;
	revision: number;
}

/** Session-lifetime observation: callers unsubscribe on unload, not after each prompt. */
export interface GoalControl {
	readonly available: boolean;
	snapshot(): GoalSnapshot | undefined;
	subscribe(listener: (snapshot: GoalSnapshot | undefined) => void): () => void;
	/** User controls only; neither operation submits a prompt or starts a model turn. */
	editObjective(objective: string): Promise<void>;
	clear(): Promise<void>;
}

export interface GoalSetupRequest {
	reviewPlanAvailable: boolean;
}

/** 'auto' retains the user's current policy; 'brave' is a scoped grant, not a persisted base mode. */
export type GoalSetupResult =
	| { action: "accept"; approval: "auto" | "brave"; costLimitUsd?: number; reviewPlan?: boolean }
	| { action: "decline" }
	| { action: "cancel" };
