// Instance-local guards on Pi's public model runtime; no copied provider/plugin code is modified.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { lazyStream, type Api, type Model, type AssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { GOAL_POLICY_ENTRY, GoalCostLedger, goalModelPriced, type GoalPolicyRecord } from "./goal-cost.ts";
import { isProviderUsageLimit } from "./failures.ts";

type Scope = { policy: GoalCostPolicy; source: AgentSession; ledger?: GoalCostLedger };
const scope = new AsyncLocalStorage<Scope>();
const installed = new WeakSet<ModelRuntime>();

/** Covers normal requests, retry requests, native compaction and registry.complete helper calls. */
export function installGoalCostGuard(runtime: ModelRuntime): void {
	if (installed.has(runtime)) return;
	installed.add(runtime);
	for (const name of ["stream", "streamSimple", "streamDeferred"] as const) {
		const original = runtime[name].bind(runtime) as (...args: any[]) => AssistantMessageEventStream;
		const guarded = (model: Model<Api>, ...args: any[]): AssistantMessageEventStream => {
			const current = scope.getStore();
			if (!current || current.policy.runtime !== runtime || !current.ledger) return original(model, ...args);
			const { policy, ledger, source } = current;
			const requestId = randomUUID();
			return lazyStream(model, async () => {
				policy.beforeRequest(ledger, source, model);
				const controller = new AbortController();
				const release = policy.trackRequest(controller);
				const options = args[1] ?? {};
				try {
					const inner = original(model, args[0], {
						...options,
						signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
						onPayload: async (payload: unknown, actualModel: Model<Api>) => {
							const transformed = await options.onPayload?.(payload, actualModel);
							// Auth resolution and plugin transforms may await while another child finishes/latches.
							policy.beforeRequest(ledger, source, actualModel);
							controller.signal.throwIfAborted();
							return transformed;
						},
					});
					return (async function* () {
						try {
							for await (const event of inner) {
								// Account BEFORE consumers can dispatch the response's tools/next request.
								if (event.type === "done" || event.type === "error") policy.response(ledger, source, requestId, event.type === "done" ? event.message : event.error, model);
								yield event;
							}
						} finally { release(); }
					})();
				} catch (error) { release(); throw error; }
			});
		};
		// Public instance methods have different context/handle generic arguments; each original is retained exactly.
		Object.defineProperty(runtime, name, { configurable: true, writable: true, value: guarded });
	}
	// These operations have no bridge-supported usage-entry oracle. Do not silently charge them as zero.
	for (const name of ["generateImages", "classify"] as const) {
		const original = runtime[name].bind(runtime) as (...args: any[]) => Promise<any>;
		const guarded = (...args: any[]) => {
			const current = scope.getStore();
			if (current?.policy.runtime === runtime && current.ledger === current.policy.ledger && current.ledger?.cap !== undefined) {
				current.policy.rejectPath("Image/classifier helper accounting is unavailable under a goal USD soft cap.");
			}
			return original(...args);
		};
		Object.defineProperty(runtime, name, { configurable: true, writable: true, value: guarded });
	}
}

/** Root-owned ledger and registered in-process sources. The runtime still owns lifecycle/objective/tokens. */
export class GoalCostPolicy {
	ledger?: GoalCostLedger;
	private root?: AgentSession;
	private readonly sources = new Map<string, { session: AgentSession; unsubscribe: () => void }>();
	private readonly wrapped = new WeakSet<AgentSession>();
	private readonly requests = new Map<AbortController, { done: Promise<void>; resolve: () => void }>();
	private lastSaved = "";
	private savedRecord?: GoalPolicyRecord;
	private closed = false;
	private latched = false;
	private storageFailed = false;
	onChange: () => void = () => {};
	onBlocked: () => void = () => {};
	readonly runtime: ModelRuntime;
	constructor(runtime: ModelRuntime) { this.runtime = runtime; installGoalCostGuard(runtime); }
	get blocked() { return this.ledger && ["limited", "disabled", "paused"].includes(this.ledger.state); }
	/** Only goal-owned work inherits the policy. Retained goals never lock ordinary chat. */
	get currentLedger(): GoalCostLedger | undefined {
		const current = scope.getStore();
		return current?.policy === this && current.ledger === this.ledger ? current.ledger : undefined;
	}
	trackRequest(controller: AbortController): () => void {
		let resolve!: () => void;
		const done = new Promise<void>(r => { resolve = r; });
		this.requests.set(controller, { done, resolve });
		return () => { this.requests.delete(controller); resolve(); };
	}
	attachRoot(session: AgentSession): void { this.root = session; this.register(session); }
	register(session: AgentSession): void {
		if (this.closed) throw new Error("Goal cost host is closed");
		const ledger = this.currentLedger ?? (this.ledger?.state === "running" ? this.ledger : undefined);
		if (session.modelRuntime !== this.runtime && ledger?.cap !== undefined) this.rejectPath("External/unadopted child runtime cannot be tracked under a goal USD soft cap.");
		if (ledger?.cap !== undefined && !goalModelPriced(session.model)) this.rejectPath("Child model pricing is unknown under the goal USD soft cap.");
		const existing = this.sources.get(session.sessionId);
		if (existing?.session === session) return;
		if (existing && ledger?.cap !== undefined) this.rejectPath("A duplicate live Pi child identity cannot be safely tracked under a goal USD soft cap.");
		existing?.unsubscribe();
		ledger?.register(session.sessionId, session.sessionManager.getBranch());
		const unsubscribe = session.subscribe(event => {
			if (event.type === "tool_execution_end" || event.type === "compaction_end" || event.type === "agent_end") this.refresh();
		});
		this.sources.set(session.sessionId, { session, unsubscribe });
		if (!this.wrapped.has(session)) {
			this.wrapped.add(session);
			const prompt = session.prompt.bind(session);
			session.prompt = (...args) => this.inSource(session, () => prompt(...args), this.ledger?.state === "running");
			const compact = session.compact.bind(session);
			session.compact = (...args) => this.inSource(session, () => compact(...args), this.ledger?.state === "running");
		}
		this.save();
	}
	/** Explicit managed helper scopes retain their latch; session wrappers decide whether a turn is owned. */
	inSource<T>(session: AgentSession, fn: () => T, owned = true): T {
		const inherited = scope.getStore();
		const ledger = this.closed ? undefined : inherited?.policy === this ? inherited.ledger : owned ? this.ledger : undefined;
		return scope.run({ policy: this, source: session, ledger }, fn);
	}
	/** Called before bindExtensions (session_start may itself invoke helpers), not after a child has run. */
	bindChild<T>(session: AgentSession, fn: () => Promise<T>): Promise<T> {
		this.register(session);
		return this.inSource(session, fn, this.ledger?.state === "running");
	}
	start(goalId: string, generation: number, cap?: number): void {
		if (!this.root) throw new Error("Goal accounting is not ready");
		this.savedRecord = undefined; this.lastSaved = ""; this.latched = false; this.storageFailed = false;
		this.ledger = new GoalCostLedger(goalId, generation, cap, this.root.sessionId, this.root.sessionManager.getBranch());
		for (const { session } of this.sources.values()) this.ledger.register(session.sessionId, session.sessionManager.getBranch());
		this.save();
	}
	restore(goalId: string): void {
		const entries = this.root!.sessionManager.getBranch();
		const saved = entries.flatMap(e => e.type === "custom" && e.customType === GOAL_POLICY_ENTRY ? [e.data] : []);
		try {
			const ledger = GoalCostLedger.restoreHistory(saved);
			if (ledger.goalId !== goalId) throw new Error("Goal/policy identity mismatch");
			this.ledger = ledger;
			this.savedRecord = ledger.serialize(); this.lastSaved = JSON.stringify(this.savedRecord);
			// Forks use a new Pi session identity; historical charges come from the selected policy checkpoint.
			ledger.register(this.root!.sessionId, entries);
			// Terminal/paused generations already drained their owned responses live. Later entries may
			// be ordinary chat: scanning them on reopen would rewrite the goal's final accounting boundary.
			if (ledger.state === "running") this.refresh(true);
			else this.save();
		} catch {
			this.savedRecord = undefined; this.lastSaved = "";
			this.ledger = new GoalCostLedger(goalId, 1, undefined, this.root!.sessionId, entries);
			this.ledger.disable("Saved goal USD policy is missing, malformed or unsupported. Execution is disabled. Run /goal clear, then /goal <objective>.");
			this.save();
		}
	}
	lifecycle(status: string): void {
		if (status === "complete") this.ledger?.setState("complete");
		else if (["paused", "blocked", "waiting", "budgetLimited"].includes(status)) this.ledger?.setState("paused");
		this.save();
	}
	clear(): void { this.ledger = undefined; this.savedRecord = undefined; this.latched = false; this.storageFailed = false; this.lastSaved = ""; }
	refresh(force = false): void {
		if (!this.ledger || this.closed || (!force && this.ledger.state !== "running" && !this.currentLedger)) return;
		for (const [id, { session }] of this.sources) {
			// A later ordinary-chat child is observed for cleanup, not adopted into a retired goal.
			if (this.ledger.hasSource(id)) this.ledger.refresh(id, session.sessionManager.getBranch(), this.ledger.state !== "running");
		}
		this.save();
	}
	beforeRequest(ledger: GoalCostLedger, source: AgentSession, model: Model<Api>): void {
		if (this.closed) throw new Error("Goal session closed");
		if (ledger !== this.ledger) return; // Clear does not stop work already running or adopt it into a later goal.
		this.refresh();
		if (this.blocked) throw new Error(ledger.cause ?? "Saved goal cannot execute. Run /goal clear, then /goal <objective>.");
		if (!this.sources.has(source.sessionId)) this.rejectPath("Unadopted child request blocked under the goal policy.");
		if (ledger.cap !== undefined && !goalModelPriced(model)) this.rejectPath("Model pricing is unknown. Retry without a goal cost cap or choose a priced model.");
	}
	response(ledger: GoalCostLedger, source: AgentSession, requestId: string, message: unknown, model: Model<Api>): void {
		if (this.closed || ledger !== this.ledger) return;
		const m = message as { errorMessage?: string; usage?: { input: number; output: number; cacheRead: number; cacheWrite: number } };
		// Classify before generic missing-usage cleanup and before the copied runtime schedules recovery.
		// A billing/quota latch is not a USD-cap latch and must survive the consequent abort/pause.
		if (m?.errorMessage && isProviderUsageLimit(m.errorMessage)) ledger.providerLimit();
		const u = m?.usage;
		if (ledger.limitKind === "provider" && !u) { this.save(); return; }
		if (ledger.cap !== undefined && (!u || (!u.input && !u.output && !u.cacheRead && !u.cacheWrite && [model.cost.input, model.cost.output, model.cost.cacheRead, model.cost.cacheWrite].some(v => v > 0)))) {
			ledger.disable("Goal accounting is unknown: provider returned no usage. Run /goal clear, then retry with a priced model.");
		} else ledger.observe(source.sessionId, requestId, message);
		this.save();
	}
	/** Tool dispatch must recheck after asynchronous approval as another source may finish meanwhile. */
	toolBlock(): { block: true; reason: string } | undefined {
		if (this.closed || !this.currentLedger) return undefined;
		this.refresh();
		return this.blocked ? { block: true, reason: this.ledger?.cause ?? "Saved goal is paused. Run /goal clear, then /goal <objective>." } : undefined;
	}
	rejectPath(reason: string): never {
		this.ledger?.disable(reason + " Run /goal clear, then retry without a cap or use a supported path.");
		this.save();
		throw new Error(reason);
	}
	private save(): void {
		if (!this.ledger || !this.root || this.closed) return;
		const data = this.ledger.serialize();
		const encoded = JSON.stringify(data);
		if (encoded !== this.lastSaved && !this.storageFailed) {
			// Persist before publication/abort. If storage fails, deny all further execution in memory too.
			try {
				this.root.sessionManager.appendCustomEntry(GOAL_POLICY_ENTRY, this.ledger.serializeUpdate(this.savedRecord));
				this.lastSaved = encoded; this.savedRecord = data;
			} catch {
				this.storageFailed = true;
				this.ledger.disable("Goal accounting policy could not be saved; execution is disabled. Reload the session, then run /goal clear before retrying.");
			}
			try { this.onChange(); } catch { /* observers cannot disable policy enforcement */ }
		}
		if (["limited", "disabled"].includes(this.ledger.state) && !this.latched) {
			this.latched = true;
			try { this.onBlocked(); } catch { /* abort must still run if the native pause/storage path fails */ }
			for (const controller of this.requests.keys()) controller.abort();
			for (const { session } of this.sources.values()) void session.abort().catch(() => {});
		}
	}
	/** Final authoritative scan before child relay unsubscription; costs live at the root after handles vanish. */
	drain(_session: AgentSession): void {
		// Retain the accounting observer until root disposal: delayed helper completions and final usage
		// can follow the visible child-finished event. Presentation unsubscription does not own billing.
		this.refresh();
	}
	async close(): Promise<void> {
		for (const controller of this.requests.keys()) controller.abort();
		await Promise.allSettled([...this.requests.values()].map(r => r.done).concat([...this.sources.values()].map(({ session }) => session.abort())));
		this.dispose();
	}
	dispose(): void {
		for (const controller of this.requests.keys()) controller.abort();
		this.refresh(); this.closed = true;
		for (const { unsubscribe } of this.sources.values()) unsubscribe();
		this.sources.clear();
	}
}
