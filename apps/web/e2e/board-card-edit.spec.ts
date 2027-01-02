import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";

/**
 * Fixing the words on a card, in the real board UI against recorded API answers that behave like the
 * server (a draft saves with If-Match and a changed title shows on the board; sending a started card
 * back makes a new draft version; a stale save is a 409).
 *
 * Run: pnpm -C apps/web exec playwright test -c playwright.board.config.ts e2e/board-card-edit.spec.ts --project=chromium
 * Set CARD_EDIT_SHOTS=<folder> to also save screenshots.
 */
test.skip(process.env["THEME_TEST_LEGACY"] === "true", "Dedicated legacy rollback run");
test.skip(process.env["THEME_TEST_RELEASE"] === "true", "Dedicated release artifact run");

const SHOTS = process.env["CARD_EDIT_SHOTS"];
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const base = {
  schema_version: "0.1.0", revision: 0, project: "general", mode: "capital-projects", rigor_mode: "quick", data_lane: "internal",
  agent_assignment: [{ role: "author", agent_baseline: "site-author", baseline_revision: 1 }],
  acceptance_criteria: ["It is right."],
  verification: { method: "agent-pre-check", verifier: "site-checker", verifier_receives: ["deliverable"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  deliverables: [{ id: "D1", type: "patch", format: ["diff"] }], grade: "general-service",
};
const digest = { algorithm: "sha256", value: "0".repeat(64) };
type Pkg = Record<string, unknown> & { id: string; title: string; status: string; revision: number; objective: string };

interface World {
  pkgs: Pkg[];
  etags: Record<string, number>;
  puts: { id: string; ifMatch: string | null; title: string }[];
  decisions: { id: string; kind: string; reason?: string }[];
  stops: string[];
  staleNext: boolean;
}

async function mockApp(page: Page): Promise<World> {
  const w: World = {
    pkgs: [
      {
        ...base, id: "WP-1", title: "Fix the loging bug", objective: "Fix the loging bug in the sign-in page.", status: "draft",
        acceptance_criteria: ["Signing in with a wrong password says so once.", "A test covers the wrong-password path."],
        assumptions: [{ id: "A1", statement: "I will keep the current error wording.", basis: "Not asked to change it", requires_confirmation: true, owner: "owner" }],
      },
      { ...base, id: "WP-2", title: "Lighting layout", objective: "Lay out the lights.", status: "in-work" },
      { ...base, id: "WP-3", title: "Cable schedule", objective: "Schedule the cables.", status: "accepted" },
    ] as Pkg[],
    etags: { "WP-1": 1 },
    puts: [],
    decisions: [],
    stops: [],
    staleNext: false,
  };
  const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  const runs = (id: string) =>
    id === "WP-2" && w.pkgs.find((p) => p.id === id)!.status === "in-work"
      ? [{ schema_version: "0.1.0", id: "R-2", package_id: id, package_revision: 0, role: "author", agent_baseline: "site-author", round: 1, status: "running", runtime: { kind: "local", provider: "claude", model: "any" }, queued_at: ago(300), started_at: ago(280) }]
      : [];
  const actionsOf = (p: Pkg) => {
    const a = (command: string, allowed = true, extra: Record<string, unknown> = {}) => ({ command, label: command, allowed, signature: "none", ...extra });
    if (p.status === "draft") return [a("draft.edit"), a("release")];
    // The kernel lets a person return a released card as well as one in work (kernel/tests/transition-table.tsv).
    if (p.status === "in-work" || p.status === "released") return [a("draft.edit", false, { reason: "Only a draft can be edited" }), a("return"), a("reject")];
    return [a("draft.edit", false, { reason: "Only a draft can be edited" })];
  };
  await page.addInitScript(() => {
    window.localStorage.setItem("cr.look", "a");
    window.localStorage.setItem("cr.mode", "capital-projects");
    class Source {
      listeners = new Map<string, ((e: Event) => void)[]>();
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readyState = 1;
      constructor() {
        setTimeout(() => {
          this.emit(new Event("open"));
          this.onopen?.();
        }, 30);
      }
      emit(e: Event) {
        (this.listeners.get(e.type) ?? []).forEach((fn) => fn(e));
      }
      addEventListener(type: string, fn: (e: Event) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: Source, configurable: true });
  });
  const ok = (json: unknown, headers: Record<string, string> = {}) => ({ json, headers });
  await page.route("**/workspace/projects", (r) => r.fulfill(ok([])));
  await page.route("**/workspace/projects/archived", (r) => r.fulfill(ok([])));
  await page.route("**/auth/session", (r) => r.fulfill(ok({ registered: true, signed_in: true, user: "ben" })));
  await page.route("**/inbox**", (r) => r.fulfill(ok({ items: [], since: [] })));
  await page.route("**/office", (r) => r.fulfill(ok([])));
  await page.route("**/admin", (r) => r.fulfill(ok({ bootstrap: false, actions: [], members: [{ id: "mem_ben", org_id: "o", user_name: "ben", display_name: "Ben", status: "active" }], registry: { qualifications: [] }, projects: [] })));
  await page.route("**/captures", (r) => r.fulfill(ok([])));
  await page.route("**/packages", (r) => r.fulfill(ok(w.pkgs)));
  await page.route("**/packages/*", async (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    const p = w.pkgs.find((x) => x.id === id)!;
    if (r.request().method() === "PUT") {
      const body = r.request().postDataJSON() as Pkg;
      w.puts.push({ id, ifMatch: r.request().headers()["if-match"] ?? null, title: body.title });
      if (w.staleNext) {
        w.staleNext = false;
        return r.fulfill({ status: 409, json: { code: "stale", message: "This draft changed since you opened it. Reload and review it before saving." } });
      }
      Object.assign(p, body);
      w.etags[id] = (w.etags[id] ?? 1) + 1;
      return r.fulfill(ok(p, { etag: `"e${w.etags[id]}"` }));
    }
    return r.fulfill(ok({ package: p, runs: runs(id), outputs: [], decisions: [], subject_digest: digest, originators: ["ben"], ...(p.status === "draft" ? { draft_etag: `"e${w.etags[id] ?? 1}"` } : {}) }));
  });
  await page.route("**/packages/replaced", (r) => r.fulfill(ok([])));
  await page.route("**/packages/*/actions", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    return r.fulfill(ok(actionsOf(w.pkgs.find((x) => x.id === id)!)));
  });
  await page.route("**/packages/*/runs/*/stop", (r) => {
    w.stops.push(new URL(r.request().url()).pathname.split("/")[4]!);
    return r.fulfill(ok({}));
  });
  await page.route("**/packages/*/decisions", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    const body = r.request().postDataJSON() as { kind: string; reason?: string };
    w.decisions.push({ id, kind: body.kind, ...(body.reason ? { reason: body.reason } : {}) });
    const p = w.pkgs.find((x) => x.id === id)!;
    if (body.kind === "return") {
      p.status = "draft";
      p.revision += 1;
      w.etags[id] = 1;
    } else if (body.kind === "release") p.status = "released";
    return r.fulfill(ok({ kind: body.kind, id: `D-${w.decisions.length}` }));
  });
  await page.route("**/packages/*/person-verifications", (r) => r.fulfill(ok([])));
  await page.route("**/packages/*/terminal", (r) => r.fulfill(ok({ folder: "", terminal: null })));
  await page.route("**/runtimes", (r) => r.fulfill(ok({ runtimes: [], pins: [] })));
  await page.route("**/scrams", (r) => r.fulfill(ok({ scrams: [] })));
  await page.route("**/subscriptions", (r) => r.fulfill(ok({ reported: true, platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] })));
  await page.route("**/update-notice", (r) => r.fulfill(ok(null)));
  await page.route("**/usage/limits", (r) => r.fulfill(ok({ providers: [] })));
  return w;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

const drawer = (page: Page) => page.getByRole("complementary", { name: /^Review / });

test("a draft's title is edited in the drawer and the board shows the new words", async ({ page }) => {
  const w = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Fix the loging bug", exact: true }).click();
  const d = drawer(page);
  await expect(d.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await shot(page, "1-edit-control-at-rest");
  await d.getByRole("button", { name: "Edit", exact: true }).click();
  const title = d.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Fix the loging bug");
  await title.fill("Fix the login bug");
  await shot(page, "2-editing");
  await title.press("Enter");
  await expect(d.getByRole("heading", { level: 2, name: "Fix the login bug" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fix the login bug", exact: true })).toBeVisible();
  await shot(page, "3-after-save");
  expect(w.puts).toEqual([{ id: "WP-1", ifMatch: '"e1"', title: "Fix the login bug" }]);
});

test("a double-click opens the editor, Escape cancels and keeps the old words", async ({ page }) => {
  const w = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Fix the loging bug", exact: true }).click();
  const d = drawer(page);
  await d.getByRole("heading", { level: 2, name: "Fix the loging bug" }).dblclick();
  await d.getByRole("textbox", { name: "Title" }).fill("Something else");
  await page.keyboard.press("Escape");
  await expect(d.getByRole("heading", { level: 2, name: "Fix the loging bug" })).toBeVisible();
  await expect(drawer(page)).toBeVisible();
  expect(w.puts).toEqual([]);
});

test("the card's menu has Edit, and a stale save keeps what was typed", async ({ page }) => {
  const w = await mockApp(page);
  w.staleNext = true;
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Fix the loging bug", exact: true })).toBeVisible();
  // The card's actions arrive after the card does; the menu button is there once they have.
  const move = page.getByRole("button", { name: /^Move to, Fix the loging bug/ });
  await expect(move).toBeVisible();
  await expect(page.getByRole("button", { name: "Release", exact: true })).toBeVisible();
  // The menu button shows when the card is hovered or focused (board.css).
  await move.focus();
  await shot(page, "9-card-menu-has-edit-hover");
  await move.click();
  await shot(page, "9-card-menu-has-edit");
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const d = drawer(page);
  const title = d.getByRole("textbox", { name: "Title" });
  await title.fill("Fix the login bug");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await expect(d.getByRole("alert")).toHaveText("This card changed. Reload and try again.");
  await expect(title).toHaveValue("Fix the login bug");
  await shot(page, "4-conflict-keeps-words");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await expect(d.getByRole("heading", { level: 2, name: "Fix the login bug" })).toBeVisible();
});

test("accepted work says why it cannot be edited, beside the control", async ({ page }) => {
  await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Cable schedule", exact: true }).click();
  const d = drawer(page);
  const button = d.getByRole("button", { name: "Edit, not available" }).first();
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(d.getByText(/stay as they were signed/).first()).toBeVisible();
  await shot(page, "5-refused-and-explained");
});

test("a started card is edited and run again: stop, send back with the words, save, release", async ({ page }) => {
  const w = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Lighting layout", exact: true }).click();
  const d = drawer(page);
  await expect(d.getByRole("button", { name: "Edit and run again" })).toBeVisible();
  await shot(page, "6-edit-and-run-again-offered");
  await d.getByRole("button", { name: "Edit and run again" }).click();
  await expect(d.getByText(/kept as recorded/)).toBeVisible();
  await d.getByRole("textbox", { name: "Title" }).fill("Lighting layout, level 2");
  await shot(page, "7-edit-and-run-again-editing");
  await d.getByRole("button", { name: "Save and run again" }).click();
  await expect(d.getByRole("heading", { level: 2, name: "Lighting layout, level 2" })).toBeVisible();
  await expect(d.getByRole("textbox", { name: "Title" })).toBeHidden();
  expect(w.stops).toEqual(["R-2"]);
  // The release goes out after the saved title shows: wait for it rather than read too early.
  await expect.poll(() => w.decisions.map((x) => x.kind)).toEqual(["return", "release"]);
  expect(w.decisions[0]!.reason).toContain("Title: Lighting layout, level 2");
  expect(w.puts).toEqual([{ id: "WP-2", ifMatch: '"e1"', title: "Lighting layout, level 2" }]);
  await expect(d.getByText(/cannot send this card back/)).toHaveCount(0);
  await shot(page, "8-after-run-again");
});

test("three-way communication: a draft reads back what it heard and its plan, then starts on one yes", async ({ page }) => {
  const w = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Fix the loging bug", exact: true }).click();
  const d = drawer(page);
  const back = d.getByLabel("What the agent heard");
  await expect(back.getByText("Fix the loging bug in the sign-in page.")).toBeVisible();
  await expect(back.getByRole("listitem").filter({ hasText: "A test covers the wrong-password path." })).toBeVisible();
  await expect(back.getByText("One choice to confirm")).toBeVisible();
  await expect(back.getByText("I will keep the current error wording.")).toBeVisible();
  await shot(page, "10-read-back");
  // Not quite: the person fixes the words in place, no agent round trip.
  await back.getByRole("button", { name: "Not quite? Fix the words" }).click();
  await expect(d.getByRole("textbox", { name: "Title" })).toBeVisible();
  await d.getByRole("button", { name: "Cancel" }).click();
  await d.getByRole("button", { name: "Yes, start it", exact: true }).click();
  await expect.poll(() => w.decisions.map((x) => x.kind)).toEqual(["release"]);
});
