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

/** The pull request's description: what the card asked for, and who checked it. */
export function prBody(pkg: Json, ver: Json | undefined): string {
  const criteria = Array.isArray(pkg.acceptance_criteria) ? pkg.acceptance_criteria.map((x: unknown) => `- ${String(x)}`).join("\n") : "";
  const checker = ver?.independence?.checker_runtime;
  const checked = ver
    ? `Blind check: **${String(ver.outcome)}**${checker?.provider ? ` by ${String(checker.provider)}${checker.model ? ` (${String(checker.model)})` : ""}` : ""}, ${Array.isArray(ver.findings) ? ver.findings.length : 0} findings.`
    : "No blind check on record.";
  return [
    `Opened by Control Rod after the card **${String(pkg.title ?? pkg.id)}** (${String(pkg.id)} r${String(pkg.revision ?? 0)}) was accepted.`,
    "",
    String(pkg.objective ?? ""),
    "",
    criteria ? `**Acceptance criteria**\n\n${criteria}` : "",
    "",
    checked,
    "",
    "This is a draft: review and merge it when you are happy.",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}
