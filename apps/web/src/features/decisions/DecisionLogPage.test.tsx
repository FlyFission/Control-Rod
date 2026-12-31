import { decisionTestView } from "./decisionTestView.js";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { CrEvent } from "../../api/types.js";
import { ACCEPT_ITEM, AGENT, CARDS, CHAIN, event, INBOX, PUMP_QUESTION } from "../../test/decisionRecords.js";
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
    http.get("*/packages/:id", ({ params }) => HttpResponse.json(decisionTestView(String(params["id"])) as never)),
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
    expect(screen.getByText(/Latest pre-check verdict · passed with no findings, in round 1 \(entry 6\)/)).toBeTruthy();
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
    expect(screen.getByText("1 of 12 decisions matches.")).toBeTruthy();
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

describe("decision history evidence", () => {
  const person = { kind: "human", id: "MEM-1" };
  const id = "WP-0102";
  const gate = (data = {}, actor = person) => event(3, "decision.accept", id, actor, { revision: 0, decision: "DEC-0002", ...data });

  it("does not claim completeness when the newest read fails", async () => {
    serve([], { inbox: NOTHING });
    server.use(http.get("*/events", ({ request }) => new URL(request.url).searchParams.has("after") ? down() : HttpResponse.json([])));
    await renderPage(<DecisionLogPage />);
    await screen.findByText(/newest entries could not be read/);
    expect(screen.queryByText(/No decision is recorded yet|record is empty|whole record/)).toBeNull();
    expect(screen.queryByText("Look further back")).toBeNull();
  });

  it("keeps undated entries and guards invalid ages and times", async () => {
    serve([{ ...gate(), at: "" }, event(4, "decision.release", id, person, {}, "not-a-date")], { inbox: { ...NOTHING, items: [{ ...INBOX.items[0], since: "bad" }] } });
    await renderPage(<DecisionLogPage />);
    await screen.findByRole("button", { name: "Accepted version 1" });
    expect(document.body.textContent).not.toMatch(/Invalid Date|NaN|record is empty|not-a-date/);
    expect(document.querySelectorAll("time[datetime='bad'],time[datetime='']")).toHaveLength(0);
  });

  it("finds a displayed member by name and original id", async () => {
    serve([gate()], { inbox: NOTHING });
    server.use(http.get("*/admin", () => HttpResponse.json({ members: [{ id: "MEM-1", user_name: "Ada Review" }] })));
    await renderPage(<DecisionLogPage />);
    await screen.findByText("Ada Review");
    await userEvent.type(screen.getByRole("searchbox"), "ada MEM-1");
    expect(screen.getByText("1 of 1 decision matches.")).toBeTruthy();
  });

  it("keeps separate question controls for names that previously collided", async () => {
    serve(["r.x", "r-x"].map((run, i) => event(i + 1, "package.question", id, AGENT, { ...PUMP_QUESTION, run })), { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const buttons = await screen.findAllByRole("button", { name: PUMP_QUESTION.question });
    expect(new Set(buttons.map(b => b.id)).size).toBe(2);
    for (const b of buttons) expect(document.getElementById(b.getAttribute("aria-controls")!)?.closest("article")).toBe(b.closest("article"));
  });

  it.each([true, false])("identifies a shared runtime and its recorded permission (override %s)", async (override) => {
    serve([event(2, "package.pre-checked", id, AGENT, { revision: 0, shared_runtime: true, owner_override: override,
      ...(override ? {} : { shared_runtime_policy: { id: "SP-check", version: 3 } }) }), gate()], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Accepted version/);
    expect(detail.getByText(/shared runtime/i).textContent).toContain(override ? "owner override" : "SP-check");
  });

  it("shows a recorded policy press without assuming the absence of a press is a signature", async () => {
    serve([event(1, "project.signing-policy-set", "general", person, { policy: "SP-1", version: 2, pressed: true })], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Set the signing policy/);
    expect(detail.getByText(/SP-1/).textContent).toMatch(/press/i);
  });

  it("shows a policy with no signature without attributing a passkey to the owner", async () => {
    serve([gate({ signing_policy: "SP-demo", policy_version: 2 })], { inbox: NOTHING });
    const view = decisionTestView(id);
    server.use(http.get("*/packages/:id", () => HttpResponse.json({ ...view, decisions: view.decisions.map(d => ({
      ...d, actor: person, assertion: { signature: "" }, signing_policy: { id: "SP-demo", version: 2, signed_by: "Owner" },
    })) })));
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Accepted version/);
    expect((await detail.findByText(/No policy signature/)).textContent).not.toMatch(/signed by|signed with/i);
  });

  it("shows a default credential without exposing its id or inferring a signature from missing fields", async () => {
    serve([event(1, "settings.default-signing-policy-set", "org", person, { policy: "SP-1", version: 3, credential_id: "private-id" }),
      event(2, "project.signing-policy-set", "general", person, { policy: "SP-2", version: 1 })], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const first = await open(/organization.*default/i);
    expect(first.getByText(/eligible routine work.*without a project policy.*excludes Nuclear-grade.*high-consequence work/i)).toBeTruthy();
    expect(first.getByText(/passkey credential/i)).toBeTruthy();
    expect(first.queryByText(/private-id/)).toBeNull();
    const second = await open(/for project general/);
    expect(second.queryByText(/signed with|chosen with a press/i)).toBeNull();
  });

  it("discloses only recorded evidence of an override signature", async () => {
    serve([event(1, "run.independence-override", "R-1", person, { package: id, revision: 0, assertion: { signature: "example" } }),
      event(2, "package.recheck-override", id, person, { revision: 0 })], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    expect((await open(/author's own agent/)).getByText(/signature is recorded for this override/i)).toBeTruthy();
    expect((await open(/one more check/)).queryByText(/passkey/i)).toBeNull();
  });

  it.each(["human", "system"])("distinguishes the policy assertion from a %s decision", async (kind) => {
    const actor = { kind, id: kind === "system" ? "policy:SP-test" : "Ada" };
    const ref = { id: "SP-test", version: 4, signed_by: "Owner" };
    serve([gate({ signing_policy: ref.id, policy_version: 4 }, actor)], { inbox: NOTHING });
    const view = decisionTestView(id);
    server.use(http.get("*/packages/:id", () => HttpResponse.json({ ...view, decisions: view.decisions.map(d => ({ ...d, actor, kind: "accept", signing_policy: ref })) })));
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Accepted version/);
    const provenance = await detail.findByText(/policy signature/i);
    expect(provenance.textContent).toContain("SP-test");
    expect(provenance.textContent).toContain("Owner");
    expect(provenance.textContent).toContain(kind === "human" ? "Pressed" : "Automatic");
    expect(detail.queryByText("Signed with a passkey.")).toBeNull();
  });
});

it("does not carry a previously skipped reason into an open decision if the newest read failed", async () => {
  server.use(http.get("*/events", ({ request }) => new URL(request.url).searchParams.has("after") ? down() : HttpResponse.json([...CHAIN].reverse())));
  await renderPage(<DecisionLogPage />);
  await screen.findByText(/newest entries could not be read/);
  expect(screen.queryByText(/whole record|so a person decides/)).toBeNull();
  expect(screen.getByText("The check passed with one finding.")).toBeTruthy();
});

it("uses distinct keys for repeated days and same-run questions on different cards", async () => {
  const events = ["A", "B", "C"].map((id, i) => event(i + 1, "package.question", id, AGENT, PUMP_QUESTION, i === 1 ? "bad" : "2026-12-01T09:00:00Z"));
  serve(events, { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const questions = await screen.findAllByRole("button", { name: PUMP_QUESTION.question });
  expect(new Set(questions.map(b => b.id)).size).toBe(3);
});

it("does not infer an individual signature or press from a missing assertion", async () => {
  const view = decisionTestView("WP-0102");
  server.use(http.get("*/packages/:id", () => HttpResponse.json({ ...view, decisions: view.decisions.map(d => ({ ...d, assertion: {} })) })));
  await renderPage(<DecisionLogPage />);
  const b = (await screen.findAllByRole("button", { name: "Accepted version 1" })).at(-1)!;
  await userEvent.click(b);
  await screen.findByText(/The route clears/);
  expect(screen.queryByText(/Signed with a passkey|Pressed\./)).toBeNull();
});

it.each(["events", "packages", "both"])("withdraws unchanged claims on a late %s failure and restores them on retry", async source => {
  serve(CHAIN.filter(e => e.seq === 14), { inbox: NOTHING });
  const { qc } = await renderPage(<DecisionLogPage />);
  await open(/Accepted version/);
  await screen.findByText(/The card is still version/);
  if (source !== "events") server.use(http.get("*/packages", down));
  if (source !== "packages") server.use(http.get("*/events", down));
  await Promise.all(["events", "packages"].map(key => qc.invalidateQueries({ queryKey: [key] })));
  await screen.findByRole("alert");
  await waitFor(() => expect(screen.queryByText(/The card is still version/)).toBeNull());
  serve(CHAIN.filter(e => e.seq === 14), { inbox: NOTHING });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText(/The card is still version/);
});

it.each([
  { actor: undefined }, { actor: { kind: "human", id: "other" } }, { subject_digest: undefined },
  { subject_digest: { algorithm: "sha256", value: "x" } }, { signing_policy: { id: "SP-extra", version: 2 } },
])("withholds unsupported attribution for %j", async over => {
  const view = decisionTestView("WP-0102");
  const e = CHAIN.find(e => e.seq === 7)!;
  serve([e], { inbox: NOTHING });
  server.use(http.get("*/packages/:id", () => HttpResponse.json({ decisions: view.decisions.map(d => ({
    ...d, actor: e.actor, kind: "accept", subject_digest: { algorithm: "sha256", value: "b".repeat(64) }, ...over,
  })) })));
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  await waitFor(() => expect(detail.queryByText("Reading the decision")).toBeNull());
  expect(detail.queryAllByText(/Signed with|under SP-extra|The route clears/)).toHaveLength(0);
});

it("keeps the event policy visible on disagreement", async () => {
  serve(CHAIN.filter(e => e.seq === 14), { inbox: NOTHING });
  server.use(http.get("*/packages/:id", () => HttpResponse.json({ decisions: [{ id: "DEC-0004", package_id: "wrong" }] })));
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  await detail.findByText(/disagree/);
  expect(detail.getByText(/SP-0004, version 4/)).toBeTruthy();
});

it("keeps partial search coverage explicit when newer and older reads both fail", async () => {
  const page = Array.from({ length: 500 }, (_, i) =>
    event(501 - i, i ? "package.viewed" : "decision.release", "WP-0102", AGENT, { revision: 0 }));
  server.use(http.get("*/events", ({ request }) =>
    new URL(request.url).searchParams.get("before") === "0" ? HttpResponse.json(page) : down()));
  await renderPage(<DecisionLogPage />);
  await screen.findByText(/Older entries could not be read/);
  await userEvent.type(await screen.findByRole("searchbox"), "absent");
  expect(screen.getByText(/0 of 1 decision match/)).toBeTruthy();
  expect(screen.getByText(/Only previously loaded history.*Older decisions are not shown or searched/)).toBeTruthy();
  serve([...page].reverse(), { inbox: NOTHING });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText(/whole record/);
  expect(screen.getByText(/0 of 1 decision match/)).toBeTruthy();
});

it("keeps the collapsed question intact at a surrogate boundary", async () => {
  const prefix = "x".repeat(279);
  serve([event(1, "package.question", "WP-0102", AGENT, { question: prefix + "🔧?" })], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  await userEvent.click(await screen.findByRole("button", { name: prefix + "…" }));
  expect(screen.getByRole("button", { name: prefix + "🔧?" })).toBeTruthy();
});

it("can read a legacy policy event without a version, digest or challenge nonce", async () => {
  const e = CHAIN.find(e => e.seq === 14)!;
  serve([{ ...e, data: { revision: 0, decision: "DEC-0004", signing_policy: "SP-0004" } }], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  await detail.findByText(/Automatic under SP-0004, version 4/);
  expect(detail.queryByText(/Signed with a passkey/)).toBeNull();
});

it("shows the earlier verdict and the later inconclusive result separately", async () => {
  const check = CHAIN.find(e => e.seq === 6)!;
  const decision = CHAIN.find(e => e.seq === 7)!;
  serve([check, { ...check, seq: 7, data: { ...check.data, outcome: "inconclusive" } }, { ...decision, seq: 8 }], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  expect(detail.getByText(/earlier check passed.*entry 6.*inconclusive.*entry 7/)).toBeTruthy();
});

it("shows the algorithm on a recorded requirement digest and the producer's SHA-256 on a bare event", async () => {
  serve([event(1, "preparation.confirmed", "WP-0102", { kind: "human", id: "Ada" }, { requirements_digest: { algorithm: "sha384", value: "a".repeat(96) } }),
    CHAIN.find(e => e.seq === 7)!], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  expect((await open(/Confirmed the requirements/)).getByText("sha384:" + "a".repeat(96))).toBeTruthy();
  expect((await open(/Accepted version/)).getByText("sha256:" + "b".repeat(64))).toBeTruthy();
});

it("keeps disagreement visible when the decision digest names another algorithm", async () => {
  serve(CHAIN.filter(e => e.seq === 7), { inbox: NOTHING });
  const view = decisionTestView("WP-0102");
  server.use(http.get("*/packages/:id", () => HttpResponse.json({ decisions: view.decisions.map(d => ({
    ...d, subject_digest: { ...d.subject_digest, algorithm: "sha384" },
  })) })));
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  await detail.findByText(/disagree/);
  expect(detail.queryByText(/Signed with/)).toBeNull();
});

it("marks cached decision details during a failed refresh and clears the notice after recovery", async () => {
  serve(CHAIN.filter(e => e.seq === 7), { inbox: NOTHING });
  const { qc } = await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  await detail.findByText(/The route clears/);
  const requests: string[] = [];
  server.use(http.get("*/packages/:id", ({ params }) => {
    requests.push(String(params["id"]));
    return down();
  }));
  const refresh = () => qc.invalidateQueries({ queryKey: ["package", "WP-0102"] });
  await refresh();
  await detail.findByText(/Showing cached decision details/);
  expect(detail.getByText(/The route clears/)).toBeTruthy();
  expect(detail.getByText("Signed with a passkey.")).toBeTruthy();
  const retry = detail.getByRole("button", { name: /Retry decision details for WP-0102/ });
  await userEvent.click(retry);
  await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBe("false"));
  expect(requests).toEqual(["WP-0102", "WP-0102"]);
  expect(detail.getByText(/Showing cached decision details/)).toBeTruthy();
  server.use(http.get("*/packages/:id", () => HttpResponse.json(decisionTestView("WP-0102"))));
  await userEvent.click(retry);
  await waitFor(() => expect(detail.queryByText(/Showing cached decision details/)).toBeNull());
  expect(detail.getByText(/The route clears/)).toBeTruthy();
});

it.each([{ policy_version: 0 }, { subject_digest: "d".repeat(96) }])(
  "does not replace conflicting event evidence with valid card details for %j", async over => {
    const e = CHAIN.find(e => e.seq === 14)!;
    serve([{ ...e, data: { ...e.data, ...over } }], { inbox: NOTHING });
    await renderPage(<DecisionLogPage />);
    const detail = await open(/Accepted version/);
    await detail.findByText(/disagree/);
    expect(detail.getByText(/SP-0004/)).toBeTruthy();
    expect(detail.queryByText(/version 0|sha384:|Automatic under/)).toBeNull();
  },
);

it.each([false, true])("dates a stored file mismatch separately from a check (retry %s)", async retry => {
  const id = "WP-0102";
  const events = [event(1, "package.output", id, AGENT, { revision: 0, round: 1 }),
    event(2, "package.pre-checked", id, AGENT, { revision: 0, round: 1, outcome: "pass" }),
    event(3, "output.mismatch", id, AGENT, { revision: 0 }),
    ...(retry ? [event(4, "package.pre-checked", id, AGENT, { revision: 0, round: 1, outcome: "inconclusive" })] : []),
    event(5, "decision.accept", id, { kind: "human", id: "Ada" }, { revision: 0 })];
  serve(events, { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  expect(detail.getByText(/passed.*entry 2/i)).toBeTruthy();
  expect(detail.getByText(/stored file.*digest.*entry 3/i).textContent).toMatch(retry ? /before the retry/i : /before the decision/i);
  if (retry) expect(detail.getByText(/inconclusive.*entry 4/)).toBeTruthy();
  expect(detail.queryByText(/new output|decisive check|deliverable changed/i)).toBeNull();
});

it.each(["project.signing-policy-set", "settings.default-signing-policy-set"])("qualifies the limits of %s", async type => {
  serve([event(1, type, "general", { kind: "human", id: "Ada" }, { policy: "SP-1", version: 1 })], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/signing default|for project general/);
  const scope = detail.getByText(/eligible routine work.*public or internal.*Nuclear-grade.*safety.*high-consequence/i);
  expect(scope.textContent?.includes("without a project policy")).toBe(type.startsWith("settings."));
});

it.each([false, true])("retries only the failed decision read (cached absence %s)", async cached => {
  serve(CHAIN.filter(e => e.seq === 7), { inbox: NOTHING });
  const card = decisionTestView("WP-0102");
  let calls = 0;
  server.use(http.get("*/packages/WP-0102", () => {
    calls++;
    if (cached && calls === 1) return HttpResponse.json({ ...card, decisions: [] });
    return down();
  }));
  const { qc } = await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  if (cached) {
    await detail.findByText(/holds no decision/);
    expect(detail.queryByRole("button", { name: /Retry decision/ })).toBeNull();
    await qc.invalidateQueries({ queryKey: ["package", "WP-0102"] });
  }
  const retry = await detail.findByRole("button", { name: /Retry decision details for WP-0102/ });
  expect(detail.getByText(cached ? /cached card.*refresh failed/i : /could not be read/)).toBeTruthy();
  expect(detail.queryByText(/The route clears|Signed with a passkey|holds no decision/)).toBeNull();
  retry.focus();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(calls).toBe(cached ? 3 : 2));
  await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBe("false"));
  expect(document.activeElement).toBe(retry);
  server.use(http.get("*/packages/WP-0102", () => HttpResponse.json(card)));
  await userEvent.keyboard("{Enter}");
  await detail.findByText(/The route clears/);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Accepted version/ }));
});

it("dates repeated reads without claiming a repair or a checked file", async () => {
  const accepted = CHAIN.find(e => e.seq === 7)!;
  const mismatch = CHAIN.find(e => e.seq === 20)!;
  const check = CHAIN.find(e => e.seq === 6)!;
  serve([
    { ...mismatch, seq: 1 }, { ...mismatch, seq: 2 }, { ...CHAIN.find(e => e.seq === 5)!, seq: 3 },
    { ...check, seq: 4 }, { ...check, seq: 5, data: { ...check.data, outcome: "inconclusive" } },
    { ...mismatch, data: {}, seq: 6 }, accepted,
  ], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  expect(detail.getByText(/2 digest mismatches.*before the earlier check.*latest entry 2.*before.*output.*entry 3/)).toBeTruthy();
  expect(detail.getByText(/after the retry.*entry 6.*version is unknown/)).toBeTruthy();
  expect(detail.getByText(/does not say which files.*whether any mismatch was resolved/)).toBeTruthy();
  expect(detail.queryByText(/decisive check/i)).toBeNull();
});

it("withholds conflicting details after a successful retry", async () => {
  serve(CHAIN.filter(e => e.seq === 7), { inbox: NOTHING });
  server.use(http.get("*/packages/WP-0102", down));
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Accepted version/);
  const retry = await detail.findByRole("button", { name: /Retry decision details/ });
  const card = decisionTestView("WP-0102");
  server.use(http.get("*/packages/WP-0102", () => HttpResponse.json({
    ...card, decisions: card.decisions.map(d => ({ ...d, package_id: "other" })),
  })));
  await userEvent.click(retry);
  await detail.findByText(/disagree/);
  expect(detail.queryByText(/The route clears|Signed with a passkey|Retry decision details/)).toBeNull();
});

it.each([false, true])("shows a timeout with or without a recorded pass (pass %s)", async passed => {
  const id = "WP-0101";
  serve([
    event(1, "package.output", id, AGENT, { revision: 0, round: 1 }),
    ...(passed ? [event(2, "package.pre-checked", id, AGENT, { revision: 0, round: 1, outcome: "pass" })] : []),
    event(3, "package.checker-attempt", id, AGENT, { revision: 0, round: 1, outcome: "timeout", counts_as: "inconclusive" }),
    event(4, passed ? "decision.accept" : "decision.return", id, AGENT, { revision: 0 }),
  ], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(passed ? /Accepted version/ : /Sent back version/);
  expect(detail.getByText(/timeout.*inconclusive.*entry 3/i)).toBeTruthy();
  expect(detail.getByText(passed ? /passed.*entry 2/i : /no pre-check verdict/i)).toBeTruthy();
  expect(detail.queryByText(/no check is|last check|retry/i)).toBeNull();
});

it("does not offer the stale acceptance after the chain settles it", async () => {
  serve([...CHAIN, event(26, "decision.accept", "WP-0104", AGENT, { revision: 0 })]);
  await renderPage(<DecisionLogPage />);
  await screen.findByRole("heading", { name: /Waiting on you/ });
  expect(screen.queryByText("Accept this work?")).toBeNull();
});

it.each(["pass", "fail", "inconclusive"])("does not turn a paired %s record into another run", async outcome => {
  const id = "WP-0101";
  const data = { revision: 0, round: 1, outcome };
  serve([event(1, "package.pre-checked", id, AGENT, data),
    event(2, "package.checker-attempt", id, AGENT, { ...data, counts_as: outcome }),
    event(3, "decision.return", id, AGENT, { revision: 0 })], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Sent back version/);
  expect(detail.getByText(/verdict.*entry 1/i)).toBeTruthy();
  expect(detail.getByText(/same round and result.*entry 2/)).toBeTruthy();
  expect(detail.queryByText(/later check|retry|another run|second attempt/i)).toBeNull();
});

it("distinguishes uncertain and backfilled attempt records from a verdict", async () => {
  const id = "WP-0101";
  const type = "package.checker-attempt";
  serve([event(1, type, id, AGENT, { revision: 0, round: 1, outcome: "quota", counts_as: "inconclusive" }),
    event(2, "package.pre-checked", id, AGENT, { revision: 0, round: 2, outcome: "fail" }),
    event(3, type, id, AGENT, { revision: 0, round: 1, outcome: "error", counts_as: "inconclusive", digest_unknown: true }),
    event(4, type, id, AGENT, { outcome: "cancelled", counts_as: "pass" }),
    event(5, type, id, AGENT, { revision: 0, outcome: {} }),
    event(6, "decision.return", id, AGENT, { revision: 0 })], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Sent back version/);
  expect(detail.getByText(/quota.*recorded before.*entry 1/)).toBeTruthy();
  expect(detail.getByText(/failed.*round 2.*entry 2/)).toBeTruthy();
  expect(detail.getByText(/round 1.*error.*recorded after.*entry 3.*digest unknown/)).toBeTruthy();
  expect(detail.getByText(/round unknown.*cancelled.*classification unclear.*version unknown/)).toBeTruthy();
  expect(detail.getByText(/outcome unknown.*classification unknown/)).toBeTruthy();
  expect(detail.queryByText(/passed|counted as pass|retry/i)).toBeNull();
});

it("keeps the latest attempt visible and expands repeated earlier records in order", async () => {
  const id = "WP-0101";
  const attempts = Array.from({ length: 20 }, (_, index) => event(index + 1, "package.checker-attempt", id, AGENT, {
    revision: 0, round: 1, outcome: "quota", counts_as: "inconclusive", run_id: `R-${index}`,
  }));
  serve([...attempts, event(21, "decision.return", id, AGENT, { revision: 0 })], { inbox: NOTHING });
  await renderPage(<DecisionLogPage />);
  const detail = await open(/Sent back version/);
  expect(detail.getByText(/quota.*entry 20/)).toBeTruthy();
  expect(detail.queryByText(/entry 19\)/)).toBeNull();
  await userEvent.click(detail.getByRole("button", { name: /earlier check records/ }));
  expect(detail.getByText(/entry 1\).*entry 19\)/)).toBeTruthy();
});
