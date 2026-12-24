import { describe, expect, it } from "vitest";
import {
  acceptedDuringCheck, allEnvironmentFindings, attemptsLine, boardOutcomeLine, checkedBy, decidedLine, decisionHelp, decisionNote, findingsSummary,
  isEnvironmentFinding, pickReport, pullRequestNumber, pullRequestWords, splitFinding, stageItems, stageSentence, whenWords, workPlace,
} from "./cardOutcome.js";
import { FINDINGS, OUTPUTS, acceptDecision, acceptedView, inconclusiveView, D } from "../test/cardOutcomeFixture.js";
import { view } from "../test/fixtures.js";

describe("splitFinding", () => {
  it("moves the path:lines prefix to the location and ends the headline at the first sentence", () => {
    const p = splitFinding(FINDINGS[0]!);
    expect(p.headline.startsWith("Cited repository file paths")).toBe(true);
    expect(p.headline.endsWith("in the pre-check workspace.")).toBe(true);
    expect(p.headline).not.toContain("UX-RECOMMENDATIONS.md:214");
    expect(p.where).toEqual({ path: "out/UX-RECOMMENDATIONS.md", line: 214, text: "out/UX-RECOMMENDATIONS.md:214,230" });
  });
  it("splits the suggested fix at ' Fix: '", () => {
    expect(splitFinding(FINDINGS[0]!).fix).toBe("provide a FlyFission/Control-Rod checkout at the reviewed commit in the checker workspace and re-run node out/work/measure.mjs plus direct source inspection.");
    expect(splitFinding(FINDINGS[2]!).fix).toMatch(/^run git rev-parse HEAD/);
  });
  it("omits the fix when the text has none, and keeps text after the first sentence as 'more'", () => {
    const p = splitFinding({ text: "The totals row is wrong. It sums the header too." });
    expect(p.fix).toBeUndefined();
    expect(p.headline).toBe("The totals row is wrong.");
    expect(p.more).toBe("It sums the header too.");
    expect(p.where).toBeUndefined();
  });
  it("does not split inside a file name or '...' and does not read 'Note:' as a path", () => {
    expect(splitFinding({ text: "Note: crates.io was denied (a, b, ...) so nothing ran." }).headline).toBe("Note: crates.io was denied (a, b, ...) so nothing ran.");
  });
  it("uses the finding's own location when there is no prefix", () => {
    expect(splitFinding({ text: "Bad value.", location: { path: "a/b.ts", line: 9 } }).where).toEqual({ path: "a/b.ts", line: 9, text: "a/b.ts:9" });
    expect(splitFinding({ text: "Bad value.", location: { path: "a/b.ts" } }).where?.text).toBe("a/b.ts");
  });
});

describe("environment classifier", () => {
  it("recognises all three real findings", () => {
    expect(FINDINGS.map(isEnvironmentFinding)).toEqual([true, true, true]);
    expect(allEnvironmentFindings(FINDINGS)).toBe(true);
  });
  it("does not call work findings environmental", () => {
    const real = { text: "Table 2 contradicts figure 3: the totals differ by 40.", evidence: "Saw 120 in the table and 160 in the figure." };
    expect(isEnvironmentFinding(real)).toBe(false);
    expect(isEnvironmentFinding({ text: "The sandbox escape in the loader is real.", evidence: "Line 12 allows ../ paths." })).toBe(false);
    expect(allEnvironmentFindings([FINDINGS[0]!, real])).toBe(false);
    expect(allEnvironmentFindings([])).toBe(false);
  });
});

describe("summaries", () => {
  it("counts by severity", () => {
    expect(findingsSummary(FINDINGS)).toBe("3 findings: 2 major, 1 minor");
    expect(findingsSummary([FINDINGS[2]!])).toBe("1 finding: 1 minor");
    expect(findingsSummary([])).toBe("No findings");
  });
  it("names the checker with the runtime display name", () => {
    expect(checkedBy(inconclusiveView())).toBe("Checked by Antigravity");
    expect(checkedBy({ runs: [], checker_attempts: [] })).toBe("Checked by the checker");
  });
  it("says how many times it was checked", () => {
    expect(attemptsLine(inconclusiveView())).toBe("Checked 3 times, inconclusive each time.");
    expect(attemptsLine(view())).toBeUndefined();
  });
});

describe("report picker", () => {
  it("picks the report, not RESPONSE.md, the patch or work/ files", () => {
    expect(pickReport(OUTPUTS)?.path).toBe("UX-RECOMMENDATIONS.md");
  });
  it("prefers a top-level document and then the first listed; knows pdf and docx", () => {
    const a = (path: string) => ({ path, digest: D("1") });
    expect(pickReport([a("docs/deep.md"), a("top.pdf"), a("z.docx")])?.path).toBe("top.pdf");
    expect(pickReport([a("one.docx"), a("two.md")])?.path).toBe("one.docx");
  });
  it("is undefined when nothing is report-like", () => {
    const a = (path: string) => ({ path, digest: D("1") });
    expect(pickReport([a("changes.patch"), a("RESPONSE.md"), a("work/notes.md"), a("data.csv")])).toBeUndefined();
    expect(pickReport([])).toBeUndefined();
  });
});

describe("pull request words", () => {
  it("opened, opening", () => {
    expect(pullRequestWords({ state: "opened", url: "https://github.com/o/r/pull/12", at: "x" }, false)?.tone).toBe("ok");
    expect(pullRequestWords({ state: "landed", branch: "main", at: "x" }, false)).toEqual({ tone: "ok", text: "Committed to main." });
    expect(pullRequestWords({ state: "landed", branch: "main", undone: true, at: "x" }, false)?.tone).toBe("none");
    expect(pullRequestWords({ state: "held", detail: "Kept on controlrod/x.", at: "x" }, false)).toMatchObject({ tone: "problem", todo: "Kept on controlrod/x." });
    expect(pullRequestWords({ state: "opening", branch: "b1", at: "x" }, false)?.text).toBe("Opening a draft pull request from b1. This page updates when it is done.");
  });
  it("no changes, with and without a report", () => {
    expect(pullRequestWords({ state: "no-changes", at: "x" }, true)?.text).toBe("No pull request. This card produced a report, not code changes, so there was nothing to push.");
    expect(pullRequestWords({ state: "no-changes", at: "x" }, false)?.text).toBe("No pull request. This card produced no code changes, so there was nothing to push.");
  });
  it("the real empty-patch git error reads as no changes, with the raw text only as technical detail", () => {
    const w = pullRequestWords({ state: "not-opened", detail: 'error: No valid patches in input (allow with "--allow-empty")', at: "x" }, true)!;
    expect(w.text).toBe("No pull request. This card produced a report, not code changes, so there was nothing to push.");
    expect(w.text).not.toMatch(/error|patches/);
    expect(w.technical).toMatch(/No valid patches/);
    expect(w.noChanges).toBe(true);
  });
  it("the server's other reasons are said in plain words", () => {
    const d = (detail: string) => pullRequestWords({ state: "not-opened", detail, at: "x" }, false)!;
    expect(d("This work is on the internal lane, so it stays on its local branch. Push it yourself when it may leave this computer.").text).toMatch(/not leaving this computer/);
    expect(d("This request became several cards that share one branch, so no single card's pull request is opened. Push the branch yourself once every card is accepted.").todo).toMatch(/every card is accepted/);
    expect(d("Only a GitHub repository gets a pull request; the work stays on its local branch.").text).toMatch(/Only GitHub repositories/);
  });
  it("a failure says what to do and keeps the detail aside", () => {
    const w = pullRequestWords({ state: "not-opened", detail: "Control Rod could not open the pull request: gh exited 1. It tries again the next time it starts.", at: "x" }, false)!;
    expect(w.tone).toBe("problem");
    expect(w.text).toBe("The pull request could not be opened.");
    expect(w.todo).toMatch(/tries again/);
    expect(w.technical).toMatch(/gh exited 1/);
    const w2 = pullRequestWords({ state: "not-opened", detail: "The checkout is not inside its workspace root.", at: "x" }, false)!;
    expect(w2.todo).toMatch(/Push the branch yourself/);
  });
  it("nothing when there is no record", () => expect(pullRequestWords(undefined, false)).toBeUndefined());
  it("the number and the board line", () => {
    expect(pullRequestNumber("https://github.com/o/r/pull/123")).toBe("123");
    const v = (pr: never) => ({ ...acceptedView(), pull_request: pr });
    expect(boardOutcomeLine(acceptedView())).toBe("Report ready · No pull request: no code changes");
    expect(boardOutcomeLine(v({ state: "opened", url: "https://github.com/o/r/pull/123", at: "x" } as never))).toBe("Report ready · Pull request #123");
    expect(boardOutcomeLine(v({ state: "not-opened", detail: "boom", at: "x" } as never))).toBe("Report ready · Pull request not opened");
    expect(boardOutcomeLine(inconclusiveView())).toBeUndefined();
  });
});

describe("stages and sentences", () => {
  it("lists the real stages with the current one marked", () => {
    const items = stageItems(inconclusiveView(), "software");
    expect(items.map((i) => `${i.label}:${i.state}`)).toEqual(["Ready:done", "Agent working:done", "Being checked:current", "Ready to accept:upcoming", "Accepted:upcoming"]);
  });
  it("adds the reviewer stage for safety work", () => {
    const v = inconclusiveView();
    expect(stageItems({ ...v, package: { ...v.package, grade: "safety" } }, "software")).toHaveLength(6);
  });
  it("marks the skipped stage when accepted during the check, and says so", () => {
    const v = acceptedView();
    expect(acceptedDuringCheck(v)).toBe(true);
    expect(stageItems(v, "software").map((i) => `${i.label}:${i.state}`)).toEqual(["Ready:done", "Agent working:done", "Being checked:done", "Ready to accept:skipped", "Accepted:done"]);
    expect(stageSentence(v)).toBe("You accepted this during the pre-check, so the later review steps were skipped.");
  });
  it("does not claim a skip when the check passed", () => {
    const v = acceptedView();
    const passed = { ...v, pre_check: { ...v.pre_check!, outcome: "pass" as const } };
    expect(acceptedDuringCheck(passed)).toBe(false);
    expect(stageSentence(passed)).toBe("Accepted. The work is done.");
  });
  it("says how many checks the inconclusive result came from", () => {
    const v = inconclusiveView();
    expect(stageSentence({ ...v, checker_attempts: v.checker_attempts!.slice(0, 1) })).toBe("Checked once without a clear result. It is waiting for you.");
  });
  it("says what is happening in each state", () => {
    expect(stageSentence(inconclusiveView())).toBe("Checked 3 times without a clear result. It is waiting for you.");
    const v = view({}, { status: "draft" });
    expect(stageSentence(v)).toMatch(/^This card is ready/);
    expect(stageSentence(view({}, { status: "closed" }))).toBe("This card is closed.");
    expect(stageSentence(view({}, { status: "in-verification" }))).toBe("Waiting for the check to start.");
  });
});

describe("the decision in words", () => {
  const now = new Date(2026, 11, 8, 20, 0);
  it("says when, in the reader's own day", () => {
    expect(whenWords(new Date(2026, 11, 8, 19, 31).toISOString(), now)).toMatch(/^today 7:31\s?PM$/);
    expect(whenWords(new Date(2026, 11, 7, 19, 31).toISOString(), now)).toMatch(/^Dec 7, 7:31\s?PM$/);
  });
  it("says who decided what", () => {
    expect(decidedLine(acceptedView(), now)).toMatch(/^You accepted this with 3 open findings, today 7:31\s?PM$/);
    const closed = view({ decisions: [{ ...acceptDecision(), kind: "reject" }] }, { status: "closed" });
    expect(decidedLine(closed, now)).toMatch(/^You closed this card, today/);
    const byPolicy = { ...acceptedView(), decisions: [{ ...acceptDecision(), kind: "accept" as const, signing_policy: {} as never }] };
    expect(decidedLine(byPolicy, now)).toMatch(/^Your signing policy accepted this, today/);
    expect(decidedLine(view({}, { status: "accepted" }), now)).toBeUndefined();
  });
  it("shows a typed note but never the stand-in text", () => {
    expect(decisionNote(acceptDecision())).toBeUndefined();
    expect(decisionNote({ reason: "Fine for the demo." })).toBe("Fine for the demo.");
  });
  it("says what each choice really does", () => {
    expect(decisionHelp("accept-with-findings", 3)).toBe("Marks this done and records the 3 findings as open. Opens a pull request if there are code changes.");
    expect(decisionHelp("reject", 0)).toBe("Ends this card. It cannot be reopened.");
    expect(decisionHelp("return", 0)).toMatch(/back to Ready/);
  });
});

describe("where the work lives", () => {
  it("reads the branch and folder from the author run", () => {
    expect(workPlace(acceptedView())).toEqual({ branch: "controlrod/ee7c39e3-ux-review", path: "/Volumes/P7/dev/worktrees/cr-ee7c39e3-ux-review" });
    expect(workPlace(view())).toBeUndefined();
  });
});
