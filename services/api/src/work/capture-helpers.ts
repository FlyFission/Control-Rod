import type { Json, WorkConfig } from "../work-types.js";
import { type DataLane, LANE_ORDER, isLane } from "../disclosure.js";
import { Refusal } from "../refusal.js";
import { captureLimits } from "../schemas.js";

export function validate(cfg: WorkConfig, schema: string, value: unknown): void {
  const v = cfg.ajv.getSchema(schema);
  if (!v) throw new Error(`schema ${schema} not loaded`);
  if (!v(value)) {
    const first = v.errors?.[0];
    throw new Refusal(400, "invalid", `${schema}: ${first?.instancePath ?? ""} ${first?.message ?? "invalid"}`);
  }
}

/** The page reads the same generated limits, so neither side accepts what the other refuses. */
export const CAPTURE_LIMITS = captureLimits();
const CAPTURE_SOURCES = ["web", "cli", "voice", "chat"] as const;

/** A stage skill reference without its pack prefix: "pocock:tdd" is "tdd". */
export function bareSkillName(skill: string): string {
  return skill.includes(":") ? skill.slice(skill.indexOf(":") + 1) : skill;
}

export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,150}$/.test(base)) throw new Refusal(400, "invalid", `bad file name ${name}`);
  return base;
}

export function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export type CaptureRequest = { text: string; source: string; lane?: DataLane; checkout?: unknown };

/**
 * Reads a POST /captures body against the shared CaptureRequest schema. A lane that is sent must be a
 * real lane: a misspelt one is refused, so a capture is never left unclassified by a typo.
 */
export function captureRequest(cfg: WorkConfig, body: unknown, fromCli: boolean): CaptureRequest {
  const b = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (typeof b.text !== "string" || !b.text.trim()) throw new Refusal(400, "invalid", "Say what needs doing");
  if (b.lane !== undefined && !isLane(b.lane)) {
    throw new Refusal(400, "invalid", `${JSON.stringify(b.lane)} is not a data lane. Choose one of: ${LANE_ORDER.join(", ")}`);
  }
  if (b.source !== undefined && !(CAPTURE_SOURCES as readonly unknown[]).includes(b.source)) {
    throw new Refusal(400, "invalid", `${JSON.stringify(b.source)} is not a capture source. Use one of: ${CAPTURE_SOURCES.join(", ")}`);
  }
  validate(cfg, "CaptureRequest.json", b);
  const source = fromCli ? "cli" : typeof b.source === "string" ? b.source : "web";
  return { text: b.text, source, ...(b.lane !== undefined ? { lane: b.lane as DataLane } : {}), ...(b.checkout !== undefined ? { checkout: b.checkout } : {}) };
}

export function pendingIntake(capture: Json): boolean {
  return Boolean(capture && (capture.disposition ?? "pending") === "pending");
}

/** A finding path a fix may name: relative, no empty or `..` segment, no backslash or control character. Matches `FindingPath`. */
export function findingPath(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const p = v.trim();
  if (!p || p.length > 512 || p.startsWith("/") || /[\\\u0000-\u001f]/.test(p)) return undefined;
  const segs = p.endsWith("/") ? p.slice(0, -1).split("/") : p.split("/");
  if (segs.some((seg) => seg === "" || seg === "..")) return undefined;
  return p;
}

/** The optional evidence, location and scope a checker may add to a finding. Bad values are dropped. */
export function findingDetail(f: Json): Json {
  const out: Json = {};
  if (typeof f.evidence === "string" && f.evidence.trim()) out.evidence = f.evidence.slice(0, 4000);
  const loc = f.location && typeof f.location === "object" ? f.location : undefined;
  const locPath = findingPath(loc?.path);
  if (locPath) {
    out.location = { path: locPath };
    if (Number.isInteger(loc.line) && loc.line >= 1) out.location.line = loc.line;
  }
  if (Array.isArray(f.scope_paths)) {
    const scope = [...new Set(f.scope_paths.map(findingPath).filter((x: string | undefined): x is string => x !== undefined))].slice(0, 50);
    if (scope.length) out.scope_paths = scope;
  }
  return out;
}

/**
 * The commit the author read, for the checker's brief. The checker has no repository, so it cannot
 * look the commit up; it is told which one the work is about, in full, so it does not ask for more.
 * Null when the author had no checkout or its head is not a commit id.
 */
export function reviewedCommitSection(checkout: Json | null | undefined): string | null {
  const head = checkout?.head;
  if (typeof head !== "string" || !/^[0-9a-f]{40,64}$/.test(head)) return null;
  const repo = typeof checkout?.repo === "string" && checkout.repo ? ` of ${checkout.repo}` : "";
  const branch = typeof checkout?.branch === "string" && checkout.branch ? ` (branch ${checkout.branch})` : "";
  return `## The commit the author read\n\nThe author worked from commit ${head}${repo}${branch}. You do not have the repository. Accept this commit as stated; do not ask for it again.\n`;
}
