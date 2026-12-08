import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { FakeSource, SEVEN_JOBS, SevenJobsBoard, serveSevenJobs } from "../../test/sevenJobs.js";
import { resetLiveStatus } from "../../lib/live.js";
import { saveMode } from "../../lib/mode.js";
import { Shell } from "../../components/Shell.js";
import type { Session } from "../../api/types.js";

/**
 * The seven-job board from the keyboard alone (issue 124): Tab order, names, the drawer, and the
 * shortcut list. The board sits in the real Shell, which owns the side panel (its focus trap and
 * the way focus returns) and the `?` list; without it neither would be there to test.
 */

// The terminal draws on a canvas and needs a real browser; no test here opens one.
vi.mock("../../components/CardTerminal.js", () => ({ CardTerminal: () => <p>terminal</p> }));

const ben = { registered: true, signed_in: true, user: "ben" } as Session;

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeSource);
  resetLiveStatus();
  saveMode("software");
  serveSevenJobs();
  // The shell's own reads, which the board alone does not make.
  server.use(
    http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })),
    http.get("*/update-notice", () => HttpResponse.json({})),
    http.get("*/workspace/projects", () => HttpResponse.json([])),
    http.get("*/workspace/projects/archived", () => HttpResponse.json([])),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

/** The board in its shell, with all seven cards read. Focus is on the page, not in a field. */
async function board() {
  await renderPage(
    <Shell session={ben}>
      <SevenJobsBoard />
    </Shell>,
  );
  for (const job of SEVEN_JOBS) {
    const card = (await screen.findByRole("button", { name: job.title })).closest("article")!;
    await waitFor(() => expect(card.dataset["tone"]).toBe(job.tone));
  }
  const user = userEvent.setup();
  // The prompt bar takes focus first; Escape leaves it, as in the other board tests.
  await user.keyboard("{Escape}");
  return user;
}

const titleOf = (id: string) => SEVEN_JOBS.find((j) => j.id === id)!.title;
const titleButton = (id: string) => screen.getByRole("button", { name: titleOf(id) });
const drawerOf = (id: string) => screen.findByRole("dialog", { name: `Review ${id}` });
/** What a person hears for a control: its label, else its text. */
const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "").slice(0, 60);
const INTERACTIVE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const FOCUSABLE = `${INTERACTIVE}, summary`;

/**
 * Whether a person could reach the control. jsdom has no layout, so it still offers what sits in a
 * closed <details> (the view options, the workspace menu) to Tab; a browser does not.
 */
const shown = (el: HTMLElement) => {
  const closed = el.closest("details:not([open])");
  return !el.closest("[hidden], [inert]") && (closed === null || el.parentElement === closed);
};
/** The visible keyboard stops in a region, in page order. */
const stopsIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => shown(el) && !el.hasAttribute("disabled") && el.getAttribute("tabindex") !== "-1");

// axe's typings leave out the tree helper its own name computation runs on.
const utils = axe.utils as typeof axe.utils & { getNodeFromTree(el: Element): never };
const text = axe.commons.text as typeof axe.commons.text & { accessibleTextVirtual(node: never): string };

/** The name axe itself computes for a control, so one axe calls unnamed is unnamed here too. */
function accessibleNameOf(el: HTMLElement): string {
  axe.setup(document.documentElement);
  try {
    return (text.accessibleTextVirtual(utils.getNodeFromTree(el)) || "").trim();
  } finally {
    axe.teardown();
  }
}

function expectNamedAndShown(root: HTMLElement, where: string) {
  const found = [...root.querySelectorAll<HTMLElement>(INTERACTIVE)].filter(shown);
  expect(found.length, `${where}: found controls`).toBeGreaterThan(0);
  for (const el of found) {
    const label = `${where}: <${el.tagName.toLowerCase()}> "${nameOf(el)}"`;
    expect(el.closest('[aria-hidden="true"]'), `${label} sits under aria-hidden`).toBeNull();
    expect(accessibleNameOf(el), `${label} has no accessible name`).not.toBe("");
  }
}

/** What axe finds in a region. */
async function axeViolationsIn(root: HTMLElement) {
  // Contrast needs real layout and colours, which jsdom has not; the contrast test covers the tokens.
  const results = await axe.run(root, {
    rules: { "color-contrast": { enabled: false } },
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    elementRef: true,
  });
  return results.violations;
}
const expectNoViolations = async (root: HTMLElement) =>
  expect((await axeViolationsIn(root)).map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`)).toEqual([]);

const mainOf = () => document.querySelector<HTMLElement>("#main")!;

describe("the seven-job board from the keyboard", () => {
  it("reaches every card by Tab, each card's title before its action, cards in the board's order", async () => {
    const user = await board();
    const titles = [...document.querySelectorAll<HTMLButtonElement>(".bd-board button.bd-title")];
    const last = titles[titles.length - 1]!.closest("article")!;
    // Tab from the top of the page until the last card has been passed, naming each stop.
    const stops: HTMLElement[] = [];
    for (let i = 0; i < 80; i++) {
      await user.tab();
      if (!shown(document.activeElement as HTMLElement)) continue;
      stops.push(document.activeElement as HTMLElement);
      if (last.contains(document.activeElement) && document.activeElement?.classList.contains("bd-title")) break;
    }
    const names = stops.map(accessibleNameOf);
    expect(names.map((n, i) => (n === "" ? `${stops[i]!.outerHTML.slice(0, 200)} in details=${stops[i]!.closest("details")?.hasAttribute("open")}` : "")).filter(Boolean), "stops with no name").toEqual([]);
    // Every card was visited, in the board's own order.
    expect(stops.filter((s) => s.classList.contains("bd-title")).map(accessibleNameOf)).toEqual(titles.map(accessibleNameOf));
    // Within a card: the title, then the card's other controls, and only then the next card.
    const cards = [...document.querySelectorAll<HTMLElement>(".bd-board article.bd-card")];
    const titleStopOf = (card: HTMLElement) => stops.indexOf(card.querySelector<HTMLElement>("button.bd-title")!);
    for (const [i, card] of cards.entries()) {
      const own = stops.filter((s) => card.contains(s));
      expect(own[0]?.classList.contains("bd-title"), `${accessibleNameOf(own[0]!)} comes first in its card`).toBe(true);
      const next = cards[i + 1];
      if (next === undefined) continue;
      for (const s of own) expect(stops.indexOf(s), `${nameOf(s)} stays before the next card`).toBeLessThan(titleStopOf(next));
    }
    // The two cards that offer a step put it right after their title.
    for (const [id, action] of [["WP-FAIL", "Run again"], ["WP-DECIDE", "Accept"]] as const) {
      const at = stops.indexOf(titleButton(id));
      expect(names[at + 1], `${titleOf(id)} is followed by its action`).toBe(action);
    }
  });

  it("gives every control on the board an accessible name, with nothing under aria-hidden", async () => {
    await board();
    expectNamedAndShown(mainOf(), "board");
    // Each card's own controls are among them: a title and, where one is offered, an action.
    expect(within(mainOf()).getByRole("button", { name: "Run again" })).toBeTruthy();
  });

  it("has no axe violations on the board", async () => {
    await board();
    await expectNoViolations(mainOf());
  });
});

describe("the review drawer from the keyboard", () => {
  /** Opens a card's drawer with the keyboard: its title takes focus, Enter opens. */
  async function openWithEnter(user: ReturnType<typeof userEvent.setup>, id: string) {
    titleButton(id).focus();
    await user.keyboard("{Enter}");
    const drawer = await drawerOf(id);
    // The drawer's content mounts a moment after its panel, and takes focus when it does.
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    return drawer;
  }

  it("opens from a card with Enter, and puts focus inside it", async () => {
    const user = await board();
    const drawer = await openWithEnter(user, "WP-FAIL");
    expect(within(drawer).getByRole("heading", { level: 2, name: titleOf("WP-FAIL") })).toBeTruthy();
  });

  it("keeps Tab and Shift+Tab inside the drawer while it is open", async () => {
    const user = await board();
    const drawer = await openWithEnter(user, "WP-DECIDE");
    // The terminal entry loads a moment after the drawer; wait for the full set of controls.
    await within(drawer).findByRole("button", { name: `Open a terminal in the folder of ${titleOf("WP-DECIDE")}` });
    const stops = stopsIn(drawer);
    expect(stops.length).toBeGreaterThan(2);
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    // Forward from the last control must not leave the drawer...
    last.focus();
    await user.tab();
    expect(drawer.contains(document.activeElement), `Tab from "${nameOf(last)}" landed on "${nameOf(document.activeElement!)}"`).toBe(true);
    expect(document.activeElement).toBe(first);
    // ...and neither must backward from the first.
    first.focus();
    await user.tab({ shift: true });
    expect(drawer.contains(document.activeElement), `Shift+Tab from "${nameOf(first)}" landed on "${nameOf(document.activeElement!)}"`).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("closes on Escape and gives focus back to the card that opened it, whichever card that was", async () => {
    const user = await board();
    for (const id of ["WP-DECIDE", "WP-FAIL", "WP-DONE"]) {
      const drawer = await openWithEnter(user, id);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(drawer.isConnected).toBe(false));
      // The board hands focus back on the next frame; judge where focus ended up, not where it passed.
      await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
      expect(document.activeElement, `${titleOf(id)} has focus again`).toBe(titleButton(id));
    }
  });

  it("has every control named, with nothing under aria-hidden", async () => {
    const user = await board();
    const drawer = await openWithEnter(user, "WP-BLOCK");
    await within(drawer).findByRole("button", { name: /Check result/ });
    expectNamedAndShown(drawer, "drawer");
  });

  // A real failure of the app: the terminal row shows "Terminal Opens in <folder>" but its button is
  // named "Open a terminal in the folder of <title>", which does not contain what is shown (WCAG 2.5.3,
  // label in name: someone who says what they read cannot press it). Kept visible until the label is
  // fixed; the next test pins that it is the only thing axe finds, so nothing new hides behind it.
  it.fails("has no axe violations when open", async () => {
    const user = await board();
    const drawer = await openWithEnter(user, "WP-BLOCK");
    await within(drawer).findByRole("button", { name: /Check result/ });
    await expectNoViolations(drawer);
  });

  it("has one known axe violation when open: the terminal row's label does not contain its visible text", async () => {
    const user = await board();
    const drawer = await openWithEnter(user, "WP-BLOCK");
    await within(drawer).findByRole("button", { name: /Check result/ });
    const found = await axeViolationsIn(drawer);
    const terminalRow = within(drawer).getByRole("button", { name: `Open a terminal in the folder of ${titleOf("WP-BLOCK")}` });
    expect(found.map((v) => ({ rule: v.id, elements: v.nodes.map((n) => n.element) }))).toEqual([{ rule: "label-content-name-mismatch", elements: [terminalRow] }]);
  });
});

describe("the shortcut list from the keyboard", () => {
  it("opens with ? and closes with Escape and with ?, each time returning focus to the card", async () => {
    const user = await board();
    const card = titleButton("WP-BLOCK");
    card.focus();
    await user.keyboard("?");
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(list.contains(document.activeElement)).toBe(true);
    // Two controls, and Tab moves between them without leaving.
    const close = within(list).getByRole("button", { name: "Close keyboard shortcuts" });
    expect(document.activeElement).toBe(close);
    await user.tab();
    expect(document.activeElement).toBe(within(list).getByRole("checkbox", { name: /Single-key shortcuts/ }));
    await user.tab();
    expect(document.activeElement).toBe(close);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    expect(document.activeElement).toBe(card);

    await user.keyboard("?");
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    await user.keyboard("?");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    expect(document.activeElement).toBe(card);
  });

  it("has every control named, nothing under aria-hidden, and no axe violations when open", async () => {
    const user = await board();
    titleButton("WP-FAIL").focus();
    await user.keyboard("?");
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expectNamedAndShown(list, "shortcut list");
    await expectNoViolations(list);
  });
});
