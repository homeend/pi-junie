#!/usr/bin/env node
// What is a Pi session of the development agent doing right now, and where did its time go?
// Called by `scripts/dev.sh agent why [session id or file]`. Reads the session file only; changes nothing.
//
//   node session-why.mjs <Pi agent folder> [session id, part of it, or a path]
//
// Without a session it takes the session file that changed last.
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";

const [agentDir, wanted] = process.argv.slice(2);
if (!agentDir) {
	console.error("usage: session-why.mjs <Pi agent folder> [session id or file]");
	process.exit(2);
}

const LONG_WAIT_MS = 120_000;

function sessionFiles() {
	const root = join(agentDir, "sessions");
	const out = [];
	let folders = [];
	try { folders = readdirSync(root); } catch { return out; }
	for (const folder of folders) {
		let names = [];
		try { names = readdirSync(join(root, folder)); } catch { continue; }
		for (const name of names) {
			if (!name.endsWith(".jsonl")) continue;
			const path = join(root, folder, name);
			out.push({ path, mtime: statSync(path).mtimeMs });
		}
	}
	return out.sort((a, b) => b.mtime - a.mtime);
}

function pickFile() {
	if (wanted) {
		try { if (statSync(wanted).isFile()) return wanted; } catch { /* not a path: an id */ }
		const hit = sessionFiles().find((f) => f.path.includes(wanted));
		if (!hit) { console.error(`no session file matches "${wanted}" in ${agentDir}/sessions`); process.exit(1); }
		return hit.path;
	}
	const newest = sessionFiles()[0];
	if (!newest) { console.error(`no session files in ${agentDir}/sessions`); process.exit(1); }
	return newest.path;
}

function span(ms) {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
	return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
const clock = (t) => new Date(t).toLocaleString("sv-SE").slice(5, 19); // MM-DD HH:MM:SS, local time
const oneLine = (text, max) => {
	const flat = String(text ?? "").replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
	.filter((part) => part.type === "text").map((part) => part.text).join(" ");
const callsOf = (message) => (Array.isArray(message.content) ? message.content : [])
	.filter((part) => part.type === "toolCall");

// What the session waits for after a given message. `open` holds the tool calls that have no result yet.
function waitAfter(message, open) {
	if (message.role === "assistant") {
		if (message.stopReason === "toolUse" || open.size > 0) {
			const names = [...new Set([...open.values()])];
			const subagent = names.some((name) => /subagent|^Agent$/i.test(name));
			return { kind: subagent ? "sub-agents" : "tools", detail: names.join(", ") };
		}
		if (message.stopReason === "error" || message.stopReason === "aborted") {
			return { kind: "you", detail: `the turn ended with ${message.stopReason}: ${oneLine(message.errorMessage, 160)}` };
		}
		return { kind: "you", detail: "the agent ended its turn" };
	}
	if (message.role === "toolResult" && open.size > 0) {
		const names = [...new Set([...open.values()])];
		return { kind: names.some((name) => /subagent|^Agent$/i.test(name)) ? "sub-agents" : "tools", detail: names.join(", ") };
	}
	return { kind: "the model", detail: message.role === "user" ? "it has your message" : "it has the tool results" };
}

const file = pickFile();
const entries = [];
for (const line of readFileSync(file, "utf8").split("\n")) {
	if (!line.trim()) continue;
	try { entries.push(JSON.parse(line)); } catch { /* a line still being written */ }
}

let header, model, todos, lastUser, lastAssistantText, lastMessageAt;
const todoSince = new Map(); // to-do id -> when it first appeared
const OLD_TODO_MS = 24 * 3600_000;
const open = new Map(); // tool call id -> tool name
let wait; // what the session waits for after the last message
let waitSince;
const totals = { you: 0, "the model": 0, tools: 0, "sub-agents": 0 };
const longWaits = [];
const errors = [];
const stopReasons = {};
let previousAt;

for (const entry of entries) {
	const at = Date.parse(entry.timestamp);
	if (entry.type === "session") header = entry;
	if (entry.type === "model_change") model = `${entry.provider}/${entry.modelId}`;
	if (entry.customType === "rpiv-todo-state" && Array.isArray(entry.data?.tasks)) {
		todos = entry.data.tasks;
		for (const task of todos) if (!todoSince.has(task.id) && Number.isFinite(at)) todoSince.set(task.id, at);
	}
	if (Number.isFinite(at) && previousAt !== undefined && wait) {
		const gap = at - previousAt;
		totals[wait.kind] += gap;
		if (gap >= LONG_WAIT_MS && wait.kind !== "you") longWaits.push({ at: previousAt, gap, ...wait });
	}
	if (Number.isFinite(at)) previousAt = at;
	if (entry.type !== "message" || !entry.message) continue;

	const message = entry.message;
	if (message.role === "assistant") {
		if (message.provider && message.model) model = `${message.provider}/${message.model}`;
		stopReasons[message.stopReason ?? "?"] = (stopReasons[message.stopReason ?? "?"] ?? 0) + 1;
		for (const call of callsOf(message)) open.set(call.id, call.name);
		const text = textOf(message);
		if (text.trim()) lastAssistantText = text;
		if (message.stopReason === "error" || message.errorMessage) errors.push({ at, text: message.errorMessage ?? "error" });
	} else if (message.role === "toolResult") {
		open.delete(message.toolCallId);
		if (message.isError) errors.push({ at, text: `${message.toolName}: ${textOf(message)}` });
	} else if (message.role === "user") {
		lastUser = { at, text: textOf(message) };
	}
	if (message.role === "system") continue;
	wait = waitAfter(message, open);
	waitSince = at;
	lastMessageAt = at;
}

// The development agent's Pi processes (Linux only): those started with this agent folder.
function startedAt(pid) { // boot time plus the start tick of the process (100 ticks a second on Linux)
	const boot = Number(/^btime (\d+)/m.exec(readFileSync("/proc/stat", "utf8"))[1]);
	const ticks = Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]);
	return (boot + ticks / 100) * 1000;
}

function piProcesses() {
	const found = [];
	let pids = [];
	try { pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name)); } catch { return undefined; }
	for (const pid of pids) {
		try {
			if (readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "pi") continue;
			const env = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
			if (!env.includes(`PI_CODING_AGENT_DIR=${agentDir}`)) continue;
			const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean)
				.map((child) => { try { return `${child} ${readFileSync(`/proc/${child}/comm`, "utf8").trim()}`; } catch { return child; } });
			found.push({ pid, cwd: readlinkSync(`/proc/${pid}/cwd`), started: startedAt(pid), children });
		} catch { /* gone, or not ours to read */ }
	}
	return found;
}

const now = Date.now();
const out = [];
const row = (label, text) => out.push(`${label.padEnd(10)}${text}`);
const more = (text) => out.push(`${" ".repeat(10)}${text}`);

row("Session", `${header?.id ?? "?"}  (${entries.length} entries)`);
more(file);
row("Model", model ?? "?");
if (header?.cwd) row("Folder", header.cwd);

if (!wait) {
	row("State", "no message yet");
} else {
	const idle = span(now - waitSince);
	if (wait.kind === "you") {
		row("State", `WAITING FOR YOU for ${idle}. Nothing is running: ${wait.detail} at ${clock(waitSince)}.`);
		if (lastAssistantText) more(`Its last words: "${oneLine(lastAssistantText.split("\n").filter((l) => l.trim()).at(-1), 200)}"`);
	} else if (wait.kind === "the model") {
		row("State", `WAITING FOR THE MODEL for ${idle} (${wait.detail}, since ${clock(waitSince)}).`);
	} else {
		row("State", `RUNNING ${wait.kind === "sub-agents" ? "SUB-AGENTS" : "TOOLS"} for ${idle}: ${wait.detail} (since ${clock(waitSince)}).`);
	}
}
if (lastUser) row("You said", `${clock(lastUser.at)}  "${oneLine(lastUser.text, 120)}"`);

const processes = piProcesses();
if (processes === undefined) {
	row("Process", "not checked (no /proc on this system)");
} else if (processes.length === 0) {
	row("Process", "no Pi process of the development agent is running");
	if (wait && wait.kind !== "you") more("=> The session file says a turn is open, but nothing can finish it: the process is gone.");
} else {
	for (const p of processes) {
		row("Process", `pid ${p.pid}, started ${clock(p.started)}, in ${p.cwd}`);
		more(p.children.length ? `child processes: ${p.children.join(", ")}` : "no child processes");
	}
	if (processes.length > 1) more("(several Pi processes; the session file does not say which one is this session's)");
}

if (todos) {
	const live = todos.filter((t) => t.status !== "completed" && t.status !== "deleted");
	row("Todos", `${todos.length - live.length} completed, ${live.length} open`);
	for (const t of live) {
		const blocked = Array.isArray(t.blockedBy) && t.blockedBy.length ? `  (blocked by ${t.blockedBy.map((id) => `#${id}`).join(", ")})` : "";
		const age = todoSince.has(t.id) ? `  (open for ${span(now - todoSince.get(t.id))})` : "";
		more(`[${t.status}] #${t.id} ${oneLine(t.subject, 90)}${blocked}${age}`);
	}
	const old = live.filter((t) => todoSince.has(t.id) && now - todoSince.get(t.id) > OLD_TODO_MS);
	if (old.length) more(`=> ${old.map((t) => `#${t.id}`).join(", ")} has been open for more than a day: settled, dropped, or really still to do?`);
	const shownActive = live.filter((t) => t.status === "in_progress");
	if (wait?.kind === "you" && shownActive.length) {
		more(`=> ${shownActive.map((t) => `#${t.id}`).join(", ")} is shown as in progress, but no turn is running. The list is stale, not the agent.`);
	}
}

const total = Object.values(totals).reduce((a, b) => a + b, 0);
if (total > 0) {
	row("Time", Object.entries(totals).filter(([, ms]) => ms > 0).sort((a, b) => b[1] - a[1])
		.map(([kind, ms]) => `${kind} ${span(ms)}`).join(", "));
	more("(where the session's time went: who it was waiting for between entries)");
}
if (longWaits.length) {
	row("Waits", `${longWaits.length} over ${span(LONG_WAIT_MS)} with nothing written to the session, the latest:`);
	for (const w of longWaits.slice(-8)) more(`${clock(w.at)}  ${span(w.gap).padStart(8)}  ${w.kind}: ${oneLine(w.detail, 80)}`);
}
row("Stops", Object.entries(stopReasons).map(([reason, n]) => `${reason} ${n}`).join(", ") || "none");
if (errors.length) {
	row("Errors", `${errors.length}, the latest:`);
	for (const e of errors.slice(-5)) more(`${clock(e.at)}  ${oneLine(e.text, 150)}`);
} else {
	row("Errors", "none");
}
if (lastMessageAt) row("Last", `message at ${clock(lastMessageAt)}, ${span(now - lastMessageAt)} ago`);

console.log(out.join("\n"));
