import { statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getAgentDir, VERSION, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { collectRunDetails, formatRunDetails, resolvePromptUsageLog, sampleRunDetailsProcess, type DetailValue, type LogInfo } from "./diagnostics.ts";
import { RunDetailsViewer } from "./viewer.ts";

function read<T>(getter: () => T, fallback: T): T { try { return getter(); } catch { return fallback; } }
const detail = (getter: () => string): DetailValue => read(() => ({ state: "known", value: getter() }) as DetailValue, { state: "unavailable" });

export default function runDetails(pi: ExtensionAPI): void {
	pi.registerCommand("run-details", {
		description: "Inspect process, installation, session and existing log locations (interactive Pi only)",
		handler: async (args, ctx) => {
			// hasUI alone includes RPC: never collect or emit a report on noninteractive surfaces.
			if (ctx.mode !== "tui" || !ctx.hasUI) return;
			if (args.length > 0) { ctx.ui.notify("Usage: /run-details", "info"); return; }
			const sample = sampleRunDetailsProcess();
			const transcriptFile = read<DetailValue>(() => {
				const file = ctx.sessionManager.getSessionFile();
				return file === undefined ? { state: "in-memory" } : { state: "known", value: file };
			}, { state: "unavailable" });
			const entrypoint = detail(() => {
				const script = process.argv[1]; // Only this verified entry-script path, never other arguments.
				if (!script) throw Error();
				const path = resolve(sample.cwd, script);
				if (!statSync(path).isFile()) throw Error();
				return path;
			});
			const promptUsage: LogInfo = read(() => resolvePromptUsageLog({
				enabled: process.env.JUNIE_LOG_PROMPT_USAGE?.trim().toLowerCase() === "true",
				junieHome: resolve(sample.cwd, process.env.JUNIE_HOME?.trim() || join(homedir(), ".junie")),
				nowMs: sample.nowMs, pid: sample.pid, writerKnown: false,
			}), { configuration: "unknown", existence: "unavailable", writer: "unknown", reason: "metadata unavailable" });
			const snapshot = await collectRunDetails({
				surface: "cli", name: "Pi CLI", version: { state: "known", value: VERSION }, entrypoint,
				projectPath: ctx.cwd, agentDirectory: read(() => resolve(sample.cwd, getAgentDir()), ""),
				session: {
					id: read(() => ctx.sessionManager.getSessionId(), ""), transcriptFile,
					// This is the containing path, not a directory-existence claim (the file may be unwritten).
					// getSessionDir() may be the destination for new sessions, not a resumed file's parent.
					transcriptDirectory: transcriptFile.state === "in-memory" ? { state: "in-memory" }
						: transcriptFile.value ? { state: "known", value: dirname(transcriptFile.value) } : detail(() => ctx.sessionManager.getSessionDir()),
				},
				logs: {
					application: { configuration: "unknown", existence: "unavailable", writer: "unknown", reason: "not exposed by this host" },
					acpWire: { configuration: "not-applicable", existence: "not-applicable", writer: "unknown", reason: "CLI" }, promptUsage,
				},
			}, { sampleProcess: () => sample });
			const report = formatRunDetails(snapshot, { format: "text" });
			await ctx.ui.custom<void>((tui, _theme, keys, done) => new RunDetailsViewer(report, tui, keys, () => done()), {
				overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 0 },
			});
		},
	});
}
