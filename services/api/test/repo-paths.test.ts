import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Refusal } from "../src/refusal.js";
import { isContainedIn, resolveSafeWorkspaceRoot, resolveWithoutSymlinks } from "../src/repo-paths.js";

describe("repo path security", () => {
  let base: string;
  let root: string;
  let outside: string;
  let origHome: string | undefined;
  let origRoot: string | undefined;

  beforeEach(() => {
    origHome = process.env.HOME;
    origRoot = process.env.CONTROLROD_WORKSPACE_ROOT;
    delete process.env.CONTROLROD_WORKSPACE_ROOT;
    base = realpathSync(mkdtempSync(join(tmpdir(), "controlrod-repo-paths-")));
    root = join(base, "b");
    outside = join(base, "outside");
    mkdirSync(join(root, "inner"), { recursive: true });
    mkdirSync(join(base, "bc"), { recursive: true });
    mkdirSync(outside, { recursive: true });
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origRoot === undefined) delete process.env.CONTROLROD_WORKSPACE_ROOT;
    else process.env.CONTROLROD_WORKSPACE_ROOT = origRoot;
    rmSync(base, { recursive: true, force: true });
  });

  describe("isContainedIn", () => {
    it("answers for each kind of target", () => {
      symlinkSync(outside, join(root, "link-out"));
      symlinkSync(join(root, "inner"), join(root, "link-in"));
      const cases: Array<[string, () => string, boolean | "refused"]> = [
        ["contained path", () => join(root, "inner"), true],
        ["missing final component", () => join(root, "inner", "not-yet"), true],
        ["sibling that shares a name prefix", () => join(base, "bc"), false],
        ["dot-dot traversal out of the root", () => join(root, "..", "outside"), false],
        ["dot-dot that stays inside", () => join(root, "inner", "..", "inner"), true],
        ["the root itself", () => root, false],
        ["a symlink that points outside", () => join(root, "link-out"), "refused"],
        ["a path through a symlink that points outside", () => join(root, "link-out", "x"), "refused"],
        ["a symlink that points inside", () => join(root, "link-in"), "refused"],
      ];
      for (const [name, target, want] of cases) {
        if (want === "refused") {
          expect(() => isContainedIn(root, target()), name).toThrowError(Refusal);
        } else {
          expect(isContainedIn(root, target()), name).toBe(want);
        }
      }
    });
  });

  describe("resolveWithoutSymlinks", () => {
    it("resolves or refuses each kind of target", () => {
      symlinkSync(outside, join(root, "link-out"));
      symlinkSync(join(root, "inner"), join(root, "link-in"));
      writeFileSync(join(root, "inner", "file.txt"), "x");
      const cases: Array<[string, () => string, string | "refused"]> = [
        ["contained path", () => join(root, "inner"), join(root, "inner")],
        ["missing final component", () => join(root, "inner", "not-yet"), join(root, "inner", "not-yet")],
        ["the root itself", () => root, root],
        ["dot-dot that stays inside", () => join(root, "inner", "..", "inner"), join(root, "inner")],
        ["a symlink that points outside", () => join(root, "link-out"), "refused"],
        ["a symlink that points inside", () => join(root, "link-in"), "refused"],
        ["a path below a symlink", () => join(root, "link-in", "file.txt"), "refused"],
      ];
      for (const [name, target, want] of cases) {
        if (want === "refused") {
          expect(() => resolveWithoutSymlinks(target(), root), name).toThrowError(Refusal);
        } else {
          expect(resolveWithoutSymlinks(target(), root), name).toBe(want);
        }
      }
    });

    it("refuses a target outside the ceiling", () => {
      expect(() => resolveWithoutSymlinks(join(base, "bc"), root)).toThrowError(Refusal);
      expect(() => resolveWithoutSymlinks(join(root, "..", "outside"), root)).toThrowError(Refusal);
    });
  });

  describe("resolveSafeWorkspaceRoot", () => {
    it("accepts folders inside home and refuses the rest", () => {
      process.env.HOME = base;
      symlinkSync(outside, join(base, "link-out"));
      mkdirSync(join(base, ".hidden"), { recursive: true });
      expect(resolveSafeWorkspaceRoot("~/b")).toBe(root);
      expect(resolveSafeWorkspaceRoot(join(root, "inner"))).toBe(join(root, "inner"));
      expect(resolveSafeWorkspaceRoot("~/b/not-yet")).toBe(join(root, "not-yet"));
      for (const bad of ["~", base, "~/.hidden", "~/link-out", "~/b/../../outside", "/tmp", "~other/b"]) {
        expect(() => resolveSafeWorkspaceRoot(bad), bad).toThrowError(Refusal);
      }
      expect(() => resolveSafeWorkspaceRoot(42)).toThrowError(Refusal);
    });
  });
});
