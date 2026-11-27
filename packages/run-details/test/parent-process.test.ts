import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parentExecutable } from "../src/parent-process.ts";

const mocks = vi.hoisted(() => ({ readlink: vi.fn(), execFile: vi.fn(), kill: vi.fn() }));
vi.mock("node:fs/promises", () => ({ readlink: mocks.readlink }));
vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));
function output(stdout: string, error: Error | null = null) {
	mocks.execFile.mockImplementation((_file, _args, _options, callback) => {
		queueMicrotask(() => callback(error, stdout, "never display stderr"));
		return { kill: mocks.kill };
	});
}
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe("bounded parent executable probes", () => {
	it("reads only Linux/WSL's exe symlink", async () => {
		mocks.readlink.mockResolvedValue("/usr/bin/parent with spaces");
		expect(await parentExecutable(42, "linux", 2000)).toBe("/usr/bin/parent with spaces");
		expect(mocks.readlink).toHaveBeenCalledExactlyOnceWith("/proc/42/exe");
		expect(mocks.execFile).not.toHaveBeenCalled();
	});

	it("uses a shell-free macOS comm query, never command or args", async () => {
		output(" /Applications/Parent App/parent\n");
		expect(await parentExecutable(42, "darwin", 2000)).toBe("/Applications/Parent App/parent");
		const [file, args, options] = mocks.execFile.mock.calls[0];
		expect(file).toBe("/bin/ps");
		expect(args).toEqual(["-ww", "-p", "42", "-o", "comm="]);
		expect(options).toMatchObject({ shell: false, maxBuffer: 4096, encoding: "utf8", windowsHide: true });
	});

	it("asks Windows CIM only for ExecutablePath and suppresses shell/profile/window behavior", async () => {
		output("C:\\Program Files\\Parent\\parent.exe\r\n");
		expect(await parentExecutable(42, "win32", 2000)).toBe("C:\\Program Files\\Parent\\parent.exe");
		const [file, args, options] = mocks.execFile.mock.calls[0];
		expect(file).toBe("powershell.exe");
		expect(args.slice(0, 4)).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]);
		expect(args[4]).toContain("ExecutablePath"); expect(args[4]).toContain("ProcessId = 42");
		expect(args.join(" ")).not.toMatch(/CommandLine|args|Invoke-Expression/);
		expect(options).toMatchObject({ windowsHide: true, shell: false, maxBuffer: 4096 });
	});

	it("preserves trailing printable path spaces and accepts an absolute Windows UNC path", async () => {
		output("/Applications/Parent App/parent \n");
		expect(await parentExecutable(42, "darwin", 2000)).toBe("/Applications/Parent App/parent ");
		output("\\\\server\\share\\parent.exe\r\n");
		expect(await parentExecutable(42, "win32", 2000)).toBe("\\\\server\\share\\parent.exe");
	});

	it.each(["darwin", "win32"] as const)("missing utility, nonzero exit, denied or reparent race on %s is unavailable", async (platform) => {
		output("", new Error("ENOENT / permission denied / process not found"));
		expect(await parentExecutable(42, platform, 2000)).toBeUndefined();
		mocks.execFile.mockImplementation(() => { throw Error("synchronous spawn failure"); });
		expect(await parentExecutable(42, platform, 2000)).toBeUndefined();
	});

	it.each(["linux", "darwin", "win32"] as const)("rejects absent, basename, multiline, control, oversized or deleted results on %s", async (platform) => {
		for (const value of ["", "parent", "/one\n/two", "/one\0two", "/one\u202etwo", "/" + "x".repeat(5000), "/usr/bin/deleted (deleted)"]) {
			mocks.readlink.mockResolvedValue(value); output(value);
			expect(await parentExecutable(42, platform, 2000)).toBeUndefined();
		}
	});

	it("Linux readlink denial/exit is unavailable", async () => {
		mocks.readlink.mockRejectedValue(new Error("secret operating system error"));
		expect(await parentExecutable(42, "linux", 2000)).toBeUndefined();
	});

	it.each(["linux", "darwin", "win32"] as const)("enforces one total budget on %s, killing any spawned probe", async (platform) => {
		vi.useFakeTimers();
		mocks.readlink.mockImplementation(() => new Promise(() => {}));
		mocks.execFile.mockReturnValue({ kill: mocks.kill });
		const result = parentExecutable(42, platform, 50_000);
		await vi.advanceTimersByTimeAsync(2000);
		expect(await result).toBeUndefined();
		if (platform !== "linux") expect(mocks.kill).toHaveBeenCalledWith("SIGKILL");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("obeys a smaller caller budget and clears timers after success", async () => {
		vi.useFakeTimers(); mocks.execFile.mockReturnValue({ kill: mocks.kill });
		const result = parentExecutable(42, "darwin", 12);
		await vi.advanceTimersByTimeAsync(12);
		expect(await result).toBeUndefined();
		output("/bin/parent\n");
		expect(await parentExecutable(42, "darwin", 2000)).toBe("/bin/parent");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("does not run probes for unsupported platforms or unsafe PIDs", async () => {
		for (const pid of [0, -1, 1.5, NaN, Infinity]) expect(await parentExecutable(pid, "linux", 2000)).toBeUndefined();
		expect(await parentExecutable(42, "freebsd", 2000)).toBeUndefined();
		expect(mocks.readlink).not.toHaveBeenCalled(); expect(mocks.execFile).not.toHaveBeenCalled();
	});
});
