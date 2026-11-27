import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type KeybindingsManager } from "@earendil-works/pi-tui";

interface ViewerRuntime { terminal: { rows: number }; requestRender(): void }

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
			// A two-column grapheme cannot fit a one-column terminal. Use a lossless visible escape,
			// not truncation; ordinary widths retain the complete original printable characters.
			const text = columns === 1 ? [...new Intl.Segmenter().segment(this.report)].map(({ segment }) =>
				visibleWidth(segment) > columns ? [...segment].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join("") : segment,
			).join("") : this.report;
			this.lines = wrapTextWithAnsi(text, columns);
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
