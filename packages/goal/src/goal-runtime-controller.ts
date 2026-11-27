import type {
  ExtensionAPI, ExtensionContext, ExtensionEvent, ExtensionHandler, MessageEndEventResult,
} from "@earendil-works/pi-coding-agent";
import type {
  GoalController, GoalControlSnapshot, GoalControlResult, GoalExtensionOptions,
} from "./control.ts";

import { registerGoalCommand } from "./commands.ts";
import { createContinuationScheduler } from "./continuation-scheduler.ts";
import { assistantTurnTokensForToolCall, createGoalAccounting } from "./goal-accounting.ts";
import { createGoalDeliveries, goalDeliveryDetails, type GoalDeliveryKind } from "./goal-delivery.ts";
import { cancelQueuedGoalWork } from "./queued-goal-work.ts";
import { createGoalPersistence } from "./goal-persistence.ts";
import {
  createGoalRuntimeEventHandlers,
  type GoalRuntimeEventHandlers,
} from "./goal-runtime-event-handlers.ts";
import { registerGoalRuntimeEvents } from "./goal-runtime-events.ts";
import { createGoalRuntimeState } from "./goal-runtime-state.ts";
import { createGoalRuntimeStatus, type StatusContext } from "./goal-runtime-status.ts";
import { createGoalStateController } from "./goal-state-controller.ts";
import { createProviderLimitAutoResumeScheduler } from "./provider-limit-auto-resume.ts";
import { createGoalRecoveryRuntime } from "./recovery-runtime.ts";
import { recoveryPhaseNeedsUserStartTurn } from "./recovery-machine.ts";
import {
  createThreadGoal, goalWithLiveUsage, parseTokenBudgetPolicy,
  updateGoalStatus, validateObjective, validateTokenBudget,
} from "./state.ts";
import { registerGoalTools } from "./tools.ts";
import type { GoalEntrySource, GoalResult, ThreadGoal } from "./types.ts";

export interface GoalRuntimeController extends GoalRuntimeEventHandlers {
  getGoalForDisplay: () => ThreadGoal | null;
  queueGoalTurn: (goal: ThreadGoal, kind: GoalDeliveryKind, ctx: StatusContext) => GoalResult;
  setGoal: (goal: ThreadGoal, source: GoalEntrySource, ctx: StatusContext) => void;
  clearGoal: (source: GoalEntrySource, ctx: StatusContext) => void;
  editObjective: (objective: string, source: GoalEntrySource, ctx: StatusContext) => GoalResult;
  updateGoal: (
    ctx: ExtensionContext,
    toolCallId: string,
    status: "complete" | "blocked" | "waiting",
    reason?: string,
  ) => GoalResult;
  cancelProviderLimitAutoResume: (goalId: string, ctx: StatusContext) => void;
  resumeGoalWithContinuation: (
    goalId: string,
    source: GoalEntrySource,
    ctx: StatusContext,
  ) => GoalResult;
}

export function createGoalRuntimeController(pi: ExtensionAPI, options: GoalExtensionOptions = {}): GoalRuntimeController {
  const controller = new RuntimeController(pi, options);
  return {
    getGoalForDisplay: controller.getGoalForDisplay,
    queueGoalTurn: controller.queueGoalTurn,
    setGoal: controller.setGoal,
    clearGoal: controller.clearGoal,
    editObjective: controller.editObjective,
    cancelProviderLimitAutoResume: controller.cancelProviderLimitAutoResume,
    updateGoal: controller.updateGoal,
    resumeGoalWithContinuation: controller.resumeGoalWithContinuation,
    ...controller.getEventHandlers(),
  };
}

class RuntimeController {
  private readonly pi: ExtensionAPI;
  private readonly runtimeState = createGoalRuntimeState();
  private readonly persistence: ReturnType<typeof createGoalPersistence>;
  private readonly deliveries: ReturnType<typeof createGoalDeliveries>;
  private autoResumeContext: ExtensionContext | null = null;
  private readonly providerLimitAutoResume: ReturnType<
    typeof createProviderLimitAutoResumeScheduler
  >;
  private readonly status: ReturnType<typeof createGoalRuntimeStatus>;
  private readonly continuation: ReturnType<typeof createContinuationScheduler>;
  private readonly stateController: ReturnType<typeof createGoalStateController>;
  private readonly goalAccounting: ReturnType<typeof createGoalAccounting>;
  private readonly recoveryRuntime: ReturnType<typeof createGoalRecoveryRuntime<ExtensionContext>>;
  private readonly options: GoalExtensionOptions;
  private context: ExtensionContext | null = null;
  private sessionId: string | null = null;
  private ready = false;
  private disposed = false;
  private failed = false;
  private running = false;
  private revision = 0;
  private mutationRevision = 0;
  private completionRevision: number | null = null;
  private dirty = false;
  private publishing = false;
  private pendingProviderDelivery: { goalId: string; deliveryId: string } | null = null;
  private externalInputPending = false;
  private sessionManager: ExtensionContext["sessionManager"] | null = null;
  private readonly retiredSessionManagers = new WeakSet<ExtensionContext["sessionManager"]>();
  private readonly listeners = new Set<(snapshot: GoalControlSnapshot) => void>();
  private disposedSnapshot: GoalControlSnapshot | null = null;

  constructor(pi: ExtensionAPI, options: GoalExtensionOptions) {
    this.pi = pi;
    this.options = options;
    this.persistence = createGoalPersistence({ pi: this.pi, onChange: this.changed });
    this.deliveries = createGoalDeliveries({ sendMessage: this.sendMessage }, this.persistence.getGoal, {
      onChange: this.changed,
      continuationAllowed: this.allowOwnedWork,
      beforeDispatch: this.publish,
      onStarted: () => { this.running = true; this.changed(); },
    });
    this.providerLimitAutoResume = createProviderLimitAutoResumeScheduler({
      onChange: this.changed,
      onSettled: this.publish,
      onError: this.failClosed,
      onTimer: (goalId) => {
        if (!this.allowOwnedWork()) return true;
        if (
          !this.autoResumeContext ||
          !this.autoResumeContext.isIdle() ||
          this.autoResumeContext.hasPendingMessages()
        ) {
          return false;
        }
        this.resumeGoalWithContinuation(goalId, "runtime", this.autoResumeContext);
        return true;
      },
    });
    this.status = createGoalRuntimeStatus({
      getGoalForDisplay: this.getGoalForDisplay,
      getGoalStatus: () => this.persistence.getGoal()?.status ?? null,
      getRecoveryAttention: () => this.runtimeState.recoveryState.attention,
      isProviderLimitAutoResumeScheduled: this.providerLimitAutoResume.isScheduledFor,
    });
    this.continuation = createContinuationScheduler({
      deliveries: this.deliveries,
      getGoal: () => this.persistence.getGoal(),
      getRecoveryState: () => this.runtimeState.recoveryState,
      staleQueuedWorkGuard: this.runtimeState.staleQueuedWorkGuard,
      getCurrentTurnIndex: () => this.runtimeState.currentTurnIndex,
      getAgentRunSequence: () => this.runtimeState.agentRunSequence,
      continuationAllowed: this.allowOwnedWork,
      onError: (error) => { this.failClosed(error); this.publish(); },
    });
    this.stateController = this.createStateController();
    this.goalAccounting = createGoalAccounting({
      getGoal: () => this.stateController.getGoal(),
      getAccounting: () => this.runtimeState.accounting,
      applyRuntimeAccountingTransition: (ctx, nextGoal) => {
        this.stateController.applyGoalTransition({ kind: "runtime_accounting", nextGoal }, ctx);
      },
      // Native budget wrap-up steers the current run; it is not a new owned
      // continuation. Host denial must not suppress or abort that native work.
      sendMessage: this.sendMessage,
    });
    this.recoveryRuntime = this.createRecoveryRuntime();
  }
  private readonly changed = (): void => {
    if (!this.ready || this.disposed) return;
    this.revision += 1;
    this.dirty = true;
  };

  private publish = (): void => {
    if (this.publishing || !this.ready || this.disposed) return;
    this.publishing = true;
    try {
      while (this.dirty && !this.disposed) {
        this.dirty = false;
        const snapshot = this.snapshot();
        for (const listener of [...this.listeners]) {
          if (this.disposed) break;
          if (!this.listeners.has(listener)) continue;
          try { listener(structuredClone(snapshot)); }
          catch { /* Observers cannot prevent persistence or other observers. */ }
        }
      }
    } finally { this.publishing = false; }
  };

  /** A host policy never aborts current work. It only retires future ownership. */
  private readonly allowOwnedWork = (): boolean => {
    if (this.checkContext()) return false;
    this.publish(); // State/accounting is observable before consequent scheduling.
    if (this.disposed || this.failed) return false;
    let allowed = true;
    try { allowed = this.options.continuationAllowed?.() ?? true; }
    catch { allowed = false; }
    if (allowed) return true;
    this.deliveries.invalidate();
    this.continuation.clearContinuationState();
    this.continuation.clearPostCompactContinuationFallback();
    this.providerLimitAutoResume.clear();
    const goal = this.persistence.getGoal();
    if (goal?.status === "active" || goal?.status === "waiting") {
      const paused = updateGoalStatus(goal, "paused");
      if (paused.ok && paused.goal) {
        const nextGoal = paused.goal;
        this.withFailureBoundary(() => {
          this.stateController.applyGoalTransition({ kind: "set", nextGoal, source: "runtime" }, this.context);
          this.mutationRevision += 1;
        });
      }
    }
    this.publish();
    return false;
  };

  private snapshot = (): GoalControlSnapshot => {
    if (this.disposedSnapshot) return structuredClone(this.disposedSnapshot);
    const goal = this.persistence.getGoal();
    return {
      revision: this.revision,
      lifecycle: this.disposed ? "disposed" : "ready",
      goal,
      liveActiveSeconds: this.getGoalForDisplay()?.usage.activeSeconds ?? 0,
      continuation: {
        queued: this.deliveries.hasPending(),
        running: this.running,
        autoResumeScheduled: goal !== null && this.providerLimitAutoResume.isScheduledFor(goal.goalId),
      },
    };
  };

  private dispose = (): void => {
    if (this.disposed) return;
    this.revision += 1;
    this.disposed = true;
    this.ready = false;
    this.pendingProviderDelivery = null;
    this.deliveries.invalidate();
    this.continuation.forgetFullGoal();
    this.continuation.clearContinuationState();
    this.continuation.clearPostCompactContinuationFallback();
    this.providerLimitAutoResume.clear();
    this.status.stopStatusRefresh();
    this.listeners.clear();
    this.disposedSnapshot = this.snapshot();
    try { this.options.onDispose?.(); }
    catch { /* Disposal is final even when a host callback throws. */ }
  };

  private checkContext = (): Extract<GoalControlResult, { ok: false }> | null => {
    if (this.disposed) return { ok: false, code: "disposed", message: "Goal controller is disposed." };
    if (!this.ready || !this.context) return { ok: false, code: "not_ready", message: "Goal session is reconstructing." };
    try {
      if (this.context.sessionManager !== this.sessionManager || this.context.sessionManager.getSessionId() !== this.sessionId) {
        this.dispose();
        return { ok: false, code: "disposed", message: "Goal session was replaced." };
      }
    } catch {
      this.dispose();
      return { ok: false, code: "disposed", message: "Goal session is no longer available." };
    }
    if (this.failed) return { ok: false, code: "operation_failed", message: "Goal runtime failed; reload the session before continuing." };
    return null;
  };

  private failClosed = (_error: unknown): GoalControlResult => {
    // Nested native/API/event boundaries describe one failure, not extra state
    // changes or diagnostics. Keep the first failure latched until reload.
    const message = "Goal operation failed; owned continuation is disabled until reload.";
    if (!this.failed) {
      this.failed = true;
      this.deliveries.invalidate();
      this.continuation.clearContinuationState();
      this.continuation.clearPostCompactContinuationFallback();
      this.providerLimitAutoResume.clear();
      this.changed();
      // Do not leak arbitrary host exception text (which may contain secrets).
      try { this.context?.ui.notify(message, "error"); } catch { /* No UI required. */ }
    }
    return { ok: false, code: "operation_failed", message };
  };

  private withFailureBoundary = <T>(operation: () => T): T => {
    try { return operation(); }
    catch (error) {
      this.failClosed(error);
      throw error; // Native commands/tools must not report false success.
    } finally { this.publish(); }
  };

  private mutateNative = <T>(operation: () => T): T => {
    const invalid = this.checkContext();
    if (invalid) throw new Error(invalid.message);
    return this.withFailureBoundary(operation);
  };

  private readonly sendMessage: ExtensionAPI["sendMessage"] = (message, options) =>
    this.withFailureBoundary(() => this.pi.sendMessage(message, options));

  private mutate = (operation: (ctx: ExtensionContext) => GoalControlResult | void): GoalControlResult => {
    const invalid = this.checkContext();
    if (invalid) return invalid;
    try {
      const result = this.withFailureBoundary(() => operation(this.context!));
      return result ?? { ok: true, snapshot: this.snapshot() };
    } catch (error) {
      return this.failClosed(error);
    } finally {
      this.publish();
    }
  };

  private readonly control: GoalController = {
    snapshot: () => this.snapshot(),
    subscribe: (listener) => {
      if (!this.disposed) this.listeners.add(listener);
      return () => { this.listeners.delete(listener); };
    },
    create: (objective, tokenBudget) => this.mutate((ctx) => {
      if (this.persistence.getGoal()) return { ok: false, code: "goal_exists", message: "Clear the existing goal before creating another." };
      const objectiveError = validateObjective(objective);
      if (objectiveError) return { ok: false, code: "invalid_objective", message: objectiveError };
      const budgetError = validateTokenBudget(tokenBudget, parseTokenBudgetPolicy(process.env.PI_CODEX_GOAL_TOKEN_BUDGET_POLICY));
      if (budgetError) return { ok: false, code: "invalid_budget", message: budgetError };
      this.setGoal(createThreadGoal(objective, tokenBudget), "runtime", ctx);
    }),
    editObjective: (objective) => this.mutate((ctx) => {
      if (!this.persistence.getGoal()) return { ok: false, code: "no_goal", message: "No goal is set." };
      const error = validateObjective(objective);
      if (error) return { ok: false, code: "invalid_objective", message: error };
      this.editObjective(objective, "runtime", ctx);
    }),
    pause: () => this.mutate((ctx) => {
      const goal = this.persistence.getGoal();
      if (!goal) return { ok: false, code: "no_goal", message: "No goal is set." };
      const result = updateGoalStatus(goal, "paused");
      if (!result.ok || !result.goal) return { ok: false, code: "invalid_transition", message: result.message };
      this.setGoal(result.goal, "runtime", ctx);
    }),
    clear: () => this.mutate((ctx) => {
      if (this.persistence.getGoal()) this.clearGoal("runtime", ctx);
    }),
  };

  private onReconstructed = (ctx: ExtensionContext): void => {
    if (this.disposed) return;
    const first = this.context === null;
    if (!first && ctx.sessionManager.getSessionId() !== this.sessionId) {
      this.dispose();
      return;
    }
    if (this.sessionManager && this.sessionManager !== ctx.sessionManager) {
      this.retiredSessionManagers.add(this.sessionManager);
    }
    this.context = ctx;
    this.sessionManager = ctx.sessionManager;
    this.sessionId = ctx.sessionManager.getSessionId();
    this.ready = true;
    if (first) {
      try { this.options.onReady?.(this.control); }
      catch (error) { this.failClosed(error); }
    } else {
      this.changed();
      this.publish();
    }
  };

  private readonly clearActiveAccounting = (): void => {
    this.runtimeState.accounting.activeGoalId = null;
    this.runtimeState.accounting.lastAccountedAt = null;
    this.runtimeState.accounting.lastSampledAt = null;
  };

  private readonly resetErrorRecovery = (): void => {
    this.runtimeState.recoveryState.resetRecoveryMachine();
  };

  getGoalForDisplay: () => ThreadGoal | null = () =>
    goalWithLiveUsage(
      this.persistence.getGoal(),
      this.runtimeState.accounting.activeGoalId,
      this.runtimeState.accounting.lastAccountedAt,
    );

  private createStateController(): ReturnType<typeof createGoalStateController> {
    return createGoalStateController({
      pi: this.pi,
      persistence: this.persistence,
      invalidateDeliveries: this.deliveries.invalidate,
      getRecoveryState: () => this.runtimeState.recoveryState,
      transitionEffectHandlers: {
        clearContinuation: this.continuation.clearContinuationState,
        clearActiveAccounting: this.clearActiveAccounting,
        resetRecovery: this.resetErrorRecovery,
        clearBudgetWarning: () => {
          this.runtimeState.accounting.budgetWarningSentFor = null;
        },
        clearHostOverflowRecovery: () => {
          this.runtimeState.recoveryState.clearActiveHostOverflowRecovery();
        },
        setRecoveryPausedAttention: (reason: string) => {
          this.runtimeState.recoveryState.setRecoveryPausedAttention(reason);
        },
        markContinuationQueued: this.continuation.markContinuationQueued,
        stopStatusRefresh: () => this.status.stopStatusRefresh(),
      },
      refreshUi: (ctx) => this.status.refreshUi(ctx),
    });
  }

  private createRecoveryRuntime(): ReturnType<typeof createGoalRecoveryRuntime<ExtensionContext>> {
    return createGoalRecoveryRuntime({
      getGoal: () => this.stateController.getGoal(),
      getRecoveryState: () => this.runtimeState.recoveryState,
      clearContinuationState: this.continuation.clearContinuationState,
      pauseGoalForRecovery: (ctx, recoveryReason) => {
        this.stateController.pauseForRecovery(ctx, recoveryReason);
      },
      refreshUi: this.status.refreshUi,
      maybeContinue: this.continuation.maybeContinue,
      scheduleProviderLimitAutoResume: (goalId, ctx) => {
        if (!this.allowOwnedWork()) return;
        this.autoResumeContext = ctx;
        this.providerLimitAutoResume.schedule(goalId);
        this.status.refreshUi(ctx);
      },
    });
  }

  queueGoalTurn = (goal: ThreadGoal, kind: GoalDeliveryKind, ctx: StatusContext): GoalResult => this.mutateNative(() => {
    if (!this.allowOwnedWork()) return { ok: false, message: "Goal continuation is not allowed.", goal: this.persistence.getGoal() };
    if (recoveryPhaseNeedsUserStartTurn(this.runtimeState.recoveryState.phase)) {
      const message =
        "Goal cannot restart native overflow recovery. Reduce context or switch models, then send a genuine user message before /goal resume.";
      this.stateController.pauseForRecovery(ctx, message);
      return { ok: false, message, goal: this.stateController.getGoal() };
    }
    this.continuation.markContinuationQueued(goal.goalId);
    this.deliveries.send(goal, kind);
    this.changed();
    this.publish();
    return { ok: true, message: "Goal follow-up queued.", goal };
  });

  private checkResumeGoal(
    current: ThreadGoal | null,
    goalId: string,
    source: GoalEntrySource,
    ctx: StatusContext,
  ): GoalResult | null {
    if (current?.status === "blocked" && source !== "command") {
      return { ok: false, message: "Blocked goals require explicit /goal resume.", goal: current };
    }
    if (
      current?.goalId === goalId &&
      recoveryPhaseNeedsUserStartTurn(this.runtimeState.recoveryState.phase)
    ) {
      return this.queueGoalTurn(current, "command_resume", ctx);
    }
    return null;
  }

  resumeGoalWithContinuation = (
    goalId: string,
    source: GoalEntrySource,
    ctx: StatusContext,
  ): GoalResult => this.mutateNative(() => {
    const current = this.stateController.getGoal();
    if (!this.allowOwnedWork()) {
      return { ok: false, message: "Goal continuation is not allowed.", goal: this.persistence.getGoal() };
    }
    const guarded = this.checkResumeGoal(current, goalId, source, ctx);
    if (guarded !== null) {
      return guarded;
    }
    const result = updateGoalStatus(current, "active");
    if (!result.ok || !result.goal || result.goal.goalId !== goalId) {
      return result;
    }
    this.providerLimitAutoResume.clear();
    switch (current?.status) {
      case "blocked":
        this.stateController.applyGoalTransition(
          { kind: "set", nextGoal: result.goal, source },
          ctx,
        );
        break;
      case "waiting":
        this.stateController.resumeWaitingGoal(ctx);
        break;
      case "active":
      case "paused":
      case "complete":
      case "budgetLimited":
      case undefined:
        this.stateController.resumePausedGoal(ctx);
    }
    const resumedGoal = this.stateController.getGoal();
    if (resumedGoal?.status === "active" && resumedGoal.goalId === goalId) {
      return this.queueGoalTurn(resumedGoal, "command_resume", ctx);
    }
    return result;
  });

  getEventHandlers = (): GoalRuntimeEventHandlers => {
    const handlers = createGoalRuntimeEventHandlers({
      onReconstructed: this.onReconstructed,
      pi: this.pi,
      deliveries: this.deliveries,
      runtimeState: this.runtimeState,
      stateController: this.stateController,
      continuation: this.continuation,
      goalAccounting: this.goalAccounting,
      recoveryRuntime: this.recoveryRuntime,
      status: this.status,
      providerLimitAutoResume: this.providerLimitAutoResume,
      clearActiveAccounting: this.clearActiveAccounting,
      resetErrorRecovery: this.resetErrorRecovery,
      resumeGoalWithContinuation: this.resumeGoalWithContinuation,
    });
    const wrap = <E extends ExtensionEvent, R>(handler: ExtensionHandler<E, R>): ExtensionHandler<E, R> =>
      async (event, ctx) => {
        if (this.disposed) {
          // If an old runner drains a queued message after shutdown, replace only
          // that owned payload. Never abort a native run: it may include user or
          // another extension's work. Pi normally retires the old runner itself.
          if (event.type === "message_end" && event.message.role === "custom") {
            const details = goalDeliveryDetails(event.message);
            if (details && details.kind !== "stale_continuation" && details.lifecycle === "queued") {
              const cancellation = cancelQueuedGoalWork(details);
              return { message: { ...event.message, content: cancellation.text, display: false, details: cancellation.details } } as R;
            }
          }
          return;
        }
        const reconstructing = event.type === "session_start" || event.type === "session_tree";
        if (this.retiredSessionManagers.has(ctx.sessionManager)) return;
        if (reconstructing && this.context) {
          try {
            if (ctx.sessionManager.getSessionId() !== this.sessionId) { this.dispose(); return; }
          } catch { this.dispose(); return; }
        }
        if (!reconstructing && this.context) {
          if (ctx.sessionManager !== this.sessionManager) return;
          const invalid = this.checkContext();
          // Failure denies new ownership, not native accounting/shutdown cleanup.
          if (invalid && invalid.code !== "operation_failed") {
            if (event.type === "session_shutdown") this.dispose();
            return;
          }
        }
        if (reconstructing) this.ready = false;
        if (event.type === "message_start" && !goalDeliveryDetails(event.message) &&
          (event.message.role === "user" || event.message.role === "custom")) {
          this.pendingProviderDelivery = null;
          this.externalInputPending = true;
          this.allowOwnedWork(); // External work is not aborted; a denied waiting goal stays inactive.
        }
        if (event.type === "agent_start") this.externalInputPending = false;
        if (event.type === "turn_start") this.completionRevision = this.mutationRevision;
        try {
          if (event.type === "context" && this.pendingProviderDelivery) {
            const pending = this.pendingProviderDelivery;
            this.pendingProviderDelivery = null;
            const allowed = this.allowOwnedWork();
            const goal = this.persistence.getGoal();
            if (!allowed || goal?.status !== "active" || goal.goalId !== pending.goalId) {
              this.continuation.requireFullGoal();
              // Finalizing our message marks it runnable, but must not overwrite
              // ownership of earlier user/extension input in this same batch.
              this.runtimeState.staleQueuedWorkGuard.noteStaleWorkStarted(pending.deliveryId, !this.externalInputPending);
            }
          }
          const result = await handler(event, ctx);
          if (event.type === "message_end") {
            const message = (result as MessageEndEventResult | undefined)?.message;
            const details = message ? goalDeliveryDetails(message) : null;
            if (details && details.kind !== "stale_continuation" && details.lifecycle === "delivered") {
              this.pendingProviderDelivery = { goalId: details.goalId, deliveryId: details.deliveryId };
            }
          }
          return result;
        }
        catch (error) {
          this.failClosed(error);
          throw error;
        } finally {
          if (event.type === "context" || event.type === "agent_end") this.externalInputPending = false;
          if (event.type === "agent_end" && this.running) { this.running = false; this.changed(); }
          if (event.type === "session_shutdown") this.dispose();
          this.publish();
        }
      };
    return {
      onInput: wrap(handlers.onInput), onContext: wrap(handlers.onContext),
      onSessionStart: wrap(handlers.onSessionStart), onSessionTree: wrap(handlers.onSessionTree),
      onBeforeAgentStart: wrap(handlers.onBeforeAgentStart), onAgentStart: wrap(handlers.onAgentStart),
      onMessageStart: wrap(handlers.onMessageStart), onMessageEnd: wrap(handlers.onMessageEnd),
      onTurnStart: wrap(handlers.onTurnStart), onToolExecutionEnd: wrap(handlers.onToolExecutionEnd),
      onTurnEnd: wrap(handlers.onTurnEnd), onAgentEnd: wrap(handlers.onAgentEnd),
      onSessionBeforeCompact: wrap(handlers.onSessionBeforeCompact), onSessionCompact: wrap(handlers.onSessionCompact),
      onSessionCompactFailed: wrap(handlers.onSessionCompactFailed), onSessionShutdown: wrap(handlers.onSessionShutdown),
    };
  };

  updateGoal = (
    ctx: ExtensionContext,
    toolCallId: string,
    status: "complete" | "blocked" | "waiting",
    reason?: string,
  ): GoalResult => this.mutateNative(() => {
    const goal = this.stateController.getGoal();
    if (
      goal &&
      ((this.runtimeState.completionGoalId !== null &&
        this.runtimeState.completionGoalId !== goal.goalId) ||
       (this.completionRevision !== null && this.completionRevision !== this.mutationRevision))
    ) {
      return {
        ok: false,
        message:
          "Goal changed while this response was running; inspect the current goal before updating its status.",
        goal,
      };
    }
    const validation = updateGoalStatus(goal, status, reason);
    if (!validation.ok) {
      return validation;
    }
    this.providerLimitAutoResume.clear();
    if (status === "blocked" || status === "waiting") {
      this.continuation.clearPostCompactContinuationFallback();
    }
    const completedTurnTokens = assistantTurnTokensForToolCall(
      ctx.sessionManager.getBranch(),
      toolCallId,
    );
    this.goalAccounting.accountProgress(ctx, false, completedTurnTokens, true);
    // A command can resume the goal before sibling tools finish and turn_end arrives.
    this.runtimeState.accounting.turnGoalId = null;
    const result = this.stateController.updateGoal("tool", ctx, status, reason);
    this.mutationRevision += 1;
    this.completionRevision = this.mutationRevision;
    this.publish();
    return result;
  });

  editObjective = (objective: string, source: GoalEntrySource, ctx: StatusContext): GoalResult => this.mutateNative(() => {
    const goal = this.persistence.getGoal();
    if (!goal) return { ok: false, message: "No goal is set.", goal: null };
    const error = validateObjective(objective);
    if (error) return { ok: false, message: error, goal };
    this.stateController.applyGoalTransition({ kind: "edit_objective", objective: objective.trim(), source }, ctx);
    this.mutationRevision += 1;
    this.continuation.requireFullGoal();
    this.publish();
    return { ok: true, message: "Goal objective updated.", goal: this.persistence.getGoal() };
  });

  setGoal = (nextGoal: ThreadGoal, source: GoalEntrySource, ctx: StatusContext): void => this.mutateNative(() => {
    this.providerLimitAutoResume.clear();
    this.stateController.applyGoalTransition({ kind: "set", nextGoal, source }, ctx);
    this.mutationRevision += 1;
    // A tool-created goal is known to this response, unlike a concurrent /goal replacement.
    if (source === "tool") {
      this.runtimeState.completionGoalId = nextGoal.goalId;
      this.completionRevision = this.mutationRevision;
    }
    if (source !== "runtime" && nextGoal.status === "active") this.allowOwnedWork();
    this.publish();
  });

  clearGoal = (source: GoalEntrySource, ctx: StatusContext): void => this.mutateNative(() => {
    this.providerLimitAutoResume.clear();
    this.stateController.applyGoalTransition({ kind: "clear", source }, ctx);
    this.continuation.requireFullGoal(); // Forget a cleared goal's pending objective refresh.
    this.mutationRevision += 1;
    this.publish();
  });

  cancelProviderLimitAutoResume = (_goalId: string, ctx: StatusContext): void => this.mutateNative(() => {
    this.providerLimitAutoResume.clear();
    this.status.refreshUi(ctx);
    this.publish();
  });
}

export function registerGoalRuntimeController(pi: ExtensionAPI, options: GoalExtensionOptions = {}): void {
  const controller = createGoalRuntimeController(pi, options);
  registerGoalTools(pi, {
    getGoal: controller.getGoalForDisplay,
    setGoal: controller.setGoal,
    updateGoal: controller.updateGoal,
  });
  registerGoalCommand(pi, {
    getGoal: controller.getGoalForDisplay,
    queueGoalTurn: controller.queueGoalTurn,
    setGoal: controller.setGoal,
    clearGoal: controller.clearGoal,
    editObjective: controller.editObjective,
    cancelProviderLimitAutoResume: controller.cancelProviderLimitAutoResume,
    resumeGoalWithContinuation: controller.resumeGoalWithContinuation,
  });
  registerGoalRuntimeEvents(pi, controller);
}
