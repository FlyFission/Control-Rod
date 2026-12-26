import type { IBufferLine, ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { logParts } from "../lib/logLinks.js";

/**
 * The card terminal's own keys, drawing and links: everything here acts on the view, never on the shell.
 *
 * Keys follow the usual terminal habits on a Mac, on Linux and on Windows alike:
 * - Cmd+F search, Cmd+K clear the screen and scrollback, Cmd+= / Cmd+- / Cmd+0 text size;
 * - Cmd+Up / Cmd+Down jump to the previous or next command (terminal-marks.ts);
 * - the same with Ctrl+Shift (Ctrl+Shift+F, Ctrl+Shift+K, Ctrl+Shift+Up / Down) everywhere, since
 *   off a Mac the Cmd key is the system's own (Super on Linux, the Windows key);
 * - off a Mac only, Ctrl+= / Ctrl+- / Ctrl+0 text size (on a Mac, Ctrl+- stays the shell's undo);
 * - Ctrl+C copies when text is selected (as Windows Terminal does) and interrupts otherwise;
 * - Ctrl+Shift+C / Ctrl+Shift+V copy and paste, as Linux terminals do.
 * Every other key, Escape and Ctrl keys included, goes to the shell.
 */
export type ViewKey = "search" | "clear" | "copy" | "paste" | "bigger" | "smaller" | "reset-size" | "prev-command" | "next-command";

type Keyish = Pick<KeyboardEvent, "type" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** What a key press does to the view, or null when it belongs to the shell. */
export function viewKey(e: Keyish, hasSelection: boolean, mac = onMac()): ViewKey | null {
  if (e.type !== "keydown" || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (e.metaKey && !e.ctrlKey) {
    if (e.shiftKey) return null;
    if (k === "f") return "search";
    if (k === "k") return "clear";
    if (k === "=" || k === "+") return "bigger";
    if (k === "-") return "smaller";
    if (k === "0") return "reset-size";
    if (e.key === "ArrowUp") return "prev-command";
    if (e.key === "ArrowDown") return "next-command";
    return null;
  }
  if (e.ctrlKey && !e.metaKey) {
    if (e.shiftKey) {
      if (k === "c") return "copy";
      if (k === "v") return "paste";
      if (k === "f") return "search";
      if (k === "k") return "clear";
      if (e.key === "ArrowUp") return "prev-command";
      if (e.key === "ArrowDown") return "next-command";
      return null;
    }
    if (k === "c" && hasSelection) return "copy";
    if (!mac) {
      if (k === "=" || k === "+") return "bigger";
      if (k === "-") return "smaller";
      if (k === "0") return "reset-size";
    }
  }
  return null;
}

/** Whether this browser runs on a Mac (where the Cmd key is free for the view's keys). */
export function onMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

/** How the view's keys are written for the person: ⌘F on a Mac, Ctrl+Shift+F elsewhere. */
export function keyHint(key: "F" | "K" | "Up" | "Down", mac = onMac()): string {
  if (mac) return key === "Up" ? "⌘↑" : key === "Down" ? "⌘↓" : `⌘${key}`;
  return `Ctrl+Shift+${key}`;
}

/**
 * Waits for the terminal's font to load (at most `ms`), so the screen's first measure uses it and
 * not a stand-in font that is wider or narrower. Never fails: a font that cannot load is drawn
 * with the next in the list.
 */
export async function fontReady(family: string, size: number, ms = 1500): Promise<void> {
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (!fonts?.load) return;
  await Promise.race([fonts.load(`${size}px ${family}`).then(() => fonts.ready).catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

export const FONT_DEFAULT = 13;
export const FONT_MIN = 9;
export const FONT_MAX = 28;
const FONT_KEY = "controlrod.terminal.font-size";

/** The text size the person last chose, kept for every terminal. */
export function readFontSize(): number {
  try {
    const n = Number(localStorage.getItem(FONT_KEY));
    return Number.isFinite(n) && n >= FONT_MIN && n <= FONT_MAX ? n : FONT_DEFAULT;
  } catch {
    return FONT_DEFAULT;
  }
}

export function nextFontSize(now: number, key: "bigger" | "smaller" | "reset-size"): number {
  if (key === "reset-size") return FONT_DEFAULT;
  return Math.min(FONT_MAX, Math.max(FONT_MIN, now + (key === "bigger" ? 1 : -1)));
}

export function writeFontSize(n: number): void {
  try {
    if (n === FONT_DEFAULT) localStorage.removeItem(FONT_KEY);
    else localStorage.setItem(FONT_KEY, String(n));
  } catch {
    /* storage off */
  }
}

/**
 * Draws with WebGL where the browser can, which keeps fast output (a build log, a full-screen
 * program) smooth; else, or when the GPU drops the context, with xterm's own DOM drawing.
 * Returns how the screen is drawn now, for the status bar's tooltip and the tests.
 */
export async function drawFast(xterm: Terminal, onFallback: () => void = () => undefined): Promise<"webgl" | "dom"> {
  if (typeof WebGL2RenderingContext === "undefined") return "dom";
  try {
    const { WebglAddon } = await import("@xterm/addon-webgl");
    const gl = new WebglAddon();
    gl.onContextLoss(() => {
      gl.dispose();
      onFallback();
    });
    xterm.loadAddon(gl);
    return "webgl";
  } catch {
    return "dom";
  }
}

/** The most a program in the shell may put on the clipboard at once. */
export const PROGRAM_COPY_MAX = 100_000;

/**
 * What a program's copy puts on the clipboard: control characters other than tab and line breaks
 * dropped (no escape sequences land in what the person pastes), and at most PROGRAM_COPY_MAX characters.
 * Null when nothing is left.
 */
export function programCopyText(text: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").slice(0, PROGRAM_COPY_MAX);
  return clean ? clean : null;
}

/**
 * Copies from programs that ask for it (OSC 52: tmux, vim, ssh sessions). Reading the clipboard is
 * refused: a program in the shell never sees what the person copied elsewhere. A copy is never
 * silent: `onCopy` tells the person, so text a file printed cannot replace what they copied unseen.
 */
export async function allowProgramCopy(xterm: Terminal, onCopy: (chars: number) => void = () => undefined): Promise<void> {
  try {
    const { Base64, ClipboardAddon } = await import("@xterm/addon-clipboard");
    xterm.loadAddon(
      new ClipboardAddon(new Base64(), {
        readText: () => "",
        writeText: (selection, text) => {
          if (selection !== "c") return; // the system clipboard only
          const clean = programCopyText(text);
          if (clean === null) return;
          void navigator.clipboard?.writeText(clean).then(() => onCopy(clean.length), () => undefined);
        },
      }),
    );
  } catch {
    /* addon missing: programs cannot copy, everything else works */
  }
}

/**
 * The text of one buffer row and, for each character of it, the 1-based column it starts in: a wide
 * character (CJK, emoji) takes two columns, so string positions and columns differ after one.
 */
export function rowCells(line: IBufferLine | undefined): { text: string; col: number[] } {
  let text = "";
  const col: number[] = [];
  if (!line) return { text, col };
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue; // the right half of a wide character
    const chars = cell.getChars() || " ";
    for (let i = 0; i < chars.length; i++) col.push(x + 1);
    text += chars;
  }
  return { text: text.trimEnd(), col };
}

/**
 * Makes file:line places that compilers, test runners and agents print (`src/app.ts:42`) pressable:
 * a press opens the file from the card's folder in the side panel, at that line. Same rules as the
 * run log's links (lib/logLinks.ts).
 */
export function fileLinks(xterm: Terminal, open: (path: string, line: number) => void): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const line = xterm.buffer.active.getLine(y - 1);
      const { text, col } = rowCells(line);
      const links: ILink[] = [];
      let at = 0;
      for (const p of logParts(text)) {
        const start = at;
        at += p.text.length;
        if (p.kind !== "file") continue;
        const last = at - 1;
        // The last character's own end column: two for a wide one.
        const wide = line?.getCell(col[last]! - 1)?.getWidth() === 2 ? 1 : 0;
        links.push({
          text: p.text,
          range: { start: { x: col[start]!, y }, end: { x: col[last]! + wide, y } },
          decorations: { underline: true, pointerCursor: true },
          activate: () => open(p.path, p.line),
        });
      }
      callback(links.length ? links : undefined);
    },
  };
}
