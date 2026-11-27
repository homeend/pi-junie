import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { parentExecutable } from "./parent-process.ts";

export type DetailState = "known" | "unavailable" | "not-created" | "in-memory" | "not-applicable";
export interface DetailValue { state: DetailState; value?: string; reason?: string }
export interface LogInfo {
	configuration: "enabled" | "disabled" | "unknown" | "not-applicable";
	destination?: { kind: "file"; path: string } | { kind: "stderr" };
	existence: "exists" | "not-created" | "unavailable" | "not-applicable";
	writer: "host-configured" | "unknown";
	reason?: string;
}
export interface RunDetailsHost {
	surface: "cli" | "air";
	name: string;
	version: DetailValue;
	entrypoint: DetailValue;
	projectPath: string;
	agentDirectory: string;
	bridgeStateDirectory?: string;
	session: {
		id: string;
		transcriptFile: DetailValue;
		transcriptDirectory: DetailValue;
		transcriptRoot?: string;
		metadataFile?: string;
	};
	logs: { application: LogInfo; acpWire: LogInfo; promptUsage: LogInfo };
}
export interface ProcessSample {
	nowMs: number;
	uptimeMs: number;
	pid: number;
	ppid: number;
	cwd: string;
	execPath: string;
	nodeVersion: string;
	platform: NodeJS.Platform;
	arch: string;
}
export interface RunDetailsDeps {
	sampleProcess(): ProcessSample;
	parentExecutable(ppid: number, platform: NodeJS.Platform, timeoutMs: number): Promise<string | undefined>;
	fileStatus(path: string): "exists" | "missing" | "unavailable";
}
export interface RunDetailsSnapshot {
	groups: readonly {
		id: "process" | "runtime" | "locations" | "session" | "logs";
		fields: readonly { id: string; label: string; detail: DetailValue }[];
	}[];
}

const known = (value: string | number | undefined): DetailValue => value === undefined || value === "" ? { state: "unavailable" } : { state: "known", value: String(value) };
const reasons = new Set(["not supplied by host", "not exposed by this host", "CLI", "metadata unavailable", "discovery unavailable"]);
const reasonSuffix = (reason?: string) => reason && reasons.has(reason) ? ` (${reason})` : "";
function safely<T>(fn: () => T, fallback: T): T { try { return fn(); } catch { return fallback; } }
const manifestPath = fileURLToPath(new URL("../package.json", import.meta.url));
const packageLocation = dirname(manifestPath);
const packageVersion: string | undefined = safely(() => {
	const version: unknown = JSON.parse(readFileSync(manifestPath, "utf8")).version;
	return typeof version === "string" ? version : undefined;
}, undefined);

/** No contents are opened, including for transcripts and logs. A directory is not an existing file. */
function fileStatus(path: string): ReturnType<RunDetailsDeps["fileStatus"]> {
	try { return statSync(path).isFile() ? "exists" : "unavailable"; }
	catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unavailable"; }
}
function status(deps: Pick<RunDetailsDeps, "fileStatus">, path: string) {
	return safely(() => deps.fileStatus(path), "unavailable" as const);
}

export function sampleRunDetailsProcess(): ProcessSample {
	// Read these clocks together, once per report. This is an estimate, not OS-verified start precision.
	const nowMs = Date.now();
	const uptimeMs = process.uptime() * 1000;
	return { nowMs, uptimeMs, pid: process.pid, ppid: process.ppid, cwd: safely(() => process.cwd(), ""), execPath: process.execPath, nodeVersion: process.version, platform: process.platform, arch: process.arch };
}

export function resolvePromptUsageLog(input: {
	enabled: boolean; junieHome: string; nowMs: number; pid: number; writerKnown: boolean;
}, deps: Pick<RunDetailsDeps, "fileStatus"> = { fileStatus }): LogInfo {
	if (!input.enabled) return { configuration: "disabled", existence: "not-applicable", writer: "unknown" };
	const writer = input.writerKnown ? "host-configured" : "unknown";
	return safely(() => {
		const path = join(input.junieHome, "logs", `log-prompt-${new Date(input.nowMs).toISOString().slice(0, 10)}-pid-${input.pid}.log`);
		const existence = status(deps, path);
		return { configuration: "enabled", destination: { kind: "file", path }, existence: existence === "missing" ? "not-created" : existence, writer } as LogInfo;
	}, { configuration: "enabled", existence: "unavailable", writer });
}

function transcript(detail: DetailValue, deps: RunDetailsDeps): DetailValue {
	if (detail.state !== "known") return { ...detail };
	if (!detail.value) return { state: "unavailable" };
	const existence = status(deps, detail.value);
	return { ...detail, state: existence === "exists" ? "known" : existence === "missing" ? "not-created" : "unavailable" };
}
function logDetail(info: LogInfo | undefined, deps: RunDetailsDeps): DetailValue {
	if (!info) return { state: "unavailable", reason: "not supplied by host" };
	if (info.configuration === "disabled") return known("disabled");
	if (info.configuration === "not-applicable") return { state: "not-applicable", reason: info.reason };
	if (info.configuration === "unknown") return { state: "unavailable", reason: info.reason };
	const parts = ["configured"];
	if (info.destination?.kind === "file") {
		parts.push(info.destination.path);
		const existence = status(deps, info.destination.path);
		parts.push(existence === "exists" ? "exists" : existence === "missing" ? "not created yet" : "existence unavailable");
	} else if (info.destination?.kind === "stderr") parts.push("stderr");
	else parts.push("destination unavailable");
	parts.push(info.writer === "host-configured" ? "writer host-configured" : "writer status unavailable");
	return known(parts.join("; "));
}

export async function collectRunDetails(host: RunDetailsHost, overrides: Partial<RunDetailsDeps> = {}): Promise<RunDetailsSnapshot> {
	const deps: RunDetailsDeps = {
		sampleProcess: overrides.sampleProcess ?? sampleRunDetailsProcess,
		parentExecutable: overrides.parentExecutable ?? parentExecutable,
		fileStatus: overrides.fileStatus ?? fileStatus,
	};
	const p = deps.sampleProcess();
	let parent: string | undefined;
	try { parent = await deps.parentExecutable(p.ppid, p.platform, 2000); } catch { /* Optional metadata only. */ }
	const f = (id: string, label: string, detail: DetailValue) => ({ id, label, detail: { ...detail } });
	const k = (id: string, label: string, value: string | number | undefined) => f(id, label, known(value));
	return { groups: [
		{ id: "process", fields: [
			k("pid", "PID", p.pid), k("parentPid", "Parent PID", p.ppid), k("parentExecutable", "Parent executable", parent),
			k("startedAt", "Process started at (estimate)", safely(() => new Date(p.nowMs - p.uptimeMs).toISOString(), undefined)),
			k("uptimeMs", "Process uptime (ms)", Math.floor(p.uptimeMs)), k("platform", "Platform", p.platform), k("architecture", "Architecture", p.arch),
		] },
		{ id: "runtime", fields: [
			k("nodeVersion", "Node version", p.nodeVersion), k("nodeExecutable", "Node executable", p.execPath), k("piVersion", "Pi version", VERSION),
			k("diagnosticsVersion", "Diagnostics package version", packageVersion), k("diagnosticsLocation", "Diagnostics package location", packageLocation),
			f("hostVersion", `${host.name} version`, host.version), f("hostEntrypoint", `${host.name} entry script`, host.entrypoint),
		] },
		{ id: "locations", fields: [
			k("processCwd", "Process working directory", p.cwd), k("projectPath", "Project path", host.projectPath), k("agentDirectory", "Active Pi agent directory", host.agentDirectory),
			...(host.bridgeStateDirectory === undefined ? [] : [k("bridgeStateDirectory", "Bridge state directory", host.bridgeStateDirectory)]),
		] },
		{ id: "session", fields: [
			k("sessionId", "Session ID", host.session.id),
			...(host.session.metadataFile === undefined ? [] : [k("metadataFile", "Session metadata file", host.session.metadataFile)]),
			f("transcriptFile", "Transcript file", transcript(host.session.transcriptFile, deps)),
			f("transcriptDirectory", "Transcript directory", host.session.transcriptDirectory),
			...(host.session.transcriptRoot === undefined ? [] : [k("transcriptRoot", "Transcript root", host.session.transcriptRoot)]),
		] },
		{ id: "logs", fields: [
			f("application", "Application log", logDetail(host.logs?.application, deps)), f("acpWire", "ACP wire log", logDetail(host.logs?.acpWire, deps)), f("promptUsage", "Prompt usage log", logDetail(host.logs?.promptUsage, deps)),
		] },
	] };
}

/** Display controls visibly, including bidi/zero-width format characters, without changing printable paths. */
function escapeValue(value: string): string {
	return value.replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu, (char) => {
		if (char === "\r") return "\\r";
		if (char === "\n") return "\\n";
		const code = char.codePointAt(0)!;
		return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, "0")}`;
	});
}
function detailText(detail: DetailValue): string {
	if (detail.state === "known") return escapeValue(detail.value || "unavailable");
	const state = { unavailable: "unavailable", "not-created": "not created yet", "in-memory": "in-memory", "not-applicable": "not applicable" }[detail.state];
	return state + (detail.value ? ` (${escapeValue(detail.value)})` : "") + reasonSuffix(detail.reason);
}
function codeSpan(value: string): string {
	const runs = value.match(/`+/g) ?? [];
	const delimiter = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
	return `${delimiter} ${value} ${delimiter}`;
}

export function formatRunDetails(snapshot: RunDetailsSnapshot, options: { format: "text" | "markdown" }): string {
	const markdown = options.format === "markdown";
	const titles = { process: "Process", runtime: "Runtime", locations: "Locations", session: "Session", logs: "Logs" };
	const lines = [markdown ? "# Pi-junie run details" : "Pi-junie run details"];
	for (const group of snapshot.groups) {
		lines.push("", `${markdown ? "## " : ""}${titles[group.id]}`);
		for (const field of group.fields) {
			const value = detailText(field.detail);
			lines.push(`${markdown ? "- " : ""}${escapeValue(field.label)}: ${markdown ? codeSpan(value) : value}`);
		}
	}
	return lines.join("\n");
}
