// ACP v1 goal envelopes and the recorded typed setup form. No Pi/runtime imports.
import type { GoalSetupRequest, GoalSetupResult, GoalSnapshot } from "../core/goal.ts";
import { displayedGoalStatus } from "../core/goal.ts";
import type { SessionUpdate } from "./wire.ts";

export const GOAL_METHOD = "_session/goal";
export const GOAL_DESCRIPTOR = { version: 1, controlMethod: GOAL_METHOD, actions: ["set", "clear"] };

export function encodeGoalSnapshot(snapshot?: GoalSnapshot): SessionUpdate {
	const status = displayedGoalStatus(snapshot);
	const goal = snapshot && status ? {
		objective: snapshot.objective, status,
		createdAt: snapshot.createdAtMs, updatedAt: snapshot.updatedAtMs,
		timeUsedSeconds: Math.floor(snapshot.elapsedActiveSeconds),
		// Junie's legacy field names are rounded USD credits, NOT native LLM tokens.
		tokensUsed: credits(snapshot.goalCostUsd),
		...(snapshot.costLimitUsd === undefined ? {} : { tokenBudget: credits(snapshot.costLimitUsd) }),
		controlMethod: GOAL_METHOD,
	} : null;
	return { sessionUpdate: "session_info_update", _meta: { goal, jetbrains: { air: { goal } } } };
}
function credits(value: number): number {
	if (!Number.isFinite(value) || value < 0) throw new Error("Invalid goal monetary value");
	return Math.round(value);
}

export function encodeGoalSetup(sessionId: string, request: GoalSetupRequest) {
	return {
		sessionId, mode: "form",
		requestedSchema: {
			type: "object", title: "Configure Goal Mode",
			properties: {
				maxSessionCostUsd: { type: "number", title: "Maximum session cost (USD)", description: "Optional spending limit; leave empty for no limit", minimum: 1, default: 50 },
				braveMode: { type: "string", title: "Brave Mode", description: "Required for Goal Mode", default: "auto", oneOf: [{ const: "auto", title: "Auto" }, { const: "on", title: "Brave" }] },
				...(request.reviewPlanAvailable ? { interactivePlan: { type: "boolean", title: "Interactive Plan", description: "Pause for plan review before starting the goal", default: true } } : {}),
			},
			required: request.reviewPlanAvailable ? ["braveMode", "interactivePlan"] : ["braveMode"],
		},
		message: "Goal Mode is designed for working on very large projects. For instance, it can be used to port a product to an alternative technology. Goal work may run asynchronously for a long time.",
	};
}
export function decodeGoalSetup(request: GoalSetupRequest, response: unknown): GoalSetupResult {
	const result = response as { action?: unknown; content?: Record<string, unknown> } | undefined;
	if (result?.action === "decline") return { action: "decline" };
	if (result?.action !== "accept" || !result.content || typeof result.content !== "object" || Array.isArray(result.content)) return { action: "cancel" };
	const c = result.content;
	if (c.braveMode !== "auto" && c.braveMode !== "on") return { action: "cancel" };
	if (c.maxSessionCostUsd !== undefined && (typeof c.maxSessionCostUsd !== "number" || !Number.isFinite(c.maxSessionCostUsd) || c.maxSessionCostUsd < 1)) return { action: "cancel" };
	if (request.reviewPlanAvailable && typeof c.interactivePlan !== "boolean") return { action: "cancel" };
	if (Object.keys(c).some(k => !["braveMode", "maxSessionCostUsd", ...(request.reviewPlanAvailable ? ["interactivePlan"] : [])].includes(k))) return { action: "cancel" };
	return { action: "accept", approval: c.braveMode === "on" ? "brave" : "auto",
		...(typeof c.maxSessionCostUsd === "number" ? { costLimitUsd: c.maxSessionCostUsd } : {}),
		...(request.reviewPlanAvailable ? { reviewPlan: c.interactivePlan as boolean } : {}),
	};
}
