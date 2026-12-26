import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, forgetRunLogs } from "./client.js";

type Call = { inm: string | null; cache: RequestCache | undefined };
const calls: Call[] = [];
let answers: (() => Response)[] = [];

beforeEach(() => {
  calls.length = 0;
  forgetRunLogs();
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push({ inm: new Headers(init.headers).get("if-none-match"), cache: init.cache });
    return answers.shift()!();
  });
});
afterEach(() => vi.unstubAllGlobals());

const ok = (lines: string[], etag: string) => () => new Response(JSON.stringify({ lines }), { status: 200, headers: { etag, "content-type": "application/json" } });
const notModified = (etag: string) => () => new Response(null, { status: 304, headers: { etag } });

describe("api.runLog revalidation", () => {
  it("returns the identical object on a 304, and sends the tag itself with the HTTP cache off", async () => {
    answers = [ok(["a"], '"1"'), notModified('"1"'), notModified('"1"')];
    const first = await api.runLog("P", "R");
    const second = await api.runLog("P", "R");
    const third = await api.runLog("P", "R");
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(calls.map((c) => c.inm)).toEqual([null, '"1"', '"1"']);
    expect(calls.every((c) => c.cache === "no-store")).toBe(true);
  });

  it("returns new data for a changed tag, and sends the new tag next", async () => {
    answers = [ok(["a"], '"1"'), ok(["a", "b"], '"2"'), notModified('"2"')];
    const first = await api.runLog("P", "R");
    const second = await api.runLog("P", "R");
    expect(second).not.toBe(first);
    expect(second.lines).toEqual(["a", "b"]);
    expect(await api.runLog("P", "R")).toBe(second);
    expect(calls.map((c) => c.inm)).toEqual([null, '"1"', '"2"']);
  });

  it("keeps runs apart, and forgets everything on sign-out", async () => {
    answers = [ok(["a"], '"1"'), ok(["x"], '"9"'), ok(["a"], '"1"')];
    await api.runLog("P", "R1");
    await api.runLog("P", "R2");
    forgetRunLogs();
    await api.runLog("P", "R1");
    expect(calls.map((c) => c.inm)).toEqual([null, null, null]);
  });

  it("holds only a handful of runs", async () => {
    answers = Array.from({ length: 8 }, (_, i) => ok([String(i)], `"${i}"`));
    for (let i = 0; i < 8; i++) await api.runLog("P", `R${i}`);
    calls.length = 0;
    answers = [ok(["0"], '"0"'), notModified('"7"')];
    await api.runLog("P", "R0");
    await api.runLog("P", "R7");
    expect(calls.map((c) => c.inm)).toEqual([null, '"7"']);
  });

  it("asks again without a tag when a 304 arrives and nothing is remembered", async () => {
    answers = [notModified('"1"'), ok(["a"], '"1"')];
    const got = await api.runLog("P", "R");
    expect(got.lines).toEqual(["a"]);
    expect(calls.map((c) => c.inm)).toEqual([null, null]);
  });
});
