import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { command } from "../src/commands/executor.js";
import { appendEvent } from "../src/events.js";
import { digest } from "../src/kernel.js";
import { currentPackage } from "../src/package-read.js";
import { PUBLISH_SEND_BY_MS } from "../src/publish-claim.js";
import { subjectOf } from "../src/subject-read.js";
import { LAND_UNDONE, type PublishTesting, publishAccepted, resumePublishing, undoLanded } from "../src/work-publish.js";
import { type Harness, startHarness } from "./harness.js";

/**
 * What publishing accepted work records and refuses (issue 121). Written against work.ts before the
 * code moved, so a split cannot change it silently: the exact events, in order, who they are by, the
 * outcomes that are final, and when the publisher is never asked. The path through the app, landing,
 * late attempts and the card's text are in signing-policy.test.ts.
 */
type Json = Record<string, any>;
const SYSTEM = { kind: "system" as const, id: "control-plane" };
const HEAD = "a".repeat(40);
const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n";

let h: Harness;
beforeAll(async () => { h = await startHarness({ publishPullRequests: false }); }, 120_000);
afterAll(async () => h?.stop());

/** One accepted card with a finished author run that handed in PATCH, as the accept left it. */
async function accepted(id: string, o: { lane?: string; status?: string; checkout?: boolean; capture?: string; digest?: string } = {}): Promise<void> {
  const capture = o.capture ?? `cap-${id}`;
  const checkout = { repo: "demo", root: "/nowhere", path: "/nowhere/.worktrees/demo/topic", branch: "topic", head: HEAD, common_dir: "/nowhere/demo/.git" };
  await h.admin.query("insert into captures (id, body, created_at) values ($1, $2, now()) on conflict do nothing",
    [capture, JSON.stringify({ text: `Draft ${id}`, ...(o.checkout === false ? {} : { checkout }) })]);
  await h.admin.query("insert into packages (id, revision, status, body, capture_id) values ($1, 0, $2, $3, $4)",
    [id, o.status ?? "accepted", JSON.stringify({ id, revision: 0, title: `Package ${id}`, objective: "Say two", data_lane: o.lane ?? "internal", acceptance_criteria: [] }), capture]);
  await h.admin.query("insert into runs (id, package_id, package_revision, role, round, status, body) values ($1, $2, 0, 'author', 1, 'succeeded', $3)",
    [`R-${id}`, id, JSON.stringify({ trace: { checkout_final: { head: HEAD } } })]);
  await h.admin.query("insert into outputs (run_id, package_id, package_revision, name, sha256, bytes) values ($1, $2, 0, 'changes.patch', $3, $4)",
    [`R-${id}`, id, createHash("sha256").update(PATCH).digest("hex"), Buffer.from(PATCH)]);
  const s = await subjectOf(h.db, (await currentPackage(h.db, id))!);
  await h.admin.query("insert into decisions (id, package_id, package_revision, kind, body) values ($1, $2, 0, 'accept', $3)", [`D-${id}`, id, JSON.stringify({
    kind: "accept", decided_at: "2026-12-30T12:00:00.000Z", actor: SYSTEM,
    subject_digest: { algorithm: "sha256", value: o.digest ?? digest({ ...s.subject, package: { ...s.subject.package, status: "in-verification" } }) },
  })]);
}

/** Every event on the card, oldest first, without the chain's own fields. */
const events = async (id: string) =>
  (await h.db.query<{ body: Json }>("select body from events where body->>'subject' = $1 order by seq", [id])).rows
    .map(({ body }) => ({ type: body.type, actor: body.actor, data: body.data, at: body.at }));
const record = (id: string, type: string, data: Json) => command(h.db, "package.open-pr", (c) => appendEvent(c, type, id, SYSTEM, { revision: 0, ...data }));
/** A publisher that must not be reached. */
const neverAsked = () => vi.fn<NonNullable<PublishTesting["publish"]>>(async () => { throw new Error("the publisher was asked"); });

describe("publishing accepted work", () => {
  // First, while every card here ends without asking the publisher: resuming has no test seam.
  it("resumes the accepted cards that have a checkout when the server starts, and no others", async () => {
    await accepted("WP-RESUME", { lane: "proprietary" });
    await accepted("WP-RESUME-OPEN", { lane: "proprietary", status: "in-verification" });
    await accepted("WP-RESUME-PLAIN", { lane: "proprietary", checkout: false });
    await resumePublishing(h.db);
    expect((await events("WP-RESUME")).map((e) => e.type)).toEqual(["package.pr-not-opened"]);
    expect(await events("WP-RESUME-OPEN")).toEqual([]);
    expect(await events("WP-RESUME-PLAIN")).toEqual([]);
  });

  it("keeps work above the internal lane on its branch, takes no claim, and never tries again", async () => {
    await accepted("WP-LANE", { lane: "proprietary" });
    const publish = neverAsked();
    await publishAccepted(h.db, "WP-LANE", 0, false, { publish });
    await publishAccepted(h.db, "WP-LANE", 0, true, { publish });
    expect(publish).not.toHaveBeenCalled();
    expect(await events("WP-LANE")).toEqual([{
      type: "package.pr-not-opened", actor: SYSTEM, at: expect.any(String),
      data: { revision: 0, reason: "lane", detail: "This work is on the proprietary lane, so it stays on its local branch. Push it yourself when it may leave this computer." },
    }]);
  });

  it.each([
    ["shared", "This request became several cards that share one branch, so no single card's pull request is opened. Push the branch yourself once every card is accepted."],
    ["changed", "The work on record is not exactly what was accepted, so nothing was pushed."],
  ])("ends a %s card under its own claim without asking the publisher, for good", async (reason, detail) => {
    const id = `WP-${reason.toUpperCase()}`;
    await accepted(id, reason === "changed" ? { digest: "0".repeat(64) } : {});
    if (reason === "shared") await accepted(`${id}-TWO`, { capture: `cap-${id}` });
    const publish = neverAsked();
    await publishAccepted(h.db, id, 0, false, { publish });
    await publishAccepted(h.db, id, 0, true, { publish });
    expect(publish).not.toHaveBeenCalled();
    const got = await events(id);
    const claim = got[0]?.data.claim;
    expect(claim).toMatch(/^[0-9a-f-]{36}$/);
    expect(got).toEqual([
      { type: "package.pr-started", actor: SYSTEM, at: expect.any(String), data: { revision: 0, branch: `controlrod/${id}-r0`, claim } },
      { type: "package.pr-not-opened", actor: SYSTEM, at: expect.any(String), data: { revision: 0, reason, detail, claim } },
    ]);
  });

  it("hands the publisher exactly the accepted patch and a send deadline from the claim, then records the pull request once", async () => {
    await accepted("WP-PATCH");
    const publish = vi.fn<NonNullable<PublishTesting["publish"]>>(async (a) => {
      expect(await a.stillAllowed()).toBe(true);
      return { opened: true, url: "https://github.com/example/demo/pull/1", branch: a.publishBranch, head: "b".repeat(40), reused: false };
    });
    await publishAccepted(h.db, "WP-PATCH", 0, false, { publish });
    await publishAccepted(h.db, "WP-PATCH", 0, true, { publish });
    expect(publish).toHaveBeenCalledTimes(1);
    const sent = publish.mock.calls[0]![0];
    const [started, opened, ...rest] = await events("WP-PATCH");
    expect(rest).toEqual([]);
    expect(sent).toMatchObject({
      repo: "demo", root: "/nowhere", path: "/nowhere/.worktrees/demo/topic", boundHead: HEAD, finalHead: HEAD,
      publishBranch: "controlrod/WP-PATCH-r0", title: "Package WP-PATCH", acceptedAt: "2026-12-30T12:00:00.000Z",
      deadline: new Date(started!.at).getTime() + PUBLISH_SEND_BY_MS,
    });
    expect(sent.patch?.toString("utf8")).toBe(PATCH);
    expect(sent.body).toContain("Draft WP-PATCH");
    expect(opened).toEqual({
      type: "package.pr-opened", actor: SYSTEM, at: expect.any(String),
      data: { revision: 0, url: "https://github.com/example/demo/pull/1", branch: "controlrod/WP-PATCH-r0", head: "b".repeat(40), reused: false, claim: started!.data.claim, summary: sent.body },
    });
  });

  it("sends nothing when the accepted patch's bytes changed since they were recorded, and puts the mismatch on record", async () => {
    await accepted("WP-TAMPER");
    await h.admin.query("update outputs set bytes = $1 where run_id = 'R-WP-TAMPER'", [Buffer.from(PATCH.replace("+two", "+six"))]);
    const publish = neverAsked();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await publishAccepted(h.db, "WP-TAMPER", 0, false, { publish });
    } finally {
      log.mockRestore();
    }
    expect(publish).not.toHaveBeenCalled();
    const got = await events("WP-TAMPER");
    expect(got.map((e) => e.type)).toEqual(["package.pr-started", "output.mismatch", "package.pr-not-opened"]);
    expect(got[2]!.data).toEqual({
      revision: 0, reason: "failed", claim: got[0]!.data.claim,
      detail: "Control Rod could not open the pull request: This output changed since it was recorded, so it is not served. The mismatch is on the record. It tries again the next time it starts.",
    });
  });

  it("leaves a live claim alone, and at start takes over only a claim older than this server", async () => {
    await accepted("WP-CLAIM");
    const publish = vi.fn<NonNullable<PublishTesting["publish"]>>(async () => ({ opened: false, reason: "failed", detail: "x" }));
    // Five minutes ago: inside the 15 minute claim, and before this process loaded the module.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() - 5 * 60_000);
      await record("WP-CLAIM", "package.pr-started", { branch: "controlrod/WP-CLAIM-r0", claim: "before" });
    } finally {
      vi.useRealTimers();
    }
    await publishAccepted(h.db, "WP-CLAIM", 0, false, { publish });
    expect(publish).not.toHaveBeenCalled();
    await publishAccepted(h.db, "WP-CLAIM", 0, true, { publish });
    expect(publish).toHaveBeenCalledTimes(1);
    // A claim this server made holds at start too.
    await record("WP-CLAIM", "package.pr-started", { branch: "controlrod/WP-CLAIM-r0", claim: "live" });
    await publishAccepted(h.db, "WP-CLAIM", 0, true, { publish });
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

describe("undoing landed work", () => {
  const landed = { reason: "landed", detail: "", claim: "c", commit: "c".repeat(40), reviewed: "c".repeat(40), branch: "main", merged: false, files: 1 };

  it("refuses work that is not accepted, and accepted work that did not land", async () => {
    await accepted("WP-UNDO-OPEN", { status: "in-verification" });
    await accepted("WP-UNDO-NONE");
    const undo = vi.fn<(a: unknown) => Promise<never>>();
    for (const id of ["WP-NO-SUCH", "WP-UNDO-OPEN", "WP-UNDO-NONE"]) {
      await expect(undoLanded(h.db, "ben", id, { undo })).rejects.toMatchObject({ status: 409, code: "nothing-to-undo", message: "Only accepted work that landed in your repository can be undone." });
    }
    expect(undo).not.toHaveBeenCalled();
  });

  it("records nothing when the repository refuses, takes one press at a time, and names the person", async () => {
    await accepted("WP-UNDO");
    await record("WP-UNDO", "package.pr-not-opened", landed);
    const before = await events("WP-UNDO");
    await expect(undoLanded(h.db, "ben", "WP-UNDO", { undo: async () => ({ undone: false, detail: "Newer work is on top." }) }))
      .rejects.toMatchObject({ status: 409, code: "undo-refused", message: "Newer work is on top." });
    expect(await events("WP-UNDO")).toEqual(before);

    let arrive!: () => void;
    const reached = new Promise<void>((r) => { arrive = r; });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const first = undoLanded(h.db, "ben", "WP-UNDO", { undo: async () => { arrive(); await held; return { undone: true, commit: "d".repeat(40) }; } });
    await reached;
    await expect(undoLanded(h.db, "ben", "WP-UNDO")).rejects.toMatchObject({ status: 409, code: "nothing-to-undo", message: "This work is being undone already." });
    release();
    expect(await first).toEqual({ undone: true, commit: "d".repeat(40) });
    await expect(undoLanded(h.db, "ben", "WP-UNDO")).rejects.toMatchObject({ status: 409, code: "nothing-to-undo", message: "This work was undone already." });
    expect(LAND_UNDONE).toBe("package.land-undone");
    expect((await events("WP-UNDO")).slice(before.length)).toEqual([
      { type: "package.land-undone", actor: { kind: "human", id: "ben" }, at: expect.any(String), data: { revision: 0, commit: "d".repeat(40), landed: "c".repeat(40) } },
    ]);
  });
});
