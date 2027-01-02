import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { attentionItem } from "../test/fixtures.js";
import { renderPage } from "../test/render.js";
import { adoptSession } from "../lib/session.js";
import { writeNotifyChoice } from "../lib/attention.js";
import type { Session } from "../api/types.js";
import { Shell } from "./Shell.js";
import { SessionGate } from "../router.js";

const ben = { registered: true, signed_in: true, user: "ben" } as Session;
const dora = { registered: true, signed_in: true, user: "dora" } as Session;

/** Holds the sign-out answer until the test releases it, counting how many requests were sent. */
function heldLogout() {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let started!: () => void;
  const begun = new Promise<void>((r) => { started = r; });
  const sent = { count: 0 };
  server.use(
    http.get("*/inbox", () => HttpResponse.json({ items: [] })),
    http.post("*/auth/logout", async () => {
      sent.count += 1;
      started();
      await gate;
      return HttpResponse.json({ registered: true, signed_in: false });
    }),
  );
  return { release, begun, sent };
}

describe("signing out", () => {
  it("cannot be sent twice while a sign-out is pending", async () => {
    const held = heldLogout();
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement;
    await user.click(button);
    await held.begun;
    expect(button.disabled).toBe(true);
    await user.click(button);
    expect(held.sent.count).toBe(1);
    held.release();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("signing out forgets what was typed and not sent on this browser", async () => {
    const held = heldLogout();
    window.localStorage.setItem("cr.draft:ben:prompt", "half a thought");
    window.localStorage.setItem("cr.lastCard:ben", "WP-1");
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
    await held.begun;
    held.release();
    await waitFor(() => expect(window.localStorage.getItem("cr.draft:ben:prompt")).toBeNull());
    expect(window.localStorage.getItem("cr.lastCard:ben")).toBe("WP-1");
  });

  it("Sign out everywhere ends every session of the person, with one press", async () => {
    let everywhere = 0, plain = 0;
    server.use(
      http.get("*/inbox", () => HttpResponse.json({ items: [] })),
      http.post("*/auth/logout-all", () => { everywhere += 1; return HttpResponse.json({ registered: true, signed_in: false }); }),
      http.post("*/auth/logout", () => { plain += 1; return HttpResponse.json({ registered: true, signed_in: false }); }),
    );
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out everywhere" }));
    await waitFor(() => expect(everywhere).toBe(1));
    expect(plain).toBe(0);
  });

  it("an answer that arrives after a newer sign-in does not replace the newer session", async () => {
    const held = heldLogout();
    // The server still holds Dora's session, so the check this answer triggers confirms her.
    server.use(http.get("*/auth/session", () => HttpResponse.json(dora)));
    const { qc } = await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await held.begun;
    // The earlier sign-out finished elsewhere and Dora signed in before this answer came back.
    await act(() => adoptSession(qc, dora));
    held.release();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(qc.getQueryData(["session"])).toEqual(dora);
  });

  it("a late answer makes the tab ask the server who is signed in, and shows sign-in when nobody is", async () => {
    // The late sign-out cleared the shared cookie in the browser before this script saw the answer,
    // so the server no longer holds the newer session either: only a fresh read can tell.
    const held = heldLogout();
    let serverState: Session = ben;
    let reads = 0;
    server.use(http.get("*/auth/session", () => { reads += 1; return HttpResponse.json(serverState); }));
    const { qc } = await renderPage(<SessionGate><p>app</p></SessionGate>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await held.begun;
    serverState = dora;
    await act(() => adoptSession(qc, dora));
    await screen.findByText("dora");
    const readsBefore = reads;
    serverState = { registered: true, signed_in: false } as Session;
    held.release();
    await screen.findByRole("button", { name: "Sign in with passkey" });
    expect(reads).toBeGreaterThan(readsBefore);
    expect(qc.getQueryData(["session"])).toMatchObject({ signed_in: false });
  });
});

describe("the next thing waiting on you", () => {
  const items = ["WP-1", "WP-2", "WP-3"].map((id) => attentionItem({ package_id: id, title: `Accept ${id}`, href: { to: "/packages/$id", id } }));
  const waiting = (list = items) => http.get("*/inbox", () => HttpResponse.json({ items: list, waiting_on_others: [], digest: { head: 0, lines: [] } }));
  /** The card ids asked for since the page opened, each once in a row. */
  const opened = () => {
    const ids: string[] = [];
    server.use(http.get("*/packages/:id", ({ params }) => {
      const id = String(params["id"]);
      if (ids.at(-1) !== id) ids.push(id);
      return HttpResponse.json({ error: "not in this test" }, { status: 404 });
    }));
    return ids;
  };

  it("opens each with N, in Inbox order and wrapping, and says which is next", async () => {
    server.use(waiting());
    const ids = opened();
    await renderPage(<Shell session={ben}><input aria-label="Notes" /></Shell>);
    const user = userEvent.setup();
    await screen.findByRole("button", { name: /^Next: Accept WP-1/ });
    for (const [open, next] of [["WP-1", "WP-2"], ["WP-2", "WP-3"], ["WP-3", "WP-1"], ["WP-1", "WP-2"]] as const) {
      await user.keyboard("n");
      await waitFor(() => expect(ids.at(-1)).toBe(open));
      screen.getByRole("button", { name: new RegExp(`^Next: Accept ${next}`) });
    }
    expect(ids).toEqual(["WP-1", "WP-2", "WP-3", "WP-1"]);
  });

  it("opens from the rail's button and comes first in the palette, and N types in a field", async () => {
    server.use(waiting());
    const ids = opened();
    await renderPage(<Shell session={ben}><input aria-label="Notes" /></Shell>);
    const user = userEvent.setup();
    const next = await screen.findByRole("button", { name: /^Next: Accept WP-1/ });
    await user.click(screen.getByLabelText("Notes"));
    await user.keyboard("n");
    expect((screen.getByLabelText("Notes") as HTMLInputElement).value).toBe("n");
    expect(ids).toEqual([]);
    await user.click(screen.getByRole("button", { name: /^Search/ }));
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    expect(within(palette).getAllByRole("option")[0]!.textContent).toContain("Next: Accept WP-1");
    await user.keyboard("{Escape}");
    await user.click(next);
    await waitFor(() => expect(ids).toEqual(["WP-1"]));
  });

  it("opens a freshly verified browser question in its card without moving Next", async () => {
    let alert: { onclick: (() => void) | null } | undefined;
    vi.stubGlobal("Notification", class {
      static permission = "granted";
      onclick: (() => void) | null = null;
      close() {}
      constructor() { alert = this; }
    });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    writeNotifyChoice("ben", true);
    try {
      server.use(waiting([]), http.get("*/auth/session", () => HttpResponse.json(ben)));
      const ids = opened();
      const { qc } = await renderPage(<Shell session={ben}><p>app</p></Shell>);
      await waitFor(() => expect(qc.getQueryData(["inbox", "ben", "badge"])).toBeDefined());
      const question = attentionItem({
        kind: "question", title: "Answer WP-1", href: { to: "/packages/$id", id: "WP-1", hash: "question" },
        question: { package_id: "WP-1", revision: 1, round: 1, run_id: "author-2",
          asked_at: attentionItem().since, question: "Proceed?", options: [{ label: "Yes" }, { label: "No" }] },
      });
      server.use(waiting([question]));
      await act(() => qc.invalidateQueries({ queryKey: ["inbox"] }));
      await waitFor(() => expect(alert?.onclick).toBeTypeOf("function"));
      server.use(waiting([question, items[1]!]));
      await act(async () => { alert!.onclick!(); });
      await waitFor(() => expect(ids).toEqual(["WP-1"]));
      await act(() => qc.invalidateQueries({ queryKey: ["inbox"] }));
      await screen.findByRole("button", { name: /^Next: Answer WP-1/ });
    } finally {
      writeNotifyChoice("ben", false);
      visibility.mockRestore();
      focus.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("offers nothing when nothing waits or the Inbox could not be read", async () => {
    server.use(waiting([]));
    const { qc } = await renderPage(<Shell session={ben}><p>app</p></Shell>);
    await waitFor(() => expect(qc.isFetching({ queryKey: ["inbox"] })).toBe(0));
    expect(screen.queryByRole("button", { name: /^Next:/ })).toBeNull();
    server.use(waiting());
    await act(() => qc.invalidateQueries({ queryKey: ["inbox"] }));
    await screen.findByRole("button", { name: /^Next:/ });
    server.use(http.get("*/inbox", () => HttpResponse.json({ error: "down" }, { status: 500 })));
    await act(() => qc.invalidateQueries({ queryKey: ["inbox"] }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Next:/ })).toBeNull());
  });
});

describe("keyboard shortcut list", () => {
  it("opens with ? from anywhere outside a field, lists N, and closes with Escape", async () => {
    server.use(http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })));
    await renderPage(<Shell session={ben}><input aria-label="Notes" /></Shell>);
    const user = userEvent.setup();
    await user.keyboard("?");
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog.textContent).toContain("Next card marked Needs you or Blocked");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();

    await user.click(screen.getByLabelText("Notes"));
    await user.keyboard("?");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    expect((screen.getByLabelText("Notes") as HTMLInputElement).value).toBe("?");
  });

  it("keeps other shortcuts from firing behind it, and closes again with ?", async () => {
    server.use(http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })));
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    await user.keyboard("?");
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    await user.keyboard("c");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.keyboard("?");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });

  it("opens from the Shortcuts button in the rail", async () => {
    server.use(http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })));
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Shortcuts/ }));
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close keyboard shortcuts" }));
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });
});

describe("single-key shortcuts switch", () => {
  afterEach(() => window.localStorage.clear());
  it("turns C and ? off on this browser, while the Shortcuts button still opens the list", async () => {
    server.use(http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })));
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Shortcuts/ }));
    const toggle = await screen.findByRole("checkbox", { name: /Single-key shortcuts/ });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    await user.click(toggle);
    expect(window.localStorage.getItem("cr.single-key-shortcuts")).toBe("off");
    await user.click(screen.getByRole("button", { name: "Close keyboard shortcuts" }));
    await user.keyboard("?");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    await user.keyboard("c");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Shortcuts/ }));
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
  });
});

describe("tab title", () => {
  it("counts what waits on the signed-in person", async () => {
    document.title = "Control Rod";
    server.use(
      http.get("*/inbox", () =>
        HttpResponse.json({
          items: [
            { kind: "accept", package_id: "WP-1", package_revision: 1, title: "Accept WP-1", detail: "", since: "2026-11-22T10:00:00Z", risk: { rank: 5, label: "decision" }, href: { to: "/inbox" } },
          ],
          waiting_on_others: [],
          digest: { head: 0, lines: [] },
        }),
      ),
    );
    const { unmount } = await renderPage(<Shell session={ben}><p>app</p></Shell>);
    await waitFor(() => expect(document.title).toBe("(1) Control Rod"));
    unmount();
    expect(document.title).toBe("Control Rod");
  });
});
