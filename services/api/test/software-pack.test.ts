import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { readRoleTools } from "../src/sandbox.js";
import { findRoleIn, jobIntakeGuides, packFiles, preCheckRole, roleToolText } from "../src/work.js";
import type { WorkConfig } from "../src/work-types.js";

const repo = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const softwarePack = join(repo, "packs", "software");
const cfg: WorkConfig = { root: repo, ajv: new Ajv2020() };

const PACK_FILE_MAX = 256 * 1024;
const PACK_TOTAL_MAX = 2 * 1024 * 1024;
const PLAYBOOKS = ["bugfix", "feature", "migration"] as const;
const EXPECTED_TEMPLATES = ["bugfix-report.md", "feature-spec-and-summary.md", "migration-plan.md"] as const;
const EXPECTED_TYPICALS = ["bugfix-checklist.json", "feature-checklist.json", "migration-checklist.json"] as const;

function walkEntries(dir: string): string[] {
  const entries: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    entries.push(p);
    if (lstatSync(p).isDirectory()) entries.push(...walkEntries(p));
  }
  return entries;
}

describe("packs/software", () => {
  it("contains only real files and directories within pack size limits (no symlinks)", () => {
    const all = walkEntries(softwarePack);
    expect(all.length).toBeGreaterThan(0);
    let total = 0;
    for (const p of all) {
      const st = lstatSync(p);
      expect(st.isSymbolicLink(), `unexpected symlink: ${p}`).toBe(false);
      if (st.isFile()) {
        expect(st.size, `file too large: ${p}`).toBeLessThanOrEqual(PACK_FILE_MAX);
        total += st.size;
      }
    }
    expect(total).toBeLessThanOrEqual(PACK_TOTAL_MAX);
  });

  it("resolves shared software roles via findRoleIn and preCheckRole", () => {
    const author = findRoleIn(cfg, "software-author");
    expect(author).not.toBeNull();
    expect(author!.packDir).toBe(softwarePack);
    expect(author!.text).toBe(readFileSync(join(softwarePack, "roles", "software-author.md"), "utf8"));
    expect(author!.text).toContain("out/");
    expect(author!.text).toContain("acceptance criterion");
    // The smallest-change ladder (Ponytail, MIT) and its never-cut list reach every software author.
    expect(author!.text).toContain("## The smallest complete change");
    expect(author!.text).toContain("Never cut validation of untrusted input");
    // The after-the-fact simplify pass runs in the same author run, keeps behavior, and may change nothing.
    expect(author!.text).toContain("## Simplify what you wrote, then hand off");
    expect(author!.text).toContain("Never delete, skip or loosen a test or an assertion to make a simplification pass");
    // In a fix round the pass stays inside the files the checker's findings allow, so tidying never costs a round.
    expect(author!.text).toContain("inside the files the fix may change");
    expect(author!.text).toContain("no new import or dependency");
    expect(author!.text).toContain("If nothing truly gets simpler, change nothing.");

    // Family fallback: software-author -> software -> software-pre-check
    const checker = preCheckRole(cfg, "software-author");
    expect(checker).toBe(readFileSync(join(softwarePack, "roles", "software-pre-check.md"), "utf8"));
    expect(checker).toContain("inputs/deliverables/");
    expect(checker).toContain("Never edit or fix the deliverables yourself");
    // Lean findings are minor, so a bigger-than-needed change is named but never fails the check alone.
    expect(checker).toContain("These findings do not stop a pass.");
    // A changed expected test result in a behavior-preserving change is a real defect, not a lean note.
    expect(checker).toMatch(/deleted, skipped or loosened.{0,60}`major`.{0,400}moved, renamed or newly added is not this\. If you cannot see how the tests changed, say nothing/s);
    expect(preCheckRole(cfg, "software-bugfix")).toBe(checker);

    // Job intake.md files must never mask the top-level intake role.
    const intake = findRoleIn(cfg, "intake");
    expect(intake?.packDir).toBe(join(repo, "packs", "general"));
  });

  it("resolves software-author tools cleanly for author and pre-check runs", () => {
    const pkg = { agent_assignment: [{ role: "software-author" }] };
    const authorTools = roleToolText(cfg, { role: "author" }, pkg);
    expect(authorTools).toBe(readFileSync(join(softwarePack, "roles", "software-author.tools.md"), "utf8"));

    const parsed = readRoleTools(authorTools);
    expect(parsed.malformed).toEqual([]);
    expect(parsed.hosts).toEqual([]);
    expect(parsed.tools).toEqual(expect.arrayContaining(["Read", "Write", "Edit", "Glob", "Grep"]));

    // File and formatting commands are allowed; shells, env, network tools and anything that opens apps are not.
    const bash = parsed.tools.filter((t) => t.startsWith("Bash(")).map((t) => t.slice(5, -3));
    expect(bash).toEqual(expect.arrayContaining(["git", "pnpm", "ls", "cat", "mv", "mkdir", "gofmt", "tsc", "vitest", "turbo", "make"]));
    for (const never of ["env", "printenv", "sh", "bash", "zsh", "sudo", "curl", "wget", "ssh", "open", "osascript"]) expect(bash, never).not.toContain(never);
    expect(parsed.tools.every((t) => /^(Read|Write|Edit|Glob|Grep|Bash\([a-z0-9]+:\*\))$/.test(t))).toBe(true);

    const checkerTools = roleToolText(cfg, { role: "pre-check" }, pkg);
    expect(checkerTools).not.toMatch(/^\s*network\s*:/im);
    expect(readRoleTools(checkerTools).hosts).toEqual([]);
  });

  it("ships all templates and typicals via packFiles(findRoleIn(cfg, 'software-author')!.packDir)", () => {
    const author = findRoleIn(cfg, "software-author");
    expect(author).not.toBeNull();
    const files = packFiles(author!.packDir);
    const names = files.map((f) => f.name);

    expect(names).toEqual([
      ...EXPECTED_TEMPLATES.map((t) => `pack/templates/${t}`),
      ...EXPECTED_TYPICALS.map((t) => `pack/typicals/${t}`),
    ]);

    for (const f of files) {
      const rel = f.name.replace(/^pack\//, "");
      const disk = readFileSync(join(author!.packDir, rel));
      expect(Buffer.from(f.content_base64, "base64").equals(disk)).toBe(true);
      if (rel.endsWith(".json")) {
        const parsed = JSON.parse(disk.toString("utf8")) as Record<string, unknown>;
        expect(parsed.role).toBe("software-author");
        expect(typeof parsed.typical).toBe("string");
      }
    }
  });

  it("exposes depth-2 intake guides for every software playbook via jobIntakeGuides", () => {
    const guides = jobIntakeGuides(cfg);
    for (const playbook of PLAYBOOKS) {
      const p = join(softwarePack, playbook, "roles", "intake.md");
      expect(existsSync(p)).toBe(true);
      const expected = `## Job guidance: software/${playbook}\n\n${readFileSync(p, "utf8")}`;
      expect(guides).toContain(expected);
    }
  });
});
