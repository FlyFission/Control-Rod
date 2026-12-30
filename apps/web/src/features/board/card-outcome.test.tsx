import { afterEach, describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import type { PackageView, WorkspaceProject } from "../../api/types.js";
import { WorkspaceProjectUser, deleteProject, hydrateServerProjects } from "../../lib/projects.js";
import { acceptedView, inconclusiveView } from "../../test/cardOutcomeFixture.js";
import { BoardReviewDrawer } from "./BoardReviewDrawer.js";
import { cardFactsOf } from "./cardFacts.js";

/** The owner's real card (test/cardOutcomeFixture.ts), through the drawer. */
function serve(v: PackageView, allowed: string[] = []) {
  server.use(
    http.get("*/admin", () => HttpResponse.json({ members: [], registry: { qualifications: [] }, projects: [] })),
    http.get("*/packages/:id/actions", () => HttpResponse.json(allowed.map((command) => ({ command, label: command, allowed: true, signature: "direct" })))),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
    http.get("*/packages/:id/outputs/*", () => new HttpResponse("# Report\n\nHello", { headers: { "Content-Type": "text/markdown" } })),
    http.get("*/packages/:id", () => HttpResponse.json(v)),
  );
}
const open = async () => {
  await renderPage(<BoardReviewDrawer packageId="EE7C39E3-UX-REVIEW" mode="software" onClose={() => {}} />);
  await screen.findByRole("heading", { level: 2, name: "Recommend UI/UX upgrades" });
};
afterEach(() => window.localStorage.clear());

describe("the drawer for a card with no runs of its own", () => {
  it("does not say 'None yet' about the agent runs, since intake already ran", async () => {
    serve({ ...inconclusiveView(), runs: [] });
    await open();
    const row = await screen.findByRole("button", { name: /^.?\s*Agent runs/ });
    expect(row.textContent).toContain("Starts after release");
    expect(row.textContent).not.toContain("None yet");
  });
});

describe("the drawer while the check is inconclusive", () => {
  const choices = ["accept-with-findings", "return", "reject"];

  it("shows where this stands, with the current stage marked", async () => {
    serve(inconclusiveView(), choices);
    await open();
    const where = await screen.findByRole("region", { name: "Where this stands" });
    const stages = within(where).getByText("Workflow stages");
    expect(stages.closest("details")?.open).toBe(false);
    expect(within(where).getByText("3 findings: 2 major, 1 minor").closest("details")).toBeNull();
    await userEvent.setup().click(stages);
    expect(stages.closest("details")?.open).toBe(true);
    const items = within(where).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "✓Ready (done)", "✓Agent working (done)", "●Being checked (you are here)", "○Ready to accept (not yet)", "○Accepted (not yet)",
    ]);
    expect(items[2]!.getAttribute("aria-current")).toBe("step");
    expect(within(where).getByText("Checked 3 times without a clear result. It is waiting for you.")).toBeTruthy();
    // The old, nearly empty "step 3 of 5" box is gone.
    expect(screen.queryByText(/step 3 of 5/)).toBeNull();
  });

  it("keeps scope drift visible before a decision, with the paths in Check result", async () => {
    serve({ ...inconclusiveView(), scope_drift: { round: 2, scope_paths: ["a.md"], outside: ["notes.md"] } }, choices);
    await open();
    const where = await screen.findByRole("region", { name: "Where this stands" });
    expect(within(where).getByText("1 file changed outside the fix scope")).toBeTruthy();
    expect(screen.getByText("notes.md")).toBeTruthy();
    const user = userEvent.setup();
    const check = screen.getByRole("button", { name: /Check result/ });
    await user.click(check);
    expect(screen.queryByText("notes.md")).toBeNull();
    await user.click(within(where).getByRole("button", { name: "Review evidence" }));
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("notes.md")).toBeTruthy();
    expect(within(where).getByText("1 file changed outside the fix scope")).toBeTruthy();
  });

  it("keeps an older pass and its evidence separate from the current version", async () => {
    const v = inconclusiveView();
    serve({ ...v, package: { ...v.package, revision: 1 }, pre_check: { ...v.pre_check!, outcome: "pass" } });
    await open();
    const user = userEvent.setup();
    const check = await screen.findByRole("button", { name: /Check result.*Not run yet/ });
    expect(screen.queryByText(/Ready to accept/, { selector: ".bd-calm-meta" })).toBeNull();
    expect(screen.queryByText("3 findings: 2 major, 1 minor")).toBeNull();
    await user.click(check);
    await user.click(screen.getByText("Earlier check · Version 1"));
    expect(screen.getByRole("list", { name: "Findings" })).toBeTruthy();
  });

  it("explains inconclusive, the environment, the rounds, and what each choice does", async () => {
    serve(inconclusiveView(), choices);
    await open();
    expect(await screen.findByText("It did not find it wrong.")).toBeTruthy();
    expect(screen.getByText("The checker could not confirm this work.")).toBeTruthy();
    expect(screen.queryByText("The check found issues. Accept with a note, or send it back.")).toBeNull();
    expect(screen.getByText(/All 3 findings are about the checking environment, not the work itself\. Sending it back to the agent is unlikely to change them\./)).toBeTruthy();
    expect(screen.queryByText("Checked 3 times, inconclusive each time.")).toBeNull();
    const help = screen.getByRole("list", { name: "What each choice does" });
    expect(within(help).getByText(/Marks this done and records the 3 findings as open\. Opens a pull request if there are code changes\./)).toBeTruthy();
    expect(within(help).getByText(/Ends this card\. It cannot be reopened\./)).toBeTruthy();
    expect(within(help).getByText(/Moves this card back to Ready/)).toBeTruthy();
    // The choices are one click closer: no "Other choices" disclosure to open first.
    expect(screen.getByRole("button", { name: "Close card" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept with findings" }).getAttribute("aria-describedby")).toBe("co-help-accept-with-findings");
  });

  it("reads each finding as a block, with the evidence folded away", async () => {
    serve(inconclusiveView(), choices);
    await open();
    const list = await screen.findByRole("list", { name: "Findings" });
    expect(screen.getByText("Checked by Antigravity. 3 findings: 2 major, 1 minor.")).toBeTruthy();
    expect(screen.queryByText(/checker-agy/)).toBeNull();
    const blocks = within(list).getAllByRole("listitem");
    expect(blocks).toHaveLength(3);
    const first = blocks[0]!;
    expect(within(first).getByText("major")).toBeTruthy();
    expect(first.textContent).toContain("could not be independently verified because no FlyFission/Control-Rod checkout is present in the pre-check workspace.");
    expect(within(first).getByText("out/UX-RECOMMENDATIONS.md:214,230")).toBeTruthy();
    expect(within(first).getByText("Suggested fix:")).toBeTruthy();
    const folded = first.querySelector("details")!;
    expect(folded.open).toBe(false);
    expect(within(first).getByText("What the checker saw")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(within(first).getByText("What the checker saw"));
    expect(folded.open).toBe(true);
    expect(within(first).getByText(/git rev-parse --show-toplevel exited 128/)).toBeTruthy();
    expect(within(first).getByText("out/work/round2-checks.log").className).toContain("co-chip");
    // The finding with no "path:line:" prefix and no location has no Where line.
    expect(within(blocks[2]!).queryByText(/^Where:/)).toBeNull();
  });

  it("does not say the findings are environmental when one is about the work", async () => {
    const v = inconclusiveView();
    serve({ ...v, pre_check: { ...v.pre_check!, findings: [...v.pre_check!.findings, { id: "F-9", severity: "major", text: "Table 2 contradicts figure 3." }] } }, choices);
    await open();
    await screen.findByText("It did not find it wrong.");
    expect(screen.queryByText(/about the checking environment/)).toBeNull();
  });
});

describe("a check another agent took over", () => {
  it("says on the card that the chosen checker was used up and who checked instead", async () => {
    serve({ ...inconclusiveView(), checker_switch: { from: "codex", to: "agy", reason: "usage-limit", until: "2026-12-10T13:43:00Z" } });
    await open();
    expect((await screen.findByRole("note")).textContent).toBe("Codex's usage limit was used up, so Antigravity checked this instead.");
  });
});

describe("the drawer after a practice card is accepted", () => {
  it("ends the practice run with one next step, to Setup, and keeps the report as a secondary button", async () => {
    const v = acceptedView();
    serve(v);
    const practice = { id: v.package.project, name: "Practice", mode: "software", status: "active", repo: "", lane: "public", practice: true, createdAt: "2026-11-28T09:00:00Z" } as unknown as WorkspaceProject;
    hydrateServerProjects("ben", [practice]);
    await renderPage(
      <WorkspaceProjectUser.Provider value="ben">
        <BoardReviewDrawer packageId="EE7C39E3-UX-REVIEW" mode="software" onClose={() => {}} />
      </WorkspaceProjectUser.Provider>,
    );
    const next = await screen.findByRole("group", { name: "Next step" });
    expect(within(next).getByText(/Next: your own code/)).toBeTruthy();
    expect(within(next).getByRole("link", { name: "Open Setup" }).getAttribute("href")).toBe("/setup");
    const out = screen.getByRole("region", { name: "Outcome" });
    expect(within(out).getByRole("button", { name: /^Open the report/ }).className).not.toContain("primary");
    deleteProject("ben", v.package.project);
  });
});

describe("the drawer after accept", () => {
  it("leads with the outcome: who, when, the report, the empty-patch pull request, where the work is", async () => {
    serve(acceptedView());
    await open();
    const out = await screen.findByRole("region", { name: "Outcome" });
    expect(within(out).getByText(/^You accepted this with 3 open findings, (today|[A-Z][a-z]{2} \d+,) .*7:31/)).toBeTruthy();
    expect(within(out).getByRole("button", { name: "Open the report: UX-RECOMMENDATIONS.md" })).toBeTruthy();
    expect(within(out).getByText("No pull request. This card produced a report, not code changes, so there was nothing to push.")).toBeTruthy();
    // The raw git error is not the main text; it sits under a disclosure.
    const tech = out.querySelector("details")!;
    expect(tech.open).toBe(false);
    expect(within(out).getByText("Technical detail")).toBeTruthy();
    expect(within(out).getByRole("button", { name: "Copy branch name" })).toBeTruthy();
    expect(within(out).getByRole("button", { name: "Copy folder path" })).toBeTruthy();
    expect(within(out).getByText("controlrod/ee7c39e3-ux-review")).toBeTruthy();
    // Outcome comes before where-this-stands, and the skip is said once.
    const regions = screen.getAllByRole("region").map((r) => r.getAttribute("aria-labelledby"));
    expect(regions.indexOf("co-outcome-h")).toBeLessThan(regions.indexOf("co-where-h"));
    expect(screen.getAllByText("You accepted this during the pre-check, so the later review steps were skipped.")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Where this stands" }).textContent).toContain("Ready to accept (skipped)");
  });

  it("opens the report in the viewer", async () => {
    serve(acceptedView());
    await open();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Open the report: UX-RECOMMENDATIONS.md" }));
    expect(await screen.findByRole("heading", { level: 2, name: "UX-RECOMMENDATIONS.md" })).toBeTruthy();
  });

  describe("remove the folder once the work is done with it", () => {
    const merged = { state: "opened" as const, url: "https://github.com/FlyFission/Control-Rod/pull/123", branch: "b", at: "2026-12-08T19:32:00Z", watch: { state: "merged" as const, checks: "passing" as const, read_at: "2026-12-08T20:00:00Z" } };

    it("offers it after the pull request merged, saves and removes in one press, and says so", async () => {
      let posted = "";
      serve(acceptedView(merged));
      server.use(http.post("*/packages/:id/remove-folder", ({ params }) => { posted = String(params.id); return HttpResponse.json({ removed: "/w/x", saved: "refs/cr-checkpoints/1" }, { status: 201 }); }));
      await open();
      const out = await screen.findByRole("region", { name: "Outcome" });
      await userEvent.setup().click(within(out).getByRole("button", { name: "Remove folder" }));
      expect(await within(out).findByText("Folder removed. Its files are saved in the repository, and the branch stays.")).toBeTruthy();
      expect(posted).toBe("EE7C39E3-UX-REVIEW");
    });

    it("does not offer it while the pull request is open", async () => {
      serve(acceptedView({ ...merged, watch: { ...merged.watch, state: "open" as const } }));
      await open();
      const out = await screen.findByRole("region", { name: "Outcome" });
      expect(within(out).queryByRole("button", { name: "Remove folder" })).toBeNull();
    });

    it("says a removed folder instead of its path", async () => {
      serve({ ...acceptedView(merged), worktree_removed_at: "2026-12-09T01:00:00Z" });
      await open();
      const out = await screen.findByRole("region", { name: "Outcome" });
      expect(within(out).getByText("Removed. Its files are saved in the repository.")).toBeTruthy();
      expect(within(out).queryByRole("button", { name: "Copy folder path" })).toBeNull();
    });
  });

  it("says an opened pull request, with its link", async () => {
    serve(acceptedView({ state: "opened", url: "https://github.com/FlyFission/Control-Rod/pull/123", branch: "b", at: "2026-12-08T19:32:00Z" }));
    await open();
    const out = await screen.findByRole("region", { name: "Outcome" });
    expect(within(out).getByRole("link", { name: "FlyFission/Control-Rod/pull/123" }).getAttribute("href")).toBe("https://github.com/FlyFission/Control-Rod/pull/123");
  });

  it("shows the pull request's summary, open while it waits and folded once merged", async () => {
    const summary = "## What changed\n\n1 file:\n\n- `src/a.ts` (+3 −1)\n\n## Why\n\n> Make a faster\n\n## Checked by\n\nBlind check: **pass** by codex, 0 findings.";
    const pr = { state: "opened" as const, url: "https://github.com/FlyFission/Control-Rod/pull/123", branch: "b", at: "2026-12-08T19:32:00Z", summary };
    serve(acceptedView(pr));
    await open();
    const out = await screen.findByRole("region", { name: "Outcome" });
    const box = within(out).getByText("Summary before you merge").closest("details")!;
    expect(box.open).toBe(true);
    expect(within(box).getByRole("heading", { name: "What changed" })).toBeTruthy();
    expect(within(box).getByText("src/a.ts")).toBeTruthy();
    expect(within(box).getByText("Make a faster")).toBeTruthy();
  });

  it("folds the summary once the pull request merged", async () => {
    serve(acceptedView({ state: "opened", url: "https://github.com/o/r/pull/1", branch: "b", at: "2026-12-08T19:32:00Z", summary: "## Why\n\nx", watch: { state: "merged", checks: "passing", read_at: "2026-12-08T20:00:00Z" } }));
    await open();
    const out = await screen.findByRole("region", { name: "Outcome" });
    expect(within(out).getByText("Summary before you merge").closest("details")!.open).toBe(false);
  });

  it("says a failed pull request in plain words with what to do, and keeps the raw text aside", async () => {
    serve(acceptedView({ state: "not-opened", detail: "The checkout is not inside its workspace root.", at: "2026-12-08T19:32:00Z" }));
    await open();
    const out = await screen.findByRole("region", { name: "Outcome" });
    expect(within(out).getByText("The pull request could not be opened.")).toBeTruthy();
    expect(within(out).getByText(/Push the branch yourself and open the pull request on GitHub/)).toBeTruthy();
    expect(within(out).getByText("The checkout is not inside its workspace root.").closest("details")).toBeTruthy();
  });

  it("says an opening pull request", async () => {
    serve(acceptedView({ state: "opening", branch: "controlrod/x", at: "2026-12-08T19:32:00Z" }));
    await open();
    expect(await screen.findByText("Opening a draft pull request from controlrod/x…")).toBeTruthy();
  });

  it("has no outcome block on a card still in verification", async () => {
    serve(inconclusiveView());
    await open();
    await screen.findByRole("region", { name: "Where this stands" });
    expect(screen.queryByRole("region", { name: "Outcome" })).toBeNull();
  });
});

describe("the board card line", () => {
  it("says the result of an accepted card, and nothing for one still being checked", () => {
    expect(cardFactsOf(acceptedView(), 0)?.outcome?.text).toBe("Report ready · No pull request: no code changes");
    expect(cardFactsOf(acceptedView({ state: "opened", url: "https://github.com/o/r/pull/123", at: "x" }), 0)?.outcome?.text).toBe("Report ready · Pull request #123");
    expect(cardFactsOf(inconclusiveView(), 0)?.outcome).toBeUndefined();
  });
});
