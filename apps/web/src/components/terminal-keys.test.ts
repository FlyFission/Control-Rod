import { afterEach, describe, expect, it, vi } from "vitest";
import type { IBufferLine, ILink, Terminal } from "@xterm/xterm";
import { FONT_DEFAULT, FONT_MAX, FONT_MIN, PROGRAM_COPY_MAX, fileLinks, keyHint, programCopyText, nextFontSize, readFontSize, rowCells, viewKey, writeFontSize } from "./terminal-keys.js";

const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}, type = "keydown") => ({
  type,
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("viewKey", () => {
  it("keeps the view's own keys", () => {
    expect(viewKey(key("f", { metaKey: true }), false)).toBe("search");
    expect(viewKey(key("K", { metaKey: true }), false)).toBe("clear");
    expect(viewKey(key("=", { metaKey: true }), false)).toBe("bigger");
    expect(viewKey(key("+", { metaKey: true }), false)).toBe("bigger");
    expect(viewKey(key("-", { metaKey: true }), false)).toBe("smaller");
    expect(viewKey(key("0", { metaKey: true }), false)).toBe("reset-size");
    expect(viewKey(key("ArrowUp", { metaKey: true }), false)).toBe("prev-command");
    expect(viewKey(key("ArrowDown", { metaKey: true }), false)).toBe("next-command");
    expect(viewKey(key("C", { ctrlKey: true, shiftKey: true }), false)).toBe("copy");
    expect(viewKey(key("V", { ctrlKey: true, shiftKey: true }), false)).toBe("paste");
  });

  it("gives the same keys with Ctrl+Shift, where Cmd is the system's own (Linux, Windows)", () => {
    const cs = { ctrlKey: true, shiftKey: true };
    expect(viewKey(key("F", cs), false)).toBe("search");
    expect(viewKey(key("K", cs), false)).toBe("clear");
    expect(viewKey(key("ArrowUp", cs), false)).toBe("prev-command");
    expect(viewKey(key("ArrowDown", cs), false)).toBe("next-command");
  });

  it("sizes text with Ctrl+= / Ctrl+- / Ctrl+0 off a Mac only (on a Mac, Ctrl+- is the shell's undo)", () => {
    expect(viewKey(key("=", { ctrlKey: true }), false, false)).toBe("bigger");
    expect(viewKey(key("-", { ctrlKey: true }), false, false)).toBe("smaller");
    expect(viewKey(key("0", { ctrlKey: true }), false, false)).toBe("reset-size");
    expect(viewKey(key("-", { ctrlKey: true }), false, true)).toBeNull();
    expect(viewKey(key("=", { ctrlKey: true }), false, true)).toBeNull();
  });

  it("writes the keys the way this computer has them", () => {
    expect(keyHint("F", true)).toBe("⌘F");
    expect(keyHint("Up", true)).toBe("⌘↑");
    expect(keyHint("F", false)).toBe("Ctrl+Shift+F");
    expect(keyHint("Down", false)).toBe("Ctrl+Shift+Down");
  });

  it("copies on Ctrl+C only with a selection; otherwise the shell gets its interrupt", () => {
    expect(viewKey(key("c", { ctrlKey: true }), true)).toBe("copy");
    expect(viewKey(key("c", { ctrlKey: true }), false)).toBeNull();
  });

  it("leaves everything else to the shell", () => {
    for (const k of [
      key("Escape"),
      key("k", { ctrlKey: true }), // kill to end of line
      key("f", { ctrlKey: true }),
      key("v", { ctrlKey: true }),
      key("f", { metaKey: true, altKey: true }),
      key("f", { metaKey: true, shiftKey: true }),
      key("c", { metaKey: true }), // the browser's own copy
      key("v", { metaKey: true }), // the browser's own paste
      key("a"),
      key("ArrowUp"), // history
      key("ArrowUp", { ctrlKey: true }),
      key("f", { metaKey: true }, "keyup"),
    ]) {
      expect(viewKey(k, true)).toBeNull();
    }
  });
});

describe("text size", () => {
  afterEach(() => localStorage.clear());

  it("steps within bounds and resets", () => {
    expect(nextFontSize(13, "bigger")).toBe(14);
    expect(nextFontSize(13, "smaller")).toBe(12);
    expect(nextFontSize(FONT_MAX, "bigger")).toBe(FONT_MAX);
    expect(nextFontSize(FONT_MIN, "smaller")).toBe(FONT_MIN);
    expect(nextFontSize(20, "reset-size")).toBe(FONT_DEFAULT);
  });

  it("is kept for the next terminal, and a bad stored value falls back", () => {
    expect(readFontSize()).toBe(FONT_DEFAULT);
    writeFontSize(16);
    expect(readFontSize()).toBe(16);
    writeFontSize(FONT_DEFAULT);
    expect(localStorage.length).toBe(0);
    localStorage.setItem("controlrod.terminal.font-size", "400");
    expect(readFontSize()).toBe(FONT_DEFAULT);
  });
});

/** A buffer row from text; a character in `wide` takes two columns, as xterm stores it. */
function row(text: string, wide = ""): IBufferLine {
  const cells: { chars: string; width: number }[] = [];
  for (const ch of text) {
    if (wide.includes(ch)) cells.push({ chars: ch, width: 2 }, { chars: "", width: 0 });
    else cells.push({ chars: ch, width: 1 });
  }
  return {
    length: cells.length,
    isWrapped: false,
    getCell: (x: number) => {
      const c = cells[x];
      return c ? ({ getChars: () => c.chars, getWidth: () => c.width } as never) : undefined;
    },
    translateToString: () => text,
  } as unknown as IBufferLine;
}

function linksOn(line: IBufferLine, open = vi.fn()): { links: ILink[]; open: typeof open } {
  const term = { buffer: { active: { getLine: () => line } } } as unknown as Terminal;
  let links: ILink[] = [];
  fileLinks(term, open).provideLinks(3, (l) => (links = l ?? []));
  return { links, open };
}

describe("file links", () => {
  it("finds file:line places at their columns and opens them", () => {
    const { links, open } = linksOn(row(" FAIL src/app.ts:42:7 and https://x.dev/a.ts:1"));
    expect(links).toHaveLength(1);
    expect(links[0]!.text).toBe("src/app.ts:42:7");
    expect(links[0]!.range).toEqual({ start: { x: 7, y: 3 }, end: { x: 21, y: 3 } });
    links[0]!.activate(new MouseEvent("click"), links[0]!.text);
    expect(open).toHaveBeenCalledWith("src/app.ts", 42);
  });

  it("counts a wide character as two columns", () => {
    const line = row("错误 lib/a.go:3", "错误");
    expect(rowCells(line).text).toBe("错误 lib/a.go:3");
    const { links } = linksOn(line);
    expect(links[0]!.range).toEqual({ start: { x: 6, y: 3 }, end: { x: 15, y: 3 } });
  });

  it("offers nothing on a row with no place", () => {
    expect(linksOn(row("all good")).links).toEqual([]);
  });
});

describe("what a program may copy", () => {
  it("drops escape sequences and other control characters, keeps tabs and line breaks", () => {
    expect(programCopyText("echo hi\u001b[201~\r\nrm -rf ~\t#\u0007")).toBe("echo hi[201~\nrm -rf ~\t#");
    expect(programCopyText("\u001b\u0000")).toBeNull();
  });

  it("copies at most PROGRAM_COPY_MAX characters", () => {
    expect(programCopyText("x".repeat(PROGRAM_COPY_MAX + 10))!.length).toBe(PROGRAM_COPY_MAX);
  });
});
