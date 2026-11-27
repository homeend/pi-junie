// Startup facts supplied by the composition root, never discovered from a later environment read.
// This helper neither initializes a logger nor checks/opens/creates its configured destination.
import { resolve } from "node:path";
import type { LogInfo } from "pi-junie-run-details/diagnostics";

export interface RunDetailsStartup {
	readonly logs: { readonly application: LogInfo; readonly acpWire: LogInfo };
	readonly packageDirectory?: string;
}

export function describeRunDetailsStartup(input: {
	logFile?: string;
	wireEnabled: boolean;
	processCwd: string;
	runDetailsFlag?: string;
	packageDirectory: string;
}): RunDetailsStartup {
	const destination: LogInfo["destination"] = input.logFile
		? Object.freeze({ kind: "file", path: resolve(input.processCwd, input.logFile) })
		: Object.freeze({ kind: "stderr" });
	const application: LogInfo = Object.freeze({
		configuration: "enabled", destination,
		existence: input.logFile ? "unavailable" : "not-applicable", writer: "host-configured",
	});
	const acpWire: LogInfo = input.wireEnabled ? application : Object.freeze({
		configuration: "disabled", existence: "not-applicable", writer: "host-configured",
	});
	return Object.freeze({ logs: Object.freeze({ application, acpWire }), packageDirectory: input.runDetailsFlag === "0" ? undefined : input.packageDirectory });
}
