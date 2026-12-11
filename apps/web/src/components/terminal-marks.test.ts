import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";
import { CommandMarks, type Finished, finishedWords } from "./terminal-marks.js";

const A = "\x1b]133;A\x07";
const C = "\x1b]133;C\x07";
const D = (n: number | string) => `\x1b]133;D;${n}\x07`;
const write = (t: Terminal, s: string) => new Promise<void>((r) => t.write(s, r));

function setup() {
  const xterm = new Terminal({ cols: 40, rows: 6, scrollback: 1000, allowProposedApi: true });
  const done: Finished[] = [];
  let clock = 1000;
  const marks = new CommandMarks(xterm, (f) => done.push(f), () => (clock += 1500));
  return { xterm, marks, done };
}

/** One command as a shell with the card shell files prints it: prompt, typed command, output, end. */
const command = (typed: string, output: string, code: number) => `${A}$ ${typed}\r\n${C}${output}${D(code)}`;

describe("command marks", () => {
  it("records each command's exit code and time, and the last output", async () => {
    const { xterm, marks, done } = setup();
    await write(xterm, command("ls", "a\r\nb\r\n", 0) + command("false", "", 1) + command("echo hi", "hi\r\n", 0) + `${A}$ `);
    expect(done.map((f) => f.exit)).toEqual([0, 1, 0]);
    expect(done[0]!.ms).toBe(1500);
    expect(marks.lastOutput()).toBe("hi");
  });

  it("does not count an empty Enter, which has a prompt and an end but no output mark", async () => {
    const { xterm, done } = setup();
    await write(xterm, `${A}$ \r\n${D(0)}${A}$ \r\n${D(0)}` + command("true", "", 0));
    expect(done).toHaveLength(1);
  });

  it("joins wrapped rows of the output", async () => {
    const { xterm, marks } = setup();
    const long = "x".repeat(70);
    await write(xterm, command("cat long", `${long}\r\nend\r\n`, 0) + `${A}$ `);
    expect(marks.lastOutput()).toBe(`${long}\nend`);
  });

  it("keeps output with no final newline, which ends on the row of the end mark, and not the prompt after it", async () => {
    const { xterm, marks } = setup();
    await write(xterm, command("printf foo", "foo", 0) + `${A}$ `);
    expect(marks.lastOutput()).toBe("foo");
    await write(xterm, `ls\r\n` + `${C}a\r\nb${D(0)}${A}$ `);
    expect(marks.lastOutput()).toBe("a\nb");
  });

  it("keeps the last output as it was printed when the terminal is resized after it", async () => {
    const { xterm, marks } = setup();
    const long = "y".repeat(55);
    await write(xterm, command("printf long", long, 0) + `${A}$ `);
    expect(marks.lastOutput()).toBe(long);
    xterm.resize(20, 6);
    await write(xterm, "");
    expect(marks.lastOutput()).toBe(long);
  });

  it("keeps the part still in the scrollback when the output is longer than it", async () => {
    const xterm = new Terminal({ cols: 40, rows: 6, scrollback: 20, allowProposedApi: true });
    const marks = new CommandMarks(xterm, () => {}, () => 0);
    const rows = Array.from({ length: 60 }, (_, i) => `row ${i}`);
    await write(xterm, command("seq", rows.join("\r\n") + "\r\n", 1) + `${A}$ `);
    const out = marks.lastOutput()!;
    expect(out.endsWith("row 59")).toBe(true);
    expect(out).not.toContain("row 0\n");
  });

  it("starts over after a reconnection resets the screen, keeping the last output and ignoring an end it never saw begin", async () => {
    const { xterm, marks, done } = setup();
    await write(xterm, command("echo hi", "hi\r\n", 0) + `${A}$ sleep 9\r\n${C}`);
    xterm.reset();
    marks.reset();
    await write(xterm, "old screen\r\nmore\r\n" + D(0) + `${A}$ `);
    expect(done).toHaveLength(1);
    expect(marks.lastOutput()).toBe("hi");
    expect(marks.commands).toHaveLength(1);
  });

  it("jumps from prompt to prompt, and past the last one to the bottom", async () => {
    const { xterm, marks } = setup();
    let all = "";
    for (let i = 0; i < 6; i++) all += command(`step ${i}`, "1\r\n2\r\n3\r\n", 0);
    await write(xterm, all + `${A}$ `);
    const bottom = xterm.buffer.active.viewportY;
    expect(marks.previous()).toBe(true);
    const first = xterm.buffer.active.viewportY;
    expect(first).toBeLessThan(bottom);
    expect(marks.previous()).toBe(true);
    expect(xterm.buffer.active.viewportY).toBeLessThan(first);
    expect(marks.next()).toBe(true);
    expect(xterm.buffer.active.viewportY).toBe(first);
    for (let i = 0; i < 20 && marks.next(); i++);
    expect(xterm.buffer.active.viewportY).toBe(bottom);
  });

  it("counts a command whose prompt mark came before the view attached (a reopened screen carries no marks)", async () => {
    const { xterm, done } = setup();
    await write(xterm, `$ ls\r\n${C}a\r\n${D(0)}` + command("false", "", 1));
    expect(done.map((f) => f.exit)).toEqual([0, 1]);
  });

  it("has nothing for a shell that prints no marks", async () => {
    const { xterm, marks, done } = setup();
    await write(xterm, "$ ls\r\na\r\n$ ");
    expect(done).toEqual([]);
    expect(marks.lastOutput()).toBeNull();
    expect(marks.previous()).toBe(false);
  });

  it("reads a missing or odd exit code as unknown", async () => {
    const { xterm, done } = setup();
    await write(xterm, `${A}$ x\r\n${C}${D("")}` + `${A}$ y\r\n${C}\x1b]133;D\x07`);
    expect(done.map((f) => f.exit)).toEqual([null, null]);
  });
});

describe("finishedWords", () => {
  it("is quiet for a success and names the code of a failure", () => {
    expect(finishedWords({ exit: 0, ms: 3400 })).toEqual({ text: "✓ 3.4s", failed: false });
    expect(finishedWords({ exit: 1, ms: 41_000 })).toEqual({ text: "exit 1 · 41s", failed: true });
    expect(finishedWords({ exit: 130, ms: 125_000 })).toEqual({ text: "exit 130 · 2m 05s", failed: true });
    expect(finishedWords({ exit: null, ms: 500 })).toEqual({ text: "ended · 0.5s", failed: true });
  });
});
