import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { collectRunDetails, formatRunDetails, resolvePromptUsageLog, type ProcessSample, type RunDetailsDeps, type RunDetailsHost } from "pi-junie-run-details/diagnostics";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendSession } from "../src/core/ports.ts";
import type { TurnEvent } from "../src/core/types.ts";
import { PiBackend, type PiBackendOptions } from "../src/pi/backend.ts";
import { pluginTools } from "../src/pi/plugins.ts";
import { describeRunDetailsStartup } from "../src/pi/run-details-host.ts";
import { BRIDGE_TOOLS } from "../src/pi/tools.ts";
import { LISTINGS, startFakeProxy } from "./fake-proxy.ts";

const packageDirectory = fileURLToPath(new URL("../../run-details", import.meta.url));
const configDirectory = fileURLToPath(new URL("../../junie-config", import.meta.url));
const sample: ProcessSample = { nowMs: Date.UTC(2026, 10, 27), uptimeMs: 1250, pid: 420, ppid: 41, cwd: resolve("/synthetic/process"), execPath: resolve("/synthetic/node"), nodeVersion: "v24.0.0", platform: "linux", arch: "x64" };
const dirs: string[] = [];
const temporary = () => { const dir = mkdtempSync(join(tmpdir(), "pi-run-details-")); dirs.push(dir); return dir; };
const proxy = await startFakeProxy({ reply: () => "done", listing: (path) => path.endsWith("/v1/models") ? [200, LISTINGS.anthropicVendor] : undefined });
afterAll(() => proxy.close());
beforeEach(() => { vi.stubEnv("JUNIE_LOG_PROMPT_USAGE", "false"); vi.stubEnv("JUNIE_HOME", ""); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function setup(options: PiBackendOptions = {}) {
	const stateDir = join(temporary(), "state");
	const cwd = temporary();
	const sampleProcess = vi.fn(() => sample);
	const parentExecutable = vi.fn(async () => resolve("/synthetic/IDE with spaces"));
	const backend = await PiBackend.create({ stateDir, version: "9.8.7-test", bundledPlugins: [packageDirectory], runDetailsDeps: { sampleProcess, parentExecutable }, ...options });
	const session = await backend.openSession({ cwd });
	return { backend, session, stateDir, cwd, sampleProcess, parentExecutable };
}
async function invoke(session: BackendSession, args = "") {
	const events: TurnEvent[] = [];
	const result = await session.prompt({ text: `/run-details${args ? ` ${args}` : ""}`, images: [], command: { name: "run-details", args } }, (e) => events.push(e), new AbortController().signal, async () => { throw Error("No permission request expected"); });
	return { result, events, text: events.filter((e) => e.kind === "text").map((e) => e.delta).join("") };
}
const files = (dir: string) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const path = join(e.parentPath, e.name); return [path, readFileSync(path, "utf8")]; }));
const field = (text: string, label: string) => text.split("\n").find((line) => line.startsWith(`- ${label}:`));
const bind = async (backend: PiBackend) => { backend.bindProvider({ slotId: "anthropic", apiType: "anthropic", baseUrl: `${proxy.url}/a`, headers: {} }); await backend.modelsSettled(5000); };

describe("AIR run-details with the real shared collector and bundled package", () => {
	it("works before any model/provider, sampling once, without a Pi session, title, transcript, or other writes", async () => {
		const { backend, session, stateDir, cwd, sampleProcess, parentExecutable } = await setup();
		expect(session.currentModel()).toBeUndefined();
		const create = vi.spyOn(backend, "createPiSession");
		const resolveModel = vi.spyOn(backend, "resolveModel");
		const open = vi.spyOn(SessionManager, "open");
		const manager = vi.spyOn(backend.store, "piSessionManager");
		const before = files(stateDir);
		const requests = proxy.requests.length;
		const report = await invoke(session);
		expect(report.result).toEqual({ stop: "end_turn" });
		expect(report.events.map((e) => e.kind)).toEqual(["text"]);
		expect(report.text).toContain("# Pi-junie run details");
		for (const [label, value] of [["Process working directory", sample.cwd], ["Project path", cwd], ["Active Pi agent directory", join(stateDir, "agent")], ["Bridge state directory", stateDir], ["Session ID", session.id], ["Session metadata file", join(stateDir, "sessions", `${session.id}.json`)], ["Transcript root", backend.store.piDir], ["Pi-junie bridge version", "9.8.7-test"]]) expect(field(report.text, label)).toContain(value);
		expect(field(report.text, "Transcript file")).toContain("not created yet");
		expect(field(report.text, "Transcript directory")).toContain("not created yet");
		expect(field(report.text, "Pi-junie bridge entry script")).toContain("unavailable");
		expect(field(report.text, "Application log")).toContain("unavailable (not supplied by host)");
		expect(field(report.text, "ACP wire log")).toContain("unavailable (not supplied by host)");
		expect(field(report.text, "Process started at (estimate)")).toContain("2026-11-26T23:59:58.750Z");
		expect(sampleProcess).toHaveBeenCalledTimes(1);
		expect(parentExecutable).toHaveBeenCalledWith(41, "linux", 2000);
		expect(create).not.toHaveBeenCalled(); expect(resolveModel).not.toHaveBeenCalled(); expect(manager).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
		expect(proxy.requests).toHaveLength(requests);
		expect(files(stateDir)).toEqual(before);
		expect(session.title()).toBeUndefined();
		expect(session.history()).toEqual([]);
		expect(backend.store.load(session.id)?.lastPromptAt).toBeUndefined();
	});

	it("advertises only the enabled valid bundle, immediately after stats, with no tool/capability additions", async () => {
		vi.stubEnv("PI_AIR_RUN_DETAILS", "1");
		const { backend, session } = await setup();
		const commands = await session.commands();
		const at = commands.findIndex((c) => c.name === "stats");
		expect(commands[at + 1]).toEqual({ name: "run-details", kind: "builtin", description: "Show process, session and logging details" });
		expect(pluginTools([{ name: "pi-junie-run-details", path: packageDirectory }])).toEqual([]);
		expect(backend.installedPlugins()).toContainEqual({ name: "pi-junie-run-details", version: "0.1.0" });
	});

	it.each(["omitted", "missing", "unreadable", "disabled"])("does not recognize or advertise a %s integration", async (kind) => {
		vi.stubEnv("PI_AIR_RUN_DETAILS", "1");
		const broken = temporary();
		if (kind === "unreadable") writeFileSync(join(broken, "package.json"), "not json");
		const startup = describeRunDetailsStartup({ packageDirectory, processCwd: sample.cwd, wireEnabled: true, runDetailsFlag: kind === "disabled" ? "0" : undefined });
		const bundledPlugins = kind === "omitted" ? undefined : kind === "missing" || kind === "unreadable" ? [broken] : startup.packageDirectory ? [startup.packageDirectory] : [];
		const { backend, session, sampleProcess } = await setup({ bundledPlugins });
		expect((await session.commands()).some((c) => c.name === "run-details")).toBe(false);
		const result = await invoke(session);
		expect(result.result.stop).toBe("error"); // fabricated command cannot bypass availability either
		expect(result.text).not.toContain("Pi-junie run details");
		expect(sampleProcess).not.toHaveBeenCalled();
		await bind(backend);
		const count = proxy.requests.filter((r) => r.method === "POST").length;
		const events: TurnEvent[] = [];
		await session.prompt({ text: "/run-details", images: [] }, (e) => events.push(e), new AbortController().signal, async () => "allow_once");
		expect(proxy.requests.filter((r) => r.method === "POST")).toHaveLength(count + 1);
		expect(events.some((e) => e.kind === "text" && e.delta.includes("done"))).toBe(true);
		await session.close();
	});

	it("rejects arguments before any sampling, parent discovery, or transcript lookup", async () => {
		const { backend, session, sampleProcess, parentExecutable, stateDir } = await setup();
		const manager = vi.spyOn(backend.store, "piSessionManager");
		const lookup = vi.spyOn(backend.store, "transcriptPath");
		const before = files(stateDir);
		const result = await invoke(session, "unexpected");
		expect(result).toEqual({ result: { stop: "end_turn" }, events: [{ kind: "text", delta: "Usage: /run-details" }], text: "Usage: /run-details" });
		expect(sampleProcess).not.toHaveBeenCalled(); expect(parentExecutable).not.toHaveBeenCalled(); expect(manager).not.toHaveBeenCalled(); expect(lookup).not.toHaveBeenCalled();
		expect(files(stateDir)).toEqual(before);
	});

	it("retains the rest of the report when optional parent discovery or transcript lookup fails", async () => {
		const { backend, session, parentExecutable } = await setup();
		parentExecutable.mockRejectedValueOnce(Error("private error details"));
		vi.spyOn(backend.store, "transcriptPath").mockImplementation(() => { throw Error("private filesystem details"); });
		const { text, result } = await invoke(session);
		expect(result.stop).toBe("end_turn");
		expect(field(text, "Parent executable")).toContain("unavailable");
		expect(field(text, "Transcript file")).toContain("unavailable");
		expect(field(text, "PID")).toContain("420");
		expect(text).not.toMatch(/private error|private filesystem/);
	});

	it("reads a lazy loaded transcript's real path even after project cwd changes, without open/migration/writes", async () => {
		const { backend, session, cwd, stateDir } = await setup();
		const existing = join(backend.store.piDir, "synthetic-session.jsonl");
		// An old-version header would be migrated by SessionManager.open; diagnostics must only discover its path.
		writeFileSync(existing, `${JSON.stringify({ type: "session", version: 1, id: session.id, timestamp: "2026-11-01T00:00:00Z", cwd })}\n`);
		const project = temporary();
		const loaded = await backend.resumeSession({ sessionId: session.id, cwd: project });
		const open = vi.spyOn(SessionManager, "open");
		const create = vi.spyOn(backend, "createPiSession");
		const before = files(stateDir);
		const { text } = await invoke(loaded!.session);
		expect(field(text, "Project path")).toContain(project);
		expect(field(text, "Transcript file")).toBe(`- Transcript file: \` ${existing} \``);
		expect(field(text, "Transcript directory")).toBe(`- Transcript directory: \` ${dirname(existing)} \``);
		expect(files(stateDir)).toEqual(before);
		expect(open).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
	});

	it("reports live existing, reserved-but-unwritten, and unavailable transcripts using actual session getters", async () => {
		const { backend, session, stateDir } = await setup();
		await bind(backend);
		const create = vi.spyOn(backend, "createPiSession");
		await session.prompt({ text: "hello", images: [] }, () => {}, new AbortController().signal, async () => "allow_once");
		const pi = await create.mock.results[0].value;
		const path = pi.sessionManager.getSessionFile()!;
		expect(existsSync(path)).toBe(true);
		const before = files(stateDir);
		const count = proxy.requests.length;
		const { text } = await invoke(session);
		expect(field(text, "Transcript file")).toBe(`- Transcript file: \` ${path} \``);
		expect(files(stateDir)).toEqual(before); expect(proxy.requests).toHaveLength(count);
		expect(JSON.stringify(session.history())).not.toContain("Pi-junie run details");
		const reserved = join(stateDir, "reserved but not written.jsonl");
		vi.spyOn(pi.sessionManager, "getSessionFile").mockReturnValue(reserved);
		expect(field((await invoke(session)).text, "Transcript file")).toContain("not created yet");
		vi.spyOn(pi.sessionManager, "getSessionFile").mockReturnValue(stateDir); // stat succeeds, but a directory is not a transcript
		expect(field((await invoke(session)).text, "Transcript file")).toContain("unavailable");
		await session.close();
	});

	it("uses captured host logger metadata, refreshes file existence, and shares the wire sink without creating logs", async () => {
		const root = temporary();
		const startup = describeRunDetailsStartup({ processCwd: root, packageDirectory, logFile: "application [log].log", wireEnabled: true });
		const entrypoint = join(root, "bridge.ts");
		const { session } = await setup({ runDetailsHost: { entrypoint, logs: startup.logs } });
		vi.stubEnv("PI_AIR_LOG", join(root, "later.log")); vi.stubEnv("PI_AIR_WIRE", "0");
		const path = resolve(root, "application [log].log");
		const first = (await invoke(session)).text;
		expect(field(first, "Pi-junie bridge entry script")).toContain(entrypoint);
		expect(field(first, "Application log")).toContain(`${path}; not created yet; writer host-configured`);
		expect(field(first, "ACP wire log")?.replace("ACP wire log", "Application log")).toBe(field(first, "Application log"));
		expect(readdirSync(root)).toEqual([]);
		writeFileSync(path, "contents must not be reported");
		const second = (await invoke(session)).text;
		expect(field(second, "Application log")).toContain(`${path}; exists; writer host-configured`);
		expect(second).not.toMatch(/contents must not|later.log|active writes/);
	});

	it("renders stderr and disabled wire from the same pure host adapter", async () => {
		const startup = describeRunDetailsStartup({ processCwd: sample.cwd, packageDirectory, wireEnabled: false });
		const { session } = await setup({ runDetailsHost: { logs: startup.logs } });
		const { text } = await invoke(session);
		expect(field(text, "Application log")).toContain("configured; stderr; writer host-configured");
		expect(field(text, "ACP wire log")).toContain("disabled");
	});

	it.each([false, true])("uses one sampled UTC date/PID for prompt usage, loaded writer=%s, without creating it", async (writer) => {
		const home = temporary();
		vi.stubEnv("JUNIE_HOME", home); vi.stubEnv("JUNIE_LOG_PROMPT_USAGE", " TRUE ");
		const { session, sampleProcess } = await setup({ bundledPlugins: [packageDirectory, ...(writer ? [configDirectory] : [])] });
		const result = (await invoke(session)).text;
		expect(field(result, "Prompt usage log")).toContain(join(home, "logs", "log-prompt-2026-11-27-pid-420.log"));
		expect(field(result, "Prompt usage log")).toContain(writer ? "writer host-configured" : "writer status unavailable");
		expect(field(result, "Prompt usage log")).toContain("not created yet");
		expect(sampleProcess).toHaveBeenCalledTimes(1);
		expect(readdirSync(home)).toEqual([]);
	});

	it("loads the actual package, bypasses its TUI handler, and matches shared collector labels/values without adding active tools", async () => {
		const deps: Partial<RunDetailsDeps> = { sampleProcess: () => sample, parentExecutable: async () => undefined, fileStatus: () => "missing" };
		const { backend, session, cwd, stateDir } = await setup({ runDetailsDeps: deps });
		const resources = backend.resources.bind(backend);
		const handlerCalls: (() => number)[] = [];
		vi.spyOn(backend, "resources").mockImplementation(async (...args) => {
			const loaded = await resources(...args);
			const extension = loaded.resourceLoader.getExtensions().extensions.find((e) => e.path.includes("run-details"));
			expect(extension).toBeDefined();
			const handler = vi.spyOn(extension!.commands.get("run-details")!, "handler").mockRejectedValue(Error("TUI handler must never be called by AIR"));
			handlerCalls.push(() => handler.mock.calls.length);
			return loaded;
		});
		await session.commands();
		expect(handlerCalls).toHaveLength(1);
		const host: RunDetailsHost = {
			surface: "air", name: "Pi-junie bridge", version: { state: "known", value: "9.8.7-test" }, entrypoint: { state: "unavailable" },
			projectPath: cwd, agentDirectory: join(stateDir, "agent"), bridgeStateDirectory: stateDir,
			session: { id: session.id, metadataFile: join(stateDir, "sessions", `${session.id}.json`), transcriptFile: { state: "not-created" }, transcriptDirectory: { state: "not-created" }, transcriptRoot: backend.store.piDir },
			logs: { application: { configuration: "unknown", existence: "unavailable", writer: "unknown", reason: "not supplied by host" }, acpWire: { configuration: "unknown", existence: "unavailable", writer: "unknown", reason: "not supplied by host" }, promptUsage: resolvePromptUsageLog({ enabled: false, junieHome: "/synthetic/junie", nowMs: sample.nowMs, pid: sample.pid, writerKnown: false }) },
		};
		expect((await invoke(session)).text).toBe(formatRunDetails(await collectRunDetails(host, deps), { format: "markdown" }));
		expect(handlerCalls.map((count) => count())).toEqual([0]);
		await bind(backend);
		const create = vi.spyOn(backend, "createPiSession");
		await session.prompt({ text: "hello", images: [] }, () => {}, new AbortController().signal, async () => "allow_once");
		const pi: AgentSession = await create.mock.results[0].value;
		expect(handlerCalls.map((count) => count())).toEqual([0, 0]);
		expect(pi.getActiveToolNames().sort()).toEqual([...BRIDGE_TOOLS].sort());
		// Pi may also send its own deferred-tool placeholder; diagnostics adds no declared tool.
		expect(proxy.requests.filter((r) => r.method === "POST").at(-1)?.body.tools.map((t: { name: string }) => t.name)).not.toContain("run-details");
		await session.close();
	});

	it("does not start another report while a diagnostic probe is already running", async () => {
		const { session, parentExecutable, sampleProcess } = await setup();
		let release!: () => void;
		parentExecutable.mockImplementationOnce(() => new Promise<string>((done) => { release = () => done("/synthetic/ide"); }));
		const report = invoke(session);
		expect(parentExecutable).toHaveBeenCalledTimes(1);
		try {
			expect(await session.steer({ text: "/run-details", images: [], command: { name: "run-details", args: "" } })).toBe("busy");
			expect(sampleProcess).toHaveBeenCalledTimes(1);
		} finally { release(); await report; }
	});

	it("refuses run-details steering while a real model turn runs, without concurrent probes", async () => {
		const { backend, session, sampleProcess } = await setup();
		await bind(backend);
		let busy: Promise<string> | undefined;
		await session.prompt({ text: "hello", images: [] }, () => { busy ??= session.steer({ text: "/run-details", images: [], command: { name: "run-details", args: "" } }); }, new AbortController().signal, async () => "allow_once");
		expect(await busy).toBe("busy");
		expect(sampleProcess).not.toHaveBeenCalled();
		await session.close();
	});
});
