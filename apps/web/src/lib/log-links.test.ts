import { describe, expect, it } from "vitest";
import { logParts } from "./logLinks.js";

const kinds = (line: string) => logParts(line).map((p) => (p.kind === "text" ? p.text : `[${p.kind}:${p.kind === "url" ? p.url : `${p.path}@${p.line}${p.kind === "file" && p.column ? `:${p.column}` : ""}`}]`)).join("");

describe("logParts", () => {
  it("finds file:line places the way compilers and test runners print them", () => {
    expect(kinds("src/app.ts:42:7 - error TS2322")).toBe("[file:src/app.ts@42:7] - error TS2322");
    expect(kinds("FAIL  test/auth.test.ts:12")).toBe("FAIL  [file:test/auth.test.ts@12]");
    expect(kinds("    at run (/work/card/src/run.js:10:3)")).toBe("    at run ([file:/work/card/src/run.js@10:3])");
    expect(kinds("main.go:88: undefined: foo")).toBe("[file:main.go@88]: undefined: foo");
    expect(kinds('{"text":"see README.md:5 for more"}')).toBe('{"text":"see [file:README.md@5] for more"}');
    expect(kinds("C:\\work\\app.py:3")).toBe("[file:C:/work/app.py@3]");
  });

  it("finds web addresses and leaves the sentence's punctuation out", () => {
    expect(kinds("Server ready at http://localhost:5173/.")).toBe("Server ready at [url:http://localhost:5173/].");
    expect(kinds("(see https://example.com/docs)")).toBe("(see [url:https://example.com/docs])");
  });

  it("does not take a host and port, a time, or a version for a file", () => {
    expect(kinds("connect example.com:443 failed")).toBe("connect example.com:443 failed");
    expect(kinds("at 12:30:45")).toBe("at 12:30:45");
    expect(kinds("node v22.1:3")).toBe("node v22.1:3");
    expect(kinds("https://github.com/a/b/blob/main/x.ts:12")).toBe("[url:https://github.com/a/b/blob/main/x.ts:12]");
  });

  it("keeps the line's text exactly", () => {
    const line = "a src/x.ts:1 b http://localhost:3000 c";
    expect(logParts(line).map((p) => p.text).join("")).toBe(line);
  });
});
