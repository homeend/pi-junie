import { Key, matchesKey, truncateToWidth, visibleWidth, type Component, type KeybindingsManager } from "@earendil-works/pi-tui";

interface ViewerRuntime { terminal: { rows: number }; requestRender(): void }

/** Hard-wrap the already control-escaped report: word wrapping would discard path whitespace. */
function wrapReport(report: string, width: number): string[] {
	const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
	const lines: string[] = [];
	for (const source of report.split("\n")) {
		let line = "";
		let columns = 0;
		for (const { segment } of segmenter.segment(source)) {
			// A wide grapheme cannot fit a one-column terminal. Show a lossless visible escape.
			const parts = visibleWidth(segment) > width
				? [...segment].flatMap((c) => [...`\\u{${c.codePointAt(0)!.toString(16)}}`])
				: [segment];
			for (const part of parts) {
				const size = visibleWidth(part);
				if (columns + size > width) { lines.push(line); line = ""; columns = 0; }
				line += part; columns += size;
			}
		}
		lines.push(line); // Retain blank lines, all-space components and trailing spaces too.
	}
	return lines;
}

/** A transient snapshot, not an editor, message, widget or clipboard implementation. */
export class RunDetailsViewer implements Component {
	readonly capturesViewportInput = true;
	private report: string;
	private tui: ViewerRuntime;
	private keybindings: Pick<KeybindingsManager, "matches">;
	private done: () => void;
	private offset = 0;
	private capacity = 1;
	private lines: string[] = [];
	private width: number | undefined;

	constructor(report: string, tui: ViewerRuntime, keybindings: Pick<KeybindingsManager, "matches">, done: () => void) {
		this.report = report; this.tui = tui; this.keybindings = keybindings; this.done = done;
	}

	render(width: number): string[] {
		const columns = Math.max(1, width);
		const height = Math.max(1, this.tui.terminal.rows - 2);
		const chrome = height >= 3;
		this.capacity = height - (chrome ? 2 : 0);
		if (this.width !== columns) {
			this.lines = wrapReport(this.report, columns);
			this.width = columns;
		}
		this.clamp();
		const body = this.lines.slice(this.offset, this.offset + this.capacity);
		if (!chrome) return body;
		return [
			truncateToWidth("Pi-junie run details", columns), ...body,
			truncateToWidth(`${this.offset + 1}-${Math.min(this.offset + this.capacity, this.lines.length)}/${this.lines.length} | Up/Down PgUp/PgDn Home/End | Esc closes`, columns),
		];
	}

	handleInput(data: string): void {
		if (this.keybindings.matches(data, "tui.select.cancel")) { this.done(); return; }
		if (this.keybindings.matches(data, "tui.select.up")) this.offset--;
		else if (this.keybindings.matches(data, "tui.select.down")) this.offset++;
		else if (this.keybindings.matches(data, "tui.select.pageUp")) this.offset -= this.capacity;
		else if (this.keybindings.matches(data, "tui.select.pageDown")) this.offset += this.capacity;
		else if (matchesKey(data, Key.home)) this.offset = 0;
		else if (matchesKey(data, Key.end)) this.offset = this.lines.length;
		else return; // Pi/terminal owns selection and copying; never intercept it here.
		this.clamp();
		this.invalidate();
		this.tui.requestRender();
	}

	private clamp(): void { this.offset = Math.max(0, Math.min(this.offset, Math.max(0, this.lines.length - this.capacity))); }
	invalidate(): void { this.width = undefined; }
}
