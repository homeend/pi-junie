import { randomUUID } from "node:crypto";
// Translation between ACP v1 wire shapes and core types. Pure functions.

import type { ApprovalMode, ClientProfile, CommandInfo, HistoryItem, McpServerSpec, ModelGroup, ModelMix, ModelRef, PromptImage, PromptInput, ProviderBinding, PermissionDecision, PermissionRequest, PlanDecision, PlanReview, PlanUpdate, ProviderSlotState, SessionSummary, ToolUpdate, TurnEvent, TurnResult, MessagePhase, QuestionAnswers, QuestionForm, TurnFailure } from "../core/types.ts";
import { RpcError } from "./jsonrpc.ts";
import type {
	BooleanConfigOption,
	ConfigOption,
	ContentBlock,
	InitializeParams,
	ProviderListEntry,
	ProvidersSetParams,
	SelectConfigOption,
	SelectGroup,
	SessionUpdate,
} from "./wire.ts";

export const MODEL_CONFIG_ID = "model";
export const EFFORT_CONFIG_ID = "effort";
export const BRAVE_CONFIG_ID = "brave_mode";
/** Junie's Eco toggle (boolean, category model_config, AIR kind `eco`). */
export const ECO_CONFIG_ID = "eco";

function encodeEcoOption(on: boolean): BooleanConfigOption {
	return {
		type: "boolean",
		id: ECO_CONFIG_ID,
		name: "Eco",
		description: "A strong model plans, a cheaper model implements the plan",
		category: "model_config",
		currentValue: on,
		_meta: { jetbrains: { air: { version: 1, kind: "eco" } } },
	};
}

/** An `eco` value: a boolean, or its string form. */
export function decodeEcoValue(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (value === "true" || value === "on") return true;
	if (value === "false" || value === "off") return false;
	return undefined;
}

/** Junie's Brave Mode values on the wire. */
const BRAVE_VALUES: Record<ApprovalMode, string> = { auto: "brave-auto", brave: "on", safe: "off" };

/** Junie's `brave_mode` select (same id, values, labels and order), shown by AIR as the approval mode picker. */
export function encodeBraveOption(mode: ApprovalMode): SelectConfigOption {
	return {
		type: "select",
		id: BRAVE_CONFIG_ID,
		name: "Brave Mode",
		description: "How Pi asks before running commands: Safe asks for everything, Auto auto-approves safe commands and asks for the rest, Brave runs everything without asking",
		category: "mode",
		currentValue: BRAVE_VALUES[mode],
		options: [
			{ value: BRAVE_VALUES.auto, name: "Auto" },
			{ value: BRAVE_VALUES.brave, name: "Brave" },
			{ value: BRAVE_VALUES.safe, name: "Safe" },
		],
	};
}

export const MODE_CONFIG_ID = "mode";

/**
 * Junie's `mode` select (Default / Plan; Junie's Goal is not offered). AIR finds its plan toggle through the `/plan`
 * command's action (`encodeCommands`), which names this option and its two values.
 */
export function encodeModeOption(planMode: boolean): SelectConfigOption {
	return {
		type: "select",
		id: MODE_CONFIG_ID,
		name: "Mode",
		description: "How Pi approaches your request: Default: Pi plans and implements as needed; Plan: Pi prepares a plan and waits for your approval before implementing",
		currentValue: planMode ? "plan" : "default",
		options: [
			{ value: "default", name: "Default", description: "Pi plans and implements as needed" },
			{ value: "plan", name: "Plan", description: "Pi prepares a plan and waits for your approval before implementing" },
		],
	};
}

/** A `mode` value -> plan mode on/off; undefined if unknown. */
export function decodeModeValue(value: unknown): boolean | undefined {
	const v = String(value).trim().toLowerCase();
	return v === "plan" ? true : v === "default" ? false : undefined;
}

/** A `brave_mode` value (Junie's, or a boolean from clients that treat it as a switch); undefined if unknown. */
export function decodeBraveValue(value: unknown): ApprovalMode | undefined {
	if (value === true) return "brave";
	if (value === false) return "safe";
	switch (String(value).trim().toLowerCase()) {
		case "on":
		case "true":
			return "brave";
		case "brave-auto":
		case "auto":
			return "auto";
		case "off":
		case "false":
			return "safe";
		default:
			return undefined;
	}
}
const RECOMMENDED_EFFORT = "medium";
const EFFORT_LABELS: Record<string, string> = {
	off: "○ No reasoning",
	minimal: "◌ Minimal effort",
	low: "◎ Low effort",
	medium: "◐ Medium effort",
	high: "◕ High effort",
	xhigh: "● Extra high effort",
	max: "● Max effort",
};
const MODEL_VALUE_PREFIX = "pi:";
/** Junie's value of a Default group level (`mix.<level>`): no colon, so it is never read as a model value. */
const MIX_VALUE_PREFIX = "mix.";

/** The level id of a Default group value, undefined for other values. */
export function decodeMixValue(value: string): string | undefined {
	return value.startsWith(MIX_VALUE_PREFIX) && value.length > MIX_VALUE_PREFIX.length ? value.slice(MIX_VALUE_PREFIX.length) : undefined;
}

/**
 * Junie's Default group: the levels as the first group of the model option. AIR (`_meta.jetbrains.air.defaultGroup`)
 * shows them on a slider behind one Default item, each with its model's name and Eco state; other clients see a group.
 * Eco is always "off": Pi runs a level on its model and effort only.
 */
function encodeDefaultGroup(mixes: ModelMix[]): SelectGroup {
	return {
		group: "default",
		name: "Default",
		options: mixes.map((m) => ({
			value: `${MIX_VALUE_PREFIX}${m.id}`,
			name: m.label,
			description: m.description,
			_meta: { jetbrains: { air: { version: 1, eco: m.eco ? "on" : "off", modelDisplayName: m.modelName } } },
		})),
		_meta: { jetbrains: { air: { version: 1, defaultGroup: { description: "Uses recommended models." } } } },
	};
}

// --- initialize -----------------------------------------------------------------------------

export function decodeClientProfile(params: InitializeParams): ClientProfile {
	const air = params.clientCapabilities?._meta?.jetbrains?.air;
	const features = typeof air?.version === "number" && air.version >= 1 && Array.isArray(air.capabilities) ? air.capabilities.filter((c) => typeof c === "string") : [];
	return {
		name: params.clientInfo?.name ?? "unknown",
		title: params.clientInfo?.title,
		version: params.clientInfo?.version,
		features,
		liveTerminal: params.clientCapabilities?._meta?.terminal_output_delta === true || params.clientCapabilities?._meta?.terminal_output === true,
		questionForms: isObject((params.clientCapabilities?.elicitation as Record<string, unknown> | undefined)?.form),
		// AIR (like Junie's SDK) opts into id'd plan updates with a standard `plan` client capability.
		planUpdates: isObject(params.clientCapabilities?.plan),
	};
}

function isObject(v: unknown): boolean {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

// --- question forms (elicitation) -------------------------------------------------------------

const questionKey = (i: number) => `question_${i}`;
const customKey = (i: number) => `${questionKey(i)}_custom`;

/**
 * `elicitation/create` params for a question form, in Junie's shape (ElicitationMapping.kt): one property per
 * question (`question_<i>`: text, single choice `oneOf`, or multi choice array of `anyOf`), plus an optional
 * "Other" text (`question_<i>_custom`, AIR's customAnswer marker) for choice questions. Nothing is required.
 */
export function encodeQuestionForm(sessionId: string, form: QuestionForm): Record<string, unknown> {
	const describe = form.questions.length > 1;
	const properties: Record<string, unknown> = {};
	form.questions.forEach((q, i) => {
		const description = describe && q.question?.trim() && q.question !== q.name ? { description: q.question } : {};
		const options = (q.options ?? []).map((o) => ({ const: o.title, title: o.title, ...(o.description?.trim() && o.description !== o.title ? { description: o.description } : {}) }));
		if (!options.length) properties[questionKey(i)] = { type: "string", title: q.name, ...description };
		else if (q.allowMultiple) properties[questionKey(i)] = { type: "array", title: q.name, ...description, minItems: 0, items: { anyOf: options } };
		else properties[questionKey(i)] = { type: "string", title: q.name, ...description, oneOf: options };
		if (options.length) {
			properties[customKey(i)] = {
				type: "string",
				title: "Other",
				description: "Or type your own answer instead of choosing an option above (optional).",
				_meta: { _askUserQuestionCustomAnswer: true, jetbrains: { air: { customAnswer: true } } },
			};
		}
	});
	const single = form.questions.length === 1 ? form.questions[0] : undefined;
	const message = single ? single.question?.trim() || single.name : "Please answer the following questions.";
	return {
		sessionId,
		mode: "form",
		message: form.context ? `${form.context}\n\n${message}` : message,
		requestedSchema: { type: "object", title: "Questions", properties, required: [] },
	};
}

/** The client's form reply as answers per question; anything unreadable counts as cancel. */
export function decodeQuestionAnswers(form: QuestionForm, result: unknown): QuestionAnswers {
	const r = result as { action?: unknown; content?: Record<string, unknown> } | undefined;
	if (r?.action === "decline") return { action: "decline" };
	if (r?.action !== "accept") return { action: "cancel" };
	const content = r.content ?? {};
	return {
		action: "accept",
		answers: form.questions.map((q, i) => {
			const value = content[questionKey(i)];
			const custom = content[customKey(i)];
			const hasOptions = !!q.options?.length;
			const selected = hasOptions ? (Array.isArray(value) ? value : value === undefined || value === "" ? [] : [value]).filter((v): v is string => typeof v === "string") : [];
			const texts = [hasOptions ? undefined : value, custom].filter((v): v is string => typeof v === "string" && v.trim() !== "");
			return { selected, ...(texts.length ? { text: texts.join("; ") } : {}) };
		}),
	};
}

export function isAirClient(profile: ClientProfile): boolean {
	return profile.name.startsWith("air-plugin:");
}

// --- providers ------------------------------------------------------------------------------

export function encodeProviderList(slots: ProviderSlotState[]): { providers: ProviderListEntry[] } {
	return {
		providers: slots.map((s) => ({
			providerId: s.id,
			supported: s.supportedApiTypes,
			required: s.required,
			current: s.binding ? { apiType: s.binding.apiType, baseUrl: s.binding.baseUrl } : null,
		})),
	};
}

export function decodeProviderBinding(params: ProvidersSetParams, slots: ProviderSlotState[]): ProviderBinding {
	if (!params?.providerId || !params.apiType || !params.baseUrl) throw RpcError.invalidParams("providerId, apiType and baseUrl are required");
	const slot = slots.find((s) => s.id === params.providerId);
	if (!slot) throw RpcError.invalidParams(`Unknown provider: ${params.providerId}`);
	if (!slot.supportedApiTypes.includes(params.apiType)) {
		throw RpcError.invalidParams(`Provider ${params.providerId} does not support apiType ${params.apiType}`);
	}
	const selected = params._meta?.jetbrains?.air?.selectedModels;
	if (selected !== undefined && (!Array.isArray(selected) || selected.some((m) => typeof m !== "string"))) {
		throw RpcError.invalidParams("_meta.jetbrains.air.selectedModels must be an array of strings");
	}
	const vertex = params.apiType === "vertex" ? decodeVertexLocation(params._meta) : undefined;
	return {
		slotId: params.providerId,
		apiType: params.apiType,
		baseUrl: params.baseUrl,
		headers: params.headers ?? {},
		...(selected ? { selectedModels: selected as string[] } : {}),
		...(vertex ? { vertex } : {}),
	};
}

/** `_meta.vertex` (else `_meta.claudeCode.vertex`) `{projectId, location | region}`, like Junie. */
function decodeVertexLocation(meta: Record<string, any> | undefined): { projectId: string; location: string } | undefined {
	const raw = meta?.vertex ?? meta?.claudeCode?.vertex;
	if (raw === undefined) return undefined;
	const invalid = () => RpcError.invalidParams("_meta.vertex must be an object with string values");
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalid();
	if (Object.values(raw).some((v) => typeof v !== "string")) throw invalid();
	const projectId = raw.projectId?.trim();
	const location = (raw.location ?? raw.region)?.trim();
	return projectId && location ? { projectId, location } : undefined;
}

// --- models as config option ----------------------------------------------------------------

export function encodeModelValue(ref: ModelRef): string {
	return `${MODEL_VALUE_PREFIX}${ref.slotId}/${ref.modelId}`;
}

export function decodeModelValue(value: string): ModelRef {
	if (!value.startsWith(MODEL_VALUE_PREFIX) || !value.includes("/")) throw RpcError.invalidParams(`Unknown model value: ${value}`);
	const rest = value.slice(MODEL_VALUE_PREFIX.length);
	const slash = rest.indexOf("/");
	return { slotId: rest.slice(0, slash), modelId: rest.slice(slash + 1) };
}

export interface EffortState {
	levels: string[];
	current: string | undefined;
}

/** The `effort` select (Junie's shape: category `thought_level`, AIR `recommendedValue`); none when the model can't reason. */
export function encodeEffortOption(effort: EffortState | undefined): SelectConfigOption[] {
	if (!effort || effort.levels.length === 0) return [];
	const recommended = effort.levels.includes(RECOMMENDED_EFFORT) ? RECOMMENDED_EFFORT : effort.levels[0];
	return [
		{
			type: "select",
			id: EFFORT_CONFIG_ID,
			name: "Effort",
			description: "Select how much reasoning effort Pi spends for the selected model",
			category: "thought_level",
			currentValue: effort.current && effort.levels.includes(effort.current) ? effort.current : recommended,
			options: effort.levels.map((l) => ({ value: l, name: EFFORT_LABELS[l] ?? l })),
			_meta: { jetbrains: { air: { version: 1, recommendedValue: recommended } } },
		} as SelectConfigOption,
	];
}

/** Builds the `configOptions` array. Returns no model option when no model is reachable. */
export function encodeConfigOptions(
	groups: ModelGroup[],
	current: ModelRef | undefined,
	effort?: EffortState,
	approval?: ApprovalMode,
	planMode?: boolean,
	mixes: ModelMix[] = [],
	currentMix?: string,
	eco?: boolean,
): ConfigOption[] {
	const nonEmpty = groups.filter((g) => g.models.length > 0);
	if (nonEmpty.length === 0) return [];
	const providerGroups: SelectGroup[] = nonEmpty.map((g) => ({
		group: `proxy:${g.slotId}`,
		name: g.name,
		options: g.models.map((m) => ({
			value: encodeModelValue(m),
			name: m.name,
			description: m.description ?? "",
			// Junie: an explicit model that accepts Eco at some effort lets the user toggle it.
			...(m.eco ? { _meta: { jetbrains: { air: { version: 1, eco: "toggle" } } } } : {}),
		})),
	}));
	const fallback = nonEmpty[0].models[0];
	const modelOption: SelectConfigOption[] = [
		{
			type: "select",
			id: MODEL_CONFIG_ID,
			name: "Model",
			description: "Select the model Pi uses for responses",
			category: "model",
			currentValue: currentMix && mixes.some((m) => m.id === currentMix) ? `${MIX_VALUE_PREFIX}${currentMix}` : encodeModelValue(current ?? fallback),
			options: [...(mixes.length ? [encodeDefaultGroup(mixes)] : []), ...providerGroups],
		},
	];
	// Like Junie, the mode option comes first.
	return [
		...(planMode !== undefined ? [encodeModeOption(planMode)] : []),
		...modelOption,
		...encodeEffortOption(effort),
		...(eco !== undefined ? [encodeEcoOption(eco)] : []),
		...(approval ? [encodeBraveOption(approval)] : []),
	];
}

// --- prompt ---------------------------------------------------------------------------------

/** ACP prompt blocks -> text + images. Images without inline data are referenced by URI in the text. */
export function decodePrompt(prompt: ContentBlock[] | undefined): PromptInput {
	if (!Array.isArray(prompt)) throw RpcError.invalidParams("prompt must be an array of content blocks");
	const images: PromptImage[] = [];
	const text = prompt
		.map((b) => {
			if (b.type === "image") {
				const { data, mimeType, uri } = b as { data?: string; mimeType?: string; uri?: string };
				if (typeof data === "string" && data && typeof mimeType === "string") {
					images.push({ data, mimeType });
					return "";
				}
				return uri ? `[image: ${uri}]` : "";
			}
			if (b.type === "text") return String((b as { text: string }).text);
			if (b.type === "resource_link") return `[${String(b.name ?? b.uri)}](${String(b.uri)})`;
			if (b.type === "resource") {
				const r = b.resource as { uri?: string; text?: string } | undefined;
				return r?.text ? `<context uri="${r.uri ?? ""}">\n${r.text}\n</context>` : "";
			}
			return ""; // audio: not supported (promptCapabilities says so)
		})
		.filter(Boolean)
		.join("\n\n");
	return { text, images };
}

/**
 * Message phase like Junie: AIR reads `_meta.jetbrains.air.phase` (commentary = working, final_answer = answer);
 * Junie also sends the codex and junie keys for compatibility, so we do too.
 */
function phaseMeta(phase: MessagePhase | undefined): { _meta?: Record<string, unknown> } {
	if (!phase) return {};
	return { _meta: { codex: { phase }, jetbrains: { air: { phase } }, junie: { version: 1, phase } } };
}

/**
 * Message identity for streamed chunks (ACP `messageId`, as Junie sends): chunks of one message share an id, so the
 * client keeps separate messages apart. A new message starts when the chunk kind (text/thought) or the phase
 * changes, or after a tool call.
 */
export class MessageIds {
	private current?: { id: string; key: string };
	/** The id for a chunk of this kind and phase. */
	next(kind: "text" | "thought", phase?: string): string {
		const key = `${kind}:${phase ?? ""}`;
		if (this.current?.key !== key) this.current = { id: randomUUID(), key };
		return this.current.id;
	}
	/** Ends the current message (a tool call came in between). */
	break(): void {
		this.current = undefined;
	}
}

/** A one-off message of its own (welcome, error notes). */
export function standaloneMessage(text: string): SessionUpdate {
	return { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId: randomUUID() };
}

export function encodeTurnEvent(event: TurnEvent): SessionUpdate | undefined {
	switch (event.kind) {
		case "tool":
			return undefined; // stateful, see encodeToolUpdate
		case "plan":
			return undefined; // depends on the client, see encodePlan
		case "settings_changed":
			return undefined; // the driver sends the session's config options
		case "text":
			return { sessionUpdate: "agent_message_chunk", content: { type: "text", text: event.delta }, ...phaseMeta(event.phase) };
		case "thought":
			return { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: event.delta } };
		case "title":
			return { sessionUpdate: "session_info_update", title: event.title };
		case "usage":
			if (event.contextUsed === undefined || event.contextSize === undefined) return undefined;
			return {
				sessionUpdate: "usage_update",
				used: event.contextUsed,
				size: event.contextSize,
				...(event.costUsd !== undefined ? { cost: { amount: event.costUsd, currency: "USD" } } : {}),
			};
	}
}

/**
 * A plan snapshot. Clients that opted into plan updates (`clientCapabilities.plan`) get Junie's v1 `plan_update`
 * (items, by id) and `plan_removed`; others get the standard single `plan` (an empty one clears it).
 */
export function encodePlan(plan: PlanUpdate, planUpdates: boolean): SessionUpdate {
	if (!planUpdates) {
		// The standard plan is a list: a Markdown plan is shown as a message of its own (like Junie's legacy path).
		if (plan.kind === "markdown") return standaloneMessage(plan.content);
		return { sessionUpdate: "plan", entries: plan.kind === "items" ? plan.entries : [] };
	}
	if (plan.kind === "removed" || (plan.kind === "items" && plan.entries.length === 0)) return { sessionUpdate: "plan_removed", id: plan.id };
	if (plan.kind === "markdown") return { sessionUpdate: "plan_update", plan: { type: "markdown", id: plan.id, content: plan.content } };
	return { sessionUpdate: "plan_update", plan: { type: "items", id: plan.id, entries: plan.entries } };
}

/** AIR's typed failure row: `session_info_update` with `_meta.jetbrains.air.sessionFailure` (Junie v1 shape). */
export function encodeSessionFailure(id: string, failure: TurnFailure): SessionUpdate {
	const title = failure.title.split(/\r?\n/)[0].trim().slice(0, 240) || "The run stopped";
	return {
		sessionUpdate: "session_info_update",
		_meta: {
			jetbrains: {
				air: {
					version: 1,
					sessionFailure: {
						id,
						revision: 1,
						category: failure.category,
						severity: "error",
						title,
						...(failure.details?.trim() ? { details: failure.details.trim().slice(0, 2000) } : {}),
						actions: failure.actions,
					},
				},
			},
		},
	};
}

export function encodePromptResult(result: TurnResult): Record<string, unknown> {
	const stopReason = result.stop === "error" ? "end_turn" : result.stop;
	return {
		stopReason,
		...(result.usage
			? {
					usage: {
						inputTokens: result.usage.inputTokens,
						outputTokens: result.usage.outputTokens,
						totalTokens: result.usage.inputTokens + result.usage.outputTokens,
						cachedReadTokens: result.usage.cachedReadTokens ?? 0,
						cachedWriteTokens: result.usage.cachedWriteTokens ?? 0,
					},
				}
			: {}),
	};
}

// --- session list / load ------------------------------------------------------------------

const LIST_DEFAULT = 50;
const LIST_MAX = 200;

/** AIR's v1 list filter `_meta.jetbrains.air.list.limit` (default 50, max 200, like Junie). */
export function decodeListLimit(params: Record<string, unknown>): number {
	const limit = (params._meta as any)?.jetbrains?.air?.list?.limit;
	return typeof limit === "number" && limit > 0 ? Math.min(limit, LIST_MAX) : LIST_DEFAULT;
}

export function encodeSessionSummary(s: SessionSummary): Record<string, unknown> {
	return {
		sessionId: s.id,
		cwd: s.cwd,
		...(s.title ? { title: s.title } : {}),
		updatedAt: s.updatedAt,
		_meta: {
			jetbrains: {
				air: { version: 1, archived: false, state: "idle", ...(s.lastPromptAt ? { lastPromptAt: s.lastPromptAt } : {}), ...(s.forkedFrom ? { forkedFrom: s.forkedFrom } : {}), ...(s.costUsd !== undefined ? { cost: { amount: s.costUsd, currency: "USD" } } : {}) },
			},
		},
	};
}

/** History replay for session/load (ACP: the agent streams the whole conversation before answering). */
export function encodeHistory(items: HistoryItem[], options: { planUpdates?: boolean } = {}): SessionUpdate[] {
	const known = new Set<string>();
	return items.flatMap((item): SessionUpdate | [] => {
		switch (item.kind) {
			case "tool":
				return item.update.presentsPlan ? [] : encodeToolUpdate(item.update, known);
			case "plan":
				return encodePlan(item.plan, options.planUpdates === true);
			case "user": {
				const text = item.imageCount ? `${item.text}${item.text ? "\n\n" : ""}[${item.imageCount} image(s)]` : item.text;
				return { sessionUpdate: "user_message_chunk", content: { type: "text", text } };
			}
			case "assistant":
				return { sessionUpdate: "agent_message_chunk", content: { type: "text", text: item.text }, messageId: randomUUID(), ...phaseMeta(item.phase) };
			case "thought":
				return { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: item.text }, messageId: randomUUID() };
		}
	});
}

// --- tools & permissions ------------------------------------------------------------------

function toolContent(u: ToolUpdate): unknown[] | undefined {
	if (u.diff) return [{ type: "diff", path: u.diff.path, oldText: u.diff.oldText, newText: u.diff.newText }];
	if (u.output !== undefined) return [{ type: "content", content: { type: "text", text: u.output } }];
	return undefined;
}

/**
 * First update for an id -> `tool_call`, later ones -> `tool_call_update` (only the fields that are set).
 * With `liveTerminal`, terminal tools use AIR's v1 envelope: terminal content on the call, then
 * `_meta.terminal_output_delta` / `_meta.terminal_exit` (see docs/junie AIR reference, "Terminal output").
 */
export function encodeToolUpdate(u: ToolUpdate, known: Set<string>, options: { liveTerminal?: boolean } = {}): SessionUpdate {
	if (options.liveTerminal && u.terminal) return encodeTerminalUpdate(u, known);
	const content = toolContent(u);
	const fields = {
		toolCallId: u.id,
		...(u.title !== undefined ? { title: u.title } : {}),
		...(u.toolKind !== undefined ? { kind: u.toolKind } : {}),
		...(u.status !== undefined ? { status: u.status } : {}),
		...(u.input !== undefined ? { rawInput: u.input } : {}),
		...(u.locations ? { locations: u.locations } : {}),
		...(content ? { content } : {}),
	};
	if (known.has(u.id)) return { sessionUpdate: "tool_call_update", ...fields } as SessionUpdate;
	known.add(u.id);
	return { sessionUpdate: "tool_call", title: u.name, kind: "other", status: "pending", ...fields } as SessionUpdate;
}

function encodeTerminalUpdate(u: ToolUpdate, known: Set<string>): SessionUpdate {
	const t = u.terminal!;
	const meta: Record<string, unknown> = {};
	if (t.delta) meta.terminal_output_delta = { data: t.delta, terminal_id: u.id };
	if (t.exitCode !== undefined) meta.terminal_exit = { exit_code: t.exitCode, signal: null, terminal_id: u.id };
	const fields = {
		toolCallId: u.id,
		...(u.title !== undefined ? { title: u.title } : {}),
		...(u.toolKind !== undefined ? { kind: u.toolKind } : {}),
		...(u.status !== undefined ? { status: u.status } : {}),
		...(u.output !== undefined && t.exitCode !== undefined ? { rawOutput: { output: u.output, exitCode: t.exitCode } } : {}),
		...(Object.keys(meta).length ? { _meta: meta } : {}),
	};
	if (known.has(u.id)) return { sessionUpdate: "tool_call_update", ...fields } as SessionUpdate;
	known.add(u.id);
	return {
		sessionUpdate: "tool_call",
		title: u.name,
		kind: "execute",
		status: "pending",
		...fields,
		rawInput: { command: t.command, cwd: t.cwd },
		content: [{ type: "terminal", terminalId: u.id }],
	} as SessionUpdate;
}

export const PERMISSION_OPTIONS = [
	{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
	{ optionId: "allow_always", name: "Allow for this chat", kind: "allow_always" },
	{ optionId: "reject", name: "Reject", kind: "reject_once" },
] as const;

export function encodePermissionRequest(sessionId: string, r: PermissionRequest): Record<string, unknown> {
	return {
		sessionId,
		toolCall: {
			toolCallId: r.toolCallId,
			title: r.title,
			kind: r.toolKind,
			status: "pending",
			rawInput: r.input,
			...(r.locations ? { locations: r.locations } : {}),
		},
		options: PERMISSION_OPTIONS,
	};
}

const PLAN_REVIEW_OPTIONS: { optionId: PlanDecision; name: string; kind: string }[] = [
	{ optionId: "implement", name: "Confirm and implement", kind: "allow_once" },
	{ optionId: "revise", name: "Not yet — I'll revise it", kind: "reject_once" },
	{ optionId: "stop", name: "Leave plan mode", kind: "reject_once" },
];

/**
 * Plan review as Junie v1 asks it: a permission request whose tool call carries the plan (`rawInput.plan`, the same
 * Markdown as the plan update, which AIR uses to attach the review to the plan card) and Junie's option ids.
 */
export function encodePlanReview(sessionId: string, toolCallId: string, review: PlanReview): Record<string, unknown> {
	return {
		sessionId,
		toolCall: { toolCallId, title: "Implement this plan?", kind: "other", status: "pending", rawInput: { plan: review.markdown } },
		options: review.goal ? [
			{ optionId: "start-goal", name: "Confirm and start goal", kind: "allow_once" },
			{ optionId: "revise", name: "Not yet — I'll revise it", kind: "reject_once" },
			{ optionId: "stop", name: "Save the plan and stop", kind: "reject_once" },
			{ optionId: "back-to-goal-setup", name: "Back to goal setup", kind: "reject_once" },
		] : PLAN_REVIEW_OPTIONS,
	};
}

/** The chosen review option; a dismissed or unknown answer keeps the plan for revision (as Junie). */
export function decodePlanDecision(response: { outcome?: { outcome?: string; optionId?: string } } | undefined, goal = false): PlanDecision {
	const id = response?.outcome?.outcome === "selected" ? response.outcome.optionId : undefined;
	if (goal) return id === "start-goal" || id === "revise" || id === "back-to-goal-setup" ? id : "stop";
	return id === "implement" || id === "stop" ? id : "revise";
}

/** Settles the review card after the answer (Junie's titles). */
export function encodePlanReviewDone(toolCallId: string, decision: PlanDecision): SessionUpdate {
	const title = decision === "revise" ? "Plan kept for revision. Send changes to revise it." : decision === "stop" ? "Plan not implemented." : undefined;
	return { sessionUpdate: "tool_call_update", toolCallId, status: "completed", ...(title ? { title, content: [] } : {}) };
}

/** `{outcome: {outcome: "selected", optionId}}` | `{outcome: {outcome: "cancelled"}}`; anything else rejects. */
export function decodePermissionOutcome(response: { outcome?: { outcome?: string; optionId?: string } } | undefined): PermissionDecision {
	const o = response?.outcome;
	if (o?.outcome !== "selected") return "reject";
	return o.optionId === "allow_once" || o.optionId === "allow_always" ? o.optionId : "reject";
}

// --- MCP servers --------------------------------------------------------------------------

function nameValueList(list: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	if (Array.isArray(list)) for (const e of list) if (typeof e?.name === "string" && typeof e?.value === "string") out[e.name] = e.value;
	return out;
}

/**
 * ACP `mcpServers` -> core specs. Stdio: `{name, command, args, env: [{name, value}]}` (type optional);
 * HTTP: `{type: "http", name, url, headers: [{name, value}]}`. SSE servers are skipped (Pi has no SSE transport).
 */
export function decodeMcpServers(list: unknown): { servers: McpServerSpec[]; skipped: string[] } {
	const servers: McpServerSpec[] = [];
	const skipped: string[] = [];
	if (!Array.isArray(list)) return { servers, skipped };
	for (const s of list as Record<string, unknown>[]) {
		const name = typeof s?.name === "string" ? s.name : undefined;
		if (!name) continue;
		if ((s.type === undefined || s.type === "stdio") && typeof s.command === "string") {
			servers.push({ name, transport: "stdio", command: s.command, args: Array.isArray(s.args) ? s.args.map(String) : [], env: nameValueList(s.env) });
		} else if (s.type === "http" && typeof s.url === "string") {
			servers.push({ name, transport: "http", url: s.url, headers: nameValueList(s.headers) });
		} else skipped.push(`${name} (${String(s.type ?? "unknown")})`);
	}
	return { servers, skipped };
}

/**
 * Client skill roots: the standard `additionalDirectories` when present (an explicit empty list means none),
 * otherwise AIR's `_meta.additionalRoots`. Only absolute paths, without duplicates or the cwd itself.
 */
export function decodeSkillRoots(params: Record<string, unknown>, cwd: string): string[] {
	const standard = params.additionalDirectories;
	const meta = (params._meta as { additionalRoots?: unknown } | undefined)?.additionalRoots;
	const list = Array.isArray(standard) ? standard : Array.isArray(meta) ? meta : [];
	const out: string[] = [];
	for (const r of list) if (typeof r === "string" && r.startsWith("/") && r !== cwd && !out.includes(r)) out.push(r);
	return out;
}

// --- commands -----------------------------------------------------------------------------

/**
 * `available_commands_update` entries. Skills follow Junie/AIR: `$<skill>` plus AIR's live-session skill
 * decoration (`_meta.jetbrains.air.kind = "skill"`, `skillPath`), which Junie itself does not send.
 * `new` is AIR's own action (`commandAction: openNewSession`).
 */
export function encodeCommands(commands: CommandInfo[]): Record<string, unknown>[] {
	return commands.map((c) => {
		const input = c.hint ? { input: { type: "unstructured", hint: c.hint } } : {};
		switch (c.kind) {
			case "new_session":
				return { name: c.name, description: c.description, _meta: { jetbrains: { air: { commandAction: { kind: "openNewSession" } } } } };
			case "goal": {
				const commandAction = { kind: "prefixPrompt", presentation: "state" };
				return { name: c.name, description: c.description, ...input, _meta: { commandAction, jetbrains: { air: { commandAction } } } };
			}
			case "plan_mode": {
				// Junie's /plan: the action names the `mode` option and its plan/default values (AIR's plan toggle).
				const commandAction = { kind: "setConfigOption", configId: MODE_CONFIG_ID, value: "plan", resetValue: "default", presentation: "state" };
				return { name: c.name, description: c.description, ...input, _meta: { commandAction, jetbrains: { air: { commandAction } } } };
			}
			case "skill":
				return {
					name: `$${c.name}`,
					description: c.description,
					...input,
					_meta: { jetbrains: { air: { version: 1, kind: "skill", ...(c.skillPath ? { skillPath: c.skillPath } : {}) } } },
				};
			default:
				return { name: c.name, description: c.description, ...input };
		}
	});
}

/** `/name args` (built-ins, skills) or `$name args` (skills) at the start of a prompt -> the invoked command. */
export function decodeCommand(text: string, commands: CommandInfo[]): { name: string; args: string } | undefined {
	const m = /^\s*([/$])(?:skill:)?([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
	if (!m) return undefined;
	const [, sigil, name, args = ""] = m;
	const command = commands.find((c) => (c.name === name || c.aliases?.includes(name)) && c.kind !== "new_session");
	if (!command || (sigil === "$" && command.kind !== "skill")) return undefined;
	return { name: command.name, args: args.trim() };
}
