// Focused replay of the already-sanitized junie-hello recording: advertisement -> /run-details -> text/end_turn.
// Keep the recorded message shapes, not its Java diagnostics or paths. No new raw recording is required.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackendSession, SessionContext } from "../src/core/ports.ts";
import type { PromptInput } from "../src/core/types.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { FakeBackend, loadFixture, replay, type Fixture } from "./harness.ts";

type Obj = Record<string, any>;
const packageDirectory = fileURLToPath(new URL("../../run-details", import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

function focusedFixture(cwd: string): Fixture {
	const recorded = loadFixture("junie-hello");
	const initialize = recorded.client.find((m) => m.method === "initialize")!;
	const opened = recorded.client.find((m) => m.method === "session/new")!;
	const prompt = recorded.client.find((m) => m.method === "session/prompt" && (m.params as Obj).prompt[0].text === "/run-details")!;
	const commandUpdate = recorded.reference.find((m) => (m.params as Obj)?.update?.sessionUpdate === "available_commands_update")!;
	const command = (commandUpdate.params as Obj).update.availableCommands.find((c: Obj) => c.name === "run-details");
	expect(command).toBeDefined();
	const textReply = recorded.reference.find((m) => (m.params as Obj)?.update?.content?.text?.startsWith("## Junie run details"))!;
	expect((textReply.params as Obj).update.sessionUpdate).toBe("agent_message_chunk");
	return {
		name: "run-details", source: "junie-hello (sanitized recording), focused command/prompt/text sequence; synthetic values",
		client: [
			{ ...initialize, params: { protocolVersion: 1, clientInfo: { name: "synthetic-air" }, clientCapabilities: {} } },
			{ ...opened, params: { cwd, mcpServers: [] } },
			{ ...prompt, params: { sessionId: "recorded-session", prompt: (prompt.params as Obj).prompt } },
		],
		reference: [
			{ jsonrpc: "2.0", id: opened.id, result: { sessionId: "recorded-session" } },
			{ ...commandUpdate, params: { sessionId: "recorded-session", update: { sessionUpdate: "available_commands_update", availableCommands: [command] } } },
			{ ...textReply, params: { sessionId: "recorded-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "# Pi-junie run details\n- PID: ` 420 `" } } } },
			{ ...recorded.reference.find((m) => m.id === prompt.id && m.result), id: prompt.id, result: { stopReason: "end_turn" } },
		],
	};
}

class DiagnosticFake extends FakeBackend {
	readonly inputs: PromptInput[] = [];
	override async openSession(context: SessionContext): Promise<BackendSession> {
		const session = await super.openSession(context);
		return {
			...session,
			commands: async () => [{ name: "run-details", description: "Show process, session and logging details", kind: "builtin" }],
			prompt: async (input, sink) => {
				this.inputs.push(input);
				sink({ kind: "text", delta: "# Pi-junie run details\n- PID: ` 420 `" });
				return { stop: "end_turn" };
			},
		};
	}
}

describe("recorded run-details command text contract", () => {
	it.each(["fake", "real"])("replays advertisement, decoding and one assistant report/end_turn with %s backend", async (kind) => {
		const cwd = mkdtempSync(join(tmpdir(), "pi-run-details-replay-")); dirs.push(cwd);
		const stateDir = join(cwd, "state");
		const backend = kind === "fake" ? new DiagnosticFake() : await PiBackend.create({
			stateDir, bundledPlugins: [packageDirectory],
			runDetailsDeps: {
				sampleProcess: () => ({ nowMs: Date.UTC(2026, 10, 27), uptimeMs: 1000, pid: 420, ppid: 41, cwd: "/synthetic/process", execPath: "/synthetic/node", nodeVersion: "v24.0.0", platform: "linux", arch: "x64" }),
				parentExecutable: async () => "/synthetic/ide", fileStatus: () => "missing",
			},
		});
		const createPiSession = backend instanceof PiBackend ? vi.spyOn(backend, "createPiSession") : undefined;
		const { wire, responses, requests } = await replay(focusedFixture(cwd), backend);
		await vi.waitFor(() => expect(wire.updates("available_commands_update")).toHaveLength(1));
		const commands = wire.updates("available_commands_update").flatMap((p: Obj) => p.update.availableCommands);
		expect(commands.find((c: Obj) => c.name === "run-details")).toEqual({ name: "run-details", description: "Show process, session and logging details" });
		const initialize = [...requests.values()].find((m) => m.method === "initialize")!;
		expect((responses.get(initialize.id)?.result as Obj)._meta.jetbrains.air.capabilities).toEqual(["agentFileChangeReport"]);
		const prompt = [...requests.values()].find((m) => m.method === "session/prompt")!;
		expect(responses.get(prompt.id)?.result).toEqual({ stopReason: "end_turn" });
		const chunks = wire.updates("agent_message_chunk");
		expect(chunks).toHaveLength(1);
		expect((chunks[0] as Obj).update.content).toMatchObject({ type: "text", text: expect.stringContaining("# Pi-junie run details") });
		expect((chunks[0] as Obj).update.content.text).toContain("PID: ` 420 `");
		expect(wire.updates("tool_call")).toEqual([]);
		expect(wire.updates("tool_call_update")).toEqual([]);
		expect(wire.updates("agent_thought_chunk")).toEqual([]);
		if (backend instanceof DiagnosticFake) expect(backend.inputs[0].command).toEqual({ name: "run-details", args: "" });
		else expect(createPiSession).not.toHaveBeenCalled();
	});

	it("keeps the same text/end_turn contract after session/load and returns usage without another probe", async () => {
		const cwd = mkdtempSync(join(tmpdir(), "pi-run-details-loaded-")); dirs.push(cwd);
		const parentExecutable = vi.fn(async () => undefined);
		const backend = await PiBackend.create({
			stateDir: join(cwd, "state"), bundledPlugins: [packageDirectory],
			runDetailsDeps: {
				sampleProcess: () => ({ nowMs: Date.UTC(2026, 10, 27), uptimeMs: 1000, pid: 420, ppid: 41, cwd: "/synthetic/process", execPath: "/synthetic/node", nodeVersion: "v24.0.0", platform: "linux", arch: "x64" }),
				parentExecutable, fileStatus: () => "missing",
			},
		});
		const fixture = focusedFixture(cwd);
		fixture.client.push(
			{ jsonrpc: "2.0", id: "loaded", method: "session/load", params: { sessionId: "recorded-session", cwd, mcpServers: [] } },
			{ jsonrpc: "2.0", id: "loaded-report", method: "session/prompt", params: { sessionId: "recorded-session", prompt: [{ type: "text", text: "/run-details" }] } },
			{ jsonrpc: "2.0", id: "usage", method: "session/prompt", params: { sessionId: "recorded-session", prompt: [{ type: "text", text: "/run-details unexpected" }] } },
		);
		const createPiSession = vi.spyOn(backend, "createPiSession");
		const { wire, responses } = await replay(fixture, backend);
		await vi.waitFor(() => expect(wire.updates("available_commands_update")).toHaveLength(2));
		expect(responses.get("loaded")?.error).toBeUndefined();
		expect(responses.get("loaded-report")?.result).toEqual({ stopReason: "end_turn" });
		expect(responses.get("usage")?.result).toEqual({ stopReason: "end_turn" });
		const chunks = wire.updates("agent_message_chunk").map((p: Obj) => p.update.content.text);
		expect(chunks.filter((text: string) => text.startsWith("# Pi-junie run details"))).toHaveLength(2);
		expect(chunks.at(-1)).toBe("Usage: /run-details");
		expect(wire.updates("tool_call")).toEqual([]);
		expect(wire.updates("tool_call_update")).toEqual([]);
		expect(parentExecutable).toHaveBeenCalledTimes(2);
		expect(createPiSession).not.toHaveBeenCalled();
		expect(readdirSync(backend.store.piDir)).toEqual([]);
	});
});
