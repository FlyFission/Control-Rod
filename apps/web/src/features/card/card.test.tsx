import { afterEach, describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import type { NormalizedEvent, PackageView, Run } from "../../api/types.js";
import { view } from "../../test/fixtures.js";
import { server } from "../../test/server.js";
import { USAGE_INCOMPLETE, USAGE_UNAVAILABLE, attestationLines, noteKey, readAllRunEvents, stopState, sumUsage, type SeqEvent } from "../../lib/usage.js";
import { CardView, laterRevision, tabForHash } from "./CardView.js";
import { resumeLink, resumeNote } from "./ResumeCard.js";
import { defaultRun } from "./Activity.js";

/** Board redesign M5: the card view and its honest Activity tab. */

const run = (over: Partial<Run> = {}): Run => ({
  schema_version: "0.1.0", id: "R-1", package_id: "WP-0001", package_revision: 1, role: "author", agent_baseline: "author-claude",
  runtime: { kind: "local", provider: "claude", model: "any" }, round: 1, status: "succeeded", queued_at: "2026-11-02T10:00:00Z", ...over,
});
const use = (over: Partial<NormalizedEvent> = {}): NormalizedEvent => ({ kind: "usage", at: "2026-11-02T10:00:00Z", ...over });
const seq = (events: NormalizedEvent[], from = 1): SeqEvent[] => events.map((event, i) => ({ seq: from + i, event }));

afterEach(() => sessionStorage.clear());

describe("sumUsage", () => {
  it("sums step events when none is cumulative", () => {
    expect(sumUsage([use({ input_tokens: 10, output_tokens: 1 }), use({ input_tokens: 20, output_tokens: 2 })])).toEqual({ reported: true, input: 30, output: 3 });
  });

  it("counts only the cumulative event when there is one, never adding the steps to it", () => {
    expect(sumUsage([use({ input_tokens: 10 }), use({ input_tokens: 20 }), use({ input_tokens: 25, cumulative: true })]).input).toBe(25);
  });

  it("counts only the last of two cumulative events", () => {
    expect(sumUsage([use({ input_tokens: 5, cumulative: true }), use({ input_tokens: 40, cumulative: true })]).input).toBe(40);
  });

  it("omits a figure a counted event did not carry, and still shows the rest", () => {
    const t = sumUsage([use({ input_tokens: 1, output_tokens: 1, cached_tokens: 3 }), use({ input_tokens: 2, output_tokens: 2 })]);
    expect(t).toEqual({ reported: true, input: 3, output: 3 });
  });

  it("withholds totals when an event was not kept, the feed was cut, or a page failed", () => {
    expect(sumUsage([use({ input_tokens: 1 }), { kind: "dropped", at: "t", dropped: 3 }])).toEqual({ reported: false, withheld: USAGE_INCOMPLETE });
    expect(sumUsage([{ seq: 20001, event: use({ input_tokens: 1 }) }])).toEqual({ reported: false, withheld: USAGE_INCOMPLETE });
    expect(sumUsage([use({ input_tokens: 1 })], { failed: true })).toEqual({ reported: false, withheld: USAGE_UNAVAILABLE });
  });

  it("says nothing was reported for a run with no usage events", () => {
    expect(sumUsage([{ kind: "message", at: "t", text: "hi" }])).toEqual({ reported: false });
  });
});

describe("readAllRunEvents", () => {
  const pages = (fail?: number) => {
    const calls: number[] = [];
    // 4,500 events: usage on the second and third pages.
    const all = seq(Array.from({ length: 4500 }, (_, i) => (i === 2500 ? use({ input_tokens: 7 }) : i === 4400 ? use({ input_tokens: 8 }) : { kind: "message" as const, at: "t", text: "x" })));
    const fetchPage = async (_p: string, _r: string, after = 0) => {
      calls.push(after);
      if (fail !== undefined && calls.length === fail) throw new Error("boom");
      return { events: all.filter((e) => e.seq > after).slice(0, 2000) };
    };
    return { calls, fetchPage };
  };

  it("reads page after page from the last seq and totals across all of them", async () => {
    const p = pages();
    const read = await readAllRunEvents("WP-0001", "R-1", p.fetchPage);
    expect(p.calls).toEqual([0, 2000, 4000]);
    expect(read.failed).toBe(false);
    expect(sumUsage(read.events).input).toBe(15);
  });

  it("shows no totals when a page fails", async () => {
    const p = pages(3);
    const read = await readAllRunEvents("WP-0001", "R-1", p.fetchPage);
    expect(read.failed).toBe(true);
    expect(sumUsage(read.events, { failed: read.failed })).toEqual({ reported: false, withheld: USAGE_UNAVAILABLE });
  });
});

describe("attestation and stop", () => {
  it("shows every mandatory claim as not established when the run carries no attestation", () => {
    const lines = attestationLines(run());
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.result === "not established")).toBe(true);
  });

  it("reads a recorded claim's result, and an unverifiable one as not established", () => {
    const r = { ...run(), isolation_attestation: { claims: [
      { claim: "Agent actions have no network", result: "observed" },
      { claim: "Agent writes stay in the workspace", result: "refuted" },
      { claim: "Agent actions cannot read the login folders", result: "unverifiable" },
    ] } } as Run;
    expect(Object.fromEntries(attestationLines(r).map((l) => [l.claim, l.result]))).toEqual({
      "Agent actions cannot read the login folders": "not established",
      "Agent actions have no network": "observed",
      "Agent writes stay in the workspace": "refuted",
    });
  });

  it("shows Stopping until the daemon confirms, then the recorded outcome, including outcome unknown", () => {
    expect(stopState(run({ status: "running" }))).toBeNull();
    expect(stopState(run({ status: "running", stop_requested_at: "2026-11-02T10:01:00Z" }))).toEqual({ label: "Stopping", final: false });
    expect(stopState(run({ status: "stopped", stop_requested_at: "2026-11-02T10:01:00Z" }))).toEqual({ label: "Stopped", final: true });
    expect(stopState(run({ status: "lost", stop_requested_at: "t", outcome_unknown: { since: "t", reason: "No word from the daemon." } }))?.label).toBe("Outcome unknown");
  });

  it("opens on the live run, otherwise the latest", () => {
    const old = run({ id: "R-1", queued_at: "2026-11-02T10:00:00Z", status: "running" });
    const latest = run({ id: "R-2", queued_at: "2026-11-02T11:00:00Z", status: "failed" });
    expect(defaultRun([latest, old])?.id).toBe("R-1");
    expect(defaultRun([old, { ...latest }].map((r) => ({ ...r, status: "succeeded" as const })))?.id).toBe("R-2");
  });
});

describe("tabs and revisions", () => {
  it("opens the tab that holds a linked section", () => {
    expect(tabForHash("decide")).toBe("review");
    expect(tabForHash("criteria")).toBe("plan");
    expect(tabForHash("runs")).toBe("evidence");
    expect(tabForHash("")).toBeUndefined();
  });

  it("knows a revision that followed a return", () => {
    const decided = (rev: number): PackageView =>
      view({ decisions: [{ id: "D-1", kind: "return", package_revision: 1, actor: { kind: "person", id: "ana" }, decided_at: "t", subject_digest: { algorithm: "sha256", value: "0".repeat(64) } } as never] }, { revision: rev });
    expect(laterRevision(decided(2))).toBe(true);
    expect(laterRevision(view({}, { revision: 1 }))).toBe(false);
  });
});

async function renderCard(v: PackageView, events: SeqEvent[] = [], path = "/packages/WP-0001", actions: object[] = [{ command: "reject", label: "Reject", allowed: true, signature: "direct" }]) {
  Element.prototype.scrollIntoView = () => {};
  server.use(
    http.get("*/packages/WP-0001", () => HttpResponse.json(v)),
    http.get("*/packages/WP-0001/actions", () => HttpResponse.json(actions)),
    http.get("*/packages/WP-0001/person-verifications", () => HttpResponse.json([])),
    http.get("*/packages/WP-0001/preparation", () => HttpResponse.json({}, { status: 404 })),
    http.get("*/packages/WP-0001/runs/:runId/events", () => HttpResponse.json({ events })),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const page = createRoute({ getParentRoute: () => root, path: "/packages/$id", component: () => <CardView id="WP-0001" /> });
  const board = createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Board</p> });
  const router = createRouter({ routeTree: root.addChildren([page, board]), history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("card view", () => {
  it("carries only a card and revision hint on the original HTTPS host", () => {
    const now = Date.now();
    expect(resumeLink("https://work.example:8443/chat?secret=x#runs", "WP-0001", 2, now))
      .toBe("https://work.example:8443/packages/WP-0001#resume-2-" + now);
    for (const host of ["http://work.example", "https://localhost.", "https://app.localhost", "https://127.0.0.1", "https://[::1]", "null"])
      expect(resumeLink(host, "WP-0001", 1)).toBeUndefined();
    expect(resumeLink("https://work.example", "../other", 0)).toBeUndefined();
    expect(resumeNote("resume-2-" + now, 2, now)).toContain("Showing version 3");
    expect(resumeNote("resume-2-" + now, 2, now + 31 * 60_000)).toContain("out of date");
    expect(resumeNote("resume-2-foo", 2, now)).toBeUndefined();
  });

  it("shows the current authorized version with a warning when the shared card changed", async () => {
    await renderCard(view({ runs: [] }, { status: "draft", revision: 3 }), [], "/packages/WP-0001#resume-0-" + Date.now());
    expect(await screen.findByText(/changed from version 1 to 4/)).toBeTruthy();
    expect(screen.getByText(/search for WP-0001/)).toBeTruthy();
  });

  it("opens on Activity with honest usage, the claims and no cost", async () => {
    const v = view({ runs: [run({ status: "running" })] }, { status: "in-work", revision: 1 });
    await renderCard(v, seq([{ kind: "message", at: "t", text: "Reading the brief" }, use({ input_tokens: 12, output_tokens: 4 })]));
    expect(await screen.findByRole("tab", { name: "Activity", selected: true })).toBeTruthy();
    expect(await screen.findByText("Reading the brief")).toBeTruthy();
    const usage = screen.getByRole("region", { name: "Usage" });
    expect(within(usage).getByText("12 tokens")).toBeTruthy();
    expect(within(usage).getByText("not reported")).toBeTruthy();
    expect(within(usage).getByText(/Cost not reported/)).toBeTruthy();
    expect(screen.getAllByText("not established")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("shows an agent's open question at the top, so Open and answer from the Inbox lands on it", async () => {
    const v = { ...view({ runs: [run()] }, { status: "in-work", revision: 1 }), question: { package_id: "WP-0001", revision: 1, round: 1, run_id: "R-1", asked_at: "2026-11-02T10:00:00Z", question: "Metric or imperial?", options: [{ label: "Metric", consequence: "SI" }, { label: "Imperial", consequence: "US" }], recommended: 0 } } as PackageView;
    await renderCard(v, [], "/packages/WP-0001#question");
    const section = await screen.findByRole("region", { name: "What needs you" });
    expect(section.querySelector("#question")).toBeTruthy();
    expect(within(section).getByText("An agent asked you: Metric or imperial?")).toBeTruthy();
    expect(within(section).getByRole("button", { name: /Metric/ })).toBeTruthy();
  });

  it("says usage was not reported for a run without usage events", async () => {
    await renderCard(view({ runs: [run()] }, { status: "in-verification", revision: 1 }), seq([{ kind: "message", at: "t", text: "done" }]));
    expect(await screen.findByText("Usage not reported.")).toBeTruthy();
  });

  it("shows Stopping while a stop is unconfirmed", async () => {
    await renderCard(view({ runs: [run({ status: "running", stop_requested_at: "2026-11-02T10:01:00Z" })] }, { status: "in-work", revision: 1 }));
    expect(await screen.findByText(/Stopping since/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("keeps the note for the next run in session storage, keyed by package and revision", async () => {
    await renderCard(view({ runs: [] }, { status: "in-verification", revision: 3 }));
    const box = await screen.findByRole("textbox", { name: "Note for the next run" });
    await userEvent.type(box, "Use the 2026 rates");
    expect(sessionStorage.getItem(noteKey("WP-0001", 3))).toBe("Use the 2026 rates");
    expect(screen.getByText(/send it a note from the card on the board/)).toBeTruthy();
  });

  it.each([
    ["none", false],
    ["direct", true],
  ])("leads with one set of choices, above the tabs, and opens what signing records only for a passkey (%s)", async (signature, open) => {
    await renderCard(view({ runs: [] }, { status: "in-verification", revision: 1 }), [], undefined, [{ command: "reject", label: "Reject", allowed: true, signature }]);
    const step = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("#decide");
      if (!el) throw new Error("not loaded");
      return el;
    });
    await waitFor(() => expect(within(step).getByRole("button", { name: "Other choices" })).toBeTruthy());
    await userEvent.click(within(step).getByRole("button", { name: "Other choices" }));
    // One button for each choice on the whole page, not one in the head and one in a tab.
    expect(screen.getAllByRole("button", { name: "Close card" })).toHaveLength(1);
    expect(step.compareDocumentPosition(screen.getByRole("tablist")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(step).getByText("What a decision here records").closest("details")!.open).toBe(open);
    expect(within(step).getByText("Signing readout")).toBeTruthy();
  });

  it("says in plain words that the project's tests failed, with sending it back as the step", async () => {
    const failed = run({ status: "succeeded", tests: { outcome: "failed", command: ["pnpm", "test"] } } as never);
    await renderCard(view({ runs: [failed] }, { status: "in-verification", revision: 1 }), [], undefined, ["return", "reject"].map((command) => ({ command, label: command, allowed: true, signature: "none" })));
    const step = await screen.findByRole("region", { name: "What needs you" });
    expect(within(step).getByText(/The project's tests failed on the agent's work/)).toBeTruthy();
    expect(await within(step).findByRole("button", { name: "Send back with a note" })).toBeTruthy();
  });

  it("moves between tabs with the arrow keys", async () => {
    await renderCard(view({ runs: [] }, { status: "draft", revision: 1 }));
    const first = await screen.findByRole("tab", { name: "Activity" });
    first.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Plan and basis", selected: true })).toBe(document.activeElement);
    expect(screen.getByRole("heading", { name: "Grade" })).toBeTruthy();
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Evidence", selected: true })).toBeTruthy();
  });

  it("opens the Review tab for a link to #decide", async () => {
    await renderCard(view({ runs: [] }, { status: "in-verification", revision: 1 }), [], "/packages/WP-0001#decide");
    await waitFor(() => expect(screen.getByRole("tab", { name: "Review", selected: true })).toBeTruthy());
  });

  it("shows the grade as fixed on a revision after a return", async () => {
    const v = view({ runs: [], decisions: [{ id: "D-1", kind: "return", package_revision: 1, actor: { kind: "person", id: "ana" }, decided_at: "2026-11-02T10:00:00Z", subject_digest: { algorithm: "sha256", value: "0".repeat(64) } } as never] }, { status: "draft", revision: 2 });
    await renderCard(v, [], "/packages/WP-0001#criteria");
    expect(await screen.findByText(/Grade is fixed once work has started/)).toBeTruthy();
  });
});
