import { resolve } from "node:path";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import type { ActionDescriptor, AdminView, OfficeItem, Run, RuntimePin, RuntimeStatus } from "../api/types.js";
import { Shell } from "../components/Shell.js";
import { Policies } from "../pages/Policies.js";
import { Registers } from "../pages/Registers.js";
import { RosterDetails } from "../pages/Roster.js";
import { cardLabel, cardStatusWords, filterPackages } from "../pages/Packages.js";
import { nextLine } from "../lib/next.js";
import { plainItem } from "../lib/plainError.js";
import { ANSWER_POLL_MS, PlaceError, StoppedAnswering } from "../router.js";
import { DIGEST, pkg } from "../test/fixtures.js";
import { renderPage } from "../test/render.js";
import { server } from "../test/server.js";
import { buildCommands, filterCommands } from "./commands.js";
import { PLACES } from "./places.js";
import { resetLiveStatus, useLiveEvents, useLiveStatus } from "../lib/live.js";

/** Shell, places and command palette (plan tasks 3.1 and 3.2; specification 12, WB-03). */

const refusedPin: ActionDescriptor = {
  command: "runtime.pin", label: "Pin a runtime version", allowed: false, signature: "direct", authority: ["administrator"],
  missing: ["administrator authority"], reason_code: "authority-missing", reason: "This needs administrator authority, which your qualification does not include",
  change: "An administrator issues you a qualification with that authority.",
};
const allowedScram: ActionDescriptor = { command: "scram.pull", label: "Pull SCRAM", allowed: true, signature: "direct" };

function adminView(over: Partial<AdminView> = {}): AdminView {
  return {
    me: { userName: "ben", memberId: "mem_1", orgId: "org_local" },
    registry: { qualifications: [], credentials: [], delegations: [], bindings: [], change_requests: [], budgets: [] },
    hardware_formats_in_force: ["packed", "fido-u2f", "tpm"],
    bootstrap: false,
    qualification: null,
    members: [{ id: "mem_1", org_id: "org_local", user_name: "ben", display_name: "Ben", status: "active" }],
    projects: [],
    policy: null,
    commands: [
      { name: "runtime.pin", label: "Pin a runtime version", signature: "direct", need: "administrator" },
      { name: "scram.pull", label: "Pull SCRAM", signature: "direct", need: "member" },
    ],
    actions: [refusedPin, allowedScram],
    floors: [{ code: "not-human", sentence: "Only a person may take this action.", change: "Nothing changes this." }],
    ...over,
  };
}

describe("commands", () => {
  it("lists the viewed package's actions first, then places, administration and packages, keeping refused ones with their reason", () => {
    const cmds = buildCommands({
      places: PLACES,
      packages: [pkg({ id: "WP-7", title: "Pump skid" })],
      packageId: "WP-7",
      packageActions: [{ command: "accept", label: "Accept", allowed: true, signature: "direct" }, { command: "draft.edit", label: "Edit draft", allowed: true, signature: "none" }],
      adminActions: [refusedPin],
    });
    expect(cmds.map((c) => c.group)).toEqual(["This card", "This card", ...PLACES.map(() => "Places"), "Administration", "Cards"]);
    expect(cmds[0]).toMatchObject({ label: "Accept", signed: true, target: { to: "/packages/$id", params: { id: "WP-7" }, hash: "decide" } });
    expect(cmds[1]!.target.hash).toBe("criteria");
    const pin = cmds.find((c) => c.id === "Administration:runtime.pin")!;
    expect(pin).toMatchObject({ allowed: false, missing: ["administrator authority"], target: { to: "/policies", hash: "command-runtime.pin" } });
    expect(pin.change).toMatch(/issues you a qualification/);
  });

  it("matches every word anywhere, with labels that start with the query first", () => {
    const cmds = buildCommands({ places: PLACES, packages: [pkg({ id: "WP-9", title: "Usage of steam" })] });
    expect(filterCommands(cmds, "usage").map((c) => c.label)).toEqual(["Usage", "Usage of steam", "Control room"]);
    expect(filterCommands(cmds, "wp-9 steam").map((c) => c.label)).toEqual(["Usage of steam"]);
    expect(filterCommands(cmds, "")).toHaveLength(cmds.length);
  });
});

/** The real shell over a router that knows every place, each showing its own path. */
async function renderShell(path = "/inbox") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <Shell session={{ registered: true, signed_in: true, user: "ben" }}>
        <Outlet />
      </Shell>
    ),
  });
  const children = [...PLACES.map((p) => p.to), "/packages/$id"].map((to) =>
    createRoute({ getParentRoute: () => root, path: to, component: () => <p>at {to}</p> }),
  );
  const router = createRouter({ routeTree: root.addChildren(children), history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function apiFor(over: { actions?: ActionDescriptor[] } = {}) {
  server.use(
    http.get("*/office", () => HttpResponse.json([])),
    http.get("*/packages", () => HttpResponse.json([pkg({ id: "WP-7", title: "Pump skid" })])),
    http.get("*/admin", () => HttpResponse.json(adminView())),
    http.get("*/packages/WP-7/actions", () => HttpResponse.json(over.actions ?? [{ command: "accept", label: "Accept", allowed: true, signature: "direct" }])),
  );
}

describe("shell and palette", () => {
  it("shows every place in one navigation and marks the current one", async () => {
    apiFor();
    await renderShell("/registers");
    const nav = screen.getByRole("navigation", { name: "Places" });
    const user = userEvent.setup();
    const more = within(nav).getByRole("button", { name: "More" });
    if (more.getAttribute("aria-expanded") === "false") await user.click(more);
    // Every place but Control room, whose one entry is the top bar's button.
    for (const p of PLACES.filter((x) => x.to !== "/control-room")) expect(nav.textContent).toContain(p.label);
    expect(within(nav).queryByRole("link", { name: "Control room" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Control room/ })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Registers" }).getAttribute("aria-current")).toBe("page");
  });

  it("still lists the current place when its group is folded, so the navigation always shows where you are", async () => {
    apiFor();
    await renderShell("/registers");
    const nav = screen.getByRole("navigation", { name: "Places" });
    const audit = within(nav).getByRole("button", { name: "More" });
    if (audit.getAttribute("aria-expanded") === "true") await userEvent.setup().click(audit);
    expect(audit.getAttribute("aria-expanded")).toBe("false");
    expect(within(nav).getByRole("link", { name: "Registers" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).queryByRole("link", { name: "Records" })).toBeNull();
  });

  it("keeps the menu short: Today, Board and Terminals, everything else folded under More", async () => {
    localStorage.setItem("cr.nav-collapsed", JSON.stringify({ Audit: false, "Control / Setup": false }));
    apiFor();
    await renderShell("/today");
    const nav = screen.getByRole("navigation", { name: "Places" });
    const shown = within(nav).getAllByRole("link").map((a) => a.textContent?.trim());
    expect(shown).toEqual(["Today", "Board", "Terminals"]);
    const more = within(nav).getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await userEvent.setup().click(more);
    // Every place but Control room (the top bar's button is its entry), in plain groups.
    expect(within(nav).getAllByRole("link")).toHaveLength(PLACES.length - 1);
    expect(within(nav).getByRole("list", { name: "Watch" })).toBeTruthy();
    expect(within(nav).getByRole("list", { name: "Set up" })).toBeTruthy();
    expect(within(nav).getByRole("list", { name: "Look up" })).toBeTruthy();
    localStorage.removeItem("cr.nav-collapsed");
  });

  const setupRecord: ActionDescriptor = { command: "setup.record", label: "Record setup", allowed: true, signature: "none" };
  // More starts folded in each of these; a click in one must not open it for the next.
  beforeEach(() => localStorage.removeItem("cr.nav-collapsed"));

  it("keeps Setup with the daily places until setup is confirmed, for someone who may confirm it", async () => {
    sessionStorage.setItem("cr.setupSkipped", "1");
    try {
      apiFor();
      server.use(
        http.get("*/setup", () => HttpResponse.json({ confirmed: false })),
        http.get("*/admin", () => HttpResponse.json(adminView({ actions: [refusedPin, allowedScram, setupRecord] }))),
      );
      await renderShell("/today");
      const nav = screen.getByRole("navigation", { name: "Places" });
      await waitFor(() => expect(within(nav).getAllByRole("link").map((a) => a.textContent?.trim().replace(/[\d!]+$/, ""))).toEqual(["Today", "Board", "Terminals", "Setup"]));
      const more = within(nav).getByRole("button", { name: "More" });
      if (more.getAttribute("aria-expanded") === "false") await userEvent.setup().click(more);
      const setUp = within(nav).getByRole("list", { name: "Set up" });
      expect(within(setUp).queryByRole("link", { name: "Setup" })).toBeNull();
      expect(within(nav).getAllByRole("link", { name: "Setup" })).toHaveLength(1);
    } finally {
      sessionStorage.removeItem("cr.setupSkipped");
    }
  });

  it("keeps Setup under More for someone who may not confirm setup, even before it is confirmed", async () => {
    sessionStorage.setItem("cr.setupSkipped", "1");
    try {
      apiFor();
      let setupRead = false;
      server.use(http.get("*/setup", () => { setupRead = true; return HttpResponse.json({ confirmed: false }); }));
      await renderShell("/today");
      const nav = screen.getByRole("navigation", { name: "Places" });
      await waitFor(() => expect(setupRead).toBe(true));
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(within(nav).getAllByRole("link").map((a) => a.textContent?.trim().replace(/[\d!]+$/, ""))).toEqual(["Today", "Board", "Terminals"]);
    } finally {
      sessionStorage.removeItem("cr.setupSkipped");
    }
  });

  it("puts Setup only under More once setup is confirmed", async () => {
    apiFor();
    let setupRead = false;
    server.use(
      http.get("*/setup", () => { setupRead = true; return HttpResponse.json({ confirmed: true }); }),
      http.get("*/admin", () => HttpResponse.json(adminView({ actions: [refusedPin, allowedScram, setupRecord] }))),
    );
    await renderShell("/today");
    const nav = screen.getByRole("navigation", { name: "Places" });
    await waitFor(() => expect(setupRead).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent?.trim().replace(/[\d!]+$/, ""))).toEqual(["Today", "Board", "Terminals"]);
    const more = within(nav).getByRole("button", { name: "More" });
    if (more.getAttribute("aria-expanded") === "false") await userEvent.setup().click(more);
    expect(within(within(nav).getByRole("list", { name: "Set up" })).getByRole("link", { name: "Setup" })).toBeTruthy();
  });

  it("toggles between the current work page and Control room from the top bar", async () => {
    apiFor();
    const router = await renderShell("/today");
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: /Control room/i });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    await waitFor(() => expect(router.state.location.pathname).toBe("/control-room"));
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await user.click(toggle);
    await waitFor(() => expect(router.state.location.pathname).toBe("/today"));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("offers no look picker: the control room look is the only look, and the app stays off the root", async () => {
    apiFor();
    delete document.documentElement.dataset["look"];
    await renderShell();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/workspace options/i));
    expect(screen.queryByRole("group", { name: "Board look" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Drafting table|Instrument panel/ })).toBeNull();
    expect(document.documentElement.dataset["look"]).toBeUndefined();
  });

  it("forgets the event stream state on sign out", async () => {
    apiFor();
    server.use(http.post("*/auth/logout", () => HttpResponse.json({ registered: true, signed_in: false })));
    let source: { emit(type: string): void } | undefined;
    class Source {
      private fns = new Map<string, (() => void)[]>();
      constructor() {
        source = this;
      }
      addEventListener(type: string, fn: () => void) {
        this.fns.set(type, [...(this.fns.get(type) ?? []), fn]);
      }
      emit(type: string) {
        for (const fn of this.fns.get(type) ?? []) fn();
      }
      close() {}
    }
    vi.stubGlobal("EventSource", Source);
    try {
      resetLiveStatus();
      const probe = renderHook(() => { useLiveEvents(true); return useLiveStatus(); }, {
        wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
      });
      act(() => source!.emit("error"));
      expect(probe.result.current.status).toBe("unknown");
      await renderShell();
      await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() => expect(probe.result.current.status).toBe("connecting"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens on Ctrl+K, finds a place by typing, and goes there on Enter", async () => {
    apiFor();
    const router = await renderShell();
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox", { name: /Search places/ });
    expect(document.activeElement).toBe(input);
    await user.type(input, "polic");
    await waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toContain("Policies"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/policies"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists a command the viewer may not take, says why and what would change it, and does nothing when chosen", async () => {
    apiFor();
    const router = await renderShell();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Search or run a command/ }));
    await user.type(screen.getByRole("combobox"), "pin a runtime");
    const option = await screen.findByRole("option", { name: /Pin a runtime version/ });
    expect(option.getAttribute("aria-disabled")).toBe("true");
    expect(option.textContent).toContain("not available");
    expect(screen.getByText(/which your qualification does not include/)).toBeTruthy();
    expect(screen.getByText(/What would change it: An administrator issues you a qualification/)).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(router.state.location.pathname).toBe("/inbox");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("offers the viewed package's decisions and takes an allowed one to the decision bar", async () => {
    apiFor();
    const router = await renderShell("/packages/WP-7");
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByText("This card");
    expect(screen.getByRole("option", { selected: true }).textContent).toContain("Accept");
    expect(screen.getByRole("option", { selected: true }).textContent).toContain("passkey");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.hash).toBe("decide"));
    expect(router.state.location.pathname).toBe("/packages/WP-7");
  });

  it("does not offer Accept from the palette on unverified Safety work (ruling 16)", async () => {
    apiFor();
    server.use(
      http.get("*/packages", () => HttpResponse.json([pkg({ id: "WP-7", title: "Pump skid", grade: "safety", status: "in-verification" })])),
      http.get("*/packages/WP-7/person-verifications", () => HttpResponse.json([])),
    );
    await renderShell("/packages/WP-7");
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByText("This card");
    await waitFor(() => expect(screen.getByRole("option", { name: /Accept/ }).getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByText(/A person verification of the current work must come before Accept/)).toBeTruthy();
  });

  it("keeps focus in the palette when a refused command is clicked, and Escape still closes it", async () => {
    apiFor();
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox");
    await user.type(input, "pin a runtime");
    await user.click(await screen.findByRole("option", { name: /Pin a runtime version/ }));
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Focus that escapes to the page behind comes straight back.
    screen.getByRole("link", { name: "Terminals" }).focus();
    expect(document.activeElement).toBe(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when what the viewer may do could not be checked", async () => {
    apiFor();
    server.use(http.get("*/admin", () => HttpResponse.json({ code: "error", message: "down" }, { status: 500 })));
    await renderShell();
    await userEvent.setup().keyboard("{Control>}k{/Control}");
    expect(await screen.findByText(/What you may do could not be checked/)).toBeTruthy();
  });

  it("closes on Escape and gives focus back to where it was", async () => {
    apiFor();
    await renderShell();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: /Search or run a command/ });
    await user.click(trigger);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("moves with the arrow keys and wraps around", async () => {
    apiFor();
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await act(async () => {});
    const first = screen.getByRole("option", { selected: true }).textContent;
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("option", { selected: true }).textContent).not.toBe(first);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { selected: true }).textContent).toBe(first);
  });
});

describe("places", () => {
  it("filters cards by every word and by status; Agent working covers released and in-work cards", () => {
    const all = [pkg({ id: "WP-1", title: "Pump skid", status: "in-work" }), pkg({ id: "WP-2", title: "Pump house", status: "accepted" })];
    expect(filterPackages([...all, pkg({ id: "WP-3", title: "Pump pit", status: "released" })], "pump", "in-work").map((p) => p.id)).toEqual(["WP-1", "WP-3"]);
    expect(filterPackages(all, "pump", "open").map((p) => p.id)).toEqual(["WP-1"]);
    expect(filterPackages(all, "pump", "all").map((p) => p.id)).toEqual(["WP-1", "WP-2"]);
    expect(filterPackages(all, "house", "accepted").map((p) => p.id)).toEqual(["WP-2"]);
  });

  // #392: `controlrod cards` and All cards read the package status alone, so a card whose only run
  // failed still read "Agent working". Both now take it from the office's "unfinished" item.
  it("reads a card whose only run failed as Did not finish in All cards, on Today, on the board and in `controlrod cards`", async () => {
    const p = pkg({ id: "WP-1", status: "in-work" });
    const ended: OfficeItem = { kind: "unfinished", package_id: p.id, package_revision: p.revision, title: p.title, detail: "Run failed: timeout", since: "2026-12-21T10:00:00Z" };
    const words = cardStatusWords("software");
    // The command line's own code (scripts/lib/cards.mjs); the path is a variable so the typecheck does not follow it.
    const cardsPath = resolve(__dirname, "../../../../scripts/lib/cards.mjs");
    const { cardStatus } = (await import(/* @vite-ignore */ cardsPath)) as { cardStatus: (pkg: unknown, office: unknown[]) => string };
    const today = plainItem({ ...ended, risk: { label: "Did not finish" } });
    expect(today.label).toBe("Did not finish");
    expect(cardStatus(p, [ended])).toBe(`${today.label}: timeout`);
    expect(cardLabel(p, [ended], words)).toBe(`${today.label}: ${today.detail}`);
    // The board's card says it as its next step, from the run itself, and never "Agent working".
    const failed = { id: "R-1", role: "author", status: "failed", error: "timeout", failure_kind: "timeout", package_revision: p.revision, queued_at: "2026-12-21T09:15:00Z" } as Run;
    const board = nextLine({ pkg: p, actions: [], office: [ended], verifications: [], originators: [], otherQualifiedVerifier: true, runActive: false, runs: [failed] });
    expect(board).toMatchObject({ tone: "needs", text: "The agent could not finish. Run it again", detail: today.detail });
    // A stopped run reads the same way; a run still going, or an item of an earlier revision, changes nothing.
    const stopped: OfficeItem = { ...ended, detail: "Author run stopped. Requeue it, or return or reject the package." };
    expect(cardLabel(p, [stopped], words)).toBe("Did not finish: Author run stopped. Requeue it, or return or reject the package.");
    expect(cardLabel(p, [], words)).toBe("Agent working");
    expect(cardLabel(p, [{ ...ended, package_revision: p.revision + 1 }], words)).toBe("Agent working");
    expect(cardStatus(p, [])).toBe("Agent working");
  });

  it("builds the deliverables register from every package", async () => {
    server.use(http.get("*/packages", () => HttpResponse.json([pkg({ id: "WP-1", deliverables: [{ id: "D1", type: "pump datasheet", format: ["pdf"] }, { id: "D2", type: "P&ID" }] })])));
    await renderPage(<Registers />);
    expect(await screen.findByText("pump datasheet")).toBeTruthy();
    expect(screen.getByText("P&ID")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("shows each runtime's artifact and says when the installed version is not the pinned one", async () => {
    const runtimes: RuntimeStatus[] = [{ runtime: "claude", ready: true, version: "2.1.0", login_checked: false, artifact: { path: "/opt/claude", digest: { algorithm: "sha256", value: "b".repeat(64) } } }];
    const pins: RuntimePin[] = [{ id: "pin_1", org_id: "org_local", role: "author", runtime: "claude", artifact_version_id: "rav_1", artifact_digest: DIGEST, status: "active" }];
    server.use(http.get("*/runtimes", () => HttpResponse.json({ runtimes, pins })));
    await renderPage(<RosterDetails />);
    expect(await screen.findByText("/opt/claude")).toBeTruthy();
    expect(screen.getByText(/installed claude is a different version, so author work waits/)).toBeTruthy();
  });

  it("never claims nothing is pinned when the runtimes could not be loaded", async () => {
    server.use(http.get("*/runtimes", () => HttpResponse.json({ code: "error", message: "down" }, { status: 500 })));
    await renderPage(<RosterDetails />);
    expect(await screen.findByText("The runtimes could not be loaded.")).toBeTruthy();
    expect(screen.getByText("Pins are unknown until the runtimes load.")).toBeTruthy();
    expect(screen.queryByText(/Nothing is pinned/)).toBeNull();
    expect(screen.queryByText(/No daemon has reported/)).toBeNull();
  });

  it("shows the floors, and every administrative command with the viewer's standing", async () => {
    server.use(http.get("*/admin", () => HttpResponse.json(adminView())));
    await renderPage(<Policies />);
    expect(await screen.findByText("Only a person may take this action.")).toBeTruthy();
    const pin = document.getElementById("command-runtime.pin")!;
    expect(pin.textContent).toContain("Not available to you");
    expect(pin.textContent).toContain("Needs: administrator authority");
    expect(document.getElementById("command-scram.pull")!.textContent).toContain("You may");
    expect(document.getElementById("command-scram.pull")!.textContent).toContain("Needs: any active member");
  });

  it("contains a place that fails, with a way to try again", async () => {
    let reset = 0;
    await renderPage(<PlaceError error={new Error("bad data")} reset={() => reset++} />);
    expect(screen.getByRole("alert").textContent).toContain("bad data");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toBe(1);
  });

  it.each([
    "Failed to fetch dynamically imported module: http://localhost:7300/assets/Today-abc.js",
    "Importing a module script failed.",
    "error loading dynamically imported module: http://localhost:7300/assets/OfficePlace-abc.js",
  ])("says Control Rod stopped answering when a place's code can't load (%s)", async (message) => {
    await renderPage(<PlaceError error={new TypeError(message)} reset={() => {}} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Control Rod stopped answering");
    expect(alert.textContent).not.toContain("could not be shown");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("reloads by itself once Control Rod answers again", async () => {
    vi.useFakeTimers();
    try {
      const answers = [new Error("connection refused"), new Response("{}", { status: 200 })];
      const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        const next = answers.shift()!;
        if (next instanceof Error) throw next;
        return next;
      });
      let reloads = 0;
      render(<StoppedAnswering reload={() => reloads++} />);
      await vi.advanceTimersByTimeAsync(ANSWER_POLL_MS);
      expect(reloads).toBe(0);
      await vi.advanceTimersByTimeAsync(ANSWER_POLL_MS);
      expect(reloads).toBe(1);
      await vi.advanceTimersByTimeAsync(ANSWER_POLL_MS * 3);
      expect(reloads).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe("the Plant's old address", () => {
  it("sends /office to /plant, so the shell's SCRAM banner and older links still arrive", async () => {
    const { router } = await import("../router.js");
    const office = (router.routesByPath as unknown as Record<string, { options: { beforeLoad?: () => unknown } }>)["/office"];
    let thrown: unknown;
    try {
      office!.options.beforeLoad?.();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ options: { to: "/plant" } });
    expect((router.routesByPath as Record<string, unknown>)["/plant"]).toBeTruthy();
  });
});
