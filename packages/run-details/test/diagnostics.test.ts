import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectRunDetails, formatRunDetails, resolvePromptUsageLog, sampleRunDetailsProcess, type RunDetailsDeps } from "pi-junie-run-details/diagnostics";
import { field, host, known, sample } from "./fixtures.ts";

const deps = (): RunDetailsDeps => ({ sampleProcess: () => sample, parentExecutable: vi.fn(async () => "/usr/bin/parent"), fileStatus: vi.fn(() => "exists" as const) });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("shared diagnostic snapshot", () => {
	it("collects sampled process clocks, actual loaded versions/locations and stable group/field order", async () => {
		const d = deps();
		const s = await collectRunDetails(host(), d);
		expect(s.groups.map((g) => [g.id, g.fields.map((f) => f.id)])).toEqual([
			["process", ["pid", "parentPid", "parentExecutable", "startedAt", "uptimeMs", "platform", "architecture"]],
			["runtime", ["nodeVersion", "nodeExecutable", "piVersion", "diagnosticsVersion", "diagnosticsLocation", "hostVersion", "hostEntrypoint"]],
			["locations", ["processCwd", "projectPath", "agentDirectory"]],
			["session", ["sessionId", "transcriptFile", "transcriptDirectory"]],
			["logs", ["application", "acpWire", "promptUsage"]],
		]);
		expect(field(s, "pid")).toEqual(known("123"));
		expect(field(s, "parentPid")).toEqual(known("12"));
		expect(field(s, "startedAt")).toEqual(known("2026-11-27T23:59:58.249Z"));
		expect(field(s, "uptimeMs")).toEqual(known("1250"));
		expect(d.parentExecutable).toHaveBeenCalledWith(12, "linux", 2000);
		expect(field(s, "piVersion")).toEqual(known(VERSION));
		expect(field(s, "diagnosticsVersion")).toEqual(known("0.1.0"));
		expect(field(s, "diagnosticsLocation").value).toMatch(/[/\\]packages[/\\]run-details$/);
		expect(field(s, "hostVersion").state).toBe("unavailable");
		expect(field(s, "processCwd")).toEqual(known("/process cwd"));
		expect(field(s, "projectPath")).toEqual(known("/session project"));
		expect(field(s, "agentDirectory")).toEqual(known("/active/agent"));
		expect(field(s, "transcriptFile")).toEqual(known("/sessions/actual.jsonl"));
	});

	it("keeps default dependencies when partial overrides explicitly contain undefined", async () => {
		const h = host();
		h.session.transcriptFile = known(fileURLToPath(import.meta.url));
		const s = await collectRunDetails(h, { sampleProcess: undefined, parentExecutable: async () => undefined, fileStatus: undefined });
		expect(field(s, "pid")).toEqual(known(String(process.pid)));
		expect(field(s, "transcriptFile").state).toBe("known");
	});

	it("sampler uses the running process, not an argv/environment dump", () => {
		const s = sampleRunDetailsProcess();
		expect(s).toMatchObject({ pid: process.pid, ppid: process.ppid, execPath: process.execPath, cwd: process.cwd(), nodeVersion: process.version, platform: process.platform, arch: process.arch });
		expect(Math.abs(s.nowMs - Date.now())).toBeLessThan(1000);
		expect(Math.abs(s.uptimeMs - process.uptime() * 1000)).toBeLessThan(1000);
		expect(Object.keys(s)).toEqual(["nowMs", "uptimeMs", "pid", "ppid", "cwd", "execPath", "nodeVersion", "platform", "arch"]);
	});

	it.each(["missing", "unavailable"] as const)("does not label a %s transcript as known", async (status) => {
		const d = deps(); d.fileStatus = () => status;
		const s = await collectRunDetails(host(), d);
		expect(field(s, "transcriptFile").state).toBe(status === "missing" ? "not-created" : "unavailable");
		expect(field(s, "transcriptFile").value).toBe("/sessions/actual.jsonl");
	});

	it("does not claim a known transcript without a value", async () => {
		const h = host(); h.session.transcriptFile = { state: "known" };
		const d = deps(); const s = await collectRunDetails(h, d);
		expect(field(s, "transcriptFile").state).toBe("unavailable");
		expect(d.fileStatus).not.toHaveBeenCalled();
	});

	it("keeps in-memory/uncreated states, optional AIR metadata and per-call replacements truthful", async () => {
		const h = host();
		h.session.transcriptFile = { state: "in-memory" };
		h.session.transcriptDirectory = { state: "in-memory" };
		const d = deps();
		const first = await collectRunDetails(h, d);
		expect(d.fileStatus).not.toHaveBeenCalled();
		expect(field(first, "transcriptFile").state).toBe("in-memory");
		h.surface = "air"; h.name = "AIR bridge"; h.version = known("0.2.0");
		h.bridgeStateDirectory = "/bridge/state";
		h.session = { id: "resumed", transcriptFile: { state: "not-created", value: "/reserved.jsonl" }, transcriptDirectory: known("/"), metadataFile: "/bridge/session.json", transcriptRoot: "/agent/sessions" };
		const next = await collectRunDetails(h, d);
		expect(field(next, "sessionId")).toEqual(known("resumed"));
		expect(field(first, "sessionId")).toEqual(known("session-123"));
		expect(next.groups[3].fields.map((f) => f.id)).toEqual(["sessionId", "metadataFile", "transcriptFile", "transcriptDirectory", "transcriptRoot"]);
		expect(field(next, "bridgeStateDirectory")).toEqual(known("/bridge/state"));
		expect(next.groups[1].fields.find((f) => f.id === "hostVersion")?.label).toBe("AIR bridge version");
	});

	it("optional probe/stat failures produce unavailable values, never exception contents", async () => {
		const d = deps();
		d.parentExecutable = async () => { throw Error("secret-token"); };
		d.fileStatus = () => { throw Error("secret-token"); };
		const s = await collectRunDetails(host(), d);
		expect(field(s, "parentExecutable").state).toBe("unavailable");
		expect(field(s, "transcriptFile").state).toBe("unavailable");
		expect(formatRunDetails(s, { format: "text" })).not.toContain("secret-token");
		expect(field(s, "pid")).toEqual(known("123"));
	});

	it("refreshes only configured file existence and never infers an active writer", async () => {
		const h = host(); const d = deps();
		h.logs.application = { configuration: "enabled", destination: { kind: "file", path: "/logs/app.log" }, existence: "exists", writer: "host-configured" };
		h.logs.acpWire = { configuration: "enabled", destination: { kind: "stderr" }, existence: "not-applicable", writer: "unknown" };
		h.logs.promptUsage = { configuration: "enabled", destination: { kind: "file", path: "/logs/prompt.log" }, existence: "exists", writer: "unknown" };
		d.fileStatus = vi.fn(() => "missing" as const);
		let text = formatRunDetails(await collectRunDetails(h, d), { format: "text" });
		expect(text).toContain("Application log: configured; /logs/app.log; not created yet; writer host-configured");
		expect(text).toContain("ACP wire log: configured; stderr; writer status unavailable");
		expect(text).toContain("Prompt usage log: configured; /logs/prompt.log; not created yet; writer status unavailable");
		expect(text).not.toMatch(/(?:log:|writer) active/);
		d.fileStatus = () => "unavailable";
		text = formatRunDetails(await collectRunDetails(h, d), { format: "text" });
		expect(text).toContain("existence unavailable");
		d.fileStatus = () => "exists";
		expect(formatRunDetails(await collectRunDetails(h, d), { format: "text" })).toContain("/logs/app.log; exists");
	});

	it("missing host log metadata is explicit; arbitrary error reasons are not echoed", async () => {
		const h = host();
		h.logs = undefined as never;
		let text = formatRunDetails(await collectRunDetails(h, deps()), { format: "text" });
		expect(text.match(/not supplied by host/g)).toHaveLength(3);
		h.logs = host().logs; h.logs.application.reason = "arbitrary secret error";
		h.version = { state: "unavailable", reason: "secret version exception" };
		text = formatRunDetails(await collectRunDetails(h, deps()), { format: "text" });
		expect(text).not.toContain("secret");
	});

	it("formats the same labels/values in text and literal Markdown, visibly escaping unsafe controls", async () => {
		const h = host();
		const unsafe = "/a b/ユニコード/[x]*_``y`\r\n\x1b\0\x7f\x85\u202e\u2066\u200b\u200d\ufeff\u034f\u{e0001}/end";
		h.projectPath = unsafe;
		const s = await collectRunDetails(h, deps());
		const text = formatRunDetails(s, { format: "text" });
		const md = formatRunDetails(s, { format: "markdown" });
		expect(text).toContain("/a b/ユニコード/[x]*_``y`\\r\\n\\u001b\\u0000\\u007f\\u0085\\u202e\\u2066\\u200b\\u200d\\ufeff\\u034f\\u{e0001}/end");
		expect(md).toContain("``` /a b/ユニコード/[x]*_``y`");
		for (const group of s.groups) for (const f of group.fields) {
			expect(text).toContain(`${f.label}: `); expect(md).toContain(`${f.label}: `);
		}
		expect(text).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/);
		expect(md).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/);
	});

	it("defaults only stat metadata, never read transcript/log contents or create destinations", async () => {
		const dir = mkdtempSync(join(tmpdir(), "run-details-stat-"));
		try {
			const h = host();
			h.session.transcriptFile = known(join(dir, "existing.jsonl"));
			writeFileSync(h.session.transcriptFile.value!, "secret transcript");
			h.logs.promptUsage = resolvePromptUsageLog({ enabled: true, junieHome: dir, ...sample, writerKnown: false });
			const s = await collectRunDetails(h, { sampleProcess: () => sample, parentExecutable: async () => undefined });
			expect(field(s, "transcriptFile").state).toBe("known");
			expect(formatRunDetails(s, { format: "text" })).not.toContain("secret transcript");
			expect(readdirSync(dir)).toEqual(["existing.jsonl"]);
			h.session.transcriptFile = known(dir);
			expect(field(await collectRunDetails(h, { parentExecutable: async () => undefined }), "transcriptFile").state).toBe("unavailable");
		} finally { rmSync(dir, { recursive: true, force: true }); }
	});
});
