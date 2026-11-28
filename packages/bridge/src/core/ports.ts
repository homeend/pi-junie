// Ports: what the protocol side needs from an agent implementation.
// The ACP driver depends on these interfaces; the Pi bridge implements them.

import type { AgentIdentity, ApprovalMode, CommandInfo, ModelGroup, ModelMix, ModelRef, HistoryItem, McpServerSpec, PermissionDecision, PermissionRequest, PlanDecision, PlanReview, PromptInput, ProviderBinding, ProviderSlotState, QuestionAnswers, QuestionForm, SessionSummary, SteerResult, TurnEvent, TurnResult } from "./types.ts";

import type { GoalControl, GoalSetupRequest, GoalSetupResult } from "./goal.ts";

export type TurnSink = (event: TurnEvent) => void;

/** Typed goal settings through the client, separate from generic question forms. */
export type GoalSetupAsk = (request: GoalSetupRequest, signal: AbortSignal) => Promise<GoalSetupResult>;

/** What the client provides when it opens or reopens a session. */
export interface SessionContext {
	cwd: string;
	/** Tool servers to connect for this session (e.g. the IDE's own). */
	mcpServers?: McpServerSpec[];
	/** Extra directories whose `.agents/skills` and `.junie/skills` hold client-provided skills. */
	skillRoots?: string[];
	/** The client can show question forms, so the agent may ask the user (QuestionAsk). */
	questionForms?: boolean;
	/** The application the user runs the agent in, as it introduced itself (ACP initialize clientInfo). */
	client?: { name: string; title?: string };
}
/** Asks the user questions through a client form; resolves with the answers, a decline, or a cancel. */
export type QuestionAsk = (form: QuestionForm, signal: AbortSignal) => Promise<QuestionAnswers>;

/** Asks the user (through the client) to review a finished plan. */
export type PlanReviewAsk = (review: PlanReview, signal: AbortSignal) => Promise<PlanDecision>;

/** Asks the user (through the client) whether a tool call may run. */
export type PermissionAsk = (request: PermissionRequest) => Promise<PermissionDecision>;

export interface BackendSession {
	readonly id: string;
	readonly cwd: string;
	/** Absent when goal integration or this session's controller is unavailable. */
	readonly goal?: GoalControl;
	currentModel(): ModelRef | undefined;
	selectModel(ref: ModelRef): Promise<void>;
	/** Reasoning effort levels the current model supports, weakest first (empty: no reasoning control). */
	effortLevels(): string[];
	currentEffort(): string | undefined;
	selectEffort(level: string): Promise<void>;
	/** The Default group level in use, or undefined when the model and effort were chosen by hand. */
	currentMix(): string | undefined;
	/** Switches to a Default group level (its model and effort). */
	selectMix(id: string): Promise<void>;
	/** How tool calls are approved in this session (Brave Mode). */
	approvalMode(): ApprovalMode;
	/**
	 * Eco mode (Junie's Model Mix) of the explicitly selected model, or undefined when the choice is not offered:
	 * a Default level is selected (it fixes Eco itself), or the model does not accept Eco at the current effort.
	 */
	ecoMode(): boolean | undefined;
	selectEcoMode(on: boolean): Promise<void>;
	selectApprovalMode(mode: ApprovalMode): Promise<void>;
	/**
	 * Plan mode (the agent only investigates and writes a plan for review): on/off, or undefined when this session has
	 * no plan mode.
	 */
	planMode(): boolean | undefined;
	/** Switches plan mode; takes effect at the next prompt when the agent is busy or not started yet. */
	selectPlanMode(on: boolean): Promise<void>;
	/** Runs one user turn. Streams events to `sink`; resolves when the turn has finished. */
	prompt(input: PromptInput, sink: TurnSink, signal: AbortSignal, ask: PermissionAsk, askUser?: QuestionAsk, reviewPlan?: PlanReviewAsk, setupGoal?: GoalSetupAsk): Promise<TurnResult>;
	/** Adds a message to the running turn (the user typed while the agent works). Never starts a turn itself. */
	steer(input: PromptInput): Promise<SteerResult>;
	/** Commands for the client's command popup (built-ins and skills). */
	commands(): Promise<CommandInfo[]>;
	/** The conversation so far (active branch), oldest first. */
	history(): HistoryItem[];
	title(): string | undefined;
	close(): Promise<void>;
}

export interface AgentBackend {
	/** True only after trusted runtime/API preflight AND full bridge implementation are available. */
	goalAvailable?(): boolean;
	identity(): AgentIdentity;
	providerSlots(): ProviderSlotState[];
	bindProvider(binding: ProviderBinding): void;
	unbindProvider(slotId: string): void;
	/** Models reachable right now (only slots with a binding). */
	availableModels(): ModelGroup[];
	/** The Default group: preset levels whose model is reachable right now (empty when there is no catalog). */
	modelMixes(): ModelMix[];
	/** Resolves when pending model discovery has finished, or after `timeoutMs`. */
	modelsSettled(timeoutMs: number): Promise<void>;
	/** Called whenever availableModels() may have changed. */
	onModelsChanged(listener: () => void): () => void;
	openSession(request: SessionContext): Promise<BackendSession>;
	/**
	 * Reopens a session persisted by an earlier agent process. When nothing was saved under that id, continues it
	 * as an empty session with the same id (`restored: false`). Returns undefined only for an invalid id.
	 */
	resumeSession(request: SessionContext & { sessionId: string }): Promise<{ session: BackendSession; restored: boolean } | undefined>;
	/**
	 * A new session with a copy of a saved session's conversation, working in `cwd` (which may be another directory,
	 * such as a worktree the client made). Undefined when the source is unknown.
	 */
	forkSession(request: SessionContext & { sessionId: string }): Promise<BackendSession | undefined>;
	/** Saved sessions, newest first, optionally only those of one working directory. */
	listSessions(request: { cwd?: string; limit: number }): SessionSummary[];
	/** Names + versions of installed agent-side plugins, for the compatibility layer. */
	installedPlugins(): { name: string; version?: string }[];
	/** Markdown shown once at the top of a new session (what this agent offers), or undefined for none. */
	welcome(): string | undefined;
}
