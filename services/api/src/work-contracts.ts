import { createHash } from "node:crypto";
import { digest } from "./kernel.js";
import type { Json } from "./work-types.js";

export function overrideChallenge(subjectDigest: string, revision: number, runId: string, nonce: string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(`${subjectDigest}|override-independence|${revision}|${runId}|${nonce}`).digest());
}

export function recheckChallenge(subjectDigest: string, revision: number, deliverable: string, nonce: string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(`${subjectDigest}|recheck-override|${revision}|${deliverable}|${nonce}`).digest());
}

/** Strong ETag of a draft: its content digest, quoted. Any change to the draft changes it. */
export function draftEtag(body: Json): string {
  return `"${digest(body)}"`;
}

/** The branch only this package revision publishes to. */
export function publishBranchOf(id: string, revision: number): string {
  return `controlrod/${id.replace(/[^A-Za-z0-9._-]+/g, "-")}-r${revision}`;
}

/**
 * A run asked for one model and the runtime said it used another. A dated variant of the
 * requested name counts as the same model. "default" asks for nothing, so nothing can differ.
 */
export function modelMismatch(trace: Json): { requested: string; reported: string } | null {
  const requested = String(trace?.requested_model ?? "");
  const reported = String(trace?.reported_model ?? "");
  if (!requested || requested === "default" || !reported) return null;
  return reported === requested || reported.startsWith(`${requested}-`) ? null : { requested, reported };
}

export function decisionChallenge(subjectDigest: string, kind: string, revision: number, nonce: string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(`${subjectDigest}|${kind}|${revision}|${nonce}`).digest());
}

/**
 * A failed check's findings, split into what the next round must fix (major and critical) and what it
 * may leave. A "Not checkable here" note is about the check, so it is never must-fix. With nothing
 * major or critical among them, every finding is must-fix: something still failed the check.
 */
export function splitFindings(findings: Json[]): { must: Json[]; optional: Json[] } {
  const blocks = (f: Json) => ["major", "critical"].includes(String(f?.severity)) && !/^\s*Not checkable here\b/i.test(String(f?.text ?? ""));
  const must = findings.filter(blocks);
  return must.length ? { must, optional: findings.filter((f) => !blocks(f)) } : { must: findings, optional: [] };
}

/** The union of the files a fix may change, from the findings that name any. Sorted. */
export function fixScope(findings: Json[] | undefined): string[] {
  const all = new Set<string>();
  for (const f of findings ?? []) for (const p of Array.isArray(f.scope_paths) ? f.scope_paths : []) all.add(String(p));
  return [...all].sort();
}

/** True when a changed path is one of the scope paths or sits under one as a folder. */
function inScope(path: string, scope: string[]): boolean {
  return scope.some((s) => path === s || path.startsWith(s.endsWith("/") ? s : `${s}/`));
}

/** Paths whose bytes differ between two output sets, including ones added or removed. Sorted. */
export function changedPaths(before: { name: string; sha256: string }[], after: { name: string; sha256: string }[]): string[] {
  const a = new Map(before.map((o) => [o.name, o.sha256]));
  const b = new Map(after.map((o) => [o.name, o.sha256]));
  const names = new Set([...a.keys(), ...b.keys()]);
  return [...names].filter((n) => a.get(n) !== b.get(n)).sort();
}

/** Changed paths that fall outside the scope. An empty scope reports nothing: no scope was set. */
export function outsideScope(changed: string[], scope: string[]): string[] {
  return scope.length ? changed.filter((p) => !inScope(p, scope)) : [];
}

/** One changed file in a pull request's summary, counted from the published patch. */
export type ChangedFile = { path: string; added: number; removed: number; binary?: true };

/** The most files the summary names; the rest are counted. */
const SUMMARY_FILES = 15;

/** One trailer value: a single line, no control characters, bounded. */
function trailerValue(v: unknown, max = 120): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** "provider (model)", the provider alone when no model is on record, or "" when the run named no provider. */
export function agentName(rt: Json | undefined): string {
  const model = String(rt?.model ?? "");
  return nameWith(rt, model === "default" ? "" : model);
}

function nameWith(rt: Json | undefined, rawModel: unknown): string {
  const provider = trailerValue(rt?.provider, 40);
  if (!provider || provider === "any") return "";
  const model = trailerValue(rawModel, 80);
  return model && model !== "any" ? `${provider} (${model})` : provider;
}

/** The agent that did a run, with the model the runtime said it used, else the one the run asked for. */
export function ranAs(run: Json | undefined): string {
  return agentName({ ...run?.runtime, model: run?.trace?.reported_model || run?.runtime?.model });
}

/**
 * Git trailers on the commit Control Rod builds for accepted work: which card, which agent wrote it,
 * which agent checked it and what it said, how it was accepted, and the digest the acceptance signed.
 * Every value comes from records already kept, so a retry rebuilds the very same commit. Anyone can
 * read them with `git log --format=%(trailers)` and look the card up in the audit export.
 * `asBefore` gives the words used before these lines named the model that ran (they said "default"),
 * so a retry still finds a commit made then.
 */
export function commitTrailers(input: { pkg: Json; author?: Json; ver?: Json; decision?: Json; subjectDigest?: string }, asBefore = false): string {
  const name = (rt: Json | undefined) => (asBefore ? nameWith(rt, rt?.model) : agentName(rt));
  const lines: string[] = [];
  const add = (key: string, value: string) => { if (value) lines.push(`${key}: ${value}`); };
  add("Control-Rod-Card", `${trailerValue(input.pkg.id, 60)} r${trailerValue(input.pkg.revision ?? 0, 10)}`);
  add("Control-Rod-Author", asBefore ? name(input.author?.runtime) : ranAs(input.author));
  const ver = input.ver;
  if (ver) {
    const checker = name(ver.independence?.checker_runtime);
    const findings = Array.isArray(ver.findings) ? ver.findings.length : 0;
    add("Control-Rod-Check", `${trailerValue(ver.outcome, 30) || "no outcome"}${checker ? ` by ${checker}` : ""}, ${findings} ${findings === 1 ? "finding" : "findings"}`);
  } else {
    add("Control-Rod-Check", "none on record");
  }
  const kind = trailerValue(input.decision?.kind, 40);
  const decisionId = trailerValue(input.decision?.id, 80);
  add("Control-Rod-Accepted", kind && decisionId ? `${kind}, decision ${decisionId}` : kind);
  if (/^[0-9a-f]{64}$/.test(input.subjectDigest ?? "")) add("Control-Rod-Subject", `sha256:${input.subjectDigest}`);
  return lines.join("\n");
}

/** The longest sentence the summary takes from the writer, as the guide asks for (questions.ts SUMMARY_GUIDE). */
export const SUMMARY_CHARS = 120;

/**
 * The writer's sentence on what changed, from its SUMMARY.txt: the first line with words in it, cut to
 * length, as plain text. It goes into a pull request, so nothing in it may notify a person, link or
 * close an issue, load an image or format the page.
 */
export function writerSentence(text: string): string {
  const line = text.split(/\r?\n/).map((l) => trailerValue(l, 2000)).find(Boolean) ?? "";
  const plain = line
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "")
    .replace(/\bGH-(?=\d)/gi, "")
    .replace(/#(?=\d)|@/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut = plain.length > SUMMARY_CHARS ? `${plain.slice(0, SUMMARY_CHARS - 1).trimEnd()}…` : plain;
  return cut.replace(/[\\`*_[\]<>~|&]/g, "\\$&");
}

/**
 * The pull request's description, which is also the card's summary before merge: what changed, why,
 * who checked it, and the card. `idea` is the request the card came from, `files` the published patch's
 * files, `said` the writer's own sentence (writerSentence) and `tests` Control Rod's own test run.
 */
export function prBody(pkg: Json, ver: Json | undefined, extra: { idea?: string; files?: ChangedFile[]; author?: string; said?: string; tests?: string } = {}): string {
  const criteria = Array.isArray(pkg.acceptance_criteria) ? pkg.acceptance_criteria.map((x: unknown) => `- ${String(x)}`).join("\n") : "";
  const checker = agentName(ver?.independence?.checker_runtime);
  const checked = ver
    ? `Blind check: **${String(ver.outcome)}**${checker ? ` by ${checker}` : ""}, ${Array.isArray(ver.findings) ? ver.findings.length : 0} findings.`
    : "No blind check on record.";
  // What the checker caught, in its own words, first three only; the card holds the rest.
  const findings = Array.isArray(ver?.findings) ? (ver.findings as Json[]) : [];
  const caught = findings.slice(0, 3).map((f) => `- ${String(f.severity ?? "note")}: ${String(f.text ?? "").replace(/\s+/g, " ").slice(0, 200)}`);
  if (findings.length > 3) caught.push(`- and ${findings.length - 3} more on the card`);
  const files = extra.files ?? [];
  const named = files.slice(0, SUMMARY_FILES).map((f) => `- \`${f.path}\` ${f.binary ? "(binary)" : `(+${f.added} −${f.removed})`}`);
  if (files.length > SUMMARY_FILES) named.push(`- and ${files.length - SUMMARY_FILES} more files`);
  const idea = (extra.idea ?? "").trim().slice(0, 600);
  return [
    "## What changed",
    "",
    ...(extra.said ? [`In the writer's words: ${extra.said}`, ""] : []),
    files.length ? `${files.length} ${files.length === 1 ? "file" : "files"}:` : "No file list on record.",
    "",
    ...named,
    "",
    "## Why",
    "",
    ...(idea ? [idea.split(/\r?\n/).map((l) => `> ${l}`).join("\n"), ""] : []),
    String(pkg.objective ?? ""),
    "",
    "## Checked by",
    "",
    checked,
    "",
    `Tests: ${extra.tests ?? "none on record."}`,
    ...(extra.author ? ["", `Written by ${extra.author}.`] : []),
    "",
    ...caught,
    "",
    "## Card",
    "",
    `Opened by Control Rod after the card **${String(pkg.title ?? pkg.id)}** (${String(pkg.id)} r${String(pkg.revision ?? 0)}) was accepted.`,
    "",
    criteria ? `**Acceptance criteria**\n\n${criteria}` : "",
    "",
    "This is a draft: review and merge it when you are happy.",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}
