// Bridge-owned USD ledger. Native goal tokens and AIR's rounded credits are never inputs here.
import { createHash } from "node:crypto";
import type { GoalPolicyState } from "../core/goal.ts";

export const GOAL_POLICY_ENTRY = "pi-junie-goal-policy";
type Row = Record<string, any>;
type Observation = { id: string; response?: string; signature: string; channels: number[]; usd: number; linked: boolean };
type Source = { id: string; checkpoint?: string; seen: string[]; observations: Observation[] };
export interface GoalPolicyRecord {
	version: 1;
	runtimeApiVersion: 1;
	goalId: string;
	generation: number;
	costLimitUsd?: number;
	accruedUsd: number;
	sources: Source[];
	state: GoalPolicyState;
	cause?: string;
	limitKind?: "usd" | "provider";
	updatedAtMs: number;
}
/** Append-only policy updates carry only changed cursors/observations, not cumulative history. */
interface GoalPolicyDelta extends GoalPolicyRecord {
	delta: true;
	previous: string;
}
const money = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value) ?? "undefined").digest("hex");
const entryKey = (entry: Row) => hash(entry.id ?? entry);
const responseKey = (m: Row) => hash([m.provider, m.model, m.responseId ?? [m.timestamp, m.content]]);
const channels = (u: Row): number[] => [u.input, u.output, u.cacheRead, u.cacheWrite, u.cost?.input, u.cost?.output, u.cost?.cacheRead, u.cost?.cacheWrite, u.cost?.total];
const signature = (u: Row) => hash(channels(u));
const near = (a: number, b: number) => Math.abs(a - b) <= Number.EPSILON * 16 * Math.max(1, a, b);

/** All four billing channels must be explicit, including explicit zero-priced/free models. */
export function goalModelPriced(model: unknown): boolean {
	const cost = (model as Row | undefined)?.cost;
	return !!cost && ["input", "output", "cacheRead", "cacheWrite"].every(k => money(cost[k]));
}

/** Selected-branch checkpoints, one-to-one response/entry aliases and a monotonic safety latch. */
export class GoalCostLedger {
	private data: GoalPolicyRecord;
	constructor(goalId: string, generation: number, cap: number | undefined, sourceId: string, baseline: readonly unknown[]) {
		if (cap !== undefined && (!money(cap) || cap <= 0)) throw new Error("Invalid goal USD soft cap");
		this.data = { version: 1, runtimeApiVersion: 1, goalId, generation, ...(cap === undefined ? {} : { costLimitUsd: cap }), accruedUsd: 0, sources: [], state: "running", updatedAtMs: Date.now() };
		this.register(sourceId, baseline);
	}
	get costUsd() { return this.data.accruedUsd; }
	get state() { return this.data.state; }
	get cause() { return this.data.cause; }
	get limitKind() { return this.data.limitKind; }
	get cap() { return this.data.costLimitUsd; }
	get updatedAtMs() { return this.data.updatedAtMs; }
	get generation() { return this.data.generation; }
	get goalId() { return this.data.goalId; }
	serialize(): GoalPolicyRecord { return structuredClone(this.data); }
	serializeUpdate(previous?: GoalPolicyRecord): GoalPolicyRecord | GoalPolicyDelta {
		const current = this.serialize();
		if (!previous) return current;
		const sources = current.sources.flatMap(source => {
			const before = previous.sources.find(s => s.id === source.id);
			if (!before) return [source];
			const observations = source.observations.filter(o => {
				const old = before.observations.find(b => b.id === o.id);
				return !old || JSON.stringify(old) !== JSON.stringify(o);
			});
			const seen = source.seen.slice(before.seen.length);
			return observations.length || seen.length ? [{ ...source, seen, observations }] : [];
		});
		return { ...current, sources, delta: true, previous: hash(previous) };
	}
	/** Reconstruct only the last generation's chain on the selected branch; broken links fail closed. */
	static restoreHistory(values: readonly unknown[]): GoalCostLedger {
		let first = values.length - 1;
		while (first > 0 && (values[first] as GoalPolicyDelta)?.delta === true) first--;
		let data = GoalCostLedger.restore(values[first]).serialize();
		for (const value of values.slice(first + 1)) {
			const delta = value as GoalPolicyDelta;
			if (!delta || delta.delta !== true || delta.previous !== hash(data) || delta.goalId !== data.goalId || delta.generation !== data.generation || !Array.isArray(delta.sources)) throw new Error("Broken saved goal policy chain");
			const sources = structuredClone(data.sources);
			const changed = new Set<string>();
			for (const update of delta.sources) {
				if (!update || changed.has(update.id) || !Array.isArray(update.seen) || !Array.isArray(update.observations)) throw new Error("Invalid saved goal source update");
				changed.add(update.id);
				const source = sources.find(s => s.id === update.id);
				if (!source) { sources.push(structuredClone(update)); continue; }
				if (update.checkpoint !== source.checkpoint) throw new Error("Goal baseline cannot change");
				source.seen.push(...update.seen);
				for (const o of update.observations) {
					const index = source.observations.findIndex(old => old.id === o.id);
					if (index < 0) source.observations.push(structuredClone(o));
					else source.observations[index] = structuredClone(o);
				}
			}
			const { delta: _delta, previous: _previous, ...record } = delta;
			data = GoalCostLedger.restore({ ...record, sources }).serialize();
		}
		return GoalCostLedger.restore(data);
	}
	static restore(value: unknown): GoalCostLedger {
		const d = value as GoalPolicyRecord;
		const safeId = (s: unknown) => typeof s === "string" && /^[a-zA-Z0-9._:-]{1,256}$/.test(s);
		if (!d || (d as GoalPolicyDelta).delta !== undefined || d.version !== 1 || d.runtimeApiVersion !== 1 || !safeId(d.goalId) || !Number.isSafeInteger(d.generation) || d.generation < 1 || !money(d.accruedUsd) || !money(d.updatedAtMs)
			|| (d.costLimitUsd !== undefined && (!money(d.costLimitUsd) || d.costLimitUsd <= 0)) || !["running", "paused", "limited", "complete", "disabled"].includes(d.state)
			|| (d.limitKind !== undefined && !["usd", "provider"].includes(d.limitKind)) || (d.cause !== undefined && typeof d.cause !== "string") || !Array.isArray(d.sources) || !d.sources.length) throw new Error("Invalid or unsupported saved goal USD policy");
		const ids = new Set<string>(); let sum = 0;
		for (const source of d.sources) {
			if (!safeId(source.id) || (source.checkpoint !== undefined && !/^[a-f0-9]{64}$/.test(source.checkpoint)) || ids.has(source.id) || !Array.isArray(source.seen) || !source.seen.every(s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s)) || !Array.isArray(source.observations)) throw new Error("Invalid saved goal cost source");
			ids.add(source.id);
			for (const o of source.observations) {
				if (typeof o.id !== "string" || typeof o.signature !== "string" || !money(o.usd) || typeof o.linked !== "boolean" || !Array.isArray(o.channels) || o.channels.length !== 9 || !o.channels.every(money) || !near(o.channels[8], o.usd) || (o.response !== undefined && typeof o.response !== "string")) throw new Error("Invalid saved goal observation");
				sum += o.usd;
			}
		}
		if (Math.abs(sum - d.accruedUsd) > 1e-8 * Math.max(1, sum)) throw new Error("Inconsistent saved goal spending");
		if (d.costLimitUsd !== undefined && d.accruedUsd >= d.costLimitUsd && d.state !== "limited") throw new Error("Missing saved goal cap latch");
		const ledger = new GoalCostLedger(d.goalId, d.generation, d.costLimitUsd, d.sources[0].id, []);
		ledger.data = structuredClone(d);
		return ledger;
	}
	register(id: string, baseline: readonly unknown[]): void {
		const identity = hash(id); // Stable Pi session identity, never a path or AIR's ephemeral child id.
		if (this.data.sources.some(s => s.id === identity)) return;
		const entries = baseline as readonly Row[];
		this.data.sources.push({ id: identity, ...(entries.length ? { checkpoint: entryKey(entries.at(-1)!) } : {}), seen: [], observations: [] });
	}
	hasSource(id: string): boolean { return this.data.sources.some(s => s.id === hash(id)); }
	private source(id: string): Source {
		const s = this.data.sources.find(s => s.id === hash(id));
		if (!s) throw new Error("Unregistered goal cost source; child requests must be adopted before execution");
		return s;
	}
	/** A runtime response may arrive before its assistant/usage/summary entry. Link the entry later, once. */
	observe(sourceId: string, requestId: string, message: unknown): void {
		const source = this.source(sourceId); const m = message as Row;
		const response = m ? responseKey(m) : undefined;
		if (source.observations.some(o => o.id === requestId || (response && o.response === response))) return;
		this.add(source, requestId, m?.usage, response, false);
	}
	refresh(sourceId: string, entries: readonly unknown[], observedOnly = false): void {
		const source = this.source(sourceId); const seen = new Set(source.seen);
		const branch = entries as readonly Row[];
		const checkpoint = source.checkpoint ? branch.findIndex(e => entryKey(e) === source.checkpoint) : -1;
		// Baseline is one immutable branch checkpoint, not a hash of every pre-goal entry.
		for (const e of branch.slice(checkpoint + 1)) {
			const assistant = e.type === "message" && e.message?.role === "assistant";
			if (!assistant && e.type !== "usage" && !(["compaction", "branch_summary"].includes(e.type) && e.usage)) continue;
			const key = entryKey(e);
			if (seen.has(key)) continue;
			seen.add(key); source.seen.push(key);
			const u = assistant ? e.message.usage : e.usage;
			const response = assistant ? responseKey(e.message) : undefined;
			const sig = u && signature(u);
			// Stored assistants have stable provider response identity. Helper/summary usage lacks that field;
			// consume exactly one unlinked live observation, never collapse two equally priced requests.
			const known = response ? source.observations.find(o => o.response === response) : source.observations.find(o => !o.linked && o.signature === sig);
			if (known) { known.linked = true; continue; }
			// Native summaries may aggregate several sequential provider responses into one usage entry.
			// Match every billing channel, not just USD, and consume each pending response only once.
			if (!assistant && ["compaction", "branch_summary"].includes(e.type) && u) {
				const pending = source.observations.filter(o => !o.linked);
				const wanted = channels(u); const sum = Array<number>(9).fill(0); const matched: Observation[] = [];
				for (const o of pending) {
					matched.push(o); o.channels.forEach((v, i) => { sum[i] += v; });
					if (sum.every((v, i) => near(v, wanted[i]))) { for (const item of matched) item.linked = true; break; }
				}
				if (matched.length && matched.every(o => o.linked)) continue;
			}
			// Once goal execution stops, later ordinary chat may coexist with a delayed owned helper.
			// Its live responses still accrue via observe(); authoritative scans may only link them,
			// never sweep unrelated later chat into the retired generation's ledger.
			if (!observedOnly) this.add(source, key, u, response, true);
		}
	}
	private add(source: Source, id: string, u: Row | undefined, response: string | undefined, linked: boolean): void {
		if (!u || !["input", "output", "cacheRead", "cacheWrite"].every(k => money(u[k])) || !money(u.cost?.total)
			|| !["input", "output", "cacheRead", "cacheWrite"].every(k => money(u.cost[k]))
			|| !near(u.cost.input + u.cost.output + u.cost.cacheRead + u.cost.cacheWrite, u.cost.total)) {
			this.disable("Goal accounting is unknown: missing or invalid model usage/cost. Run /goal clear, then retry with a priced model."); return;
		}
		const amount = u.cost.total;
		if (!Number.isFinite(this.data.accruedUsd + amount)) { this.disable("Goal USD accounting overflow; execution disabled."); return; }
		source.observations.push({ id, response, signature: signature(u), channels: channels(u), usd: amount, linked });
		this.data.accruedUsd += amount;
		this.touch();
		if (this.cap !== undefined && this.costUsd >= this.cap) {
			this.data.state = "limited";
			this.data.limitKind = "usd";
			this.data.cause = "Goal reached its USD soft cap; in-flight requests may overshoot. Run /goal clear, then /goal <objective> to start again.";
		}
	}
	providerLimit(): void {
		if (this.state === "limited") return;
		this.data.state = "limited"; this.data.limitKind = "provider";
		this.data.cause = "Goal stopped at the provider usage/billing limit. Resolve the provider limit, then run /goal clear and /goal <objective> to start again.";
		this.touch();
	}
	setState(state: "paused" | "complete"): void {
		if (this.state === "limited" || this.state === "disabled" || this.state === state) return;
		this.data.state = state; this.touch();
	}
	disable(cause: string): void {
		if (this.state === "limited") return;
		this.data.state = "disabled"; this.data.cause = cause; this.touch();
	}
	private touch() { this.data.updatedAtMs = Math.max(this.data.updatedAtMs, Date.now()); }
}
