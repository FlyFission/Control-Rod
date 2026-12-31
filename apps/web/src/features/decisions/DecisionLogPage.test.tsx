import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { CrEvent } from "../../api/types.js";
import { ACCEPT_ITEM, AGENT, CARDS, cardView, CHAIN, event, INBOX, PUMP_QUESTION } from "../../test/decisionRecords.js";
import { renderPage } from "../../test/render.js";
import { server } from "../../test/server.js";
import { DecisionLogPage } from "./DecisionLogPage.js";

const down = () => HttpResponse.json({ code: "unavailable", message: "Down." }, { status: 503 });
const reads: string[] = [];

/** Serves a chain the way GET /events does: newest first by `before`, oldest first by `after`. */
function serve(events: CrEvent[], over: { inbox?: unknown; packages?: unknown } = {}) {
  server.use(
    http.get("*/events", ({ request }) => {
      const q = new URL(request.url).searchParams;
      reads.push(q.toString());
      const after = q.get("after");
      if (after !== null) return HttpResponse.json(events.filter((e) => e.seq > Number(after)).slice(0, 500));
      const before = Number(q.get("before") ?? 0);
      return HttpResponse.json(events.filter((e) => before === 0 || e.seq < before).sort((a, b) => b.seq - a.seq).slice(0, 500));
    }),
    http.get("*/inbox", () => HttpResponse.json((over.inbox ?? INBOX) as never)),
    http.get("*/packages", () => HttpResponse.json((over.packages ?? CARDS) as never)),
    http.get("*/packages/:id", ({ params }) => HttpResponse.json(cardView(String(params["id"])) as never)),
  );
}
const open = async (name: RegExp) => {
  const button = await screen.findByRole("button", { name });
  await userEvent.click(button);
  return within(document.getElementById(button.getAttribute("aria-controls")!)!);
};
const NOTHING = { items: [], waiting_on_others: [] };

beforeEach(() => {
  reads.length = 0;
  serve([...CHAIN]);
});

describe("Decisions", () => {
  it("shows an empty record as empty, with no search to use on nothing", async () => {
    serve([], { inbox: NOTHING, packages: [] });
    await renderPage(<DecisionLogPage />);
    expect(await screen.findByText("Nothing waits on you.")).toBeTruthy();
    expect(screen.getByText(/No decision is recorded yet/)).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("puts what waits first and offers no way to answer or accept here", async () => {
    await renderPage(<DecisionLogPage />);
    const waiting = within(await screen.findByRole("region", { name: "Waiting on you (2)" }));
    expect(waiting.getByRole("article", { name: PUMP_QUESTION.question })).toBeTruthy();
    expect(waiting.getByText("Agent recommends")).toBeTruthy();
    expect(waiting.getByRole("link", { name: "Open and answer" })).toBeTruthy();
    expect(waiting.queryAllByRole("button")).toEqual([]);
    expect(waiting.queryByRole("radio")).toBeNull();
    const [first, second] = screen.getAllByRole("heading", { level: 2 });
    expect([first!.textContent, second!.textContent]).toEqual(["Waiting on you (2)", "Decision history"]);
  });

  it("shows another reviewer's scope without inviting the viewer to decide", async () => {
    serve([], { inbox: { items: [], waiting_on_others: [{ ...ACCEPT_ITEM, waiting_on: "a reviewer" }] } });
    await renderPage(<DecisionLogPage />);
    await userEvent.click(await screen.findByText("Not waiting on you (1)"));
    const entry = within(screen.getByRole("article", { name: "Accept this work?" }));
    expect(entry.getByText(/a reviewer/)).toBeTruthy();
    expect(entry.getByText(/version 1/)).toBeTruthy();
    expect(entry.queryByRole("link", { name: "Open and decide" })).toBeNull();
    expect(entry.queryByText(/You can choose/)).toBeNull();
  });

  it("shows a policy answer as the policy's and no person's", async () => {
    await renderPage(<DecisionLogPage />);
    const row = (await screen.findByRole("button", { name: /Which layout/ })).closest("article")!;
    expect(row.textContent).toContain("By policy, not a person");
    const detail = await open(/Which layout/);
    expect(detail.getByText("Taken by policy")).toBeTruthy();
    expect(detail.getByText(/No person chose it/)).toBeTruthy();
    expect(row.textContent).not.toMatch(/Chosen by|ben/);
  });

  it("reads the reason and the signature from the card", async () => {
    await renderPage(<DecisionLogPage />);
    const accepted = (await screen.findAllByRole("button", { name: "Accepted version 1" })).at(-1)!;
    await userEvent.click(accepted);
    expect(await screen.findByText(/The route clears the steam line/)).toBeTruthy();
    expect(screen.getByText("Signed with a passkey.")).toBeTruthy();
    expect(screen.getByText(/The last check before it passed with no findings, in round 1 \(entry 6\)/)).toBeTruthy();
    expect(screen.getByText(/A stored file stopped matching/)).toBeTruthy();
    const back = await open(/Sent back version 1/);
    expect(await back.findByText("Pressed. No passkey signature is on the record.")).toBeTruthy();
  });

  it("says so when the decision's own record cannot be read", async () => {
    server.use(http.get("*/packages/:id", down));
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Sent back version 1/);
    expect(await detail.findByText(/could not be read, so its reason and signature are not shown/)).toBeTruthy();
  });

  it("follows a set aside decision to the one that replaced it, even when a search hides it", async () => {
    await renderPage(<DecisionLogPage />);
    await userEvent.selectOptions(await screen.findByLabelText("Show"), "set-aside");
    expect(screen.getByText("2 of 12 decisions match.")).toBeTruthy();
    const detail = await open(/Released version 1/);
    await userEvent.click(detail.getByRole("button", { name: "Sent back version 1" }));
    const target = screen.getAllByRole("button", { name: "Sent back version 1" }).find((b) => b.hasAttribute("aria-expanded"))!;
    await waitFor(() => expect(document.activeElement).toBe(target));
    expect(target.getAttribute("aria-expanded")).toBe("true");
    expect((screen.getByLabelText("Show") as HTMLSelectElement).value).toBe("all");
  });

  it("works from the keyboard", async () => {
    await renderPage(<DecisionLogPage />);
    const box = await screen.findByRole("searchbox", { name: "Search decisions" });
    box.focus();
    await userEvent.keyboard("steam");
    expect(screen.getByText("1 of 12 decisions match.")).toBeTruthy();
    await userEvent.tab();
    await userEvent.tab();
    const row = screen.getByRole("button", { name: /Two routes fit/ });
    expect(document.activeElement).toBe(row);
    await userEvent.keyboard("{Enter}");
    expect(row.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard(" ");
    expect(row.getAttribute("aria-expanded")).toBe("false");
  });

  it("has no accessibility faults axe can see, closed or open", async () => {
    const { container } = await renderPage(<DecisionLogPage />);
    await open(/Two routes fit/);
    await open(/Sent back version 1/);
    await screen.findByText(/hold points have no owner/);
    const { violations } = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });

  it("keeps very long text whole, but not all at once", async () => {
    const long = `${"Which of these routes fits the building best? ".repeat(60)}END`;
    serve([event(1, "package.question", "WP-0102", AGENT, { ...PUMP_QUESTION, revision: 0, question: long }), event(2, "package.answer", "WP-0102", { kind: "human", id: "ben" }, { run: "R-31", text: `${"Because. ".repeat(200)}LAST` })], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const row = await screen.findByRole("button", { name: /Which of these routes/ });
    expect(row.textContent!.length).toBeLessThan(300);
    await userEvent.click(row);
    expect(row.textContent).toBe(long);
  });

  it("shows a long history a part at a time", async () => {
    serve(Array.from({ length: 70 }, (_, i) => event(i + 1, "decision.release", "WP-0102", { kind: "human", id: "ben" }, { revision: 0 })), { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    expect(await screen.findAllByRole("button", { name: "Released version 1" })).toHaveLength(30);
    await userEvent.click(screen.getByRole("button", { name: "Show 30 more" }));
    await userEvent.click(screen.getByRole("button", { name: "Show 10 more" }));
    expect(screen.getAllByRole("button", { name: "Released version 1" })).toHaveLength(70);
  });

  it("says how far back it has read, and reads further when asked", async () => {
    const chain = Array.from({ length: 2300 }, (_, i) => event(i + 1, i === 0 ? "decision.accept" : "package.viewed", "WP-0102", { kind: "human", id: "ben" }, { revision: 0 }));
    serve(chain, { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    expect(await screen.findByText("No decision is in the history read so far.")).toBeTruthy();
    const further = await screen.findByRole("button", { name: "Look further back" });
    expect(screen.getByText(/Older decisions are not shown or searched yet/)).toBeTruthy();
    await userEvent.click(further);
    expect(await screen.findByRole("button", { name: "Accepted version 1" })).toBeTruthy();
    expect(screen.getByText(/This is the whole record/)).toBeTruthy();
    expect(reads.filter((r) => !r.startsWith("after"))).toHaveLength(5);
  });

  it("never says nothing waits when the Inbox could not be read", async () => {
    server.use(http.get("*/inbox", down));
    await renderPage(<DecisionLogPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("open decisions are missing here");
    expect(screen.queryByText("Nothing waits on you.")).toBeNull();
    serve([...CHAIN]);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Waiting on you (2)" })).toBeTruthy();
  });

  it("says the record could not be read rather than that it is empty", async () => {
    server.use(http.get("*/events", down));
    await renderPage(<DecisionLogPage />);
    expect(await screen.findByText(/past decisions cannot be shown/)).toBeTruthy();
    expect(screen.queryByText(/No decision/)).toBeNull();
  });
});
