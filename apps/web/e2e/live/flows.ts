/**
 * What a person does on the board, as reusable steps. Every locator goes by role and visible words,
 * the way a person (or a screen reader) finds things, so a step that breaks here breaks for people too.
 */
import type { Page } from "@playwright/test";
import { expect } from "./fixtures.js";
import type { Stack } from "./stack.js";

/** The fake intake (tests/e2e/fake/intake.sh) drafts two dependent packages for a "scope of work" request. */
export const SCOPE_REQUEST = "Write the scope of work for replacing pump P-101";
export const SURVEY = "Field survey summary";
export const SOW = "Scope of work";

export async function showBoard(page: Page): Promise<void> {
  // On a new install the first-run guide takes the place of the board columns.
  const hide = page.getByRole("button", { name: "Hide guide" });
  const quick = page.getByRole("button", { name: "+ Quick add" });
  await expect(hide.or(quick).first()).toBeVisible();
  if (await hide.isVisible()) await hide.click();
}

/** A document request for / launches Chat. The router maps /board back to / without launching Chat. */
export async function openBoard(page: Page, stack: Stack): Promise<void> {
  await page.goto(`${stack.url}/board`);
  await expect(page).toHaveURL(`${stack.url}/`);
  await showBoard(page);
}

/** Follow the Code link only after the default launch has finished. */
export async function switchFromChatToBoard(page: Page, stack: Stack): Promise<void> {
  await expect(page).toHaveURL(`${stack.url}/chat`);
  await expect(page.getByRole("heading", { name: "New chat", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Destination" }).getByRole("link", { name: "Code", exact: true }).click();
  await expect(page).toHaveURL(`${stack.url}/`);
}

export async function addCard(page: Page, text: string): Promise<void> {
  await showBoard(page);
  await page.getByRole("button", { name: "+ Quick add" }).click();
  const field = page.getByPlaceholder("What needs doing? Enter adds it");
  await field.fill(text);
  await field.press("Enter");
  // The field clears once the card is posted; intake may already have replaced the capture card.
  await expect(field).toHaveValue("");
  await page.keyboard.press("Escape");
}

export const captureCard = (page: Page, text: string) =>
  page.getByRole("article", { name: new RegExp(escape(text.slice(0, 60)), "i") });

/** Classifies a capture that arrived unclassified (a sender without lane authority). The owner's cards take the project's lane. */
export async function classify(page: Page, text: string, lane = "internal"): Promise<void> {
  const card = captureCard(page, text);
  await card.getByLabel("Data lane").selectOption(lane);
  await card.getByRole("button", { name: "Classify", exact: true }).click();
}

/** A package card on the board, by package id (titles repeat: every scripted intake drafts the same two). */
export const card = (page: Page, id: string) => page.locator(".bd-card").filter({ hasText: id }).first();

export interface Pkg { id: string; title: string; status: string; revision: number }
export async function packages(page: Page, stack: Stack): Promise<Pkg[]> {
  const r = await page.context().request.get(`${stack.url}/packages`);
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as Pkg[];
}

/**
 * Types a scope request on the board (it takes the project's data lane) and waits for intake to draft its two packages.
 * Returns their ids. Unique text per call keeps tests that share a stack apart.
 */
export async function draftPair(page: Page, stack: Stack, tag: string): Promise<{ survey: string; sow: string; request: string }> {
  const before = new Set((await packages(page, stack)).map((p) => p.id));
  const request = `${SCOPE_REQUEST} (${tag} ${Date.now().toString(36)})`;
  await addCard(page, request);
  let fresh: Pkg[] = [];
  await expect.poll(async () => (fresh = (await packages(page, stack)).filter((p) => !before.has(p.id))).length, { timeout: 60000 }).toBe(2);
  const survey = fresh.find((p) => p.id.endsWith("-SURVEY"))!.id;
  const sow = fresh.find((p) => p.id.endsWith("-SOW"))!.id;
  // Earlier requests can fill Ready. Expand it if the new survey lands below the fold.
  const more = column(page, "Ready").getByRole("button", { name: /^Show \d+ more$/ });
  await page.addLocatorHandler(more, (button) => button.click(), { times: 1 });
  try {
    await expect(card(page, survey)).toBeVisible({ timeout: 30000 });
  } finally {
    await page.removeLocatorHandler(more);
  }
  return { survey, sow, request };
}

/** Opens the review drawer from the card, presses Release, and waits until the release is recorded. */
export async function releaseFromBoard(page: Page, stack: Stack, id: string): Promise<void> {
  await card(page, id).locator(".bd-title").click();
  await drawer(page).getByRole("button", { name: "Yes, start it", exact: true }).click();
  await expect.poll(async () => (await decisionsOf(page, stack, id)).some((d) => d.kind === "release"), { timeout: 20000 }).toBe(true);
}

export async function decisionsOf(page: Page, stack: Stack, id: string): Promise<{ kind: string }[]> {
  const r = await page.context().request.get(`${stack.url}/packages/${id}`);
  return ((await r.json()) as { decisions: { kind: string }[] }).decisions;
}

/** A board column, by its heading ("Ready", "Being checked", "Ready to accept", "Accepted", ...). */
export const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

export async function openCase(page: Page, stack: Stack, id: string): Promise<void> {
  await page.goto(`${stack.url}/packages/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Waits, re-reading the page, until `text` shows. Runs happen in the daemon, so this is polling a real system. */
export async function waitForText(page: Page, text: string | RegExp, timeout = 60000): Promise<void> {
  await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible({ timeout });
}

export async function signOverride(page: Page, reason = "Live test: only the scripted runtime is installed on this machine."): Promise<void> {
  // The run's override form is in the Runs panel, under the card's Evidence tab since cd7bb994 ("Card view with an Activity tab");
  // the Activity tab only says the check is waiting. Each run is a collapsed <details>, so open the held one.
  await page.getByRole("tab", { name: "Evidence" }).click();
  const held = page.locator("details", { hasText: "Why may this pre-check run on the author's runtime?" });
  if (!(await held.first().evaluate((d) => (d as HTMLDetailsElement).open))) await held.first().locator("summary").click();
  await page.getByLabel("Why may this pre-check run on the author's runtime?").fill(reason);
  await page.getByRole("button", { name: "Sign with passkey and proceed" }).click();
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The board's review drawer (cards carry their own action buttons too, so scope drawer buttons to it). */
export const drawer = (page: Page) => page.getByRole("complementary", { name: /^Review / });
