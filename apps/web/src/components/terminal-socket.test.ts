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
