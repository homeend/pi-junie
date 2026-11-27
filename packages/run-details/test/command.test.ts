import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, type Component } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import runDetails from "../src/index.ts";
import * as diagnostics from "../src/diagnostics.ts";

vi.mock("../src/parent-process.ts", () => ({ parentExecutable: vi.fn(async () => "/usr/bin/parent") }));
vi.mock("../src/diagnostics.ts", async (original) => {
	const actual = await original<typeof diagnostics>();
	return { ...actual, collectRunDetails: vi.fn(actual.collectRunDetails), sampleRunDetailsProcess: vi.fn(actual.sampleRunDetailsProcess) };
});

const fail = () => { throw new Error("must not touch model, messages, credentials, tools or session writes"); };
function setup() {
	let handler!: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
	const registerCommand = vi.fn((name, options) => {
		expect(name).toBe("run-details");
		handler = options.handler;
	});
	runDetails(new Proxy({ registerCommand }, { get(target, key) { return key in target ? target[key as keyof typeof target] : fail; } }) as unknown as ExtensionAPI);
	let viewer!: Component;
	let closed = false;
	const custom = vi.fn((factory, _options?: unknown) => new Promise<void>((resolve) => {
		viewer = factory({ terminal: { rows: 80 }, requestRender: vi.fn() }, {}, new KeybindingsManager(TUI_KEYBINDINGS), () => { closed = true; resolve(); });
	}));
	const notify = vi.fn();
	const session = { id: "current-session", file: undefined as string | undefined, dir: "/pi/sessions/project" };
	const sessionManager = {
		getSessionId: vi.fn(() => session.id), getSessionFile: vi.fn(() => session.file), getSessionDir: vi.fn(() => session.dir),
	};
	const ctx = new Proxy({ mode: "tui", hasUI: true, cwd: "/session/project", sessionManager, ui: { custom, notify } }, {
		get(target, key) { return key in target ? target[key as keyof typeof target] : fail(); },
	}) as unknown as ExtensionCommandContext;
	return { handler, ctx, custom, notify, session, sessionManager, viewer: () => viewer, closed: () => closed };
}

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("interactive command contract", () => {
	it("opens one transient read-only overlay without a model/provider or diagnostic writes; Esc completes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "run-details-command-"));
		try {
			vi.stubEnv("JUNIE_HOME", dir);
			vi.stubEnv("JUNIE_LOG_PROMPT_USAGE", " TRUE ");
			vi.stubEnv("PI_AIR_LOG", join(dir, "not-a-cli-log"));
			const s = setup();
			const pending = s.handler("", s.ctx);
			await vi.waitFor(() => expect(s.custom).toHaveBeenCalledOnce());
			expect(s.custom.mock.calls[0][1]).toEqual({ overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 0 } });
			expect(s.viewer().capturesViewportInput).toBe(true);
			const report = s.viewer().render(240).join("\n");
			expect(report).toContain("Pi-junie run details");
			expect(report).toContain("Session ID: current-session");
			expect(report).toContain("Project path: /session/project");
			expect(report).toContain("Transcript file: in-memory");
			expect(report).toContain("Application log: unavailable (not exposed by this host)");
			expect(report).toContain("ACP wire log: not applicable (CLI)");
			expect(report).not.toContain("not-a-cli-log");
			expect(report).toContain("writer status unavailable");
			expect(readdirSync(dir)).toEqual([]);
			expect(diagnostics.collectRunDetails).toHaveBeenCalledOnce();
			const host = vi.mocked(diagnostics.collectRunDetails).mock.calls[0][0];
			const sample = vi.mocked(diagnostics.sampleRunDetailsProcess).mock.results[0].value;
			expect(vi.mocked(diagnostics.collectRunDetails).mock.calls[0][1]?.sampleProcess?.()).toBe(sample);
			expect(host.logs.promptUsage.destination).toEqual({ kind: "file", path: join(dir, "logs", `log-prompt-${new Date(sample.nowMs).toISOString().slice(0, 10)}-pid-${sample.pid}.log`) });
			s.notify("later informational status", "info");
			expect(s.viewer().render(240).join("\n")).toBe(report);
			s.viewer().handleInput?.("\x1b");
			await pending;
			expect(s.closed()).toBe(true);
		} finally { rmSync(dir, { recursive: true, force: true }); }
	});

	it.each([["rpc", true], ["json", true], ["json", false], ["print", false], ["tui", false]])("guards %s/hasUI=%s before any metadata collection/display", async (mode, hasUI) => {
		const s = setup();
		const ctx = new Proxy({ mode, hasUI }, { get(target, key) { return key in target ? target[key as keyof typeof target] : fail(); } });
		await s.handler("", ctx as ExtensionCommandContext);
		expect(diagnostics.collectRunDetails).not.toHaveBeenCalled();
		expect(diagnostics.sampleRunDetailsProcess).not.toHaveBeenCalled();
		expect(s.custom).not.toHaveBeenCalled();
		expect(s.notify).not.toHaveBeenCalled();
	});

	it.each(["secret-argument", " ", "\t"])("nonempty arguments %j show only usage, never echo arguments or collect", async (args) => {
		const s = setup();
		await s.handler(args, s.ctx);
		expect(s.notify).toHaveBeenCalledExactlyOnceWith("Usage: /run-details", "info");
		expect(diagnostics.collectRunDetails).not.toHaveBeenCalled();
		expect(diagnostics.sampleRunDetailsProcess).not.toHaveBeenCalled();
		expect(s.sessionManager.getSessionId).not.toHaveBeenCalled();
		expect(s.custom).not.toHaveBeenCalled();
	});

	it("reads the current session on every invocation, distinguishing reserved and existing transcripts", async () => {
		const dir = mkdtempSync(join(tmpdir(), "run-details-session-"));
		try {
			const s = setup();
			s.session.file = join(dir, "reserved.jsonl");
			let pending = s.handler("", s.ctx);
			await vi.waitFor(() => expect(s.custom).toHaveBeenCalledTimes(1));
			expect(s.viewer().render(240).join("\n")).toContain("Transcript file: not created yet");
			s.viewer().handleInput?.("\x1b"); await pending;
			s.session.id = "resumed";
			s.session.file = join(dir, "actual.jsonl");
			writeFileSync(s.session.file, "never read this secret transcript content");
			pending = s.handler("", s.ctx);
			await vi.waitFor(() => expect(s.custom).toHaveBeenCalledTimes(2));
			const report = s.viewer().render(240).join("\n");
			expect(report).toContain("Session ID: resumed");
			expect(report).toContain(`Transcript file: ${s.session.file}`);
			// A resumed file can be outside getSessionDir(), which is the destination for future sessions.
			expect(report).toContain(`Transcript directory: ${dir}`);
			expect(report).not.toContain("secret transcript content");
			s.viewer().handleInput?.("\x1b"); await pending;
		} finally { rmSync(dir, { recursive: true, force: true }); }
	});
});
