import type { IDisposable, IMarker, Terminal } from "@xterm/xterm";

/**
 * Commands in the card terminal, from the shell's own OSC 133 marks (the card shell files print them:
 * daemon/internal/terminal/cardprompt). A marks where a prompt starts, C where a command's output starts
 * and D;<code> where it ended. A command counts only once its C arrived, so an empty Enter is not one.
 * From them the terminal shows the last command's exit code and time, jumps between commands, copies the
 * last output, and marks each failed command in the overview ruler. A shell that prints no marks (fish,
 * or one started without the card shell files) simply has none of this.
 */
export interface Command {
  prompt: IMarker;
  output?: IMarker;
  end?: IMarker;
  /** What it printed, read when it ended: a later reflow (a resize, a new font size) moves rows, not this. */
  text?: string;
  exit?: number | null;
  startedAt?: number;
  endedAt?: number;
}

/** The finished command the status bar shows. */
export interface Finished {
  exit: number | null;
  ms: number;
}

/** Commands kept; older ones (and their markers) are let go. */
export const MAX_COMMANDS = 500;

export class CommandMarks implements IDisposable {
  readonly commands: Command[] = [];
  /** What the last finished command printed, read when it ended. */
  private lastText: string | null = null;
  private readonly osc: IDisposable;

  constructor(
    private readonly xterm: Terminal,
    private readonly onFinished: (f: Finished) => void,
    private readonly now: () => number = Date.now,
    private readonly failColor = "#ff6b6b",
  ) {
    this.osc = xterm.parser.registerOscHandler(133, (data) => {
      this.mark(data);
      return true;
    });
  }

  /** Takes one mark's payload ("A", "C", "D;1"). Exported through the class for tests. */
  mark(data: string): void {
    const [kind, code] = data.split(";");
    if (kind === "A") {
      const prompt = this.xterm.registerMarker(0);
      if (!prompt) return;
      this.commands.push({ prompt });
      while (this.commands.length > MAX_COMMANDS) this.forget(this.commands.shift()!);
      return;
    }
    let current = this.commands.at(-1);
    // An output mark with no open prompt: the prompt's own mark came before this view attached (a
    // reopened screen is a snapshot, which carries no marks). The command starts on the row above.
    if (kind === "C" && (!current || current.output)) {
      const prompt = this.xterm.registerMarker(-1) ?? this.xterm.registerMarker(0);
      if (!prompt) return;
      current = { prompt };
      this.commands.push(current);
    }
    if (!current) return;
    if (kind === "C" && !current.output) {
      current.output = this.xterm.registerMarker(0);
      current.startedAt = this.now();
      return;
    }
    if (kind === "D" && current.output && !current.end) {
      current.end = this.xterm.registerMarker(0);
      current.text = this.read(current.output.line, this.xterm.buffer.active.cursorX);
      this.lastText = current.text;
      const n = code !== undefined && /^-?\d+$/.test(code) ? Number(code) : null;
      current.exit = n;
      current.endedAt = this.now();
      if (n !== null && n !== 0 && current.prompt.line >= 0) {
        this.xterm.registerDecoration({ marker: current.prompt, overviewRulerOptions: { color: this.failColor, position: "left" } });
      }
      this.onFinished({ exit: n, ms: current.endedAt - (current.startedAt ?? current.endedAt) });
    }
  }

  /** Prompts still in the buffer, oldest first. */
  private prompts(): number[] {
    return this.commands.map((c) => c.prompt.line).filter((l) => l >= 0);
  }

  /** Scrolls to the prompt above the top of the view. Returns false when there is none. */
  previous(): boolean {
    const top = this.xterm.buffer.active.viewportY;
    const line = this.prompts().filter((l) => l < top).at(-1);
    if (line === undefined) return false;
    this.xterm.scrollToLine(line);
    return true;
  }

  /** Scrolls to the prompt below the top of the view, else to the bottom. */
  next(): boolean {
    const b = this.xterm.buffer.active;
    const top = b.viewportY;
    const line = this.prompts().find((l) => l > top);
    // A prompt already on the last screen cannot be scrolled to the top: that is the bottom.
    if (line === undefined || line > b.baseY) {
      this.xterm.scrollToBottom();
      return false;
    }
    this.xterm.scrollToLine(line);
    return true;
  }

  /** What the last finished command printed, wrapped rows joined, or null when there is none. */
  lastOutput(): string | null {
    return this.lastText;
  }

  /**
   * Starts over after the screen was reset (a reconnection draws a fresh snapshot, with no marks): the
   * old markers point at nothing now. The last command's output, already read, is kept.
   */
  reset(): void {
    for (const c of this.commands) this.forget(c);
    this.commands.length = 0;
  }

  /**
   * The output from its first row to the cursor, wrapped rows joined. The cursor's row counts up to the
   * cursor's column, so output with no final newline (`printf foo`) is kept and nothing after it is.
   */
  private read(from: number, endCol: number): string {
    const b = this.xterm.buffer.active;
    const endRow = b.baseY + b.cursorY;
    let text = "";
    // Output longer than the scrollback lost its start: what is still kept, from the oldest row.
    for (let y = Math.max(from, 0); y <= endRow; y++) {
      const line = b.getLine(y);
      if (!line) break;
      if (y === endRow) {
        if (endCol > 0) text += line.translateToString(true, 0, endCol);
        break;
      }
      const next = b.getLine(y + 1);
      const wraps = !!next?.isWrapped && (y + 1 < endRow || endCol > 0);
      text += line.translateToString(!wraps) + (wraps ? "" : "\n");
    }
    return text.replace(/\n+$/, "");
  }

  private forget(c: Command): void {
    c.prompt.dispose();
    c.output?.dispose();
    c.end?.dispose();
  }

  dispose(): void {
    this.osc.dispose();
    for (const c of this.commands) this.forget(c);
    this.commands.length = 0;
  }
}

/** The status bar's words for a finished command: "✓ 3.4s", or "exit 1 · 41s". */
export function finishedWords(f: Finished): { text: string; failed: boolean } {
  const s = f.ms / 1000;
  const time = s < 10 ? `${s.toFixed(1)}s` : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`;
  if (f.exit === 0) return { text: `✓ ${time}`, failed: false };
  return { text: f.exit === null ? `ended · ${time}` : `exit ${f.exit} · ${time}`, failed: true };
}
