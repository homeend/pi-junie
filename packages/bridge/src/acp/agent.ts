// ACP agent driver: dispatches ACP methods from the client (AIR) to an AgentBackend (core port).
// All ACP knowledge lives in src/acp; the backend only sees core types.
import { randomUUID } from "node:crypto";

import { resolveFeatures } from "../compat/features.ts";
import { displayedGoalStatus, validGoalObjective, type GoalSetupRequest, type GoalSetupResult, type GoalSnapshot } from "../core/goal.ts";
import { decodeGoalSetup, encodeGoalSetup, encodeGoalSnapshot, GOAL_DESCRIPTOR, GOAL_METHOD } from "./goal.ts";
import { type Logger, silentLogger } from "../core/log.ts";
import type { AgentBackend, BackendSession } from "../core/ports.ts";
import type { ClientProfile, PermissionDecision, PermissionRequest, PlanDecision, PlanReview, PromptInput, QuestionAnswers, QuestionForm, SubagentEvent, TurnEvent, TurnResult } from "../core/types.ts";
import {
	EFFORT_CONFIG_ID,
	MODEL_CONFIG_ID,
	decodeClientProfile,
	decodeMixValue,
	decodeModelValue,
	decodePrompt,
	decodeProviderBinding,
	decodeCommand,
	decodeListLimit,
	decodeMcpServers,
	decodeSkillRoots,
	encodeCommands,
	encodeConfigOptions,
	encodeHistory,
	encodePlan,
	encodePlanReview,
	encodePlanReviewDone,
	decodePlanDecision,
	decodeModeValue,
	MODE_CONFIG_ID,
	encodeSessionSummary,
	encodePromptResult,
	encodeProviderList,
	decodePermissionOutcome,
	encodePermissionRequest,
	encodeToolUpdate,
	encodeTurnEvent,
	BRAVE_CONFIG_ID,
	decodeBraveValue,
	decodeEcoValue,
	ECO_CONFIG_ID,
	MessageIds,
	standaloneMessage,
	encodeSessionFailure,
	encodeQuestionForm,
	decodeQuestionAnswers,
} from "./codec.ts";
import { AGENT_FILE_CHANGE_REPORT, decodeFileChangeReportRequest, encodeFileChangeReport } from "./file-changes.ts";
import { type JsonObject, JsonRpcPeer, RpcError, type Transport } from "./jsonrpc.ts";
import { type InitializeParams, type InitializeResult, PROTOCOL_VERSION, type ProvidersSetParams, type SessionPromptParams, type SessionUpdate } from "./wire.ts";

const MODEL_DISCOVERY_WAIT_MS = 10_000;

/** Per-transcript stream state: tool calls already announced, message ids. */
interface TranscriptState {
	knownTools: Set<string>;
	messages: MessageIds;
}

/** AIR capability: subagents as child sessions. */
const NATIVE_SUBAGENT_SESSIONS = "nativeSubagentSessions";

interface SessionEntry {
	backend: BackendSession;
	goalUnsubscribe?: () => void;
	goalSetup?: AbortController;
	goalMutation?: Promise<void>;
	goalObservation?: number;
	turn?: AbortController;
	/** Settles when the running turn has released the session. */
	turnDone?: Promise<void>;
	/** Failed turns so far (ids of AIR failure rows). */
	failures?: number;
	/** The session's folders: its cwd and additional directories (bounds of changed-file reports). */
	roots?: string[];
}

/** v1 steering: AIR sends a message typed while a turn runs (only when we advertise `_meta.steering.supported`). */
export const STEERING_METHOD = "_session/steering";
/** Top-level `_meta` key on the session/update that ends a turn AIR did not start with session/prompt. */
const LAST_REQUEST_COMPLETE = "lastRequestComplete";
const AUTH_STATUS_METHOD = "_auth/status_update";
/** What Junie reports when its models come from the IDE's proxy (`AcpLlmAccess`). */
const IDE_PROXY_AUTH_STATUS = { kind: "account", label: "JetBrains AI", detail: "IDE" };

export interface AcpAgentOptions {
	logger?: Logger;
}

export class AcpAgent {
	private readonly peer: JsonRpcPeer;
	private readonly backend: AgentBackend;
	private readonly log: Logger;
	private readonly sessions = new Map<string, SessionEntry>();
	private client?: ClientProfile;

	constructor(transport: Transport, backend: AgentBackend, options: AcpAgentOptions = {}) {
		this.backend = backend;
		this.log = options.logger ?? silentLogger;
		this.peer = new JsonRpcPeer(
			transport,
			(method, params) => this.traced(method, params),
			(method, params) => this.handleNotification(method, params),
			(line) => this.log.warn(line),
		);
		backend.onModelsChanged(() => this.broadcastConfigOptions());
	}

	get clientProfile(): ClientProfile | undefined {
		return this.client;
	}

	/** Logs one line per request: method, key params, outcome and duration. */
	private async traced(method: string, params: JsonObject): Promise<unknown> {
		const started = Date.now();
		const what = describeRequest(method, params);
		try {
			const result = await this.handleRequest(method, params);
			this.log.info(`${what} -> ok ${Date.now() - started}ms${describeResult(method, result)}`);
			return result;
		} catch (err) {
			this.log.error(`${what} -> FAILED ${Date.now() - started}ms: ${(err as Error).message}`);
			throw err;
		}
	}

	private async handleRequest(method: string, params: JsonObject): Promise<unknown> {
		switch (method) {
			case "initialize":
				return this.initialize(params as unknown as InitializeParams);
			case "providers/list":
				return encodeProviderList(this.backend.providerSlots());
			case "providers/set":
				this.backend.bindProvider(decodeProviderBinding(params as unknown as ProvidersSetParams, this.backend.providerSlots()));
				setTimeout(() => {
					for (const id of this.sessions.keys()) this.pushAuthStatus(id);
				});
				return {};
			case "providers/disable":
				this.backend.unbindProvider(String(params.providerId));
				return {};
			case "session/new":
				return this.newSession(params);
			case "session/resume":
				return this.resumeSession(params);
			case "session/fork":
				return this.forkSession(params);
			case "session/set_config_option":
				return this.setConfigOption(params);
			case "session/prompt":
				return this.prompt(params as unknown as SessionPromptParams);
			case GOAL_METHOD:
				return this.goalControl(params);
			case STEERING_METHOD:
				return this.steer(params as unknown as SessionPromptParams);
			case "session/list":
				return this.listSessions(params);
			case "session/load":
				return this.loadSession(params);
			case "session/close":
				return this.closeSession(String(params.sessionId));
			default:
				throw RpcError.methodNotFound(method);
		}
	}

	private handleNotification(method: string, params: JsonObject): void {
		if (method === "session/cancel") {
			const entry = this.sessions.get(String(params.sessionId));
			this.log.info(`session/cancel ${String(params.sessionId)}${entry?.turn ? "" : " (no running turn)"}`);
			entry?.turn?.abort();
			return;
		}
		this.log.warn(`ignored notification ${method}`);
	}

	private initialize(params: InitializeParams): InitializeResult {
		this.client = decodeClientProfile(params);
		const features = resolveFeatures(this.backend.installedPlugins(), this.client.features);
		this.log.info(
			`client ${this.client.name} ${this.client.version ?? ""} protocol=${params.protocolVersion} liveTerminal=${this.client.liveTerminal} air features=[${this.client.features.join(", ")}]`,
		);
		for (const u of features.unavailable) this.log.debug(`feature ${u.feature} unavailable: ${u.reason}`);
		const id = this.backend.identity();
		return {
			protocolVersion: PROTOCOL_VERSION,
			agentCapabilities: {
				loadSession: true,
				promptCapabilities: { audio: false, image: true, embeddedContext: true },
				mcpCapabilities: { http: true, sse: false },
				sessionCapabilities: { list: {}, close: {}, resume: {}, fork: {}, additionalDirectories: {} },
				providers: {},
				_meta: { authStatus: {} }, // we push _auth/status_update (Junie's capability marker)
			},
			authMethods: [],
			agentInfo: { name: id.name, title: id.title, version: id.version },
			_meta: { steering: { supported: true }, ...(this.goalsEnabled() ? { goal: GOAL_DESCRIPTOR } : {}), jetbrains: { air: { version: 1, capabilities: features.advertised, ...(this.goalsEnabled() ? { goal: GOAL_DESCRIPTOR } : {}) } } },
		};
	}

	private async newSession(params: JsonObject): Promise<unknown> {
		const cwd = typeof params.cwd === "string" ? params.cwd : process.cwd();
		// Like Junie: give model discovery a moment so the first picker is complete; late results arrive as config_option_update.
		await this.backend.modelsSettled(MODEL_DISCOVERY_WAIT_MS);
		const backend = await this.backend.openSession(this.sessionContext(params, cwd));
		this.sessions.set(backend.id, { backend, roots: [backend.cwd, ...decodeSkillRoots(params, backend.cwd)] });
		this.publishCommands(backend);
		this.observeGoal(backend);
		this.sendWelcome(backend.id);
		return { sessionId: backend.id, configOptions: this.configOptionsFor(backend) };
	}

	/** MCP servers and skill roots the client attaches to session/new, resume and load. */
	private sessionContext(params: JsonObject, cwd: string) {
		const { servers, skipped } = decodeMcpServers(params.mcpServers);
		const skillRoots = decodeSkillRoots(params, cwd);
		this.log.info(
			`session context: mcp [${servers.map((s) => `${s.name} (${s.transport})`).join(", ")}]${skipped.length ? ` skipped [${skipped.join(", ")}]` : ""} skill roots [${skillRoots.join(", ")}]`,
		);
		return {
			cwd,
			mcpServers: servers,
			skillRoots,
			questionForms: this.client?.questionForms === true,
			...(this.client ? { client: { name: this.client.name, ...(this.client.title ? { title: this.client.title } : {}) } } : {}),
		};
	}

	/**
	 * AIR's account label (`_auth/status_update`), pushed like Junie after session/new, resume and load, and when
	 * a provider is bound. Models go through AIR's own proxy, so Junie reports the IDE's JetBrains AI account
	 * (BYOK included). Nothing is pushed while no provider is bound.
	 */
	private pushAuthStatus(sessionId: string): void {
		if (!this.backend.providerSlots().some((s) => s.binding)) return;
		this.peer.notify(AUTH_STATUS_METHOD, { sessionId, authStatus: IDE_PROXY_AUTH_STATUS });
	}

	/** A new session opens with the backend's welcome message (agent, version, available plugins), after the response. */
	private sendWelcome(sessionId: string): void {
		const text = this.backend.welcome();
		if (!text) return;
		setTimeout(() => this.sendUpdate(sessionId, standaloneMessage(text)));
	}

	/** Sends the session's commands (built-ins, skills) and the auth label after the lifecycle response. */
	private publishCommands(session: BackendSession): void {
		setTimeout(() => {
			this.pushAuthStatus(session.id);
			session.commands().then(
				(commands) => { if (this.sessions.get(session.id)?.backend === session) this.sendUpdate(session.id, { sessionUpdate: "available_commands_update", availableCommands: encodeCommands(commands.filter(c => c.name !== "goal" || (this.goalsEnabled() && session.goal?.available))) }); },
				(err: unknown) => this.log.warn(`session ${session.id}: command list failed: ${(err as Error).message}`),
			);
		});
	}

	private listSessions(params: JsonObject): unknown {
		const cwd = typeof params.cwd === "string" ? params.cwd : undefined;
		const sessions = this.backend.listSessions({ cwd, limit: decodeListLimit(params) });
		return { sessions: sessions.map(encodeSessionSummary) };
	}

	/** Opens a saved session and replays its conversation as session/update notifications before answering. */
	private async loadSession(params: JsonObject): Promise<unknown> {
		const sessionId = String(params.sessionId);
		const cwd = typeof params.cwd === "string" ? params.cwd : process.cwd();
		await this.backend.modelsSettled(MODEL_DISCOVERY_WAIT_MS);
		const existingEntry = this.sessions.get(sessionId);
		existingEntry?.goalUnsubscribe?.();
		const existing = existingEntry?.backend;
		const resumed = existing ? { session: existing, restored: true } : await this.backend.resumeSession({ sessionId, ...this.sessionContext(params, cwd) });
		if (!resumed || !resumed.restored) throw new RpcError(-32002, `Session not found: ${sessionId}`);
		const backend = resumed.session;
		const roots = [backend.cwd, ...decodeSkillRoots(params, backend.cwd)];
		if (existingEntry) existingEntry.roots = roots;
		else this.sessions.set(backend.id, { backend, roots });
		this.publishCommands(backend);
		const history = backend.history();
		for (const update of encodeHistory(history, { planUpdates: this.client?.planUpdates })) this.sendUpdate(sessionId, update);
		const title = backend.title();
		if (title) this.sendUpdate(sessionId, { sessionUpdate: "session_info_update", title });
		// AIR writes the loaded history once it sees this marker (else when the load answers).
		if (this.client?.features.includes("loadReplayEnd")) {
			this.sendUpdate(sessionId, { sessionUpdate: "session_info_update", _meta: { jetbrains: { air: { loadReplayEnd: true } } } });
		}
		this.observeGoal(backend);
		this.log.info(`session/load ${sessionId}: replayed ${history.length} item(s)`);
		return { configOptions: this.configOptionsFor(backend) };
	}

	/**
	 * `session/fork` (Junie's v1 shape): a new session with the conversation so far, in the request's `cwd` (AIR's
	 * "Open in New Session", into the current project or a worktree it just made). The fork is live at once; AIR
	 * loads it next, which replays the copied history. A fork point (`_meta.jetbrains.air.fork`) is not honoured yet:
	 * the whole conversation is copied.
	 */
	private async forkSession(params: JsonObject): Promise<unknown> {
		const sessionId = String(params.sessionId);
		if (typeof params.cwd !== "string") throw RpcError.invalidParams("session/fork needs cwd");
		const point = (params._meta as { jetbrains?: { air?: { fork?: unknown } } } | undefined)?.jetbrains?.air?.fork;
		if (point !== undefined) this.log.warn(`session/fork ${sessionId}: fork point ${JSON.stringify(point)} not supported yet; copying the whole conversation`);
		await this.backend.modelsSettled(MODEL_DISCOVERY_WAIT_MS);
		const backend = await this.backend.forkSession({ sessionId, ...this.sessionContext(params, params.cwd) });
		if (!backend) throw new RpcError(-32002, `Session not found: ${sessionId}`);
		this.sessions.set(backend.id, { backend, roots: [backend.cwd, ...decodeSkillRoots(params, backend.cwd)] });
		this.publishCommands(backend);
		this.observeGoal(backend);
		return { sessionId: backend.id, configOptions: this.configOptionsFor(backend) };
	}

	/** AIR resumes its chat after restarting the agent (e.g. when the LLM proxy identity changed). */
	private async resumeSession(params: JsonObject): Promise<unknown> {
		const sessionId = String(params.sessionId);
		const existing = this.sessions.get(sessionId);
		if (existing) {
			setTimeout(() => this.pushAuthStatus(sessionId));
			return { configOptions: this.configOptionsFor(existing.backend) };
		}
		const cwd = typeof params.cwd === "string" ? params.cwd : process.cwd();
		await this.backend.modelsSettled(MODEL_DISCOVERY_WAIT_MS);
		const resumed = await this.backend.resumeSession({ sessionId, ...this.sessionContext(params, cwd) });
		if (!resumed) throw new RpcError(-32002, `Session not found: ${sessionId}`);
		const backend = resumed.session;
		this.sessions.set(backend.id, { backend, roots: [backend.cwd, ...decodeSkillRoots(params, backend.cwd)] });
		this.publishCommands(backend);
		this.observeGoal(backend);
		if (!resumed.restored) {
			// After the response, tell the user the model will not see the earlier messages.
			setTimeout(() =>
				this.sendUpdate(sessionId, {
					sessionUpdate: "agent_message_chunk",
					content: { type: "text", text: "_Pi could not restore the earlier messages of this chat, so it continues without them._\n\n" },
				}),
			);
		}
		return { configOptions: this.configOptionsFor(backend) };
	}

	private async setConfigOption(params: JsonObject): Promise<unknown> {
		const entry = this.requireSession(params.sessionId);
		if (params.configId === MODEL_CONFIG_ID) {
			const mix = decodeMixValue(String(params.value));
			if (mix === undefined) await entry.backend.selectModel(decodeModelValue(String(params.value)));
			else if (this.backend.modelMixes().some((m) => m.id === mix)) await entry.backend.selectMix(mix);
			else throw RpcError.invalidParams(`Default level ${mix} is not available`);
		}
		else if (params.configId === EFFORT_CONFIG_ID) {
			const level = String(params.value);
			if (!entry.backend.effortLevels().includes(level)) throw RpcError.invalidParams(`Effort ${level} is not supported by the current model`);
			await entry.backend.selectEffort(level);
		} else if (params.configId === MODE_CONFIG_ID && entry.backend.planMode() !== undefined) {
			const plan = decodeModeValue(params.value);
			if (plan === undefined) throw RpcError.invalidParams(`Unknown mode: ${String(params.value)}`);
			await entry.backend.selectPlanMode(plan);
		} else if (params.configId === ECO_CONFIG_ID) {
			const on = decodeEcoValue(params.value);
			if (on === undefined || entry.backend.ecoMode() === undefined) throw RpcError.invalidParams(`Eco mode is not available for the current model and effort`);
			await entry.backend.selectEcoMode(on);
		} else if (params.configId === BRAVE_CONFIG_ID) {
			const mode = decodeBraveValue(params.value);
			if (!mode) throw RpcError.invalidParams(`Unknown Brave Mode value: ${String(params.value)}`);
			await entry.backend.selectApprovalMode(mode);
		} else throw RpcError.invalidParams(`Unknown config option: ${String(params.configId)}`);
		return { configOptions: this.configOptionsFor(entry.backend) };
	}

	private async prompt(params: SessionPromptParams): Promise<unknown> {
		const entry = this.requireSession(params.sessionId);
		const input = decodePrompt(params.prompt);
		const clear = this.commandGoalClear(params.sessionId, entry, input);
		if (clear) { await clear; return encodePromptResult({ stop: "end_turn" }); }
		if (entry.turn) throw new RpcError(-32000, "A prompt is already running in this session");
		const reportId = decodeFileChangeReportRequest((params as SessionPromptParams & { _meta?: unknown })._meta);
		return encodePromptResult(await this.runTurn(params.sessionId, entry, input, reportId));
	}

	/**
	 * `_session/steering`: a message typed while the agent works. Joins the running turn ("injected");
	 * if the turn has just ended, starts a new turn with it ("startedNewTurn") that we end ourselves with
	 * the lastRequestComplete carrier, since no session/prompt response will close it. Never dropped.
	 */
	private async steer(params: SessionPromptParams): Promise<unknown> {
		const sessionId = String(params.sessionId);
		const entry = this.requireSession(sessionId);
		const input = decodePrompt(params.prompt);
		const clear = this.commandGoalClear(sessionId, entry, input);
		if (clear) { await clear; return { outcome: "injected" }; }
		while (entry.turn) {
			const command = decodeCommand(input.text, await entry.backend.commands());
			if (command) input.command = command;
			const result = await entry.backend.steer(input);
			if (result === "injected") return { outcome: "injected" };
			if (result === "busy") {
				throw new RpcError(-32602, "The running turn cannot take this message now; send it when the turn ends", { reason: "steering_turn_busy" });
			}
			await entry.turnDone; // the turn is ending: wait until it releases the session
		}
		input.command = undefined;
		this.runTurn(sessionId, entry, input)
			.catch((err) => this.log.error(`session ${sessionId}: steered turn failed: ${(err as Error).message}`))
			.finally(() => this.peer.notify("session/update", {
				sessionId,
				update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "" } },
				_meta: { [LAST_REQUEST_COMPLETE]: true },
			}));
		return { outcome: "startedNewTurn" };
	}

	/** Runs one turn on the backend, streaming its events as session/update. Owns `entry.turn` until it ends. */
	private runTurn(sessionId: string, entry: SessionEntry, input: PromptInput, fileChangeReportId?: string): Promise<TurnResult> {
		// The turn exists before any await, so a session/cancel arriving right away is not lost.
		const turn = new AbortController();
		entry.turn = turn;
		const stream: TranscriptState = { knownTools: new Set<string>(), messages: new MessageIds() };
		const knownTools = stream.knownTools;
		const children = new Map<string, TranscriptState>();
		// Files the turn's edit tools changed (a completed edit/write that changed its file reports a diff).
		const changedPaths: string[] = [];
		const run = async (): Promise<TurnResult> => {
			try {
				const command = decodeCommand(input.text, await entry.backend.commands());
				if (command) {
					input.command = command;
					this.log.info(`session ${sessionId}: command ${command.name}${command.args ? ` (${command.args.length} chars of args)` : ""}`);
				}
				const result = await entry.backend.prompt(
					input,
					(event) => {
						if (this.sessions.get(sessionId) !== entry) return;
						if (event.kind === "tool" && event.update.status === "completed" && event.update.diff) changedPaths.push(event.update.diff.path);
						// Native subagent sessions replace the launching tool's row (like Junie).
						if (event.kind === "tool" && event.update.launchesSubagent && this.nativeSubagents()) return;
						// The todo tool's calls show as the plan itself.
						if (event.kind === "tool" && event.update.presentsPlan) return;
						if (event.kind === "settings_changed") {
							this.sendUpdate(sessionId, { sessionUpdate: "config_option_update", configOptions: this.configOptionsFor(entry.backend) });
							return;
						}
						if (event.kind === "subagent_spawned" || event.kind === "subagent_update" || event.kind === "subagent_finished") {
							this.relaySubagent(sessionId, event, children);
							return;
						}
						const update = this.encodeStreamed(event, stream);
						if (update) this.sendUpdate(sessionId, update);
					},
					turn.signal,
					(request) => {
						// A subagent's tool asks on the child session (AIR resolves it through the parent's request flow).
						const child = request.subagentId ? children.get(request.subagentId) : undefined;
						return child && request.subagentId
							? this.requestPermission(request.subagentId, request, child.knownTools, turn.signal)
							: this.requestPermission(sessionId, request, knownTools, turn.signal);
					},
					(form, signal) => this.askQuestions(sessionId, form, signal),
					(review, signal) => this.reviewPlan(sessionId, review, knownTools, signal),
					(request, signal) => this.setupGoal(sessionId, entry, request, signal),
				);
				if (result.stop === "error") this.reportFailure(sessionId, entry, result);
				// AIR asked for this turn's changed files: answer before the prompt's response (like Junie).
				if (fileChangeReportId && this.client?.features.includes(AGENT_FILE_CHANGE_REPORT)) {
					this.sendUpdate(sessionId, encodeFileChangeReport(fileChangeReportId, changedPaths, entry.roots ?? [entry.backend.cwd]));
					this.log.info(`session ${sessionId}: file-change report ${fileChangeReportId}: ${changedPaths.length} edit(s)`);
				}
				return result;
			} finally {
				entry.turn = undefined;
			}
		};
		const done = run();
		entry.turnDone = done.then(
			() => undefined,
			() => undefined,
		);
		return done;
	}

	/**
	 * A failed turn: AIR's typed failure row (`sessionFailure`, one incident per turn like Junie) when the client
	 * opted in, else the error as message text.
	 */
	/** One streamed event of a transcript (the session's own or a subagent's) as an update; none for unknown kinds. */
	private encodeStreamed(event: TurnEvent, state: TranscriptState): SessionUpdate | undefined {
		if (event.kind === "tool") state.messages.break();
		const update =
			event.kind === "tool"
				? encodeToolUpdate(event.update, state.knownTools, { liveTerminal: this.client?.liveTerminal })
				: event.kind === "plan"
					? encodePlan(event.plan, this.client?.planUpdates === true)
					: encodeTurnEvent(event);
		if (update && (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk")) {
			update.messageId = state.messages.next(event.kind === "thought" ? "thought" : "text", event.kind === "text" ? event.phase : undefined);
		}
		return update;
	}

	/**
	 * Subagents as AIR native child sessions (like Junie): `subagent_spawned` on the parent, the child's transcript
	 * on the child id, `subagent_state_update` on the parent. Clients without `nativeSubagentSessions` see only the
	 * parent's Agent tool row.
	 */
	private nativeSubagents(): boolean {
		return this.client?.features.includes(NATIVE_SUBAGENT_SESSIONS) === true;
	}

	private relaySubagent(sessionId: string, event: SubagentEvent, children: Map<string, TranscriptState>): void {
		if (!this.nativeSubagents()) return;
		switch (event.kind) {
			case "subagent_spawned":
				children.set(event.subagentId, { knownTools: new Set(), messages: new MessageIds() });
				this.sendUpdate(sessionId, {
					sessionUpdate: "subagent_spawned",
					subagentSessionId: event.subagentId,
					name: event.name,
					task: event.task,
					...(event.prompt ? { prompt: event.prompt } : {}),
					capabilities: { cancel: false, close: false },
				});
				return;
			case "subagent_update": {
				const child = children.get(event.subagentId);
				// The child's usage and title are its own business; the parent reports the turn's usage.
				if (!child || event.event.kind === "usage" || event.event.kind === "title") return;
				if (event.event.kind === "tool" && event.event.update.presentsPlan) return;
				const update = this.encodeStreamed(event.event, child);
				if (update) this.sendUpdate(event.subagentId, update);
				return;
			}
			case "subagent_finished":
				if (!children.has(event.subagentId)) return;
				this.sendUpdate(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: event.subagentId, state: event.state });
				return;
		}
	}

	private reportFailure(sessionId: string, entry: SessionEntry, result: TurnResult): void {
		const failure = result.failure ?? { category: "unknown" as const, title: "The run stopped", details: result.error, actions: ["retry" as const] };
		if (this.client?.features.includes("sessionFailure")) {
			entry.failures = (entry.failures ?? 0) + 1;
			this.sendUpdate(sessionId, encodeSessionFailure(`turn-${entry.failures}:error`, failure));
		} else {
			this.sendUpdate(sessionId, standaloneMessage(`**Error:** ${result.error ?? failure.title}`));
		}
	}

	/** elicitation/create (form): the client shows the questions; a cancelled turn or tool cancels the form. */
	private async askQuestions(sessionId: string, form: QuestionForm, signal: AbortSignal): Promise<QuestionAnswers> {
		if (signal.aborted) return { action: "cancel" };
		const started = Date.now();
		const response = await Promise.race([
			this.peer.request("elicitation/create", encodeQuestionForm(sessionId, form)).catch((err: unknown) => {
				this.log.warn(`elicitation/create failed: ${(err as Error).message}`);
				return undefined;
			}),
			new Promise<undefined>((r) => signal.addEventListener("abort", () => r(undefined), { once: true })),
		]);
		const answers = decodeQuestionAnswers(form, response);
		this.log.info(`elicitation/create ${form.questions.length} question(s) -> ${answers.action} after ${Date.now() - started}ms`);
		return answers;
	}

	/** session/request_permission: the client shows the tool call with Allow once / Allow for this chat / Reject. */
	/** Plan review: Junie's permission request with the plan; the card is settled with the answer. */
	private async reviewPlan(sessionId: string, review: PlanReview, knownTools: Set<string>, signal: AbortSignal): Promise<PlanDecision> {
		if (signal.aborted) return "revise";
		const toolCallId = `plan-review:${randomUUID()}`;
		knownTools.add(toolCallId);
		const started = Date.now();
		const response = await Promise.race([
			this.peer.request<{ outcome?: { outcome?: string; optionId?: string } }>("session/request_permission", encodePlanReview(sessionId, toolCallId, review)),
			new Promise<undefined>((r) => signal.addEventListener("abort", () => r(undefined), { once: true })),
		]);
		const decision = decodePlanDecision(response, review.goal);
		this.log.info(`plan review ${toolCallId} -> ${decision} after ${Date.now() - started}ms`);
		this.sendUpdate(sessionId, encodePlanReviewDone(toolCallId, decision));
		return decision;
	}

	private async requestPermission(sessionId: string, request: PermissionRequest, knownTools: Set<string>, signal: AbortSignal): Promise<PermissionDecision> {
		if (signal.aborted) return "reject";
		knownTools.add(request.toolCallId);
		const started = Date.now();
		const response = await Promise.race([
			this.peer.request<{ outcome?: { outcome?: string; optionId?: string } }>("session/request_permission", encodePermissionRequest(sessionId, request)),
			new Promise<undefined>((r) => signal.addEventListener("abort", () => r(undefined), { once: true })),
		]);
		const decision = decodePermissionOutcome(response);
		this.log.info(`session/request_permission ${request.toolName} ${request.toolCallId} -> ${decision} after ${Date.now() - started}ms`);
		return decision;
	}

	private async closeSession(sessionId: string): Promise<unknown> {
		const entry = this.sessions.get(sessionId);
		if (entry) {
			this.sessions.delete(sessionId); // Invalidate queued publications before asynchronous cleanup.
			entry.goalUnsubscribe?.();
			entry.goalSetup?.abort();
			entry.turn?.abort();
			await entry.backend.close();
		}
		return {};
	}

	private goalsEnabled(): boolean {
		return this.client?.questionForms === true && this.backend.goalAvailable?.() === true;
	}

	private async goalControl(params: JsonObject): Promise<unknown> {
		if (!this.goalsEnabled()) throw RpcError.methodNotFound(GOAL_METHOD);
		const entry = this.sessions.get(String(params.sessionId));
		if (!entry) throw new RpcError(-32002, `Session not found: ${String(params.sessionId)}`, { type: "session_not_loaded" });
		const goal = entry.backend.goal;
		if (!goal?.available) throw RpcError.invalidParams("Goal controller unavailable in this session");
		if (params.action === "clear") await this.clearGoal(entry);
		else if (params.action === "set") {
			if (!validGoalObjective(params.objective)) throw RpcError.invalidParams("Goal objective must be nonblank and at most 8,000 characters");
			const objective = params.objective.trim();
			await this.mutateGoal(entry, async () => {
				const status = displayedGoalStatus(goal.snapshot());
				if (status !== "active" && status !== "limited") throw RpcError.invalidParams("There is no editable displayed goal");
				await goal.editObjective(objective);
			});
		} else throw RpcError.invalidParams("Unsupported goal action");
		return {};
	}

	/** AIR may deliver a typed command through prompt or steering while busy; both reach the same control. */
	private commandGoalClear(sessionId: string, entry: SessionEntry, input: PromptInput): Promise<void> | undefined {
		if (!this.goalsEnabled() || !entry.backend.goal?.available || !/^\s*\/goal\s+clear(?:\s|$)/.test(input.text)) return undefined;
		if (!/^\s*\/goal\s+clear\s*$/.test(input.text)) throw RpcError.invalidParams("Usage: /goal clear (no extra arguments)");
		return this.clearGoal(entry).then(() => {
			if (this.sessions.get(sessionId) === entry) this.sendUpdate(sessionId, standaloneMessage("Goal cleared. Work already running has not been stopped."));
		});
	}

	private async clearGoal(entry: SessionEntry): Promise<void> {
		entry.goalSetup?.abort();
		await this.mutateGoal(entry, () => entry.backend.goal!.clear());
	}

	private mutateGoal(entry: SessionEntry, operation: () => Promise<void>): Promise<void> {
		const mutation = (entry.goalMutation ?? Promise.resolve()).then(() => {
			if (this.sessions.get(entry.backend.id) !== entry) throw new RpcError(-32002, "Session is not loaded", { type: "session_not_loaded" });
			return operation();
		});
		entry.goalMutation = mutation.catch(() => {});
		return mutation;
	}

	/** One loaded-session subscription; initial state follows historical replay, never precedes it. */
	private observeGoal(backend: BackendSession): void {
		const entry = this.sessions.get(backend.id)!;
		entry.goalUnsubscribe?.();
		const observation = entry.goalObservation = (entry.goalObservation ?? 0) + 1;
		if (!this.goalsEnabled() || !backend.goal) return;
		let generation = -1, revision = -1, retired = -1;
		let last = "", diagnostic = "";
		const publish = (snapshot?: GoalSnapshot) => {
			if (this.sessions.get(backend.id) !== entry || entry.goalObservation !== observation) return;
			if (snapshot) {
				if (snapshot.generation <= retired || snapshot.generation < generation || (snapshot.generation === generation && snapshot.revision < revision)) return;
				generation = snapshot.generation; revision = snapshot.revision;
			} else retired = generation;
			const update = encodeGoalSnapshot(snapshot);
			const encoded = JSON.stringify(update);
			if (encoded !== last) { last = encoded; this.sendUpdate(backend.id, update); }
			const reason = backend.goal?.unavailableReason ?? (snapshot && !displayedGoalStatus(snapshot) ? snapshot.reason ?? `Goal ${snapshot.status}. Run /goal clear, then /goal <objective> to start again.` : "");
			if (reason && reason !== diagnostic) this.sendUpdate(backend.id, standaloneMessage(reason));
			diagnostic = reason;
		};
		entry.goalUnsubscribe = backend.goal.subscribe(publish);
		setTimeout(() => {
			if (this.sessions.get(backend.id) !== entry || entry.goalObservation !== observation) return;
			if (backend.goal?.available) publish(backend.goal.snapshot());
			else if (backend.goal?.unavailableReason) this.sendUpdate(backend.id, standaloneMessage(backend.goal.unavailableReason));
		});
	}

	private async setupGoal(sessionId: string, entry: SessionEntry, request: GoalSetupRequest, signal: AbortSignal): Promise<GoalSetupResult> {
		if (!this.goalsEnabled() || signal.aborted) return { action: "cancel" };
		const setup = new AbortController();
		entry.goalSetup = setup;
		const abort = () => setup.abort();
		signal.addEventListener("abort", abort, { once: true });
		try {
			const response = await Promise.race([
				this.peer.request("elicitation/create", encodeGoalSetup(sessionId, request)).catch(() => undefined),
				new Promise<undefined>(resolve => setup.signal.addEventListener("abort", () => resolve(undefined), { once: true })),
			]);
			return setup.signal.aborted ? { action: "cancel" } : decodeGoalSetup(request, response);
		} finally {
			signal.removeEventListener("abort", abort);
			if (entry.goalSetup === setup) entry.goalSetup = undefined;
		}
	}

	private configOptionsFor(session: BackendSession) {
		return encodeConfigOptions(
			this.backend.availableModels(),
			session.currentModel(),
			{ levels: session.effortLevels(), current: session.currentEffort() },
			session.approvalMode(),
			session.planMode(),
			this.backend.modelMixes(),
			session.currentMix(),
			session.ecoMode(),
		);
	}

	private broadcastConfigOptions(): void {
		if (this.sessions.size) this.log.info(`models changed, config_option_update -> ${this.sessions.size} session(s)`);
		for (const [id, entry] of this.sessions) {
			this.sendUpdate(id, { sessionUpdate: "config_option_update", configOptions: this.configOptionsFor(entry.backend) });
		}
	}

	private sendUpdate(sessionId: string, update: SessionUpdate): void {
		this.peer.notify("session/update", { sessionId, update });
	}

	private requireSession(sessionId: unknown): SessionEntry {
		const entry = this.sessions.get(String(sessionId));
		if (!entry) throw new RpcError(-32002, `Session not found: ${String(sessionId)}`);
		return entry;
	}
}

function describeRequest(method: string, params: JsonObject): string {
	const parts = [method];
	if (params.sessionId) parts.push(`session=${String(params.sessionId)}`);
	if (params.providerId) parts.push(`provider=${String(params.providerId)}`);
	if (params.apiType) parts.push(`apiType=${String(params.apiType)}`);
	if (params.configId) parts.push(`${String(params.configId)}=${String(params.value)}`);
	if (method === "session/new" || method === "session/list") parts.push(`cwd=${String(params.cwd)}`);
	return parts.join(" ");
}

function describeResult(method: string, result: unknown): string {
	const r = result as Record<string, any> | undefined;
	if (method === "session/new") {
		const model = r?.configOptions?.find((o: { id: string }) => o.id === MODEL_CONFIG_ID);
		const count = model?.options?.reduce((n: number, g: { options: unknown[] }) => n + g.options.length, 0) ?? 0;
		return ` id=${r?.sessionId} models=${count} current=${model?.currentValue ?? "none"}`;
	}
	if (method === "session/prompt") return ` stop=${r?.stopReason}`;
	if (method === STEERING_METHOD) return ` outcome=${r?.outcome}`;
	if (method === "providers/list") return ` slots=${r?.providers?.map((p: { providerId: string; current: unknown }) => `${p.providerId}${p.current ? "*" : ""}`).join(",")}`;
	return "";
}
