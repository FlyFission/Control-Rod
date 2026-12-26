#!/usr/bin/env node
// Moves the workflow packs to newer upstream commits and reports what changed.
//
//   node scripts/sync-workflow-packs.mjs --latest              bring every pack to its author's newest commit
//   node scripts/sync-workflow-packs.mjs --latest --dry-run    show what would change and write nothing
//   node scripts/sync-workflow-packs.mjs --latest --pack <id>  one pack only
//   node scripts/sync-workflow-packs.mjs --pack <id> --from <checkout>   a commit you checked out yourself
//
// Runs only when a person asks. Exit code 2 means a stage names a skill the author removed or renamed.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_OUT, addonPacks, checkWorkflows, checkoutHead, generate, packPin, readJson, readManifests, writeJson,
} from "./generate-workflow-packs.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
// Files that name a pack's current commit. Dated reading notes under docs/patterns/ keep the commit they read.
const COMMIT_RECORDS = ["THIRD_PARTY_NOTICES.md", "docs/third-party/register.md", "apps/web/src/lib/workflowSpec.ts"];

function lines(text) {
  return text ? text.replace(/\n$/, "").split("\n") : [];
}

function sharedLines(before, after) {
  // Keep only one row of the longest-common-subsequence table.
  const counts = new Uint32Array(after.length + 1);
  for (const line of before) {
    let diagonal = 0;
    for (let i = 1; i < counts.length; i++) {
      const previous = counts[i];
      counts[i] = line === after[i - 1] ? diagonal + 1 : Math.max(counts[i - 1], previous);
      diagonal = previous;
    }
  }
  return counts[after.length];
}

export function lineCounts(before, after) {
  const oldLines = lines(before);
  const newLines = lines(after);
  const common = sharedLines(oldLines, newLines);
  return { added: newLines.length - common, removed: oldLines.length - common };
}

function skillContent(files) {
  const text = files.get("SKILL.md");
  const frontmatter = text.match(/^---\n([\s\S]*?)^---(?:\n|$)/m);
  if (!frontmatter || frontmatter.index !== 0) return { body: lines(text) };
  const name = frontmatter[1].match(/^name:[ \t]*(.+)$/m)?.[1].trim().replace(/^(['"])(.*)\1$/, "$2");
  const body = lines(text.slice(frontmatter[0].length));
  return { name, body };
}

export function findRenames(before, after, removed, added) {
  const renames = [];
  const candidates = [];
  for (const old of removed) {
    const previous = skillContent(before.get(old));
    for (const next of added) {
      const current = skillContent(after.get(next));
      const sameName = Boolean(previous.name && previous.name === current.name);
      const length = Math.max(previous.body.length, current.body.length);
      const similarity = length ? sharedLines(previous.body, current.body) / length : 0;
      if (sameName || similarity >= 0.6) candidates.push({ old, next, sameName, similarity });
    }
  }
  // Prefer matching names, then the strongest body match. Input order breaks ties.
  candidates.sort((a, b) => Number(b.sameName) - Number(a.sameName) || b.similarity - a.similarity);
  for (const { old, next, sameName } of candidates) {
    if (!removed.has(old) || !added.has(next)) continue;
    removed.delete(old);
    added.delete(next);
    renames.push({ old, next, rule: sameName ? "matching frontmatter name" : "body shares at least 60% of lines" });
  }
  return renames;
}

function snapshot(base, manifest) {
  return new Map(Object.entries(manifest.skills).map(([name, paths]) => {
    const prefix = `reference/${name}/`;
    const files = new Map(paths.map((path) => [path.slice(prefix.length), readFileSync(join(base, path), "utf8")]));
    return [name, files];
  }));
}

function report(pack, oldCommit, newCommit, before, after, unresolved) {
  const removed = new Set([...before.keys()].filter((name) => !after.has(name)));
  const added = new Set([...after.keys()].filter((name) => !before.has(name)));
  const renames = findRenames(before, after, removed, added);
  const renamed = new Map(renames.map(({ old, next }) => [next, old]));
  const sections = [
    `# Workflow pack sync: ${pack}`, "",
    `- Old commit: \`${oldCommit}\``, `- New commit: \`${newCommit}\``, "",
    "## Added", "", ...([...added].map((name) => `- \`${name}\``).concat(added.size ? [] : ["None"])), "",
    "## Removed", "", ...([...removed].map((name) => `- \`${name}\``).concat(removed.size ? [] : ["None"])), "",
    "## Renamed", "",
    ...(renames.length ? renames.map(({ old, next, rule }) => `- \`${old}\` → \`${next}\` (${rule})`) : ["None"]),
    "", "## File changes", "",
  ];
  let anyChanges = false;
  for (const name of [...new Set([...after.keys(), ...removed])].sort()) {
    const oldName = renamed.get(name) ?? name;
    const oldFiles = before.get(oldName) ?? new Map();
    const newFiles = after.get(name) ?? new Map();
    const changes = [];
    for (const path of [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort()) {
      const oldText = oldFiles.get(path);
      const newText = newFiles.get(path);
      if (oldText === newText) continue;
      const { added, removed } = lineCounts(oldText, newText);
      changes.push(`- \`${path}\` +${added} / -${removed}`);
    }
    if (!changes.length) continue;
    sections.push(`### \`${name}\``, "", ...changes, "");
    anyChanges = true;
  }
  if (!anyChanges) sections.push("None", "");
  sections.push("## Stage skills that no longer resolve", "");
  if (unresolved.length) {
    sections.push(...unresolved.map((problem) => `- ${problem}`), "",
      "A person must update the affected `workflow.json` files before merge.");
  } else {
    sections.push("None");
  }
  return `${sections.join("\n")}\n`;
}

export function sync({ pack, from, reportPath, out = DEFAULT_OUT, licenses }) {
  const pinsPath = join(out, "pins.json");
  const pins = readJson(pinsPath);
  const pin = packPin(pins, pack);
  const base = join(out, pack);
  const old = readJson(join(base, "manifest.json"));
  const before = snapshot(base, old);
  pin.commit = checkoutHead(from);
  const next = generate({ pack, from, out, pins, licenses });
  writeJson(pinsPath, pins);

  const errors = [];
  const manifests = readManifests(out, errors);
  const { problems, unresolved } = checkWorkflows(out, manifests, addonPacks(pins));
  const markdown = report(pack, old.commit, next.commit, before, snapshot(base, next), unresolved);
  if (reportPath) writeFileSync(reportPath, markdown);
  else process.stdout.write(markdown);
  if (errors.length || problems.length) throw new Error([...errors, ...problems].join("\nsync-workflow-packs: "));
  return unresolved.length ? 2 : 0;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
}

/** The author's newest commit, fetched into `dir` as bare objects; no upstream file is checked out or run. */
function fetchCommit(upstream, commit, dir) {
  git("init", "-q", "--bare", dir);
  git("-C", dir, "fetch", "-q", "--depth=1", "--no-tags", upstream, commit);
  git("-C", dir, "update-ref", "--no-deref", "HEAD", commit);
}

function recordCommit(before, after) {
  for (const name of COMMIT_RECORDS) {
    const path = join(REPO, name);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    if (text.includes(before)) writeFileSync(path, text.replaceAll(before, after));
  }
}

/** Brings the pinned packs to their authors' newest commits. A pin with a `hold` reason stays where it is. */
export function latest({ pack, dryRun = false, reportPath, out = DEFAULT_OUT }) {
  const pins = readJson(join(out, "pins.json"));
  if (pack) packPin(pins, pack);
  const work = mkdtempSync(join(tmpdir(), "workflow-packs-latest-"));
  const reports = [];
  let status = 0;
  let changed = false;
  try {
    // A dry run does the same work on a copy.
    const target = dryRun ? join(work, "packs") : out;
    const licenses = dryRun ? join(work, "licenses") : undefined;
    if (dryRun) cpSync(out, target, { recursive: true });
    for (const name of pack ? [pack] : Object.keys(pins)) {
      const { upstream, commit, hold } = pins[name];
      const newest = git("ls-remote", upstream, "HEAD").split(/\s/)[0];
      if (!/^[0-9a-f]{40}$/.test(newest)) throw new Error(`${name}: no HEAD commit at ${upstream}`);
      if (newest === commit) {
        console.log(`${name}: up to date`);
        continue;
      }
      if (hold) {
        console.log(`${name}: newer version ${newest.slice(0, 7)} available, held at ${commit.slice(0, 7)}: ${hold}`);
        continue;
      }
      const from = join(work, name);
      fetchCommit(upstream, newest, from);
      const license = git("-C", from, "show", "HEAD:LICENSE").replace(/\r\n?/g, "\n");
      if (license.trim() !== readFileSync(join(out, name, "LICENSE"), "utf8").trim()) {
        throw new Error(`${name}: the author changed LICENSE; read it, then sync this pack with --from`);
      }
      const file = join(work, `${name}.md`);
      status = Math.max(status, sync({ pack: name, from, out: target, licenses, reportPath: file }));
      reports.push(readFileSync(file, "utf8"));
      if (!dryRun) recordCommit(commit, newest);
      changed = true;
      console.log(`${name}: ${dryRun ? "would move" : "moved"} ${commit.slice(0, 7)} to ${newest.slice(0, 7)}`);
    }
    // Brief budgets are measured from the pack files, so they move with them. A stage that no longer
    // resolves cannot be measured; fix its workflow.json first.
    const measure = join(REPO, "scripts/measure-workflow-briefs.mjs");
    if (changed && !dryRun && status === 0 && existsSync(measure)) {
      execFileSync(process.execPath, [measure], { stdio: ["ignore", "ignore", "inherit"] });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (reports.length) {
    if (reportPath) writeFileSync(reportPath, reports.join("\n"));
    else process.stdout.write(`\n${reports.join("\n")}`);
  }
  return status;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      pack: { type: "string" }, from: { type: "string" }, report: { type: "string" },
      latest: { type: "boolean" }, "dry-run": { type: "boolean" },
    } });
    if (values.latest && values.from) throw new Error("--latest fetches the authors' newest commits itself; drop --from");
    if (values["dry-run"] && !values.latest) throw new Error("--dry-run works with --latest");
    process.exitCode = values.latest
      ? latest({ pack: values.pack, dryRun: values["dry-run"], reportPath: values.report })
      : sync({ pack: values.pack, from: values.from, reportPath: values.report });
  } catch (error) {
    console.error(`sync-workflow-packs: ${error.message}`);
    process.exitCode = 1;
  }
}
