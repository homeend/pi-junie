import { KeybindingsManager, TUI_KEYBINDINGS, TuiAltScreen, getKeybindings, setKeybindings, visibleWidth, type Terminal } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetailsViewer } from "../src/viewer.ts";

const report = Array.from({ length: 60 }, (_, i) => `field-${String(i).padStart(2, "0")}: /long path/ユニコード/${"a".repeat(55)}`).join("\n");
function fixture(rows = 14) {
	const tui = { terminal: { rows }, requestRender: vi.fn() };
	const done = vi.fn();
	const keys = new KeybindingsManager(TUI_KEYBINDINGS);
	const viewer = new RunDetailsViewer(report, tui, keys, done);
	return { viewer, tui, done, body: (width = 45) => viewer.render(width).slice(1, -1) };
}
afterEach(() => { vi.useRealTimers(); });

describe("bounded read-only viewer", () => {
	it("renders <= rows-2 with wrapped complete values, viewport capture and only single-line chrome", () => {
		const { viewer } = fixture();
		const lines = viewer.render(45);
		expect(viewer.capturesViewportInput).toBe(true);
		expect(lines).toHaveLength(12);
		expect(lines[0]).toContain("Pi-junie run details");
		expect(lines.every((l) => visibleWidth(l) <= 45)).toBe(true);
		const pages: string[] = [];
		for (let i = 0; i < 100; i++) {
			pages.push(...viewer.render(45).slice(1, -1));
			viewer.handleInput("\x1b[6~");
		}
		expect(pages.join("\n")).toContain("field-59:");
		expect(pages.join("\n")).not.toContain("…");
	});

	it.each([
		"/first second/end", "/first  second/end", "/first/            /end", "/first/end   ",
		"/first/\u00a0\u00a0second/end", "/first e\u0301 界/end  ",
	])("preserves every printable character in %j across scrolling and resizing", (path) => {
		const text = `Heading\nProject path: ${path}\n\nTranscript file: ${path}\n   `;
		const s = fixture();
		const viewer = new RunDetailsViewer(text, s.tui, new KeybindingsManager(TUI_KEYBINDINGS), s.done);
		for (const [width, rows] of [[20, 5], [9, 6], [40, 9], [20, 5]]) {
			s.tui.terminal.rows = rows;
			viewer.render(width); // Resize while at the previous view's end, then read the whole snapshot.
			viewer.handleInput("\x1b[H");
			// Count rows using a separate tall viewport, not the chrome (which can itself be truncated).
			const fullView = new RunDetailsViewer(text, { ...s.tui, terminal: { rows: 1000 } }, new KeybindingsManager(TUI_KEYBINDINGS), s.done);
			const total = fullView.render(width).length - 2;
			const lastOffset = Math.max(0, total - (rows - 4));
			const complete: string[] = [];
			for (let offset = 0; offset <= lastOffset; offset++) {
				const lines = viewer.render(width);
				expect(lines.length).toBeLessThanOrEqual(rows - 2);
				expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
				const body = lines.slice(1, -1);
				if (offset === lastOffset) complete.push(...body);
				else { complete.push(body[0]); viewer.handleInput("\x1b[B"); }
			}
			expect(complete.join("")).toBe(text.replaceAll("\n", ""));
		}
	});

	it("Up/Down, pages and Home/End move wrapped lines/pages and clamp both ends", () => {
		const s = fixture(); const initial = s.body();
		s.viewer.handleInput("\x1b[B");
		expect(s.body()[0]).toBe(initial[1]);
		s.viewer.handleInput("\x1b[A"); expect(s.body()).toEqual(initial);
		s.viewer.handleInput("\x1b[A"); expect(s.body()).toEqual(initial);
		s.viewer.handleInput("\x1b[6~"); expect(s.body()[0]).not.toBe(initial[0]);
		s.viewer.handleInput("\x1b[5~"); expect(s.body()).toEqual(initial);
		s.viewer.handleInput("\x1b[F"); const end = s.body(); expect(end.join("\n")).toContain("field-59");
		s.viewer.handleInput("\x1b[B"); expect(s.body()).toEqual(end);
		s.viewer.handleInput("\x1b[H"); expect(s.body()).toEqual(initial);
		expect(s.tui.requestRender).toHaveBeenCalled();
	});

	it("uses injected configurable keys, ignores unrelated keys/copy and completes only on cancel", () => {
		const s = fixture();
		const custom = new KeybindingsManager(TUI_KEYBINDINGS, { "tui.select.down": "j", "tui.select.cancel": "q" });
		const v = new RunDetailsViewer(report, s.tui, custom, s.done);
		const initial = v.render(45);
		v.handleInput("j"); expect(v.render(45)).not.toEqual(initial);
		const after = v.render(45);
		for (const key of ["\x03", "x", "\r"]) v.handleInput(key);
		expect(v.render(45)).toEqual(after); expect(s.done).not.toHaveBeenCalled();
		v.handleInput("q"); expect(s.done).toHaveBeenCalledOnce();
	});

	it("clamps after width/height changes and keeps all fields reachable after shrinking/growing", () => {
		const s = fixture(); s.viewer.render(45); s.viewer.handleInput("\x1b[F");
		s.tui.terminal.rows = 7;
		expect(s.viewer.render(9)).toHaveLength(5);
		s.viewer.handleInput("\x1b[F"); expect(s.viewer.render(9).slice(1, -1).join("")).toContain("aaa");
		s.tui.terminal.rows = 200;
		const grown = s.viewer.render(240);
		expect(grown.length).toBeLessThanOrEqual(198);
		expect(grown.join("\n")).toContain("field-00"); expect(grown.join("\n")).toContain("field-59");
	});

	it.each([1, 2, 3, 4])("tiny terminal with %s rows omits chrome but shows a body line and closes", (rows) => {
		const s = fixture(rows);
		const lines = s.viewer.render(20);
		expect(lines.length).toBeGreaterThan(0); expect(lines.length).toBeLessThanOrEqual(Math.max(1, rows - 2));
		expect(lines.join("\n")).toContain("field-00");
		s.viewer.handleInput("\x1b"); expect(s.done).toHaveBeenCalledOnce();
	});

	it("even a single-column viewport never emits over-wide lines or discards wide characters", () => {
		const s = fixture(80);
		const v = new RunDetailsViewer("X界Y", s.tui, new KeybindingsManager(TUI_KEYBINDINGS), s.done);
		const lines = v.render(1).slice(1, -1);
		expect(lines.every((l) => visibleWidth(l) <= 1)).toBe(true);
		expect(lines.join("")).toBe("X\\u{754c}Y");
	});

	it("routes fullscreen viewport PageDown to the actual focused viewer instead of the transcript, restoring focus on close", () => {
		vi.useFakeTimers();
		let input!: (data: string) => void;
		const terminal = {
			rows: 14, columns: 45, kittyProtocolActive: false,
			start: (onInput: (data: string) => void) => { input = onInput; }, stop: vi.fn(), write: vi.fn(), drainInput: vi.fn(async () => {}),
			hideCursor: vi.fn(), showCursor: vi.fn(), moveBy: vi.fn(), clearLine: vi.fn(), clearFromCursor: vi.fn(), clearScreen: vi.fn(), setTitle: vi.fn(), setProgress: vi.fn(), setProgramStatus: vi.fn(),
		} satisfies Terminal;
		const oldKeys = getKeybindings(); setKeybindings(new KeybindingsManager(TUI_KEYBINDINGS));
		const tui = new TuiAltScreen(terminal, false);
		try {
			const editor = { render: () => ["editor"], invalidate() {}, handleInput: vi.fn() };
			tui.addChild(editor); tui.setFocus(editor);
			const scroll = vi.spyOn(tui, "scrollBy");
			let handle: ReturnType<typeof tui.showOverlay>;
			const v = new RunDetailsViewer(report, tui, new KeybindingsManager(TUI_KEYBINDINGS), () => handle.hide());
			tui.start();
			handle = tui.showOverlay(v, { width: "100%", maxHeight: "100%", margin: 0 });
			const before = v.render(45);
			input("\x1b[6~");
			expect(v.render(45)).not.toEqual(before);
			expect(scroll).not.toHaveBeenCalled();
			expect(editor.handleInput).not.toHaveBeenCalled();
			input("\x1b"); input("z"); expect(editor.handleInput).toHaveBeenCalledWith("z");
		} finally { tui.stop(); setKeybindings(oldKeys); }
	});
});
