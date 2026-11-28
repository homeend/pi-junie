// A conservative, shared live/history projection. This never changes the native transcript or tool text.
import { displayedGoalStatus, type GoalSnapshot } from "../core/goal.ts";
import { GOAL_TOOLS } from "./plugins.ts";

export function goalTool(name: string): boolean {
	// Exact hosted tools only: a namespaced MCP tool or a child's similarly named tool is not ours.
	return GOAL_TOOLS.includes(name);
}

/** Hide only a successful native result which the functioning panel for this same goal replaces. */
export function redundantGoalTool(name: string, isError: boolean, result: unknown, panel?: GoalSnapshot): boolean {
	if (!panel || !goalTool(name) || isError || !displayedGoalStatus(panel)) return false;
	const details = (result as { details?: { error?: unknown; goal?: unknown } } | undefined)?.details;
	if (!details || details.error !== null) return false; // unknown/diagnostic results stay visible
	const goal = details.goal as { goalId?: unknown; objective?: unknown; status?: unknown; blockedReason?: unknown; waitingReason?: unknown } | null;
	// Native token-limit diagnostics are not replaced by the panel's USD-credit counters.
	return !!goal && goal.goalId === panel.goalId && goal.objective === panel.objective
		&& (goal.status === "active" || goal.status === "complete")
		&& !goal.blockedReason && !goal.waitingReason;
}
