import { describe, expect, it } from "vitest";
import { lastSeqOf, patchEventList, patchEventsRead, patchRunLog, patchTranscript } from "./livePatch.js";

const log = (from: number, lines: string[], extra: { stored?: number; marker?: string } = {}) =>
  ({ runId: "R", packageId: "P", from, total: from + lines.length, stored: extra.stored ?? from + lines.length, lines, ...(extra.marker ? { marker: extra.marker } : {}) });

describe("patchRunLog", () => {
  it("appends lines that continue the held log", () => {
    expect(patchRunLog({ lines: ["a"], total: 1 }, log(1, ["b", "c"]))).toEqual({ lines: ["a", "b", "c"], total: 3 });
  });
  it("ignores a frame it already holds, and reports a gap for one that skips ahead", () => {
    expect(patchRunLog({ lines: ["a", "b"], total: 2 }, log(1, ["b"]))).toBeUndefined();
    expect(patchRunLog({ lines: ["a"], total: 1 }, log(2, ["c"]))).toBe("gap");
  });
  it("reports a gap for a log without a cursor, or a frame that carries no lines", () => {
    expect(patchRunLog({ lines: ["a"] }, log(1, ["b"]))).toBe("gap");
    const { lines: _l, ...bare } = log(1, ["b"]);
    expect(patchRunLog({ lines: ["a"], total: 1 }, bare)).toBe("gap");
  });
  it("trims as the server trimmed: the marker, then the newest lines", () => {
    const next = patchRunLog({ lines: ["a", "b", "c"], total: 3 }, log(3, ["d", "e"], { stored: 3, marker: "[cut]" }));
    expect(next).toEqual({ lines: ["[cut]", "d", "e"], total: 5 });
    expect(patchRunLog(next as never, log(5, ["f"], { stored: 3, marker: "[cut]" }))).toEqual({ lines: ["[cut]", "e", "f"], total: 6 });
  });
  it("reports a gap when the counts do not agree with the server's", () => {
    expect(patchRunLog({ lines: ["a"], total: 1 }, log(1, ["b"], { stored: 3 }))).toBe("gap");
  });
  it("leaves a read that has not arrived alone", () => {
    expect(patchRunLog(undefined, log(0, ["a"]))).toBeUndefined();
  });
});

describe("event patches", () => {
  const ev = (seq: number) => ({ seq, event: { text: `e${seq}` } });
  const frame = (seqs: number[]) => ({ runId: "R", packageId: "P", maxSeq: seqs.at(-1)!, events: seqs.map(ev) });
  it("append events that continue the list, skip what is held, and report a gap otherwise", () => {
    expect(patchEventList([ev(1)], frame([2, 3]))).toEqual([ev(1), ev(2), ev(3)]);
    expect(patchEventList([ev(1), ev(2)], frame([1, 2]))).toBeUndefined();
    expect(patchEventList([ev(1), ev(2)], frame([2, 3]))).toEqual([ev(1), ev(2), ev(3)]);
    expect(patchEventList([ev(1)], frame([3]))).toBe("gap");
    expect(patchEventList([ev(1)], { runId: "R", packageId: "P", maxSeq: 2 })).toBe("gap");
    expect(patchEventList([], frame([1]))).toEqual([ev(1)]);
  });
  it("patch a transcript window and a full read, but never a failed read", () => {
    expect(patchTranscript({ events: [ev(5)], conflict: false }, frame([6]))).toEqual({ events: [ev(5), ev(6)], conflict: false });
    expect(patchTranscript({ events: [], conflict: false }, frame([6]))).toBe("gap");
    expect(patchEventsRead({ events: [ev(1)], failed: false }, frame([2]))).toEqual({ events: [ev(1), ev(2)], failed: false });
    expect(patchEventsRead({ events: [ev(1)], failed: true }, frame([2]))).toBe("gap");
  });
  it("finds the last sequence of any shape", () => {
    expect(lastSeqOf([ev(1), ev(4)])).toBe(4);
    expect(lastSeqOf({ events: [ev(2)] })).toBe(2);
    expect(lastSeqOf(undefined)).toBeUndefined();
  });
});
