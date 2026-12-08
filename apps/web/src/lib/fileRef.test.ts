import { describe, expect, it } from "vitest";
import { parseFileRefs, FILE_REF_RE } from "./fileRef.js";

describe("parseFileRefs – positive matches", () => {
  it("matches a bare relative path:line", () => {
    const segs = parseFileRefs("error at src/app.ts:42");
    const ref = segs.find((s) => s.kind === "ref");
    expect(ref).toBeDefined();
    expect(ref!.ref).toEqual({ path: "src/app.ts", line: 42 });
    expect(ref!.text).toBe("src/app.ts:42");
  });

  it("matches path:line:col", () => {
    const segs = parseFileRefs("apps/web/src/index.ts:100:5 error");
    const ref = segs.find((s) => s.kind === "ref");
    expect(ref!.ref).toEqual({ path: "apps/web/src/index.ts", line: 100, col: 5 });
  });

  it("matches ./relative path", () => {
    const segs = parseFileRefs("./src/main.rs:7");
    expect(segs.find((s) => s.kind === "ref")!.ref.path).toBe("./src/main.rs");
  });

  it("matches ../parent path", () => {
    const segs = parseFileRefs("see ../lib/utils.py:100");
    expect(segs.find((s) => s.kind === "ref")!.ref.path).toBe("../lib/utils.py");
  });

  it("matches an absolute path", () => {
    const segs = parseFileRefs("/home/user/project/app.go:5");
    expect(segs.find((s) => s.kind === "ref")!.ref.path).toBe("/home/user/project/app.go");
  });

  it("preserves surrounding text as text segments", () => {
    const segs = parseFileRefs("FAIL src/app.ts:42 unexpected token");
    expect(segs[0]).toEqual({ kind: "text", text: "FAIL " });
    expect(segs[1]!.kind).toBe("ref");
    expect(segs[2]).toEqual({ kind: "text", text: " unexpected token" });
  });

  it("matches multiple refs in one line", () => {
    const segs = parseFileRefs("src/a.ts:1 and src/b.ts:2:3");
    const refs = segs.filter((s) => s.kind === "ref");
    expect(refs).toHaveLength(2);
    expect(refs[0]!.ref).toEqual({ path: "src/a.ts", line: 1 });
    expect(refs[1]!.ref).toEqual({ path: "src/b.ts", line: 2, col: 3 });
  });

  it("matches a Rust-style error reference", () => {
    const segs = parseFileRefs("  --> src/main.rs:14:5");
    const ref = segs.find((s) => s.kind === "ref");
    expect(ref!.ref).toEqual({ path: "src/main.rs", line: 14, col: 5 });
  });
});

describe("parseFileRefs – negative cases (must NOT produce a ref segment)", () => {
  it("does not match a URL with http://", () => {
    const segs = parseFileRefs("see http://host:8080 for details");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match a URL with https://", () => {
    const segs = parseFileRefs("https://example.com:443/api");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match a timestamp", () => {
    const segs = parseFileRefs("started at 12:30:45");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match an ISO timestamp", () => {
    const segs = parseFileRefs("2024-01-01T12:00:00Z is the time");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match bare word with colon", () => {
    expect(parseFileRefs("key: value").every((s) => s.kind === "text")).toBe(true);
    expect(parseFileRefs("Error: something went wrong").every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match a path with line number 0 (non-positive)", () => {
    const segs = parseFileRefs("src/app.ts:0");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });

  it("does not match only an extension without a name", () => {
    const segs = parseFileRefs(":.ts:42");
    expect(segs.every((s) => s.kind === "text")).toBe(true);
  });
});

describe("FILE_REF_RE reuse safety", () => {
  it("resets correctly when called multiple times (global flag lastIndex)", () => {
    for (let i = 0; i < 3; i++) {
      const segs = parseFileRefs("src/app.ts:1");
      expect(segs.filter((s) => s.kind === "ref")).toHaveLength(1);
    }
  });
});
