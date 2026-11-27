import type { LogInfo, ProcessSample, RunDetailsHost, RunDetailsSnapshot } from "../src/diagnostics.ts";

export const known = (value: string) => ({ state: "known" as const, value });
export const sample: ProcessSample = {
	nowMs: Date.parse("2026-11-27T23:59:59.500Z"), uptimeMs: 1250.9, pid: 123, ppid: 12,
	cwd: "/process cwd", execPath: "/runtime/node", nodeVersion: "v22.19.0", platform: "linux", arch: "x64",
};
export const disabled: LogInfo = { configuration: "disabled", existence: "not-applicable", writer: "unknown" };
export function host(): RunDetailsHost {
	return {
		surface: "cli", name: "Pi CLI", version: { state: "unavailable" }, entrypoint: known("/runtime/pi.js"),
		projectPath: "/session project", agentDirectory: "/active/agent",
		session: { id: "session-123", transcriptFile: known("/sessions/actual.jsonl"), transcriptDirectory: known("/sessions") },
		logs: { application: { configuration: "unknown", existence: "unavailable", writer: "unknown", reason: "not exposed by this host" }, acpWire: { configuration: "not-applicable", existence: "not-applicable", writer: "unknown", reason: "CLI" }, promptUsage: { ...disabled } },
	};
}
export function field(snapshot: RunDetailsSnapshot, id: string) {
	const result = snapshot.groups.flatMap((g) => g.fields).find((f) => f.id === id);
	if (!result) throw new Error(`Missing field: ${id}`);
	return result.detail;
}
