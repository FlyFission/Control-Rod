import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTerminalAnswer, RECONNECT_MS, TOO_LARGE, TYPE_MAX, connectTerminal, terminalSocketUrl, type TerminalSocketEvents } from "./terminal-socket.js";

/** A stand-in WebSocket the test opens, feeds and closes by hand. */
class Sock {
  static OPEN = 1;
  static all: Sock[] = [];
  readyState = 0;
  binaryType = "blob";
  sent: unknown[] = [];
  closedWith: number | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor(readonly url: string) {
    Sock.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  receive(data: string | ArrayBuffer) {
    this.onmessage?.({ data } as MessageEvent);
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }
  close(code?: number) {
    this.closedWith = code;
    this.readyState = 3;
  }
}

function events() {
  const got = { opens: [] as boolean[], out: [] as string[], exit: [] as (number | null)[], notes: [] as string[], lost: 0, stopped: 0 };
  const on: TerminalSocketEvents = {
    open: (again) => void got.opens.push(again),
    output: (b) => void got.out.push(new TextDecoder().decode(b)),
    exit: (c) => void got.exit.push(c),
    note: (t) => void got.notes.push(t),
    lost: () => void got.lost++,
    stopped: () => void got.stopped++,
  };
  return { on, got };
}
const make = (u: string) => new Sock(u) as unknown as WebSocket;

beforeEach(() => {
  Sock.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Sock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the card terminal's connection", () => {
  it("lives on the page's own host, ws or wss to match", () => {
    expect(terminalSocketUrl("ab12", { protocol: "http:", host: "localhost:7300" })).toBe("ws://localhost:7300/terminals/ab12/socket");
    expect(terminalSocketUrl("ab12", { protocol: "https:", host: "cr.example" })).toBe("wss://cr.example/terminals/ab12/socket");
  });

  it("keeps typing and the latest size until it opens, then sends them in order", () => {
    const { on } = events();
    const t = connectTerminal("t1", on, make);
    t.type("l");
    t.resize(80, 24);
    t.type("s\r");
    t.resize(120, 40);
    Sock.all[0]!.open();
    expect(Sock.all[0]!.sent).toEqual([{ r: [120, 40] }, { i: "l" }, { i: "s\r" }]);
    t.type("x");
    expect(Sock.all[0]!.sent.at(-1)).toEqual({ i: "x" });
  });

  it("says a paste is too large instead of sending a frame the server would close the socket over", () => {
    const { on, got } = events();
    const t = connectTerminal("t1", on, make);
    const s = Sock.all[0]!;
    s.open();
    t.type("a".repeat(TYPE_MAX));
    expect(s.sent).toEqual([{ i: "a".repeat(TYPE_MAX) }]);
    t.type("a".repeat(TYPE_MAX + 1));
    t.type("é".repeat(TYPE_MAX / 2 + 1)); // two bytes each
    t.type("\u0001".repeat(TYPE_MAX / 2)); // under the limit, but six bytes each once escaped
    expect(s.sent).toHaveLength(1);
    expect(got.notes).toEqual([TOO_LARGE, TOO_LARGE, TOO_LARGE]);
    expect(s.readyState).toBe(1);
  });

  it("accepts the first batch up to both its frame and UTF-8 byte limits", () => {
    const { on, got } = events();
    const t = connectTerminal("t1", on, make);
    const chunk = "é".repeat(TYPE_MAX / 256 / 2);
    for (let i = 0; i < 256; i++) t.type(chunk);
    vi.advanceTimersByTime(9999);
    Sock.all[0]!.open();
    vi.runAllTimers();
    expect(Sock.all[0]!.sent).toEqual(Array.from({ length: 256 }, () => ({ i: chunk })));
    expect(got.notes).toEqual([]);
  });

  it("drops the whole batch and any trailing Enter after a rejected frame or aggregate overflow", () => {
    for (const inputs of [
      Array<string>(257).fill("x"),
      ["é".repeat(TYPE_MAX / 2), "x"],
      ["prefix", "a".repeat(TYPE_MAX + 1)],
      ["prefix", "\u0001".repeat(TYPE_MAX / 2)],
    ]) {
      const { on, got } = events();
      const t = connectTerminal("t1", on, make);
      const s = Sock.all.at(-1)!;
      for (const input of inputs) t.type(input);
      t.type("\r");
      t.resize(100, 34);
      s.open();
      t.type("fresh");
      expect(s.sent).toEqual([{ r: [100, 34] }, { i: "fresh" }]);
      expect(got.notes).toHaveLength(1);
    }
  });

  it("expires the batch from the first keystroke, even if a sleeping tab delays the timer", () => {
    for (const sleeping of [false, true]) {
      const { on, got } = events();
      const t = connectTerminal("t1", on, make);
      t.type("old");
      vi.advanceTimersByTime(9000);
      t.type("er");
      if (sleeping) vi.setSystemTime(Date.now() + 1000);
      else vi.advanceTimersByTime(1000);
      const s = Sock.all.at(-1)!;
      s.open();
      expect(s.sent).toEqual([]);
      expect(got.notes).toHaveLength(1);
    }
  });

  it("never replays typing after a failed first connection or an outage, even on an empty screen", () => {
    for (const opened of [false, true]) {
      const { on, got } = events();
      const t = connectTerminal("t1", on, make);
      const first = Sock.all.at(-1)!;
      if (opened) first.open();
      else t.type("prefix");
      first.drop();
      t.type("suffix");
      first.open(); // a late callback from the previous socket
      vi.advanceTimersByTime(RECONNECT_MS[0]);
      const second = Sock.all.at(-1)!;
      t.type("\r");
      t.resize(90, 30);
      first.receive(JSON.stringify({ exit: 3 }));
      second.open();
      t.type("\x1b[I");
      t.type("fresh");
      expect(first.sent).toEqual([]);
      expect(second.sent).toEqual([{ r: [90, 30] }, { a: "\x1b[I" }, { i: "fresh" }]);
      expect(got.notes).toHaveLength(1);
      expect(got.opens).toEqual(opened ? [false, true] : [false]);
      expect(got.exit).toEqual([]);
    }
  });

  it("discards the rest after a send error and never retries a submitted prefix", () => {
    const { on, got } = events();
    const t = connectTerminal("t1", on, make);
    const first = Sock.all[0]!;
    const send = first.send.bind(first);
    first.send = (data) => {
      if (first.sent.length) throw new Error("write failed");
      send(data);
    };
    t.type("prefix");
    t.type("suffix");
    t.type("\r");
    first.open();
    first.drop();
    vi.advanceTimersByTime(RECONNECT_MS[0]);
    Sock.all[1]!.open();
    expect(first.sent).toEqual([{ i: "prefix" }]);
    expect(Sock.all[1]!.sent).toEqual([]);
    expect(got.notes).toHaveLength(1);
  });

  it("only reports submitted typing to the last-command tracker and warns once per outage", () => {
    const { on, got } = events();
    const tracked: string[] = [];
    const t = connectTerminal("t1", { ...on, submitted: (d) => tracked.push(d) }, make);
    t.type("first");
    expect(tracked).toEqual([]);
    Sock.all[0]!.open();
    for (let i = 0; i < 2; i++) {
      Sock.all.at(-1)!.drop();
      t.type("\x1b[I");
      expect(got.notes).toHaveLength(i);
      expect(t.type("private")).toBe(false);
      expect(t.type("\r")).toBe(false);
      expect(got.notes).toHaveLength(i + 1);
      expect(got.notes[i]?.includes("private")).toBe(false);
      vi.advanceTimersByTime(RECONNECT_MS[0]);
      Sock.all.at(-1)!.open();
      t.type("\x1b[I");
      expect(t.type("ok")).toBe(true);
    }
    expect(tracked).toEqual(["first", "ok", "ok"]);
  });

  it("ignores stale callbacks and releases pending typing after disposal, exit, shutdown or permanent loss", () => {
    for (const why of ["dispose", "exit", "shutdown", "gone"]) {
      const { on, got } = events();
      const t = connectTerminal("t1", on, make);
      const s = Sock.all.at(-1)!;
      t.type("private");
      if (why === "dispose") t.close();
      else if (why === "gone") s.drop(4404);
      else s.receive(JSON.stringify(why === "shutdown" ? { stopping: true } : { exit: 0 }));
      const notices = got.notes.length;
      t.type("\r");
      s.open();
      s.receive(JSON.stringify({ note: "late" }));
      t.resize(80, 24);
      vi.runAllTimers();
      expect(s.sent).toEqual([]);
      expect(got.opens).toEqual([]);
      expect(got.notes).toHaveLength(notices);
    }
  });

  it("hands binary frames to the screen, and reads the ending and the server's notes", () => {
    const { on, got } = events();
    connectTerminal("t1", on, make);
    const s = Sock.all[0]!;
    s.open();
    s.receive(new TextEncoder().encode("hello").buffer as ArrayBuffer);
    s.receive(JSON.stringify({ note: "That paste is too large" }));
    s.receive(JSON.stringify({ exit: 3 }));
    expect(got).toMatchObject({ out: ["hello"], notes: ["That paste is too large"], exit: [3] });
    s.drop(1000);
    vi.runAllTimers();
    expect(Sock.all).toHaveLength(1);
    expect(got.lost).toBe(0);
  });

  it("hears that Control Rod is stopping, then neither reports the shell's exit nor tries again", () => {
    const { on, got } = events();
    connectTerminal("t1", on, make);
    const s = Sock.all[0]!;
    s.open();
    s.receive(JSON.stringify({ stopping: true }));
    s.receive(JSON.stringify({ exit: 143 }));
    s.drop(1001);
    vi.runAllTimers();
    expect(got).toMatchObject({ stopped: 1, exit: [], lost: 0 });
    expect(Sock.all).toHaveLength(1);
  });

  it("connects again after a drop, says so (the screen resets for the new snapshot), and gives up after the last try", () => {
    const { on, got } = events();
    connectTerminal("t1", on, make);
    Sock.all[0]!.open();
    Sock.all[0]!.drop();
    vi.advanceTimersByTime(RECONNECT_MS[0]);
    expect(Sock.all).toHaveLength(2);
    Sock.all[1]!.open();
    expect(got.opens).toEqual([false, true]);
    // Down for good: every try fails, then the view hears it is lost.
    Sock.all[1]!.drop();
    for (const ms of RECONNECT_MS) {
      vi.advanceTimersByTime(ms);
      Sock.all.at(-1)!.drop();
    }
    expect(Sock.all).toHaveLength(2 + RECONNECT_MS.length);
    expect(got.lost).toBe(1);
  });

  it("does not try again for a terminal that is gone, or after the view closed it", () => {
    const a = events();
    connectTerminal("t1", a.on, make);
    Sock.all[0]!.drop(4404);
    vi.runAllTimers();
    expect(Sock.all).toHaveLength(1);
    expect(a.got.lost).toBe(1);
    const b = events();
    const t = connectTerminal("t2", b.on, make);
    Sock.all[1]!.open();
    t.close();
    expect(Sock.all[1]!.closedWith).toBe(1000);
    Sock.all[1]!.drop(1000);
    vi.runAllTimers();
    expect(Sock.all).toHaveLength(2);
    expect(b.got.lost).toBe(0);
  });
});

describe("the screen's own answers", () => {
  it("are told apart from typing, so they never take the typing from another view", () => {
    for (const a of ["\x1b[12;40R", "\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[I", "\x1b[O", "\x1b]11;rgb:0000/0000/0000\x07", "\x1b[12;40R\x1b[I"])
      expect(isTerminalAnswer(a), JSON.stringify(a)).toBe(true);
    for (const t of ["ls\r", "\x1b[A", "\x1b", "\x03", "\x1b[200~hi\x1b[201~", "R", ""]) expect(isTerminalAnswer(t), JSON.stringify(t)).toBe(false);
  });
});
