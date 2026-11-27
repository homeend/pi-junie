import { EventEmitter } from "node:events";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  ExtensionFactory,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";
import type {
  GoalController,
  GoalControlSnapshot,
} from "../src/control.ts";
import type { GoalCustomEntry, ThreadGoal } from "../src/types.ts";

// Keep runtime imports lazy: unsupported Node versions must not evaluate the copy.
export const runtimeSupported = Number(process.versions.node.split(".")[0]) >= 24;
export const runtimeSkipReason = "goal runtime requires Node >=24; runtime contracts are skipped on this Node";
export const NOW = 1_700_000_100_000;

export function goalRecord(overrides: Partial<ThreadGoal> = {}): ThreadGoal {
  return {
    goalId: "goal-original",
    objective: "Original objective",
    status: "paused",
    tokenBudget: 500_000,
    usage: { tokensUsed: 1234, activeSeconds: 37 },
    createdAt: 1_699_999_990,
    updatedAt: 1_700_000_000,
    // Native replay rejects waiting/blocked records without their required reason.
    ...(overrides.status === "blocked" ? { blockedReason: "Owner input required" } : {}),
    ...(overrides.status === "waiting" ? { waitingReason: "Named background job will deliver a result" } : {}),
    ...overrides,
  };
}

export function setRecord(goal: ThreadGoal): SessionEntry {
  return {
    type: "custom",
    id: `set-${goal.objective}`,
    parentId: null,
    timestamp: new Date(NOW).toISOString(),
    customType: "pi-codex-goal",
    data: { version: 1, kind: "set", source: "runtime", goal: structuredClone(goal), at: goal.updatedAt },
  };
}

type Handler = (event: any, ctx: ExtensionContext) => any;
type Message = {
  role: "custom";
  customType: string;
  content: string | Array<{ type: string; text?: string }>;
  display: boolean;
  details?: any;
  timestamp: number;
};
type FactoryOptions = {
  onReady?: (controller: GoalController) => void;
  onDispose?: () => void;
  continuationAllowed?: () => boolean;
};

/** A fake Pi host, not a goal implementation: all transitions run the copied extension. */
export function goalHarness(initialBranch: SessionEntry[] = [], hasUI = false) {
  const handlers = new Map<string, Handler[]>();
  const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => unknown }>();
  const tools = new Map<string, { execute: (...args: any[]) => any }>();
  const writes: GoalCustomEntry[] = [];
  const queue: Message[] = [];
  const providerInputs: Message[][] = [];
  const ready: GoalController[] = [];
  const contextState = { branch: structuredClone(initialBranch), sessionId: "session-one", idle: true };
  const notify = vi.fn();
  const forbiddenDialog = vi.fn(() => { throw new Error("host controls must not open a terminal dialog"); });
  const confirm = hasUI ? vi.fn(async () => true) : forbiddenDialog;
  const abort = vi.fn();
  let controller: GoalController | undefined;
  let sequence = 0;
  let context: ExtensionContext;
  let disposed = false;

  function makeContext(state = contextState): ExtensionContext {
    return {
      mode: hasUI ? "tui" : "json",
      hasUI,
      cwd: "/goal-test-project",
      ui: {
        notify, confirm,
        select: forbiddenDialog, input: forbiddenDialog, custom: forbiddenDialog,
        setStatus: vi.fn(), setWidget: vi.fn(),
        theme: { fg: (_color: string, text: string) => text },
      },
      sessionManager: {
        getBranch: vi.fn(() => state.branch),
        getEntries: vi.fn(() => state.branch),
        getSessionId: vi.fn(() => state.sessionId),
        getSessionFile: vi.fn(() => undefined),
        getLeafId: vi.fn(() => state.branch.at(-1)?.id ?? null),
      },
      isIdle: () => state.idle,
      hasPendingMessages: () => queue.length > 0,
      abort,
      getContextUsage: () => undefined,
      model: undefined,
    } as unknown as ExtensionContext;
  }
  context = makeContext();

  const events = new EventEmitter();
  const pi = {
    events: {
      on(name: string, listener: (...args: any[]) => void) {
        events.on(name, listener);
        return () => { events.off(name, listener); };
      },
      emit: (name: string, data: unknown) => { events.emit(name, data); },
    },
    on(name: string, handler: Handler) {
      const existing = handlers.get(name) ?? [];
      existing.push(handler);
      handlers.set(name, existing);
      return () => handlers.set(name, existing.filter((candidate) => candidate !== handler));
    },
    registerCommand: vi.fn((name: string, command: { handler: (args: string, ctx: ExtensionCommandContext) => unknown }) => {
      if (commands.has(name)) throw new Error(`duplicate command: ${name}`);
      commands.set(name, command);
    }),
    registerTool: vi.fn((tool: { name: string; execute: (...args: any[]) => any }) => {
      if (tools.has(tool.name)) throw new Error(`duplicate tool: ${tool.name}`);
      tools.set(tool.name, tool);
    }),
    appendEntry: vi.fn((customType: string, data: GoalCustomEntry) => {
      writes.push(structuredClone(data));
      contextState.branch.push({
        type: "custom", customType, data: structuredClone(data),
        id: `written-${++sequence}`, parentId: contextState.branch.at(-1)?.id ?? null,
        timestamp: new Date(Date.now()).toISOString(),
      });
    }),
    sendMessage: vi.fn((message: Omit<Message, "role" | "timestamp">, options?: { triggerTurn?: boolean }) => {
      if (options?.triggerTurn) queue.push(structuredClone({ ...message, role: "custom", timestamp: Date.now() }));
    }),
  };

  async function emit(type: string, event: Record<string, unknown> = {}, ctx = context) {
    let result: any;
    for (const handler of handlers.get(type) ?? []) {
      const next = await handler({ ...event, type }, ctx);
      if (next !== undefined) result = next;
      if (next?.message) event = { ...event, message: next.message };
      if (next?.messages) event = { ...event, messages: next.messages };
    }
    return result;
  }

  async function load(options: FactoryOptions = {}, native = false) {
    let factory: ExtensionFactory;
    if (native) {
      factory = (await import("../src/index.ts")).default;
    } else {
      // A variable lets the native first regression execute before the new module exists.
      const controlPath = "../src/control.ts";
      const control = await import(/* @vite-ignore */ controlPath);
      factory = control.createGoalExtension({
        ...options,
        onReady(value: GoalController) {
          controller = value;
          ready.push(value);
          options.onReady?.(value);
        },
      });
    }
    await factory(pi as unknown as ExtensionAPI);
  }

  async function start(options: FactoryOptions = {}, native = false, reason = "startup") {
    await load(options, native);
    await emit("session_start", { reason });
  }

  async function command(args: string, ctx = context) {
    const registered = commands.get("goal");
    if (!registered) throw new Error("actual extension did not register /goal");
    await registered.handler(args, ctx as ExtensionCommandContext);
  }

  async function tool(name: string, params: Record<string, unknown> = {}, toolCallId = `tool-${++sequence}`) {
    const registered = tools.get(name);
    if (!registered) throw new Error(`actual extension did not register ${name}`);
    return registered.execute(toolCallId, params, undefined, undefined, context);
  }

  async function replay() {
    const { reconstructGoal } = await import("../src/state.ts");
    return reconstructGoal(contextState.branch).goal;
  }

  /** Mirror Pi's message_start -> message_end replacement -> context -> provider boundary. */
  async function dispatchNext(beforeContext?: () => void) {
    const message = queue.shift();
    if (!message) throw new Error("no existing owned delivery to dispatch");
    const abortCount = abort.mock.calls.length;
    contextState.idle = false;
    await emit("before_agent_start", { prompt: "", images: [], systemPrompt: "" });
    await emit("agent_start");
    await emit("message_start", { message });
    const replaced = await emit("message_end", { message });
    const finalized = replaced?.message ?? message;
    contextState.branch.push({
      type: "custom_message", id: `delivery-${++sequence}`,
      parentId: contextState.branch.at(-1)?.id ?? null, timestamp: new Date(Date.now()).toISOString(),
      customType: finalized.customType, content: finalized.content, display: finalized.display,
      details: structuredClone(finalized.details),
    });
    const messages = [finalized];
    beforeContext?.();
    const transformed = await emit("context", { messages });
    if (abort.mock.calls.length === abortCount) providerInputs.push(structuredClone(transformed?.messages ?? messages));
    return finalized as Message;
  }

  async function shutdown() {
    if (disposed) return;
    disposed = true;
    await emit("session_shutdown", { reason: "quit" });
  }

  return {
    pi, handlers, commands, tools, writes, queue, providerInputs, ready, contextState,
    notify, confirm, forbiddenDialog, abort, makeContext,
    ctx: () => context,
    setContext: (next: ExtensionContext) => { context = next; },
    controller: () => {
      if (!controller) throw new Error("onReady did not supply a controller");
      return controller;
    },
    snapshot: (): GoalControlSnapshot => {
      if (!controller) throw new Error("onReady did not supply a controller");
      return controller.snapshot();
    },
    load, start, emit, command, tool, replay, dispatchNext, shutdown,
  };
}

export type GoalHarness = ReturnType<typeof goalHarness>;

export function providerText(harness: GoalHarness): string {
  return harness.providerInputs.flat().map((message) => typeof message.content === "string"
    ? message.content
    : message.content.map((part) => part.text ?? "").join("\n")).join("\n");
}
