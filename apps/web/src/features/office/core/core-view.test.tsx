import { WorkspaceProjectUser } from "../../../lib/projects.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import type { FuelState } from "./engine.js";
import { server } from "../../../test/server.js";
import { renderPage } from "../../../test/render.js";
import { OfficeView } from "../OfficeView.js";
import { setPlantDrawing } from "./can3d.js";

/** The picture needs a graphics card, so these stand in for it and check what the pool is told. */
const drawn = vi.hoisted(() => ({ states: [] as FuelState[], view: {} as Record<string, unknown>, lost: () => {}, fails: false }));
vi.mock("./engine.js", () => ({
  createEngine: (_: unknown, { onLost }: { onLost: () => void }) => {
    if (drawn.fails) throw new Error("no graphics");
    drawn.lost = onLost;
    drawn.view = {};
    return {
      view: drawn.view, cam: { uAz: 0, uEl: 0, zoom: 1 }, pad: {}, setLattice() {}, update() {}, render() {}, resize() {}, pace() {}, dispose() {},
      sync: (s: FuelState[]) => (drawn.states = s), moving: () => false, pick: () => drawn.view["hit"], anchor: () => [100, 100], spot: () => [0, 0], quarter: () => [0, 0],
    };
  },
}));
vi.mock("./can3d.js", async (load) => ({ ...(await load<typeof import("./can3d.js")>()), can3d: (c: string) => c !== "flat" }));

const since = new Date(Date.now() - 3 * 3600e3).toISOString();
const item = (id: string, kind = "accept") => ({ kind, package_id: id, package_revision: 0, title: `Card ${id}`, detail: kind === "accept" ? "Pre-check passed. Review and accept." : "The author run failed.", since, risk: { rank: 40, label: "Gate" }, href: { to: "/packages/$id", id } });
const figure = (id: string, over = {}) => ({ id: `R-${id}`, package_id: id, package_revision: 0, title: `Card ${id}`, role: "author", state: "working", cause: "Working", since, place: "process", marks: { gate: false, safety: false }, data_lane: "internal", run_status: "running", href: { to: "/packages/$id", id }, ...over });
const pkg = (id: string, status = "in-work") => ({ id, revision: 0, title: `Card ${id}`, project: "p1", status, mode: "software", data_lane: "internal" });
let waiting: unknown[] = [];
let scrams: unknown[] = [];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  waiting = [item("B")];
  scrams = [];
  drawn.fails = false;
  drawn.states = [];
  server.use(
    http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "sam" })),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A"), figure("B", { state: "needs", place: "your-office" })], needs_me: 1, inbox_items: 1, hidden: 0, generated_at: new Date().toISOString() })),
    http.get("*/scrams", () => HttpResponse.json({ scrams })),
    http.get("*/packages", () => HttpResponse.json([pkg("A"), pkg("B", "in-verification"), pkg("C", "draft")])),
    http.get("*/inbox", () => HttpResponse.json({ items: waiting, waiting_on_others: [], digest: { head: 1, lines: [] } })),
    http.get("*/active-runs", () => HttpResponse.json([])),
    http.get("*/runs/active", () => HttpResponse.json([])),
    http.get("*/events", () => HttpResponse.json([])),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
const state = (id: string) => drawn.states.find((s) => s.id === id)?.state;

describe("the Plant as a pool", () => {
  it("draws the real cards: a glow for work, a rod for what waits on the viewer, a rack for what is next", async () => {
    await renderPage(<OfficeView />);
    expect(await screen.findByRole("heading", { name: "1 card running. 1 waits on you." })).toBeTruthy();
    await waitFor(() => expect([state("A"), state("B"), state("C")]).toEqual(["work", "hold", "fresh"]));
    expect(screen.getByRole("button", { name: "Take the next one" })).toBeTruthy();
  });

  it("opens a card with the arrow keys and Enter", async () => {
    const user = userEvent.setup();
    await renderPage(<OfficeView />);
    await waitFor(() => expect(state("B")).toBe("hold"));
    screen.getByRole("application").focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getAllByText(/Card B/).length).toBeGreaterThan(0);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(drawn.view["focus"]).toBe("B"));
  });

  it("asks once before running a group again, and names how many", async () => {
    waiting = [item("B", "unfinished"), item("C", "unfinished")];
    const user = userEvent.setup();
    await renderPage(<OfficeView />);
    await user.click(await screen.findByRole("button", { name: "Run all 2 again" }));
    expect(screen.getByRole("button", { name: "Yes, run 2 again" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Yes, run 2 again" })).toBeNull();
  });

  it("drops every rod in an organization SCRAM and offers nothing to start", async () => {
    scrams = [{ scram: { id: "s", scope: "organization" }, stopped: null }];
    await renderPage(<OfficeView />);
    expect(await screen.findByRole("heading", { name: "Organization SCRAM." })).toBeTruthy();
    await waitFor(() => expect([state("A"), state("B")]).toEqual(["trip", "trip"]));
    expect(drawn.view["alarm"]).toBe(true);
    expect(screen.queryByRole("button", { name: "Take the next one" })).toBeNull();
  });

  it("shows a drill as a drill, never as the alarm", async () => {
    scrams = [{ scram: { id: "s", scope: "organization", drill: true }, stopped: null }];
    await renderPage(<OfficeView />);
    expect(await screen.findByRole("heading", { name: "Organization SCRAM drill." })).toBeTruthy();
    await waitFor(() => expect(drawn.states.find((s) => s.id === "A")?.drill).toBe(true));
    expect(drawn.view["alarm"]).toBe(false);
  });

  it("gives the same cards as a list, and comes back", async () => {
    const user = userEvent.setup();
    await renderPage(<OfficeView />);
    await user.click(await screen.findByRole("button", { name: "List" }));
    expect(screen.queryByRole("application")).toBeNull();
    await user.click(await screen.findByRole("radio", { name: "Plant" }));
    expect(await screen.findByRole("application")).toBeTruthy();
  });

  it("falls back to the flat drawing when the picture cannot start or is lost", async () => {
    drawn.fails = true;
    await renderPage(<OfficeView />);
    expect(await screen.findByRole("radio", { name: "Plant" })).toBeTruthy();
  });

  it("falls back when the graphics are lost while it runs", async () => {
    await renderPage(<OfficeView />);
    await waitFor(() => expect(state("A")).toBe("work"));
    act(() => drawn.lost());
    expect(await screen.findByRole("radio", { name: "Plant" })).toBeTruthy();
  });

  it("keeps the flat drawing for someone who chose it", async () => {
    setPlantDrawing("flat");
    await renderPage(<OfficeView />);
    expect(await screen.findByRole("radio", { name: "Plant" })).toBeTruthy();
    expect(screen.queryByRole("application")).toBeNull();
  });
});

it("keeps the real project hold visible during an organization drill", async () => {
  scrams = [
    { scram: { id: "d", scope: "organization", drill: true } },
    { scram: { id: "r", scope: "project", project_id: "P1" } },
  ];
  server.use(http.get("*/packages", () => HttpResponse.json([pkg("A"), { ...pkg("B"), project: "p2" }])));
  await renderPage(<OfficeView />);
  expect(await screen.findByRole("heading", { name: /Project SCRAM.*organization drill/i })).toBeTruthy();
  await waitFor(() => expect(drawn.states.find((s) => s.id === "A")).toMatchObject({ state: "trip", drill: false }));
  expect(drawn.states.find((s) => s.id === "B")).toMatchObject({ state: "trip", drill: true });
  expect(screen.queryByRole("button", { name: "Take the next one" })).toBeNull();
});

it("lists cards without figures once, including only this shift's acceptances", async () => {
  server.use(
    http.get("*/packages", () => HttpResponse.json([pkg("A"), pkg("B"), pkg("C", "draft"), pkg("D", "accepted"), pkg("E", "accepted"), pkg("F", "closed")])),
    http.get("*/events", () => HttpResponse.json([{ seq: 1, at: since, type: "decision.accept", subject: "D" }])),
  );
  const user = userEvent.setup();
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("D")).toBe("done"));
  await user.click(screen.getByRole("button", { name: "List" }));
  expect(await screen.findByRole("link", { name: /Card C/ })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Card D/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Card [ABEF]/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /presenting/i }));
  expect(screen.queryByRole("link", { name: /Card [CD]/ })).toBeNull();
});

it("keeps other projects usable without offering a held group for retry", async () => {
  scrams = [{ scram: { id: "d", scope: "project", project_id: "p1", drill: true } }];
  waiting = [item("B", "unfinished"), item("C", "unfinished"), item("D")];
  server.use(http.get("*/packages", () => HttpResponse.json([pkg("B"), pkg("C"), { ...pkg("D"), project: "p2" }])));
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("B")).toBe("trip"));
  expect(screen.getByRole("heading", { name: /Project SCRAM drill/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Run all/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Take the next one" })).toBeTruthy();
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
});

it("closes confirmation with Escape and restores its opener", async () => {
  waiting = [item("B", "unfinished"), item("C", "unfinished")];
  const user = userEvent.setup();
  await renderPage(<OfficeView />);
  await user.click(await screen.findByRole("button", { name: "Run all 2 again" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run all 2 again" })));
});

it("renders a pending retry until the fixture resolves and clears its result when opening work", async () => {
  waiting = [item("B", "unfinished"), item("C", "unfinished")];
  const user = userEvent.setup();
  const bulk = await import("../../../lib/inboxBulk.js");
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const stub = vi.spyOn(bulk, "runBulk").mockImplementation(async () => {
    await gate;
    return { action: "run-again", done: 2, left: [] };
  });
  try {
    await renderPage(<OfficeView />);
    await user.click(await screen.findByRole("button", { name: "Run all 2 again" }));
    await user.click(screen.getByRole("button", { name: /Yes, run/ }));
    expect(screen.getByRole("button", { name: "Run all 2 again" }).hasAttribute("disabled")).toBe(true);
    finish();
    await screen.findByText("2 cards queued again.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Run all 2 again" }).hasAttribute("disabled")).toBe(false));
    await user.click(screen.getByRole("button", { name: "One by one" }));
    expect(screen.queryByText("2 cards queued again.")).toBeNull();
  } finally {
    finish();
    stub.mockRestore();
  }
});

it("names a non-card Inbox item without inviting someone to add work", async () => {
  waiting = [{ ...item("x", "confirm"), package_id: undefined }];
  server.use(
    http.get("*/packages", () => HttpResponse.json([])),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [], needs_me: 0, inbox_items: 1, hidden: 0, generated_at: new Date().toISOString() })),
  );
  await renderPage(<OfficeView />);
  expect(await screen.findByText("The oldest has waited 3 h. 1 Inbox item has no card.")).toBeTruthy();
  expect(screen.queryByText(/Add a card/)).toBeNull();
  expect(screen.getByRole("link", { name: "Open the Inbox" })).toBeTruthy();
});

it("keeps the pool usable without Web Audio", async () => {
  vi.stubGlobal("AudioContext", undefined);
  const user = userEvent.setup();
  await renderPage(<OfficeView />);
  await user.click(await screen.findByRole("button", { name: "Sound" }));
  expect(screen.getByRole("button", { name: "No audio" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("application")).toBeTruthy();
});

it("announces the card state at the selected time instead of its current state", async () => {
  server.use(http.get("*/events", () => HttpResponse.json([
    { seq: 2, type: "package.pre-checked", subject: "B", data: { outcome: "pass" }, at: since },
    { seq: 1, type: "run.started", data: { package: "B", role: "pre-check" }, at: new Date(Date.now() - 6 * 3600_000).toISOString() },
  ])));
  const user = userEvent.setup();
  await renderPage(<OfficeView />);
  const slider = await screen.findByRole("slider");
  fireEvent.change(slider, { target: { value: String(Date.now() - 4 * 3600_000) } });
  await screen.findByRole("button", { name: "Back to now" });
  screen.getByRole("application").focus();
  await user.keyboard("{ArrowRight}");
  expect(screen.queryByText("Card A. Running.")).toBeNull();
  expect(await screen.findByText("Card B. Being checked.")).toBeTruthy();
});

it("blocks retries, card opening and both replay controls until SCRAM status recovers", async () => {
  server.use(http.get("*/events", () => HttpResponse.json([
    { seq: 1, at: since, type: "run.started", data: { package: "A", role: "author" } },
  ])));
  waiting = [item("B", "unfinished"), item("C", "unfinished")];
  let failed = true;
  server.use(http.get("*/scrams", () => failed ? new HttpResponse(null, { status: 503 }) : HttpResponse.json({ scrams })));
  const { qc } = await renderPage(<OfficeView />);
  const slider = await screen.findByRole("slider");
  const retry = () => screen.queryByRole("button", { name: /Run all/ });
  const refresh = () => act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
  await screen.findByText(/SCRAM status unavailable/);
  expect(retry()).toBeNull();
  expect(slider.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: /Replay/ }).hasAttribute("disabled")).toBe(true);
  const pool = screen.getByRole("application");
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  fireEvent.keyDown(pool, { key: "Enter" });
  expect(screen.queryByRole("dialog")).toBeNull();
  failed = false;
  await refresh();
  fireEvent.click(await screen.findByRole("button", { name: /Run all/ }));
  await screen.findByRole("button", { name: /Yes, run/ });
  failed = true;
  await refresh();
  await screen.findByText(/SCRAM status unknown.*as of/i);
  expect(screen.queryByRole("button", { name: /Yes, run/ })).toBeNull();
  failed = false;
  await refresh();
  await waitFor(() => expect(slider.hasAttribute("disabled")).toBe(false));
  fireEvent.change(slider, { target: { value: String(Date.now() - 3600_000) } });
  await screen.findByRole("button", { name: "Back to now" });
  scrams = [{ scram: { scope: "organization" } }, { scram: { scope: "project", project_id: "p1", drill: true } }];
  await refresh();
  await screen.findByText("Organization SCRAM and drill.");
  expect(screen.queryByRole("button", { name: "Back to now" })).toBeNull();
  failed = true;
  await refresh();
  await screen.findByText(/SCRAM status unknown.*as of/i);
  expect(screen.getByText(/Last known: Organization SCRAM/)).toBeTruthy();
  await waitFor(() => expect(state("A")).toBe("trip"));
});

it("does not call a filtered floor empty or describe private work", async () => {
  server.use(http.get("*/office/figures", () => HttpResponse.json({ figures: [], hidden: 2, needs_me: 0, inbox_items: 0 })));
  await renderPage(<OfficeView />);
  fireEvent.click(await screen.findByRole("button", { name: "Big screen" }));
  await screen.findByText(/hidden/i);
  expect(screen.queryByText(/Nothing is running|Nothing waits|Add a card|Card B/)).toBeNull();
});

it("keeps visible waits when Inbox is inconsistent, then unavailable", async () => {
  waiting = [];
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByText(/Inbox.*disagree/i);
  expect(screen.queryByText(/Nothing waits|The oldest/)).toBeNull();
  server.use(http.get("*/inbox", () => new HttpResponse(null, { status: 503 })));
  await act(async () => { await qc.invalidateQueries({ queryKey: ["inbox"] }); });
  await screen.findByText(/Inbox unavailable/);
  expect(screen.queryByText(/Nothing waits|The oldest/)).toBeNull();
});

it("catches up a burst on event invalidation and isolates late replies by member", async () => {
  let burst = false;
  const after: number[] = [];
  const event = (seq: number) => ({ seq, type: "decision.accept", subject: seq === 502 ? "D" : "other", at: since });
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  let initial = 0;
  server.use(
    http.get("*/packages", () => HttpResponse.json([pkg("D", "accepted")])),
    http.get("*/events", async ({ request }) => {
      const cursor = new URL(request.url).searchParams.get("after");
      if (cursor === null) return HttpResponse.json([event(++initial)]);
      after.push(Number(cursor));
      if (!burst) await gate;
      return HttpResponse.json(Array.from({ length: 502 }, (_, i) => event(i + 1)).slice(Number(cursor), Number(cursor) + 500));
    }),
  );
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByRole("slider");
  burst = true;
  await act(async () => { await qc.invalidateQueries({ queryKey: ["events"] }); });
  expect(after).toEqual([1, 501]);
  await waitFor(() => expect(state("D")).toBe("done"));
  burst = false;
  void qc.invalidateQueries({ queryKey: ["events"] });
  await waitFor(() => expect(after.at(-1)).toBe(502));
  act(() => { qc.setQueryData(["session"], { signed_in: true, user: "jo" }); });
  await waitFor(() => expect(initial).toBe(2));
  finish();
  await waitFor(() => expect(state("D")).toBeUndefined());
});

it("keeps a loading SCRAM read unknown in presentation and updates after recovery", async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  server.use(http.get("*/scrams", async () => {
    await gate;
    return HttpResponse.json({ scrams: [{ scram: { scope: "project", project_id: "p1", drill: true } }] });
  }));
  await renderPage(<OfficeView />);
  await screen.findByText("Checking SCRAM status.");
  expect(screen.queryByRole("button", { name: /Take the next/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
  await screen.findByText("Checking SCRAM status.");
  finish();
  await screen.findByRole("heading", { name: /Project SCRAM drill/ });
  expect(screen.queryByText(/Checking SCRAM/)).toBeNull();
});

it("cancels a pending batch if a SCRAM read fails during a package read", async () => {
  waiting = [item("B", "unfinished"), item("C", "unfinished")];
  const bulk = await import("../../../lib/inboxBulk.js");
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const stub = vi.spyOn(bulk, "runBulk").mockImplementation(async (action, _, lock) => {
    await gate;
    return { action, done: lock.organization ? 0 : 2, left: [] };
  });
  try {
    const { qc } = await renderPage(<OfficeView />);
    fireEvent.click(await screen.findByRole("button", { name: /Run all/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, run/ }));
    server.use(http.get("*/scrams", () => new HttpResponse(null, { status: 503 })));
    await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
    await screen.findByText(/SCRAM status unknown/);
    finish();
    await screen.findByText(/0 cards queued/);
  } finally {
    finish();
    stub.mockRestore();
  }
});

it("reads the acceptance when a refresh changes a package before the next history poll", async () => {
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByRole("slider");
  await waitFor(() => expect(state("C")).toBe("fresh"));
  server.use(
    http.get("*/packages", () => HttpResponse.json([pkg("C", "accepted")])),
    http.get("*/events", () => HttpResponse.json([{ seq: 1, at: new Date().toISOString(), type: "decision.accept", subject: "C" }])),
  );
  await act(async () => { await qc.invalidateQueries({ queryKey: ["packages"] }); });
  await waitFor(() => expect(state("C")).toBe("done"));
});

it("bounds a continuously full event feed and stops at a repeated cursor", async () => {
  const { readShift } = await import("./useShift.js");
  const { api } = await import("../../../api/client.js");
  const after = vi.spyOn(api, "eventsAfter").mockImplementation(async (cursor) =>
    Array.from({ length: 500 }, (_, n) => ({ seq: cursor + n + 1, at: since } as Awaited<ReturnType<typeof api.eventsAfter>>[number])));
  try {
    const signal = new AbortController().signal;
    const log = await readShift({ head: 1, from: Date.now() - 12 * 3600_000, readAt: Date.now(), events: [] }, signal);
    expect(after).toHaveBeenCalledTimes(12);
    expect(log.head).toBe(6001);
    expect(log.events).toHaveLength(6000);
    after.mockResolvedValue(log.events.slice(-500));
    expect((await readShift(log, signal)).events).toEqual(log.events);
    expect(after).toHaveBeenCalledTimes(13);
  } finally {
    after.mockRestore();
  }
});

it("carries a known hold into a failed presentation read without its private reason", async () => {
  scrams = [{ scram: { scope: "organization", id: "s", reason: "private incident" } }];
  await renderPage(<OfficeView />);
  await screen.findByText("Organization SCRAM.");
  server.use(http.get("*/scrams", () => new HttpResponse(null, { status: 503 })));
  fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
  await screen.findByText(/Last known: Organization SCRAM/);
  await screen.findByText(/SCRAM status unknown.*as of/i);
  await waitFor(() => expect(state("A")).toBe("trip"));
  expect(screen.queryByText(/private incident/)).toBeNull();
});

it("marks an overdue clear reading unknown and cancels the current replay", async () => {
  server.use(http.get("*/events", () => HttpResponse.json([
    { seq: 1, at: since, type: "run.started", data: { package: "A", role: "author" } },
  ])));
  const { qc } = await renderPage(<OfficeView />);
  const slider = await screen.findByRole("slider");
  fireEvent.change(slider, { target: { value: String(Date.now() - 3600_000) } });
  await screen.findByRole("button", { name: "Back to now" });
  const later = Date.now() + 60_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(later);
  try {
    await act(async () => { await qc.invalidateQueries({ queryKey: ["events"] }); });
    await screen.findByText(/SCRAM status unknown.*as of/i);
    expect(screen.queryByRole("button", { name: "Back to now" })).toBeNull();
    expect(slider.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Take the next one" })).toBeNull();
    await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
    await waitFor(() => expect(slider.hasAttribute("disabled")).toBe(false));
    expect(screen.queryByRole("button", { name: "Back to now" })).toBeNull();
  } finally {
    clock.mockRestore();
  }
});

it("explains an empty record while preserving live work", async () => {
  await renderPage(<OfficeView />);
  await screen.findByText(/No recorded state to replay/i);
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
  await waitFor(() => expect(state("A")).toBe("work"));
});

it("does not keep checking a signed-out Inbox", async () => {
  server.use(http.get("*/auth/session", () => HttpResponse.json({ signed_in: false })));
  await renderPage(<OfficeView />);
  await screen.findByText(/Sign in to see your Inbox/);
  expect(screen.queryByText(/Checking the Inbox/)).toBeNull();
});

it("shows a confirmed stop only after the stop record arrives", async () => {
  scrams = [{ scram: { scope: "organization" } }];
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByText(/Stopping work/);
  scrams = [{ scram: { scope: "organization" }, stopped: { at: since } }];
  await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
  expect(screen.queryByText(/Stop recorded/)).toBeNull();
  scrams = [{ scram: { scope: "organization" }, stopped: { at: since, runs: 1, ms_to_stop: 1 } }];
  await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
  await screen.findByText(/Stop recorded for the original runs/);
});

it("keeps the selected time through a clock tick and returns to live at the uneven end", async () => {
  server.use(http.get("*/events", () => HttpResponse.json([
    { seq: 1, at: since, type: "run.started", data: { package: "A", role: "author" } },
  ])));
  const { qc } = await renderPage(<OfficeView />);
  const slider = await screen.findByRole("slider") as HTMLInputElement;
  const end = Number(slider.max);
  const key = (key: string) => fireEvent.keyDown(slider, { key });
  key("ArrowLeft");
  expect(slider.valueAsNumber).toBe(end - 60_000);
  key("ArrowLeft");
  expect(slider.valueAsNumber).toBe(end - 120_000);
  const clock = vi.spyOn(Date, "now").mockReturnValue(end + 12345);
  try {
    await act(async () => { await qc.invalidateQueries({ queryKey: ["events"] }); });
    await waitFor(() => expect(Number(slider.max)).toBe(end + 12345));
    expect(slider.valueAsNumber).toBe(end - 120_000);
    key("ArrowRight");
    expect(slider.valueAsNumber).toBe(end - 60_000);
    key("Home");
    expect(slider.value).toBe(slider.min);
    expect(screen.getByText("No recorded state at this time.")).toBeTruthy();
    key("End");
    expect(slider.value).toBe(slider.max);
    expect(slider.getAttribute("aria-valuetext")).toBe("Now");
    expect(screen.queryByText("Back to now")).toBeNull();
  } finally {
    clock.mockRestore();
  }
});

it("keeps the changed input visible and directs intake figures to recent requests", async () => {
  server.use(
    http.get("*/office/figures", () => HttpResponse.json({
      figures: [figure("capture", { state: "changed", href: { to: "/packages" } })], hidden: 0, needs_me: 0, inbox_items: 0,
    })),
    http.get("*/packages", () => HttpResponse.json([])),
    http.get("*/inbox", () => HttpResponse.json({ items: [] })),
  );
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("capture")).toBe("changed"));
  const pool = screen.getByRole("application");
  pool.focus();
  await userEvent.keyboard("{ArrowRight}");
  await screen.findByText("Card capture. Input changed.");
  await userEvent.keyboard("{Enter}");
  expect((await screen.findByRole("link", { name: "Browse recent requests" })).getAttribute("href")).toBe("/packages#captures-title");
});

it("keeps a tap from returning focus to the canvas after opening intake", async () => {
  server.use(http.get("*/office/figures", () => HttpResponse.json({
    figures: [figure("CAP", { role: "intake", state: "needs", href: { to: "/packages" } })],
    hidden: 0, needs_me: 1, inbox_items: 1, generated_at: new Date().toISOString(),
  })));
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("CAP")).toBe("hold"));
  const pool = screen.getByRole("application");
  pool.setPointerCapture = vi.fn();
  drawn.view["hit"] = "CAP";
  expect(fireEvent.pointerDown(pool, { pointerType: "touch" })).toBe(false);
  fireEvent.pointerUp(pool, { pointerType: "touch" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(pool);
});

it.each([
  [{ capture_id: "intake" }, true],
  [{ capture_id: "other" }, false],
  [{ capture_id: "intake", kind: "accept" }, false],
  [{ package_id: "intake" }, false],
  [{ package_id: "B", capture_id: "intake" }, false],
] as const)("matches an intake only to its own capture %j", async (identity, matches) => {
  waiting = [{ kind: "permission", risk: { rank: 1, label: "Gate" }, detail: "Check", ...identity, title: "Intake", since, href: { to: "/packages" } }];
  server.use(http.get("*/office/figures", () => HttpResponse.json({
    figures: [figure("intake", { role: "intake", href: { to: "/packages" }, state: "needs", place: "your-office" })],
    hidden: 0, needs_me: 1, inbox_items: 1, generated_at: new Date().toISOString(),
  })));
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("intake")).toBe("hold"));
  if (matches) {
    await screen.findByText(/1 waits on you/);
    expect(screen.queryByText(/disagree|has no card/)).toBeNull();
    const pool = screen.getByRole("application");
    fireEvent.keyDown(pool, { key: "ArrowRight" });
    fireEvent.keyDown(pool, { key: "Enter" });
    await screen.findByText("Browse recent requests");
  } else {
    await screen.findByText(/disagree/);
    expect(screen.getByText(/has no card/)).toBeTruthy();
  }
  expect(screen.queryByText("Take the next one")).toBeNull();
});

it("checks status politely in the pool and list, then announces a failed read", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  server.use(http.get("*/scrams", async () => {
    await gate;
    return new HttpResponse(null, { status: 503 });
  }));
  await renderPage(<OfficeView />);
  const checking = await screen.findByText("Checking SCRAM status.");
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  const list = await screen.findByText("Checking SCRAM status.");
  release();
  expect([checking, list].map((el) => el.getAttribute("role"))).toEqual(["status", "status"]);
  expect((await screen.findByText("SCRAM status unavailable.")).getAttribute("role")).toBe("alert");
});

it("distinguishes active scope from effective holds after staged restarts", async () => {
  const stopped = { at: since, runs: 2, ms_to_stop: 1 };
  scrams = [{ scram: { id: "real", scope: "organization" }, stopped },
    { scram: { id: "drill", scope: "project", project_id: "p1", drill: true }, stopped }];
  const held = (id: string, key: string) => figure(id, { project_id: "p1", state: "stuck", place: "quarantine", cause_key: "scram:" + key });
  let figures = [held("A", "real"), held("B", "real")];
  server.use(http.get("*/office/figures", () => HttpResponse.json({ figures, hidden: 0, needs_me: 0, inbox_items: 1, generated_at: new Date().toISOString() })));
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("trip"));
  figures = [figure("A", { project_id: "p1", cause_key: "run:A" }), held("B", "drill")];
  await act(async () => { await qc.invalidateQueries({ queryKey: ["office-figures"] }); });
  await waitFor(() => expect(state("A")).toBe("work"));
  expect(drawn.states.find((s) => s.id === "B")).toMatchObject({ state: "trip", drill: false });
  fireEvent.keyDown(screen.getByRole("application"), { key: "ArrowRight" });
  expect(screen.getByText("Drill hold. Real hold possible")).toBeTruthy();
  expect(screen.getByText(/1 card shown running/)).toBeTruthy();
  expect(screen.queryByText(/overrides|Stop confirmed for the affected work/)).toBeNull();
  expect(screen.queryByText("Take the next one")).toBeNull();
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
  expect(drawn.view["alarm"]).toBe(true);
});

it("zooms when the whole pool fits even if the canvas is shorter", async () => {
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("work"));
  const el = screen.getByRole("application");
  Object.defineProperties(el.closest(".core-view")!, { clientHeight: { value: 800 }, scrollHeight: { value: 800 } });
  Object.defineProperty(el, "clientHeight", { value: 500 });
  expect(fireEvent.wheel(el, { deltaY: 20 })).toBe(false);
});

it("resolves only unique project names while keeping the normalized key", async () => {
  localStorage.setItem("cr.projects.v1:sam", JSON.stringify([
    { id: "P1", name: "First plant", mode: "software" },
    { id: "P2", name: "Ambiguous", mode: "software" },
    { id: "p2", name: "Another", mode: "software" },
  ]));
  server.use(http.get("*/packages", () => HttpResponse.json([pkg("A"), { ...pkg("B"), project: "P2" }])));
  await renderPage(<WorkspaceProjectUser.Provider value="sam"><OfficeView /></WorkspaceProjectUser.Provider>);
  fireEvent.click(await screen.findByRole("button", { name: "First plant" }));
  await waitFor(() => expect(drawn.view["project"]).toBe("p1"));
  expect(screen.getByRole("button", { name: "p2" })).toBeTruthy();
});

it("does not lift a new hold from an earlier request that finishes late", async () => {
  const stopped = { at: since, runs: 1, ms_to_stop: 1 };
  let answer = figure("A", { project_id: "p1", cause_key: "run:A" });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reads = 0;
  server.use(http.get("*/office/figures", async () => {
    const snapshot = answer;
    if (++reads === 2) await gate;
    return HttpResponse.json({ figures: [snapshot], generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 1 });
  }));
  const { qc } = await renderPage(<OfficeView />);
  const refresh = (key: string) => qc.invalidateQueries({ queryKey: [key] });
  await waitFor(() => expect(state("A")).toBe("work"));
  const old = refresh("office-figures");
  await waitFor(() => expect(reads).toBe(2));
  scrams = [{ scram: { id: "new", scope: "project", project_id: "P1" }, stopped }];
  await act(async () => { await refresh("scrams"); });
  await waitFor(() => expect(state("A")).toBe("trip"));
  answer = figure("A", { state: "stuck", place: "quarantine", cause_key: "scram:new" });
  release();
  await act(async () => { await old; });
  await waitFor(() => expect(reads).toBe(3));
  expect(state("A")).toBe("trip");
  answer = figure("A", { project_id: "p1", cause_key: "run:A" });
  await act(async () => { await refresh("office-figures"); });
  await waitFor(() => expect(state("A")).toBe("work"));
  expect(screen.queryByText("Take the next one")).toBeNull();
  server.use(http.get("*/office/figures", () => new HttpResponse(null, { status: 503 })));
  await act(async () => { await refresh("office-figures"); });
  await waitFor(() => expect(state("A")).toBe("trip"));
});

it("waits for figures taken under the new scope when status arrives last", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reads = 0;
  server.use(
    http.get("*/scrams", async () => {
      await gate;
      return HttpResponse.json({ scrams: [{ scram: { id: "s", scope: "organization" }, stopped: { at: since, runs: 1, ms_to_stop: 1 } }] });
    }),
    http.get("*/office/figures", () => {
      reads++;
      return HttpResponse.json({ figures: [figure("A", { cause_key: "run:A" })], generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 1 });
    }),
  );
  await renderPage(<OfficeView />);
  await waitFor(() => expect(reads).toBe(1));
  expect(drawn.states).toEqual([]);
  release();
  await waitFor(() => expect(state("A")).toBe("work"));
  expect(reads).toBe(2);
  expect(state("B")).toBe("trip");
  expect(screen.queryByText("Take the next one")).toBeNull();
});

function pauseRead() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  return { pending, release };
}

it("keeps a healthy pool visible across both mode keys during slow reads inside staleTime", async () => {
  const wall = pauseRead();
  const back = pauseRead();
  let reads = 0;
  server.use(http.get("*/scrams", async ({ request }) => {
    const big = new URL(request.url).searchParams.has("presenting");
    reads++;
    if (big) await wall.pending;
    else if (reads > 1) await back.pending;
    return HttpResponse.json({ scrams: [] });
  }));
  const { qc } = await renderPage(<OfficeView />);
  qc.setQueryDefaults(["scrams"], { staleTime: 5000 });
  await screen.findByText("Take the next one");
  const healthy = () => {
    expect(screen.queryByText(/SCRAM status unknown|Rod positions unknown|Current holds unknown/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  };
  try {
    fireEvent.click(screen.getByText("Big screen"));
    await waitFor(() => expect(reads).toBe(2));
    healthy();
    wall.release();
    await waitFor(() => expect(qc.getQueryData(["scrams", true])).toBeDefined());
    fireEvent.click(screen.getByText("Leave big screen"));
    await waitFor(() => expect(reads).toBe(3));
    healthy();
    expect(screen.queryByText("Take the next one")).toBeNull();
    back.release();
    await screen.findByText("Take the next one");
    healthy();
  } finally {
    wall.release();
    back.release();
  }
});

it("uses a real project frame during an organization drill without turning the whole pool red", async () => {
  scrams = [{ scram: { id: "d", scope: "organization", drill: true } },
    { scram: { id: "r", scope: "project", project_id: "p1" } }];
  await renderPage(<OfficeView />);
  for (const mode of ["normal", "big"]) {
    if (mode === "big") fireEvent.click(screen.getByText("Big screen"));
    const root = (await screen.findByText("Project SCRAM and organization drill.")).closest(".core-view")!;
    expect(root.hasAttribute("data-project-stop")).toBe(true);
    expect(root.hasAttribute("data-alarm")).toBe(false);
    expect(root.hasAttribute("data-drill")).toBe(false);
  }
});

it("does not clear a new hold with a response that started before entering Big screen", async () => {
  const old = pauseRead();
  const confirm = pauseRead();
  let reads = 0;
  server.use(http.get("*/scrams", async ({ request }) => {
    if (new URL(request.url).searchParams.has("presenting")) {
      return HttpResponse.json({ scrams: [{ scram: { id: "new", scope: "organization" } }] });
    }
    reads++;
    if (reads === 2) await old.pending;
    if (reads === 3) await confirm.pending;
    return HttpResponse.json({ scrams: [] });
  }));
  const { qc } = await renderPage(<OfficeView />);
  qc.setQueryDefaults(["scrams"], { staleTime: 5000 });
  await screen.findByText("Take the next one");
  const earlier = qc.invalidateQueries({ queryKey: ["scrams", false] });
  await waitFor(() => expect(reads).toBe(2));
  try {
    fireEvent.click(screen.getByText("Big screen"));
    await screen.findByText("Organization SCRAM.");
    fireEvent.click(screen.getByText("Leave big screen"));
    await screen.findByText(/Last known: Organization SCRAM/);
    await act(async () => { old.release(); await earlier; });
    await waitFor(() => expect(reads).toBe(3));
    expect(screen.getByText(/Last known: Organization SCRAM/)).toBeTruthy();
    expect(screen.queryByText("Take the next one")).toBeNull();
    expect(screen.getByRole("button", { name: "Sound" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    confirm.release();
    await screen.findByText("Take the next one");
    expect(screen.queryByText(/Organization SCRAM/)).toBeNull();
  } finally {
    old.release();
    confirm.release();
  }
});

it("retains a new presentation hold through a failed return, then accepts a confirmed clear", async () => {
  let fail = false;
  server.use(http.get("*/scrams", ({ request }) => {
    if (new URL(request.url).searchParams.has("presenting")) {
      return HttpResponse.json({ scrams: [{ scram: { id: "new", scope: "project", project_id: "p1" } }] });
    }
    return fail ? new HttpResponse(null, { status: 503 }) : HttpResponse.json({ scrams: [] });
  }));
  const { qc } = await renderPage(<OfficeView />);
  qc.setQueryDefaults(["scrams"], { staleTime: 5000 });
  await screen.findByText("Take the next one");
  fireEvent.click(screen.getByText("Big screen"));
  await screen.findByText("Project SCRAM.");
  fail = true;
  fireEvent.click(screen.getByText("Leave big screen"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/SCRAM status unknown/);
  expect(screen.getByText(/Last known: Project SCRAM/)).toBeTruthy();
  expect(screen.queryByText("Take the next one")).toBeNull();
  fail = false;
  const refresh = () => act(async () => { await qc.invalidateQueries({ queryKey: ["scrams", false] }); });
  await refresh();
  await screen.findByText("Take the next one");
  fail = true;
  await refresh();
  await screen.findByRole("alert");
  expect(screen.queryByText(/Project SCRAM/)).toBeNull();
});

it("does not carry the previous member's hold through a pending switch", async () => {
  const { adoptSession } = await import("../../../lib/session.js");
  scrams = [{ scram: { id: "old", scope: "organization", reason: "previous reason" } }];
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByText("Organization SCRAM.");
  const slow = pauseRead();
  server.use(http.get("*/scrams", async () => {
    await slow.pending;
    return HttpResponse.json({ scrams: [] });
  }));
  try {
    fireEvent.click(screen.getByText("Big screen"));
    await screen.findByText(/Last known: Organization SCRAM/);
    await act(async () => { await adoptSession(qc, { registered: true, signed_in: true, user: "other" }); });
    await screen.findByText("Checking SCRAM status.");
    expect(screen.queryByText(/Organization SCRAM|previous reason/)).toBeNull();
  } finally {
    slow.release();
  }
});

it("keeps the newer clear when a cached key still has a hold and confirms both rapid switches", async () => {
  const back = pauseRead();
  const nextWall = pauseRead();
  let normal = 0;
  let wall = 0;
  server.use(http.get("*/scrams", async ({ request }) => {
    if (new URL(request.url).searchParams.has("presenting")) {
      if (++wall > 1) await nextWall.pending;
    } else if (++normal === 1) {
      return HttpResponse.json({ scrams: [{ scram: { id: "old", scope: "organization" } }] });
    } else await back.pending;
    return HttpResponse.json({ scrams: [] });
  }));
  const { qc } = await renderPage(<OfficeView />);
  qc.setQueryDefaults(["scrams"], { staleTime: 5000 });
  await screen.findByText("Organization SCRAM.");
  try {
    fireEvent.click(screen.getByText("Big screen"));
    await waitFor(() => expect(screen.queryByText(/Organization SCRAM/)).toBeNull());
    fireEvent.click(screen.getByText("Leave big screen"));
    await waitFor(() => expect(normal).toBe(2));
    expect(screen.queryByText(/Organization SCRAM|Rod positions unknown/)).toBeNull();
    expect(screen.queryByText("Take the next one")).toBeNull();
    fireEvent.click(screen.getByText("Big screen"));
    await waitFor(() => expect(wall).toBe(2));
    back.release();
    await waitFor(() => expect(qc.isFetching({ queryKey: ["scrams", false] })).toBe(0));
    expect(screen.getByText("Refreshing SCRAM status.").getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
    nextWall.release();
    await waitFor(() => expect(screen.queryByText("Refreshing SCRAM status.")).toBeNull());
  } finally {
    back.release();
    nextWall.release();
  }
});

it.each([false, true])("dates an old source independently of transport and recovers (hold %s)", async (hold) => {
  if (hold) scrams = [{ scram: { id: "stop", scope: "project", project_id: "p1" } }];
  let generated = new Date(Date.now() - 900_000).toISOString();
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let delay = false;
  server.use(http.get("*/office/figures", async () => {
    reads++;
    if (delay) await gate;
    return HttpResponse.json({ figures: [figure("A", { project_id: "p1", cause_key: "run:A" })], hidden: 0, needs_me: 1, inbox_items: 1, generated_at: generated });
  }));
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe(hold ? "trip" : "work"));
  const notice = "Plant reading as of " + new Date(generated).toLocaleString() + ".";
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.queryByText(/refresh failed/i)).toBeNull();
  expect(reads).toBeLessThanOrEqual(2);
  delay = true;
  generated = new Date().toISOString();
  const before = reads;
  const refresh = qc.invalidateQueries({ queryKey: ["office-figures"] });
  await waitFor(() => expect(reads).toBeGreaterThan(before));
  expect(screen.getByText(notice)).toBeTruthy();
  release();
  await act(async () => { await refresh; });
  await waitFor(() => expect(state("A")).toBe("work"));
  expect(screen.queryByText(notice)).toBeNull();
  if (hold) expect(screen.queryByText("Take the next one")).toBeNull();
});

it.each([undefined, "invalid", new Date(Date.now() + 900_000).toISOString()])("qualifies an uncertain source timestamp %s in both views", async (generated_at) => {
  server.use(http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A")], hidden: 0, needs_me: 1, inbox_items: 1, generated_at })));
  await renderPage(<OfficeView />);
  const notice = generated_at?.includes("T") ? /Plant reading as of/ : /Plant reading time unavailable/;
  await screen.findByText(notice);
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.queryByText(/refresh failed/i)).toBeNull();
});

it.each([["packages", "packages"], ["active-runs", "runs/active"]])("qualifies cached %s on refetch failure", async (key, path) => {
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("work"));
  server.use(http.get("*/" + path, () => new HttpResponse(null, { status: 503 })));
  await act(async () => { await qc.invalidateQueries({ queryKey: [key] }); });
  await screen.findByText(/Card or run data may be missing or out of date/);
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  expect(screen.getByText(/Card or run data may be missing or out of date/)).toBeTruthy();
});

it("explains a project lock without assigning a hold to an unidentified running card", async () => {
  waiting = [];
  scrams = [{ scram: { id: "stop", scope: "project", project_id: "p1" } }];
  server.use(http.get("*/packages", () => HttpResponse.json([])),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A")], generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 0 })));
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("work"));
  const pool = screen.getByRole("application");
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  fireEvent.keyDown(pool, { key: "Enter" });
  expect(document.querySelector(".core-tip")?.textContent).toContain("Running. Cannot open during a project SCRAM because the project is unknown");
  expect(document.querySelector(".sr-only[role=status]")?.textContent).toContain("project is unknown");
  expect(drawn.view["focus"]).toBeUndefined();
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
});

const alphaStop = { id: "real", scope: "project", project_id: "alpha" };
const orgDrill = { id: "exercise", scope: "organization", drill: true };

it.each([
  [[alphaStop, orgDrill], "a project SCRAM and an organization drill"],
  [[alphaStop], "a project SCRAM"],
  [[{ ...alphaStop, drill: true }], "a project SCRAM drill"],
  [[orgDrill], "an organization SCRAM drill"],
  [[{ ...orgDrill, drill: false }], "an organization SCRAM"],
] as const)("explains a locked drawer without stopping resumed work under %j", async (active, scope) => {
  waiting = [];
  scrams = active.map((scram) => ({ scram, stopped: { at: since, runs: 1, ms_to_stop: 1 } }));
  server.use(http.get("*/packages", () => HttpResponse.json([{ ...pkg("A"), project: "alpha" }])),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A", { project_id: "alpha", cause_key: "run:A" })],
      generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 0 })));
  await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("work"));
  const pool = screen.getByRole("application");
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  fireEvent.keyDown(pool, { key: "Enter" });
  const message = "Running. Cannot open during " + scope;
  expect(document.querySelector(".core-tip > span")?.textContent).toBe(message);
  expect(document.querySelector(".sr-only[role=status]")?.textContent).toBe("Card A. " + message + ".");
  expect(drawn.view["focus"]).toBeUndefined();
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByText("Big screen"));
  expect(document.querySelector(".core-tip")).toBeNull();
  expect(screen.queryByText(/Cannot open/)).toBeNull();
});

it.each(["real", "drill", "member"])("uses the retained same-member hold for the List marker after a failed switch (%s)", async (kind) => {
  const { adoptSession } = await import("../../../lib/session.js");
  let fail = false;
  server.use(http.get("*/scrams", ({ request }) => {
    if (new URL(request.url).searchParams.has("presenting")) {
      return HttpResponse.json({ scrams: [{ scram: kind === "drill" ? orgDrill : alphaStop }] });
    }
    return fail ? new HttpResponse(null, { status: 503 }) : HttpResponse.json({ scrams: [] });
  }));
  const { qc } = await renderPage(<OfficeView />);
  qc.setQueryDefaults(["scrams"], { staleTime: 5000 });
  await screen.findByText("Take the next one");
  fireEvent.click(screen.getByText("Big screen"));
  await screen.findByText(kind === "drill" ? "Organization SCRAM drill." : "Project SCRAM.");
  fail = true;
  fireEvent.click(screen.getByText("Leave big screen"));
  await screen.findByText(/SCRAM status unknown/);
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  const marker = () => document.querySelector(".office-view")?.hasAttribute("data-scram-active");
  expect(screen.getByText(/SCRAM status unknown/).getAttribute("role")).toBe("alert");
  expect(marker()).toBe(kind !== "drill");
  if (kind === "member") {
    await act(async () => { await adoptSession(qc, { registered: true, signed_in: true, user: "other" }); });
    await screen.findByText("SCRAM status unavailable.");
  } else {
    fail = false;
    await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams", false] }); });
  }
  await waitFor(() => expect(marker()).toBe(false));
  expect(screen.queryByText(/SCRAM status unknown/)).toBeNull();
});

it("lets another project open until the SCRAM reading becomes uncertain", async () => {
  scrams = [{ scram: alphaStop, stopped: { at: since, runs: 1, ms_to_stop: 1 } }];
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("B")).toBe("hold"));
  const pool = screen.getByRole("application");
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  expect(document.querySelector(".core-tip > span")?.textContent).toBe("Waits on you");
  fireEvent.keyDown(pool, { key: "Enter" });
  await waitFor(() => expect(drawn.view["focus"]).toBe("B"));
  server.use(http.get("*/scrams", () => new HttpResponse(null, { status: 503 })));
  await act(async () => { await qc.invalidateQueries({ queryKey: ["scrams"] }); });
  await waitFor(() => expect(drawn.view["focus"]).toBeUndefined());
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  fireEvent.keyDown(pool, { key: "Enter" });
  expect(document.querySelector(".core-tip > span")?.textContent).toContain("Cannot open until SCRAM status is confirmed");
  expect(screen.getByRole("button", { name: "Sound" }).hasAttribute("disabled")).toBe(true);
});

it.each(["same package", "no card", "capture", "invalid date"])("dates the oldest counted Inbox item (%s)", async (kind) => {
  const older = new Date(Date.now() - 6 * 3600_000).toISOString();
  const second = kind === "capture" ? { ...item("CAP", "permission"), package_id: undefined, capture_id: "CAP", href: { to: "/packages" } }
    : item(kind === "no card" ? "absent" : "B");
  waiting = [{ ...item("B"), since, risk: { rank: 1, label: "Gate" } }, { ...second, since: kind === "invalid date" ? "invalid" : older }];
  const figures = [figure("B", { state: "needs", place: "your-office" })];
  if (kind === "capture") figures.push(figure("CAP", { role: "intake", state: "needs", place: "your-office", href: { to: "/packages" } }));
  server.use(http.get("*/office/figures", () => HttpResponse.json({
    figures, hidden: 0, needs_me: figures.length, inbox_items: 2, generated_at: new Date().toISOString(),
  })));
  await renderPage(<OfficeView />);
  await screen.findByRole("heading", { name: /2 wait on you/ });
  const subtitle = document.querySelector(".core-say")!.textContent;
  if (kind === "invalid date") expect(subtitle).not.toContain("The oldest");
  else expect(subtitle).toContain("The oldest has waited 6 h.");
  if (kind === "no card") expect(subtitle).toContain("1 Inbox item has no card.");
  expect(screen.getByText("Take the next one")).toBeTruthy();
});

it.each(["missing", "failed"])("qualifies stale projectless work with %s package data until the floor recovers", async (mode) => {
  waiting = [];
  scrams = [{ scram: alphaStop, stopped: { at: since, runs: 1, ms_to_stop: 1 } }];
  let stale = true;
  server.use(http.get("*/packages", () => mode === "failed" ? new HttpResponse(null, { status: 503 }) : HttpResponse.json([])),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A", { cause_key: "run:A" })],
      generated_at: stale ? since : new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 0 })));
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByText(/Plant reading as of/);
  await waitFor(() => expect(state("A")).toBe("unverified"));
  const pool = screen.getByRole("application");
  fireEvent.keyDown(pool, { key: "ArrowRight" });
  fireEvent.keyDown(pool, { key: "Enter" });
  expect(document.querySelector(".core-tip")?.textContent).toContain("Activity unconfirmed. Cannot open during a project SCRAM because the project is unknown");
  expect(screen.queryByText(/shown running/)).toBeNull();
  expect(drawn.view["focus"]).toBeUndefined();
  stale = false;
  await act(async () => { await qc.invalidateQueries({ queryKey: ["office-figures"] }); });
  await waitFor(() => expect(state("A")).toBe("work"));
  expect(document.querySelector(".core-tip")?.textContent).toContain("Running. Cannot open");
  expect(screen.getByRole("slider").hasAttribute("disabled")).toBe(true);
});

it.each(["author", "pre-check", "intake"])("flags a running %s with its own Inbox item even at equal totals and recovers", async (role) => {
  const intake = role === "intake";
  const own = intake ? { ...item("A", "permission"), package_id: undefined, capture_id: "A", href: { to: "/packages" } }
    : item("A", role === "pre-check" ? "permission" : "question");
  waiting = [own];
  let working = true;
  server.use(http.get("*/office/figures", () => HttpResponse.json({
    figures: [figure("A", { role, ...(intake ? { href: { to: "/packages" } } : {}),
      ...(working ? {} : { state: "needs", place: "your-office" }) })],
    generated_at: new Date().toISOString(), hidden: 0, needs_me: working ? 0 : 1, inbox_items: 1,
  })));
  const { qc } = await renderPage(<OfficeView />);
  await screen.findByText(/Inbox and the plant disagree/);
  expect(screen.queryByText(/The oldest|has no card/)).toBeNull();
  fireEvent.keyDown(screen.getByRole("application"), { key: "ArrowRight" });
  expect(document.querySelector(".core-tip")?.textContent).toContain("Activity unconfirmed");
  working = false;
  await act(async () => { await qc.invalidateQueries({ queryKey: ["office-figures"] }); });
  await screen.findByText(/1 waits on you/);
  expect(screen.queryByText(/disagree/)).toBeNull();
});

it("stops relying on a cached unrelated owner after a failed package refresh", async () => {
  waiting = [];
  scrams = [{ scram: alphaStop, stopped: { at: since, runs: 1, ms_to_stop: 1 } }];
  let fail = false;
  server.use(http.get("*/packages", () => fail ? new HttpResponse(null, { status: 503 }) : HttpResponse.json([pkg("A")])),
    http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A")], generated_at: since, hidden: 0, needs_me: 0, inbox_items: 0 })));
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("A")).toBe("work"));
  const refresh = () => act(async () => { await qc.invalidateQueries({ queryKey: ["packages"] }); });
  fail = true;
  await refresh();
  await waitFor(() => expect(state("A")).toBe("unverified"));
  fail = false;
  await refresh();
  await waitFor(() => expect(state("A")).toBe("work"));
});

it("keeps an intake permission separate from a running package with the same id", async () => {
  waiting = [{ ...item("A", "permission"), package_id: undefined, capture_id: "A", href: { to: "/packages" } }];
  server.use(http.get("*/office/figures", () => HttpResponse.json({ figures: [figure("A")], generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 1 })));
  await renderPage(<OfficeView />);
  await screen.findByText(/1 Inbox item has no card/);
  expect(screen.queryByText(/disagree/)).toBeNull();
});

it("starts at the latest page after an empty shift, then follows the positive cursor", async () => {
  const { readShift } = await import("./useShift.js");
  const { api } = await import("../../../api/client.js");
  const old = new Date(Date.now() - 13 * 3600e3).toISOString();
  const rows = Array.from({ length: 6002 }, (_, i) => ({ seq: i + 1, at: i < 6000 ? old : since } as Awaited<ReturnType<typeof api.eventsAfter>>[number]));
  const before = vi.spyOn(api, "eventsBefore").mockResolvedValueOnce([]).mockImplementation(async (n) =>
    rows.filter((e) => !n || e.seq < n).reverse().slice(0, 500));
  const after = vi.spyOn(api, "eventsAfter").mockImplementation(async (n) => rows.filter((e) => e.seq > n).slice(0, 500));
  try {
    const controller = new AbortController();
    const empty = await readShift(undefined, controller.signal);
    expect(empty.head).toBe(0);
    const latest = await readShift(empty, controller.signal);
    expect(latest.events).toEqual(rows.slice(-2));
    expect(before.mock.calls).toEqual([[0], [0]]);
    expect(latest.head).toBe(6002);
    expect(latest.readAt - latest.from).toBe(12 * 3600e3);
    const next = await readShift({ ...latest, head: 6000, events: [] }, controller.signal);
    expect(next.events).toEqual(latest.events);
    expect((await readShift(next, controller.signal)).events).toEqual(next.events);
    expect(after.mock.calls).toEqual([[6000], [6002]]);
    before.mockImplementationOnce(async () => { controller.abort(); return []; });
    await expect(readShift(empty, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(readShift(empty, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(before).toHaveBeenCalledTimes(3);
  } finally {
    before.mockRestore();
    after.mockRestore();
  }
});

it.each(["packages", "inbox"])("qualifies an accepted card still awaiting acceptance until %s catches up", async (key) => {
  let accepted = true;
  server.use(
    http.get("*/packages", () => HttpResponse.json([pkg("B", accepted ? "accepted" : "in-verification")])),
    http.get("*/office/figures", () => HttpResponse.json({
      figures: [], generated_at: new Date().toISOString(), hidden: 0, needs_me: 0, inbox_items: 1,
    })),
    http.get("*/events", () => HttpResponse.json([{ seq: 1, at: since, type: "decision.accept", subject: "B" }])),
  );
  const { qc } = await renderPage(<OfficeView />);
  await waitFor(() => expect(state("B")).toBe("done"));
  await screen.findByText(/Inbox and the plant disagree/);
  expect(screen.queryByText(/1 waits on you|The oldest/)).toBeNull();
  expect(screen.getByRole("button", { name: "Review card" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("application"), { key: "ArrowRight" });
  expect(document.querySelector(".core-tip")?.textContent).toContain("Status unconfirmed");
  if (key === "packages") accepted = false;
  else waiting = [item("C")];
  await act(async () => { await qc.invalidateQueries({ queryKey: [key] }); });
  await screen.findByText(/1 waits on you/);
  expect(screen.queryByText(/disagree/)).toBeNull();
  expect(screen.getByRole("button", { name: "Take the next one" })).toBeTruthy();
});
