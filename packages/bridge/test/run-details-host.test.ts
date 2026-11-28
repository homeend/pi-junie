import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { describeRunDetailsStartup } from "../src/pi/run-details-host.ts";

const input = { processCwd: resolve("/synthetic/process"), packageDirectory: resolve("/synthetic/package") };

describe("captured run-details startup metadata (no main.ts side effects)", () => {
	it("describes the actual shared file sink, resolved against the startup cwd, without stat or writes", () => {
		const result = describeRunDetailsStartup({ ...input, logFile: "logs/air.log", wireEnabled: true });
		expect(result.packageDirectory).toBe(input.packageDirectory);
		expect(result.logs.application).toEqual({ configuration: "enabled", destination: { kind: "file", path: resolve(input.processCwd, "logs/air.log") }, existence: "unavailable", writer: "host-configured" });
		expect(result.logs.acpWire).toEqual(result.logs.application);
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.logs)).toBe(true);
		expect(Object.isFrozen(result.logs.application)).toBe(true);
		expect(Object.isFrozen(result.logs.application.destination)).toBe(true);
	});

	it.each([undefined, ""])("truthfully describes stderr for logFile=%s and disabled wire", (logFile) => {
		const result = describeRunDetailsStartup({ ...input, logFile, wireEnabled: false });
		expect(result.logs.application).toEqual({ configuration: "enabled", destination: { kind: "stderr" }, existence: "not-applicable", writer: "host-configured" });
		expect(result.logs.acpWire).toEqual({ configuration: "disabled", existence: "not-applicable", writer: "host-configured" });
	});

	it("uses only supplied startup values; only the exact opt-out removes the package", () => {
		vi.stubEnv("PI_AIR_LOG", "/unrelated/later.log");
		vi.stubEnv("PI_AIR_WIRE", "0");
		vi.stubEnv("PI_AIR_RUN_DETAILS", "0");
		try {
			const enabled = describeRunDetailsStartup({ ...input, wireEnabled: true, runDetailsFlag: "false" });
			expect(enabled.logs.acpWire).toEqual(enabled.logs.application);
			expect(enabled.packageDirectory).toBe(input.packageDirectory);
			expect(describeRunDetailsStartup({ ...input, wireEnabled: true, runDetailsFlag: "0" }).packageDirectory).toBeUndefined();
		} finally { vi.unstubAllEnvs(); }
	});
});
