import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { attentionItem } from "../test/fixtures.js";
import type { Session } from "../api/types.js";
import { Shell } from "./Shell.js";

const ben = { registered: true, signed_in: true, user: "ben" } as Session;

function media(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
}
beforeEach(() => server.use(http.get("*/inbox", () => HttpResponse.json({ items: [attentionItem(), attentionItem({ package_id: "WP-2" })] }))));
afterEach(() => vi.unstubAllGlobals());

describe("the shell on a phone", () => {
  it("replaces the rail with a bottom bar of Today, Board, Terminals and More, and keeps the project switcher and New card in the top bar", async () => {
    media(true);
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const bar = screen.getByRole("navigation", { name: "Primary" });
    expect(within(bar).getAllByRole("link").map((a) => a.textContent?.replace(/\d+$/, ""))).toEqual(["Today", "Board", "Terminals"]);
    expect(within(bar).getByRole("button", { name: "More" })).toBeTruthy();
    expect(await within(bar).findByLabelText("2 waiting on you")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Places" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Project" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New card" })).toBeTruthy();
    // The SCRAM lamp and SCRAM stay in the top bar at every width.
    expect(screen.getByRole("img", { name: /SCRAM lamp/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "SCRAM" })).toBeTruthy();
  });

  it("puts Setup in the bottom bar until setup is confirmed, for someone who may confirm it, and not in More", async () => {
    media(true);
    sessionStorage.setItem("cr.setupSkipped", "1");
    try {
      server.use(
        http.get("*/setup", () => HttpResponse.json({ confirmed: false })),
        http.get("*/admin", () => HttpResponse.json({ bootstrap: true, actions: [] })),
      );
      await renderPage(<Shell session={ben}><p>app</p></Shell>);
      const bar = screen.getByRole("navigation", { name: "Primary" });
      await waitFor(() => expect(within(bar).getAllByRole("link").map((a) => a.textContent?.replace(/\d+$/, ""))).toEqual(["Today", "Board", "Terminals", "Setup"]));
      await userEvent.setup().click(screen.getByRole("button", { name: "More" }));
      expect(within(screen.getByRole("dialog", { name: "More" })).queryByRole("link", { name: "Setup" })).toBeNull();
    } finally {
      sessionStorage.removeItem("cr.setupSkipped");
    }
  });

  it("keeps Setup in More, not the bottom bar, once setup is confirmed", async () => {
    media(true);
    let setupRead = false;
    server.use(http.get("*/setup", () => { setupRead = true; return HttpResponse.json({ confirmed: true }); }));
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    await waitFor(() => expect(setupRead).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    const bar = screen.getByRole("navigation", { name: "Primary" });
    expect(within(bar).getAllByRole("link").map((a) => a.textContent?.replace(/\d+$/, ""))).toEqual(["Today", "Board", "Terminals"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "More" }));
    expect(within(screen.getByRole("dialog", { name: "More" })).getByRole("link", { name: "Setup" })).toBeTruthy();
  });

  it("opens More as a dialog with the other places, and Escape closes it and returns focus", async () => {
    media(true);
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    const more = screen.getByRole("button", { name: "More" });
    await user.click(more);
    const sheet = screen.getByRole("dialog", { name: "More" });
    expect(within(sheet).getByRole("link", { name: "All cards" })).toBeTruthy();
    // The top bar's Control room button is hidden on a phone, so More carries it; the Inbox is here too.
    expect(within(sheet).getByRole("link", { name: "Control room" })).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: /^Inbox/ })).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: "Policies" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("offers New project in More, since the rail's + is gone on a phone", async () => {
    media(true);
    // jsdom has no <dialog> methods; the project form is a modal dialog.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(within(screen.getByRole("dialog", { name: "More" })).getByRole("button", { name: "New project" }));
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    expect(document.getElementById("new-project-title")).toBeTruthy();
  });

  it("keeps the rail and no bottom bar on a wide screen", async () => {
    media(false);
    await renderPage(<Shell session={ben}><p>app</p></Shell>);
    expect(screen.getByRole("navigation", { name: "Places" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Project" })).toBeNull();
  });
});
