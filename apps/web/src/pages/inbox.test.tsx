import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { view } from "../test/fixtures.js";
import type { AttentionItem, InboxView } from "../api/types.js";
import { Inbox, plainItem } from "./Inbox.js";
import { readNotifyChoice } from "../lib/attention.js";
import { lastSeenKey } from "../lib/storage.js";
import { canClose, canRunAgain, groupItems, opensInPanel } from "../lib/inboxGroups.js";

function attentionItem(over: Partial<AttentionItem> & { package_id: string }): AttentionItem {
  return {
    kind: "accept",
    package_revision: 0,
    title: `Review ${over.package_id}`,
    detail: "Waiting for your decision.",
    since: new Date().toISOString(),
    risk: { rank: 1, label: "Standard" },
    href: { to: "/packages/$id", id: over.package_id },
    ...over,
  };
}

function mockInboxApi(getItems: () => AttentionItem[]) {
  server.use(
    http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "ben" })),
    http.get("*/runtimes", () => HttpResponse.json({ runtimes: [], pins: [] })),
    http.get("*/inbox", () =>
      HttpResponse.json<InboxView>({
        items: getItems(),
        waiting_on_others: [],
        digest: { head: 1, lines: [] },
      }),
    ),
    http.get("*/packages/:id", ({ params }) => {
      const id = String(params["id"]);
      return HttpResponse.json(view({}, { id, title: `Package ${id}` }));
    }),
    http.get("*/packages/:id/actions", () => HttpResponse.json([])),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
  );
}

describe("Inbox", () => {
  it("shows the five most urgent items and folds the rest under Show N more, dropping none", async () => {
    const items = Array.from({ length: 7 }, (_, i) => attentionItem({ package_id: `WP-${i}`, title: `Item ${i}` }));
    mockInboxApi(() => items);
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    const list = await screen.findByRole("list", { name: "Ready to accept: 7 waiting on you" });
    expect(within(list).getAllByText(/^Item \d$/).map((e) => e.textContent)).toEqual(["Item 0", "Item 1", "Item 2", "Item 3", "Item 4"]);
    const more = screen.getByText("Show 2 more");
    expect((more.closest("details") as HTMLDetailsElement).open).toBe(false);
    await user.click(more);
    expect(screen.getByText("Item 5")).toBeTruthy();
    expect(screen.getByText("Item 6")).toBeTruthy();
  });

  it("keeps the list readable until you inspect an item, then opens the signing drawer and closes it on Close/Esc", async () => {
    const items = [
      attentionItem({ package_id: "WP-0001", title: "First item" }),
      attentionItem({ package_id: "WP-0002", title: "Second item" }),
    ];
    mockInboxApi(() => items);

    const { container } = await renderPage(<Inbox />);
    const user = userEvent.setup();

    // The docked cockpit covers most of the page, so nothing opens by itself.
    await screen.findByText("First item");
    expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull();
    expect(container.querySelector(".inbox-has-drawer")).toBeNull();

    // Inspect and sign opens the drawer for that item; its signing record is one click away under Details.
    await user.click(screen.getAllByRole("button", { name: /^Open / })[0]!);
    expect(await screen.findByRole("complementary", { name: "Review WP-0001" })).toBeTruthy();
    expect(container.querySelector(".inbox-has-drawer")).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Signing record/ })).toBeTruthy();

    // Clicking Close dismisses the drawer and does NOT snap back to WP-0001
    await user.click(screen.getByRole("button", { name: "Close review drawer" }));
    await waitFor(() => {
      expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull();
    });
    expect(container.querySelector(".inbox-has-drawer")).toBeNull();
    // Focus returns to the button that opened the drawer, not the page body.
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("button", { name: /^Open / })[0]));

    // Clicking Inspect and sign reopens the drawer for that item
    const inspectButtons = screen.getAllByRole("button", { name: /^Open / });
    await user.click(inspectButtons[1]!);
    expect(await screen.findByRole("complementary", { name: "Review WP-0002" })).toBeTruthy();
    expect(container.querySelector(".inbox-has-drawer")).toBeTruthy();

    // Pressing Escape also closes the drawer cleanly without snapping back
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull();
    });
    expect(container.querySelector(".inbox-has-drawer")).toBeNull();
  });

  it("closes the drawer when the last package of its kind disappears on refresh and stays closed if dismissed", async () => {
    let items = [
      attentionItem({ package_id: "WP-0001", title: "First item", kind: "dispute" }),
      attentionItem({ package_id: "WP-0002", title: "Second item" }),
    ];
    mockInboxApi(() => items);

    const { container, qc } = await renderPage(<Inbox />);
    const user = userEvent.setup();

    await screen.findByText("Second item");
    // Explicitly select WP-0002
    await user.click(screen.getAllByRole("button", { name: /^Open / })[1]!);
    expect(await screen.findByRole("complementary", { name: "Review WP-0002" })).toBeTruthy();

    // WP-0002 is completed and no longer in inbox on refresh
    items = [attentionItem({ package_id: "WP-0001", title: "First item", kind: "dispute" })];
    await qc.invalidateQueries({ queryKey: ["inbox"] });

    await waitFor(() => {
      expect(screen.queryByText("Second item")).toBeNull();
      expect(screen.queryByRole("complementary", { name: "Review WP-0002" })).toBeNull();
    });
    expect(container.querySelector(".inbox-has-drawer")).toBeNull();

    // If explicitly dismissed, refreshing inbox with new items keeps the drawer closed
    await user.click(screen.getByRole("button", { name: /^Open / }));
    expect(await screen.findByRole("complementary", { name: "Review WP-0001" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close review drawer" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull());

    items = [
      attentionItem({ package_id: "WP-0001", title: "First item" }),
      attentionItem({ package_id: "WP-0003", title: "Third item" }),
    ];
    await qc.invalidateQueries({ queryKey: ["inbox"] });
    await screen.findByText("Third item");
    expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull();
    expect(container.querySelector(".inbox-has-drawer")).toBeNull();
  });
});

/** Cards that stopped, as the server lists them, and what the page sends about each. */
function mockStopped(ids: string[], over: { signature?: string; running?: string; revision?: Record<string, number> } = {}) {
  let left = ids;
  const sent: { closed: string[]; ran: string[]; reasons: string[] } = { closed: [], ran: [], reasons: [] };
  mockInboxApi(() =>
    left.map((id) =>
      attentionItem({
        package_id: id,
        title: `Card ${id}`,
        kind: "unfinished",
        detail: `Run failed: usage limit reached for account 12${id.length}. The same reason stopped 2 other cards, so one fix clears them all.`,
        risk: { rank: 30, label: "Did not finish" },
        href: { to: "/packages/$id", id, hash: "decide" },
      }),
    ),
  );
  server.use(
    http.get("*/packages/:id", ({ params }) => {
      const id = String(params["id"]);
      const runs = [{ id: `R-${id}`, package_id: id, package_revision: 0, role: "author", round: 1, queued_at: "2026-12-20T00:00:00Z", status: id === over.running ? "running" : "failed" }];
      return HttpResponse.json(view({ runs } as never, { id, title: `Card ${id}`, status: "in-work", revision: over.revision?.[id] ?? 0 }));
    }),
    http.get("*/packages/:id/actions", () => HttpResponse.json([{ command: "reject", label: "Reject", allowed: true, signature: over.signature ?? "none" }])),
    http.post("*/packages/:id/decisions", async ({ params, request }) => {
      const id = String(params["id"]);
      const body = (await request.json()) as { kind: string; reason: string };
      sent.closed.push(`${body.kind}:${id}`);
      sent.reasons.push(body.reason);
      left = left.filter((x) => x !== id);
      return HttpResponse.json({ id: "D-1", kind: body.kind });
    }),
    http.post("*/packages/:id/runs/:run/requeue", ({ params }) => {
      const id = String(params["id"]);
      sent.ran.push(String(params["run"]));
      left = left.filter((x) => x !== id);
      return HttpResponse.json({ id: "R-new", status: "queued" });
    }),
  );
  return sent;
}

describe("Inbox groups", () => {
  it("closes every ticked card like it in two presses, and keeps the one unticked", async () => {
    const sent = mockStopped(["WP-1", "WP-2", "WP-3"]);
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "Did not finish (3)" })).toBeTruthy();
    // The shared reason is said once, for the group.
    expect(screen.getAllByText(/hit its usage limit/)).toHaveLength(1);
    await user.click(screen.getByRole("checkbox", { name: "Include Card WP-2" }));
    await user.click(screen.getByRole("button", { name: "Close 2 cards" }));
    expect(sent.closed).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Yes, close 2 cards" }));
    expect(await screen.findByText("2 cards closed.")).toBeTruthy();
    expect(sent.closed).toEqual(["reject:WP-1", "reject:WP-3"]);
    expect(sent.reasons[0]).toBe("Closed from the Inbox with 1 more like it.");
    await waitFor(() => expect(screen.queryByText("Card WP-1")).toBeNull());
    expect(screen.getByText("Card WP-2")).toBeTruthy();
  });

  it("runs every stopped card like it again", async () => {
    const sent = mockStopped(["WP-1", "WP-2"]);
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Run 2 again" }));
    await user.click(screen.getByRole("button", { name: "Yes, run 2 again" }));
    expect(await screen.findByText("2 cards queued again.")).toBeTruthy();
    expect(sent.ran).toEqual(["R-WP-1", "R-WP-2"]);
    expect(sent.closed).toEqual([]);
  });

  it("leaves a card that moved on, or that an agent is working on, and says why", async () => {
    const sent = mockStopped(["WP-1", "WP-2", "WP-3"], { running: "WP-1", revision: { "WP-2": 1 } });
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Close 3 cards" }));
    await user.click(screen.getByRole("button", { name: "Yes, close 3 cards" }));
    expect(await screen.findByText("1 card closed.")).toBeTruthy();
    expect(screen.getByText("An agent is working on it now.")).toBeTruthy();
    expect(screen.getByText("It changed since this list was drawn.")).toBeTruthy();
    expect(sent.closed).toEqual(["reject:WP-3"]);
  });

  it("closes nothing that needs a passkey, and says to open it", async () => {
    const sent = mockStopped(["WP-1", "WP-2"], { signature: "direct" });
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Close 2 cards" }));
    await user.click(screen.getByRole("button", { name: "Yes, close 2 cards" }));
    expect(await screen.findByText("2 cards were left as they were:")).toBeTruthy();
    expect(screen.getAllByText(/needs your signature/)).toHaveLength(2);
    expect(sent.closed).toEqual([]);
  });

  it("opens the next one like it when the open card is settled, and ignores a stray second click", async () => {
    let items = ["WP-1", "WP-2", "WP-3"].map((id) => attentionItem({ package_id: id, title: `Card ${id}` }));
    mockInboxApi(() => items);
    const { qc } = await renderPage(<Inbox />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Review one by one" }));
    expect(await screen.findByRole("complementary", { name: "Review WP-1" })).toBeTruthy();
    items = items.slice(1);
    await qc.invalidateQueries({ queryKey: ["inbox"] });
    expect(await screen.findByRole("complementary", { name: "Review WP-2" })).toBeTruthy();
    expect(screen.getByText("Next: Card WP-2. 2 left like it.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close review drawer" }));
    expect(screen.getByRole("complementary", { name: "Review WP-2" })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1050));
    await user.click(screen.getByRole("button", { name: "Close review drawer" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: /Review / })).toBeNull());
  });

  it("never offers a shared action for a SCRAM or a run that may still be going", () => {
    const scram: AttentionItem = { kind: "scram", scram_id: "scr_1", title: "SCRAM", detail: "x", since: "2026-12-20T00:00:00Z", risk: { rank: 0, label: "Security hold" }, href: { to: "/policies" } };
    const lost = attentionItem({ package_id: "WP-1", kind: "lost", detail: "lost", risk: { rank: 20, label: "Outcome unknown" } });
    for (const i of [scram, lost]) {
      expect(canClose(i)).toBe(false);
      expect(canRunAgain(i)).toBe(false);
      expect(opensInPanel(i)).toBe(false);
    }
  });

  it("groups by reason, keeps the server's order and drops nothing", () => {
    const items = [
      attentionItem({ package_id: "A", kind: "unfinished", detail: "Run failed: usage limit reached" }),
      attentionItem({ package_id: "B", kind: "accept" }),
      attentionItem({ package_id: "C", kind: "unfinished", detail: "Run failed: codex is not signed in" }),
      attentionItem({ package_id: "D", kind: "unfinished", detail: "Run failed: usage limit reached" }),
    ];
    expect(groupItems(items).map((g) => g.items.map((i) => i.package_id))).toEqual([["A", "D"], ["B"], ["C"]]);
  });
});

describe("Inbox digest", () => {
  afterEach(() => window.localStorage.clear());

  it("says nothing is new, not 'Nothing was signed', when every digest line is quiet", async () => {
    window.localStorage.setItem(lastSeenKey("ben"), "1");
    mockInboxApi(() => []);
    server.use(
      http.get("*/inbox", () =>
        HttpResponse.json<InboxView>({
          items: [],
          waiting_on_others: [],
          digest: { head: 1, lines: [
            { topic: "signatures", text: "Nothing was signed.", count: 0 },
            { topic: "spend", text: "No run settled.", count: 0 },
          ] },
        }),
      ),
    );
    await renderPage(<Inbox />);
    expect(await screen.findByText("Nothing new since you last looked.")).toBeTruthy();
    expect(screen.queryByText("Nothing was signed.")).toBeNull();
  });
});

describe("Inbox notifications opt-in", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  function stubNotification(start: NotificationPermission, answer: NotificationPermission) {
    const requestPermission = vi.fn(async () => {
      Fake.permission = answer;
      return answer;
    });
    const Fake = { permission: start, requestPermission };
    vi.stubGlobal("Notification", Fake);
    return requestPermission;
  }

  it("asks the browser only when the person chooses, then offers to turn it off", async () => {
    const ask = stubNotification("default", "granted");
    mockInboxApi(() => []);
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    const on = await screen.findByRole("button", { name: "Notify me in this browser" });
    expect(ask).not.toHaveBeenCalled();
    await user.click(on);
    expect(ask).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole("button", { name: "Turn off notifications" }));
    expect(readNotifyChoice("ben")).toBe(false);
    expect(await screen.findByRole("button", { name: "Notify me in this browser" })).toBeTruthy();
  });

  it("says when the browser blocks notifications, and stays off", async () => {
    stubNotification("default", "denied");
    mockInboxApi(() => []);
    await renderPage(<Inbox />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notify me in this browser" }));
    expect(await screen.findByText(/Notifications are blocked for this site/)).toBeTruthy();
    expect(readNotifyChoice("ben")).toBe(false);
  });

  it("offers nothing in a browser without notifications", async () => {
    vi.stubGlobal("Notification", undefined);
    mockInboxApi(() => []);
    await renderPage(<Inbox />);
    await screen.findByText(/Nothing waits on you/);
    expect(screen.queryByRole("button", { name: "Notify me in this browser" })).toBeNull();
  });
});

describe("an inbox item, in plain words", () => {
  it("calls a stopped run one that did not finish", () => {
    const said = plainItem({ kind: "unfinished", detail: "Author run stopped. Requeue it, or return or reject the package.", risk: { label: "Did not finish" } });
    expect(said.label).toBe("Did not finish");
    expect(said.detail).toMatch(/^Author run stopped/);
  });
  it("never calls a run that did not finish a dispute, and keeps the runner's text under Details", () => {
    const said = plainItem({
      kind: "dispute",
      title: "Fix it",
      detail: "Run failed: verification.json does not match the schema, so the check cannot count",
      since: new Date().toISOString(),
      risk: { rank: 30, label: "Check that disagreed" },
    } as unknown as Parameters<typeof plainItem>[0]);
    expect(said.label).toBe("Did not finish");
    expect(said.detail).toMatch(/^The checker's answer came back in a form Control Rod could not read/);
    expect(said.raw).toMatch(/verification\.json/);
  });
});
