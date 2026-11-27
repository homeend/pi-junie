import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import junieConfig from "pi-junie-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePromptUsageLog } from "../src/diagnostics.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "run-details-real-writer-"));
	vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-27T23:59:59.999Z"));
	vi.stubEnv("JUNIE_HOME", dir);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });
function writer(flag: string) {
	vi.stubEnv("JUNIE_LOG_PROMPT_USAGE", flag);
	const hooks = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
	junieConfig({ on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => { hooks.set(name, handler); } } as ExtensionAPI);
	const entries: unknown[] = [];
	const ctx = { sessionManager: { getEntries: () => entries } } as unknown as ExtensionContext;
	return {
		hooks,
		settle() {
			entries.push(
				{ type: "message", message: { role: "user", content: [{ type: "text", text: "prompt" }] } },
				{ type: "message", message: { role: "assistant", provider: "fake", model: "fake", usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0.1 } } } },
			);
			hooks.get("agent_settled")?.({ type: "agent_settled", aborted: false }, ctx);
		},
	};
}
function description(enabled = true, writerKnown = false) {
	return resolvePromptUsageLog({ enabled, junieHome: resolve(process.env.JUNIE_HOME!.trim()), nowMs: Date.now(), pid: process.pid, writerKnown });
}

describe("existing Junie Config prompt-usage convention", () => {
	it("matches the real extension's enabled flag and produced filename without diagnostics creating it", () => {
		const w = writer(" TrUe ");
		const before = description();
		expect(before).toMatchObject({ configuration: "enabled", existence: "not-created", writer: "unknown" });
		expect(readdirSync(dir)).toEqual([]);
		w.settle();
		const after = description();
		expect(after).toMatchObject({ configuration: "enabled", existence: "exists", writer: "unknown" });
		expect(after.destination).toEqual({ kind: "file", path: join(dir, "logs", readdirSync(join(dir, "logs"))[0]) });
		expect(before.destination).toEqual(after.destination);
	});

	it.each(["", "false", "1", "yes"])("keeps disabled %j explicit without a writer or directory", (flag) => {
		const w = writer(flag);
		expect(w.hooks.has("agent_settled")).toBe(false); w.settle();
		expect(description(false)).toEqual({ configuration: "disabled", existence: "not-applicable", writer: "unknown" });
		expect(readdirSync(dir)).toEqual([]);
	});

	it("changes configured UTC date at rollover, not inventing activity or scanning yesterday's file", () => {
		const w = writer("true"); w.settle();
		const yesterday = description();
		vi.setSystemTime(new Date("2026-11-28T00:00:00.001Z"));
		const today = description(true, true);
		expect(today).toMatchObject({ existence: "not-created", writer: "host-configured" });
		expect(today.destination).not.toEqual(yesterday.destination);
		expect(readdirSync(join(dir, "logs"))).toHaveLength(1);
		w.settle(); expect(description().existence).toBe("exists");
		expect(readdirSync(join(dir, "logs"))).toHaveLength(2);
		if (today.destination?.kind === "file") expect(existsSync(today.destination.path)).toBe(true);
	});

	it("matches a trimmed relative home override resolved against process cwd", () => {
		vi.stubEnv("JUNIE_HOME", ` ${relative(process.cwd(), dir)} `);
		const w = writer("true"); w.settle();
		expect(description()).toMatchObject({ existence: "exists", destination: { kind: "file", path: join(dir, "logs", `log-prompt-2026-11-27-pid-${process.pid}.log`) } });
	});

	it("isolates unavailable metadata and never stats a disabled destination", () => {
		const fileStatus = vi.fn(() => "unavailable" as const);
		expect(resolvePromptUsageLog({ enabled: true, junieHome: dir, nowMs: Date.now(), pid: process.pid, writerKnown: false }, { fileStatus }).existence).toBe("unavailable");
		fileStatus.mockClear();
		resolvePromptUsageLog({ enabled: false, junieHome: dir, nowMs: Date.now(), pid: process.pid, writerKnown: false }, { fileStatus });
		expect(fileStatus).not.toHaveBeenCalled();
	});
});
