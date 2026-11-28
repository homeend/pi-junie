// Session-lifetime derivation of the public goal runtime. Native state is the sole lifecycle authority.
import type { GoalControlResult, GoalControlSnapshot } from "pi-junie-goal/control";
import type { GoalControl, GoalSnapshot } from "../core/goal.ts";
import { displayedGoalStatus, validGoalObjective } from "../core/goal.ts";
import type { GoalRuntimeHost } from "./goal-runtime.ts";
import type { GoalCostPolicy } from "./goal-cost-policy.ts";

export const GOAL_RECOVERY = "Saved goal is paused; paid work and Brave Mode do not resume on load. Run /goal clear, then /goal <objective> to start again.";

export class GoalSession implements GoalControl {
	private generation = 0;
	private goalId?: string;
	private retired = false;
	private running = false;
	private brave = false;
	private closed = false;
	private timer?: ReturnType<typeof setInterval>;
	private last = "";
	private readonly listeners = new Set<(snapshot: GoalSnapshot | undefined) => void>();
	private readonly detach: () => void;
	private restoring = false;
	private lastRevision = -1;
	private lastReason?: string;
	/** Invalidates pending setup/planning without aborting already running tools. */
	setupGeneration = 0;
	private setupAbort = new AbortController();
	get setupSignal(): AbortSignal { return this.setupAbort.signal; }

	readonly host: GoalRuntimeHost;
	readonly costs?: GoalCostPolicy;
	constructor(host: GoalRuntimeHost, costs?: GoalCostPolicy) {
		this.host = host;
		this.costs = costs;
		this.detach = host.subscribe(s => this.changed(s));
		if (costs) {
			costs.onChange = () => this.publish();
			costs.onBlocked = () => {
				this.running = false; this.brave = false;
				if (this.host.snapshot()?.goal?.status === "active") this.require(this.host.controller().pause());
				this.publish();
			};
		}
	}
	get available() { return !this.closed && this.host.available; }
	get unavailableReason() { return this.host.unavailableReason; }
	get continuationAllowed() { return this.available && this.running && !this.costs?.blocked; }
	get braveOverride() { return this.continuationAllowed && this.brave && this.host.snapshot()?.goal?.status === "active"; }

	/** Called immediately after bind, with continuation still denied since before session_start. */
	restore(): void {
		const goal = this.host.snapshot()?.goal;
		if (!goal) return;
		this.costs?.restore(goal.goalId);
		this.generation = Math.max(this.generation, this.costs?.ledger?.generation ?? 0);
		if (goal.status === "complete" || goal.status === "budgetLimited" || this.costs?.ledger?.state === "limited") { this.publish(); return; }
		this.restoring = true;
		this.lastReason = GOAL_RECOVERY;
		if (goal.status === "active" || goal.status === "waiting") this.require(this.host.controller().pause());
		this.costs?.lifecycle("paused");
		this.restoring = false;
		this.publish();
	}
	snapshot(): GoalSnapshot | undefined {
		const native = this.host.snapshot();
		const g = native?.goal;
		if (!this.available || !native || !g) return undefined;
		const ledger = this.costs?.ledger;
		const limited = g.status === "budgetLimited" || ledger?.state === "limited";
		return {
			goalId: g.goalId, objective: g.objective, status: g.status,
			reason: ledger?.cause ?? this.lastReason ?? g.blockedReason ?? g.waitingReason ?? (g.status === "paused" ? "Goal paused. Run /goal clear, then /goal <objective> to start again." : limited ? "Goal reached its native token/provider limit." : undefined),
			createdAtMs: g.createdAt * 1000, updatedAtMs: Math.max(g.updatedAt * 1000, ledger?.updatedAtMs ?? 0),
			elapsedActiveSeconds: Math.floor(native.liveActiveSeconds), llmTokensUsed: g.usage.tokensUsed,
			...(g.tokenBudget === null ? {} : { llmTokenBudget: g.tokenBudget }),
			goalCostUsd: ledger?.costUsd ?? 0,
			...(ledger?.cap === undefined ? {} : { costLimitUsd: ledger.cap }),
			policyState: limited ? "limited" : ledger?.state === "disabled" ? "disabled" : g.status === "complete" ? "complete" : g.status === "active" && this.running ? "running" : "paused",
			...(ledger?.limitKind ? { limitKind: ledger.limitKind } : {}),
			generation: this.generation, revision: native.revision,
		};
	}
	subscribe(listener: (snapshot: GoalSnapshot | undefined) => void): () => void {
		if (this.closed) return () => {};
		this.listeners.add(listener);
		return () => { this.listeners.delete(listener); };
	}
	activate(objective: string, brave: boolean, cap?: number): void {
		this.lastReason = undefined;
		this.running = true;
		this.brave = brave;
		try {
			this.require(this.host.controller().create(objective, null));
			this.costs?.start(this.host.snapshot()!.goal!.goalId, this.generation, cap);
		}
		catch (error) { this.running = false; this.brave = false; throw error; }
		this.publish();
	}
	async editObjective(objective: string): Promise<void> {
		if (!validGoalObjective(objective)) throw new Error("Invalid goal objective");
		const status = displayedGoalStatus(this.snapshot());
		if (status !== "active" && status !== "limited") throw new Error("There is no editable displayed goal");
		this.require(this.host.controller().editObjective(objective.trim()));
	}
	async clear(): Promise<void> {
		this.setupGeneration++;
		this.setupAbort.abort(); this.setupAbort = new AbortController();
		this.running = false; this.brave = false;
		this.costs?.refresh();
		this.require(this.host.controller().clear());
		this.costs?.clear();
		this.publish();
	}
	/** Stop/cancel and failures retire execution, unlike clear which does not abort current work. */
	pause(): void {
		this.running = false; this.brave = false;
		if (this.host.snapshot()?.goal?.status === "active") this.require(this.host.controller().pause());
		this.publish();
	}
	private require(result: GoalControlResult) { if (!result.ok) throw new Error(result.message); }
	private changed(s: GoalControlSnapshot): void {
		if (this.closed || s.revision < this.lastRevision) return;
		this.lastRevision = s.revision;
		if (s.goal?.goalId !== this.goalId) {
			this.goalId = s.goal?.goalId;
			if (this.goalId) { this.generation++; this.retired = false; }
			else this.retired = true;
		}
		if (s.goal && s.goal.status !== "active") this.brave = false;
		if (s.goal && ["complete", "paused", "blocked", "budgetLimited"].includes(s.goal.status)) this.running = false;
		if (s.goal) this.costs?.lifecycle(s.goal.status);
		if (!this.restoring) this.publish();
	}
	private publish(): void {
		if (this.closed) return;
		const state = this.snapshot();
		const ticking = state?.status === "active" && state.policyState === "running";
		if (ticking && !this.timer) { this.timer = setInterval(() => this.publish(), 1000); this.timer.unref(); }
		if (!ticking && this.timer) { clearInterval(this.timer); this.timer = undefined; }
		const encoded = JSON.stringify(state);
		if (encoded === this.last) return;
		this.last = encoded;
		for (const listener of this.listeners) { try { listener(state); } catch { /* observers cannot break state changes */ } }
	}
	/** Wait across native owned continuation turns without disposing live/child event sinks between them. */
	async drain(waitForIdle: () => Promise<void>): Promise<void> {
		for (;;) {
			// Native deliveries can enter Pi on the next microtask / immediate after agent_end.
			await new Promise<void>(resolve => setImmediate(resolve));
			const native = this.host.snapshot();
			if (!this.continuationAllowed || this.retired || !native?.goal || native.goal.status !== "active") return;
			if (!native.continuation.queued && !native.continuation.running) return;
			await waitForIdle();
		}
	}
	dispose(disposeCosts = true): void {
		if (this.closed) return;
		this.closed = true; this.running = false; this.brave = false; this.setupGeneration++;
		this.setupAbort.abort();
		clearInterval(this.timer); this.timer = undefined;
		if (disposeCosts) this.costs?.dispose();
		this.detach(); this.listeners.clear(); this.host.dispose();
	}
}
