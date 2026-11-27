import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { ThreadGoal } from "./types.ts";

export type { ThreadGoal } from "./types.ts";
export const GOAL_CONTROL_API_VERSION = 1;

export type DeepReadonly<T> = T extends object
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T;

export type GoalControlErrorCode =
  | "not_ready" | "disposed" | "invalid_objective" | "invalid_budget"
  | "goal_exists" | "no_goal" | "invalid_transition" | "operation_failed";
export type GoalControlResult =
  | { ok: true; snapshot: GoalControlSnapshot }
  | { ok: false; code: GoalControlErrorCode; message: string };
export interface GoalControlSnapshot {
  revision: number;
  lifecycle: "ready" | "disposed";
  goal: DeepReadonly<ThreadGoal> | null;
  liveActiveSeconds: number;
  continuation: Readonly<{
    queued: boolean;
    running: boolean;
    autoResumeScheduled: boolean;
  }>;
}
export interface GoalController {
  snapshot(): GoalControlSnapshot;
  subscribe(listener: (s: GoalControlSnapshot) => void): () => void;
  create(objective: string, tokenBudget?: number | null): GoalControlResult;
  editObjective(objective: string): GoalControlResult;
  pause(): GoalControlResult;
  clear(): GoalControlResult;
}
export interface GoalExtensionOptions {
  onReady?: (controller: GoalController) => void;
  onDispose?: () => void;
  continuationAllowed?: () => boolean;
}

/** Each factory invocation owns its runtime; hosts never share a session singleton. */
export function createGoalExtension(options: GoalExtensionOptions = {}): ExtensionFactory {
  return async (pi) => {
    // Keep this bootstrap free of runtime imports: workspace tooling also runs on Node 22.
    if (!(Number(process.versions.node.split(".")[0]) >= 24)) {
      let diagnosed = false;
      pi.on("session_start", (_event, ctx) => {
        if (diagnosed) return;
        diagnosed = true;
        const message = "pi-junie-goal requires Node >=24; goal commands and tools (including create_goal) are disabled. "
          + "Pi still lists the static prompt template: do not use /create-goal until running Node 24+.";
        if (ctx.hasUI && typeof ctx.ui?.notify === "function") ctx.ui.notify(message, "warning");
        else process.stderr.write(`${message}\n`);
      });
      return;
    }
    const { registerGoalRuntimeController } = await import("./goal-runtime-controller.ts");
    registerGoalRuntimeController(pi, options);
  };
}
