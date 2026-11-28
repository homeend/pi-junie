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
	/** Monetary and provider limits are distinct; native token limits remain in runtime status. */
	limitKind?: "usd" | "provider";
	/** Loaded-session generation plus public runtime revision order all observed updates. */
	generation: number;
	revision: number;
}

/** Session-lifetime observation: callers unsubscribe on unload, not after each prompt. */
export interface GoalControl {
	readonly available: boolean;
	/** Safe plain-text diagnostic after a readiness/runtime failure, never an exception or a local path. */
	readonly unavailableReason?: string;
	snapshot(): GoalSnapshot | undefined;
	subscribe(listener: (snapshot: GoalSnapshot | undefined) => void): () => void;
	/** User controls only; neither operation submits a prompt or starts a model turn. */
	editObjective(objective: string): Promise<void>;
	clear(): Promise<void>;
}

/** One panel-status projection for controls and live/history presentation. Hidden records still exist. */
export function displayedGoalStatus(snapshot?: GoalSnapshot): "active" | "complete" | "limited" | undefined {
	if (!snapshot) return undefined;
	if (snapshot.policyState === "limited" || snapshot.status === "budgetLimited") return "limited";
	if (snapshot.policyState === "disabled" || snapshot.policyState === "paused") return undefined;
	if (snapshot.status === "active") return "active";
	if (snapshot.status === "complete") return "complete";
	return undefined;
}

export function validGoalObjective(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0 && value.length <= 8000;
}

export interface GoalSetupRequest {
	reviewPlanAvailable: boolean;
}

/** 'auto' retains the user's current policy; 'brave' is a scoped grant, not a persisted base mode. */
export type GoalSetupResult =
	| { action: "accept"; approval: "auto" | "brave"; costLimitUsd?: number; reviewPlan?: boolean }
	| { action: "decline" }
	| { action: "cancel" };
