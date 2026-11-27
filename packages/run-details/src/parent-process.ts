import { execFile, type ChildProcess } from "node:child_process";
import { readlink } from "node:fs/promises";
import { posix, win32 } from "node:path";

/** A probe is metadata-only: never query argv/CommandLine, invoke a shell, or retry past the total budget. */
export function parentExecutable(ppid: number, platform: NodeJS.Platform, timeoutMs = 2000): Promise<string | undefined> {
	if (!Number.isSafeInteger(ppid) || ppid <= 0 || !["linux", "darwin", "win32"].includes(platform)) return Promise.resolve(undefined);
	const budget = Math.min(2000, Math.max(0, timeoutMs));
	if (!Number.isFinite(budget) || budget === 0) return Promise.resolve(undefined);
	return new Promise((resolve) => {
		let child: ChildProcess | undefined;
		let settled = false;
		const finish = (value?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(value);
		};
		const timer = setTimeout(() => {
			// SIGKILL also handles an unresponsive utility. Never leave a detached probe running.
			try { child?.kill("SIGKILL"); } catch { /* The process may already have exited. */ }
			finish();
		}, budget);
		const accept = (output: string) => {
			// Remove the utility's line terminator/padding, not printable trailing filename spaces.
			const value = platform === "linux" ? output : output.replace(/^\uFEFF/, "").replace(/^ +/, "").replace(/\r?\n$/, "");
			const absolute = platform === "win32"
				? win32.isAbsolute(value) && /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(value)
				: posix.isAbsolute(value);
			finish(value.length <= 4096 && absolute && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && !value.endsWith(" (deleted)") ? value : undefined);
		};
		try {
			if (platform === "linux") {
				void readlink(`/proc/${ppid}/exe`).then(accept, () => finish());
				return;
			}
			const args = platform === "darwin"
				? ["-ww", "-p", String(ppid), "-o", "comm="]
				: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${ppid}' -Property ExecutablePath).ExecutablePath`];
			child = execFile(platform === "darwin" ? "/bin/ps" : "powershell.exe", args,
				{ encoding: "utf8", shell: false, windowsHide: true, maxBuffer: 4096 },
				(error, stdout) => { if (error) finish(); else accept(stdout); });
		} catch { finish(); }
	});
}
