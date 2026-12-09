import { useEffect } from "react";
import { http, HttpResponse } from "msw/http";
import { server } from "./server.js";
import { pkg, view } from "./fixtures.js";
import type { ActionDescriptor, OfficeItem, PackageView, Run, WorkPackage } from "../api/types.js";
import { useLiveEvents } from "../lib/live.js";
import { BoardView } from "../features/board/BoardView.js";

/**
 * Seven jobs running at once, in seven different states, served as the board's own reads. The
 * seven-jobs triage test and the keyboard and accessibility test share it, so both look at the same
 * board. Nothing here replaces the board's logic: only the server's answers are faked.
 */

/** A stand-in for the browser's EventSource; the board opens the stream and this says it is live. */
export class FakeSource {
  static last: FakeSource | undefined;
  private listeners = new Map<string, ((m: MessageEvent<string>) => void)[]>();
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener(type: string, fn: (m: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data: unknown = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  close() {}
}

/** The real board, with the live stream opened and reported live, as the board tests do. */
export function SevenJobsBoard() {
  useLiveEvents(true);
  useEffect(() => {
    FakeSource.last?.emit("open");
  }, []);
  return <BoardView />;
}

/** The base diff; each card serves it with its own id in the added line (see sevenDiffOf). */
export const SEVEN_DIFF = "--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n";
/** The diff one card serves, naming that card, so a drawer showing another card's diff is caught. */
export const sevenDiffOf = (id: string) => SEVEN_DIFF.replace("+new", `+new for ${id}`);

/** What the blocked card's check found and where, shown in its drawer as the finding's evidence. */
export const BLOCKED_EVIDENCE = { text: "The new test does not run", evidence: "The test log shows zero tests ran", path: "src/x.test.ts", line: 12 };

/** The folder a card's own worktree is in, so every drawer offers a terminal it never opens. */
export const sevenFolderOf = (id: string) => `/work/.worktrees/app/cr-${id.toLowerCase()}`;

export type SevenJob = {
  id: string;
  title: string;
  /** What the card's line says, as the board words it. */
  next: string;
  tone: "needs" | "wait" | "block" | "ok";
  /** Whether the person has to act (the cards the Needs-you count and N both mean). */
  needsPerson: boolean;
  /** Whether a run is executing on it right now, an author or a check (the cards whose spinner turns). */
  running: boolean;
  /** The column it sits in, by the board's column id. */
  column: "drafting" | "agent-check" | "needs-signature" | "reached";
  /** Output files the card carries; empty when it has none. */
  outputs: string[];
};

/**
 * In package order, which is the order the server lists them. Within a column the two cards that
 * need the person are listed after one that does not, so sorting them up is the board's doing.
 */
export const SEVEN_JOBS: readonly SevenJob[] = [
  { id: "WP-RUN", title: "Running job", next: "Agent working", tone: "wait", needsPerson: false, running: true, column: "drafting", outputs: [] },
  { id: "WP-WAIT", title: "Waiting on budget job", next: "Held: Today's budget is used up", tone: "wait", needsPerson: false, running: false, column: "drafting", outputs: [] },
  { id: "WP-FAIL", title: "Failed job", next: "The agent could not finish. Run it again", tone: "needs", needsPerson: true, running: false, column: "drafting", outputs: [] },
  { id: "WP-CHECK", title: "Checking job", next: "Being checked", tone: "wait", needsPerson: false, running: true, column: "agent-check", outputs: [] },
  { id: "WP-BLOCK", title: "Blocked job", next: "The check found problems with this work", tone: "block", needsPerson: true, running: false, column: "agent-check", outputs: ["patches/blocked.diff"] },
  { id: "WP-DECIDE", title: "Decision job", next: "Accept", tone: "needs", needsPerson: true, running: false, column: "needs-signature", outputs: ["notes/summary.md", "patches/decide.diff"] },
  { id: "WP-DONE", title: "Done job", next: "Accepted", tone: "ok", needsPerson: false, running: false, column: "reached", outputs: ["patches/done.diff"] },
];

const digest = (c: string) => ({ algorithm: "sha256" as const, value: c.repeat(64) });
const run = (over: Partial<Run>): Run =>
  ({ id: "R-1", package_id: "WP-1", package_revision: 0, role: "author", agent_baseline: "a", runtime: { kind: "local", provider: "claude", model: "m" }, round: 1, status: "succeeded", queued_at: "2026-12-05T09:00:00Z", ...over }) as Run;
const accept: ActionDescriptor = { command: "accept", label: "Accept", allowed: true, signature: "direct" };
const office = (kind: OfficeItem["kind"], id: string, title: string): OfficeItem =>
  ({ kind, package_id: id, package_revision: 0, title, detail: "", since: "2026-12-05T10:00:00Z" }) as OfficeItem;

const STATUS: Record<string, WorkPackage["status"]> = {
  "WP-RUN": "in-work",
  "WP-WAIT": "in-work",
  "WP-FAIL": "in-work",
  "WP-CHECK": "in-verification",
  "WP-BLOCK": "in-verification",
  "WP-DECIDE": "in-verification",
  "WP-DONE": "accepted",
};

/** The branch an author run was bound to, and its worktree, so the card can say where the work is. */
export const sevenBranchOf = (id: string) => `issues/${id.toLowerCase()}`;
const checkoutOf = (id: string) => ({ repo: "app", root: "/work/app", path: sevenFolderOf(id), branch: sevenBranchOf(id), head: "abc", git_dir: "/g", common_dir: "/c" });

const RUNS: Record<string, Run[]> = {
  "WP-RUN": [run({ id: "R-run", package_id: "WP-RUN", status: "running", checkout: checkoutOf("WP-RUN") })],
  "WP-WAIT": [run({ id: "R-wait", package_id: "WP-WAIT", status: "queued", waiting_cause: "budget", waiting_reason: "Today's budget is used up", checkout: checkoutOf("WP-WAIT") })],
  "WP-FAIL": [run({ id: "R-fail", package_id: "WP-FAIL", status: "failed", checkout: checkoutOf("WP-FAIL") })],
  "WP-CHECK": [run({ id: "R-check", package_id: "WP-CHECK", role: "pre-check", status: "running" })],
};

const PRE_CHECK: Record<string, PackageView["pre_check"]> = {
  "WP-BLOCK": { schema_version: "0.1.0", package_id: "WP-BLOCK", package_revision: 0, method: "agent-pre-check", verifier: "v", evidence: [{ claim: "The test log was read", status: "pass" }], findings: [{ id: "F-1", severity: "major", text: BLOCKED_EVIDENCE.text, evidence: BLOCKED_EVIDENCE.evidence, location: { path: BLOCKED_EVIDENCE.path, line: BLOCKED_EVIDENCE.line } }], outcome: "fail" } as unknown as PackageView["pre_check"],
  "WP-DECIDE": { schema_version: "0.1.0", package_id: "WP-DECIDE", package_revision: 0, method: "agent-pre-check", verifier: "v", evidence: [], findings: [], outcome: "pass" } as unknown as PackageView["pre_check"],
};

/** Installs the server's answers for the seven jobs, as the board and its drawer read them. */
export function serveSevenJobs() {
  const packages = SEVEN_JOBS.map((j) => ({ ...pkg({ id: j.id, title: j.title, status: STATUS[j.id]! }), mode: "software" as const }));
  server.use(
    http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "ben" })),
    http.get("*/packages", () => HttpResponse.json(packages)),
    http.get("*/office", () => HttpResponse.json([office("dispute", "WP-BLOCK", "Blocked job"), office("accept", "WP-DECIDE", "Decision job")])),
    http.get("*/captures", () => HttpResponse.json([])),
    // An agent is ready, so the board has nothing to say about setup.
    http.get("*/runtimes", () => HttpResponse.json({ reported_at: "2026-12-05T10:00:00Z", pins: [], runtimes: [{ runtime: "claude", ready: true, login_checked: true }] })),
    http.get("*/subscriptions", () => HttpResponse.json({ reported: true, platform: "linux", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] })),
    http.get("*/setup", () => HttpResponse.json({ confirmed: true, seats: [], check_in: "start-and-merge", writing: "focus" })),
    http.get("*/admin", () => HttpResponse.json({ actions: [], members: [{ id: "mem_ben", org_id: "o", user_name: "ben", display_name: "Ben", status: "active" }], registry: { qualifications: [] }, projects: [] })),
    http.get("*/packages/:id/actions", ({ params }) => HttpResponse.json(params["id"] === "WP-DECIDE" ? [accept] : [])),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
    // Every card has a folder and no terminal open yet: each drawer offers one, and the tests never use it.
    http.get("*/packages/:id/terminal", ({ params }) => HttpResponse.json({ folder: sevenFolderOf(String(params["id"])), terminal: null })),
    http.get("*/packages/:id/outputs/*", ({ params }) => new HttpResponse(sevenDiffOf(String(params["id"])), { headers: { "Content-Type": "text/plain" } })),
    http.get("*/packages/:id", ({ params }) => {
      const id = String(params["id"]);
      const job = SEVEN_JOBS.find((j) => j.id === id)!;
      const p = packages.find((x) => x.id === id)!;
      return HttpResponse.json({
        ...view(
          {
            runs: RUNS[id] ?? [],
            outputs: job.outputs.map((path, i) => ({ path, digest: digest("abcdef"[i % 6]!) })),
            ...(PRE_CHECK[id] ? { pre_check: PRE_CHECK[id] } : {}),
          },
          p,
        ),
        originators: ["ben"],
      });
    }),
  );
}
