import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { CardTerminals } from "../src/card-terminals.js";
import { FRAME_MAX, serveTerminalSocket } from "../src/terminal-socket.js";

class FakeSocket extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  closed: { code: number; reason: string } | null = null;
  send() {}
  close(code: number, reason: string) {
    this.closed = { code, reason };
    this.readyState = 3;
    this.emit("close");
  }
}

function fakeTerminals() {
  const typed: unknown[] = [];
  const terminals = {
    attach: () => () => undefined,
    inputFrom: (_u: string, _id: string, _sink: unknown, _who: unknown, text: unknown) => typed.push(text),
    resizeFrom: () => undefined,
    answerFrom: () => undefined,
    typingIn: () => null,
  } as unknown as CardTerminals;
  return { terminals, typed };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the terminal socket after sign-out", () => {
  it("closes with 4401 and takes no more typing once the person is no longer signed in", async () => {
    const { terminals, typed } = fakeTerminals();
    const ws = new FakeSocket();
    let signedIn = true;
    serveTerminalSocket(terminals, "ben", "t1", ws as never, async () => signedIn, 10);
    ws.emit("message", Buffer.from(JSON.stringify({ i: "ls\r" })), false);
    expect(typed).toEqual(["ls\r"]);
    await tick(30);
    expect(ws.closed).toBeNull();

    signedIn = false;
    await tick(30);
    expect(ws.closed).toEqual({ code: 4401, reason: "signed-out" });
    ws.emit("message", Buffer.from(JSON.stringify({ i: "rm -rf ~\r" })), false);
    expect(typed).toEqual(["ls\r"]);
  });

  it("stops checking once the socket closes", async () => {
    const { terminals } = fakeTerminals();
    const ws = new FakeSocket();
    let checks = 0;
    serveTerminalSocket(terminals, "ben", "t1", ws as never, async () => (checks++, true), 5);
    await tick(25);
    ws.close(1000, "ended");
    const seen = checks;
    await tick(25);
    expect(checks).toBe(seen);
  });

  it("counts a check that never answers as signed out, and checks one at a time", async () => {
    const { terminals, typed } = fakeTerminals();
    const ws = new FakeSocket();
    let checks = 0;
    serveTerminalSocket(terminals, "ben", "t1", ws as never, () => (checks++, new Promise<boolean>(() => undefined)), 10);
    await tick(45);
    expect(checks).toBe(1);
    expect(ws.closed).toEqual({ code: 4401, reason: "signed-out" });
    ws.emit("message", Buffer.from(JSON.stringify({ i: "ls\r" })), false);
    expect(typed).toEqual([]);
  });
});

describe("the terminal socket's sign-in check that fails", () => {
  it("closes the socket, as a check that says no does", async () => {
    const { terminals } = fakeTerminals();
    const ws = new FakeSocket();
    serveTerminalSocket(terminals, "ben", "t1", ws as never, async () => {
      throw new Error("database unreachable");
    }, 10);
    await tick(30);
    expect(ws.closed).toEqual({ code: 4401, reason: "signed-out" });
  });
});

describe("the terminal socket's output", () => {
  it("sends a long snapshot in bounded frames", () => {
    let sink: { output: (b: Buffer) => boolean } | null = null;
    const terminals = { ...fakeTerminals().terminals, attach: (_u: string, _id: string, s: never) => ((sink = s), () => undefined) } as unknown as CardTerminals;
    const ws = new FakeSocket();
    const sizes: number[] = [];
    ws.send = ((b: Buffer) => sizes.push(b.length)) as never;
    serveTerminalSocket(terminals, "ben", "t1", ws as never, async () => true, 1000);
    sink!.output(Buffer.alloc(FRAME_MAX * 2 + 5));
    expect(sizes).toEqual([FRAME_MAX, FRAME_MAX, 5]);
    ws.close(1000, "done");
  });
});
