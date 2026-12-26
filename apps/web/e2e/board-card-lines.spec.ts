import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";

/**
 * Card and board polish in a real browser, against recorded API answers: the "Waiting on" line and
 * the agent's plan step on board cards, the clickable run log (file:line opens the file over the log,
 * Back returns to it), and Mermaid diagrams and math in the markdown viewer.
 *
 * Run: pnpm -C apps/web exec playwright test -c playwright.board.config.ts e2e/board-card-lines.spec.ts --project=chromium
 * Set CARD_LINES_SHOTS=<folder> to save the screenshots the visual review uses.
 */
test.skip(process.env["THEME_TEST_LEGACY"] === "true", "Dedicated legacy rollback run");
test.skip(process.env["THEME_TEST_RELEASE"] === "true", "Dedicated release artifact run");

const SHOTS = process.env["CARD_LINES_SHOTS"];

const base = {
  schema_version: "0.1.0", revision: 0, project: "general", mode: "capital-projects", rigor_mode: "quick", data_lane: "internal",
  objective: "Do the work.", design_inputs: [], agent_assignment: [{ role: "author", agent_baseline: "site-author", baseline_revision: 1 }],
  acceptance_criteria: ["It is right."],
  verification: { method: "agent-pre-check", verifier: "site-checker", verifier_receives: ["deliverable"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  deliverables: [{ id: "D1", type: "patch", format: ["diff"] }], grade: "general-service",
};
const packages = [
  { ...base, id: "WP-1", title: "Add sign-out to the account menu", status: "in-work" },
  { ...base, id: "WP-2", title: "Add the session store", status: "in-work" },
  { ...base, id: "WP-3", title: "Expire idle sessions after 30 minutes", status: "released", depends_on: [{ package_id: "WP-2", reason: "Needs the store to expire from." }] },
  { ...base, id: "WP-4", title: "Write the session design note", status: "in-verification" },
];
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const runOf = (id: string, pkg: string, status: "running" | "queued" | "succeeded", extra: Record<string, unknown> = {}) => ({
  schema_version: "0.1.0", id, package_id: pkg, package_revision: 0, role: "author", agent_baseline: "site-author", round: 1, status,
  runtime: { kind: "local", provider: "claude", model: "any" }, queued_at: ago(900), ...(status === "queued" ? {} : { started_at: ago(700) }), ...extra,
});
const runsOf: Record<string, unknown[]> = {
  "WP-1": [runOf("R-1", "WP-1", "running", { label: "Edit: AccountMenu.tsx" })],
  "WP-2": [runOf("R-2", "WP-2", "running", { label: "Run: pnpm", runtime: { kind: "local", provider: "codex", model: "any" } })],
  "WP-3": [runOf("R-3", "WP-3", "queued")],
  "WP-4": [runOf("R-4", "WP-4", "succeeded", { finished_at: ago(60) })],
};
const j = (v: unknown) => JSON.stringify(v);
const todos = (n: number) => j({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${n}`, name: "TodoWrite", input: { todos: [
  { content: "Read the account menu", status: "completed", activeForm: "Reading the account menu" },
  { content: "Add the sign-out item", status: n > 1 ? "completed" : "in_progress", activeForm: "Adding the sign-out item" },
  { content: "Write tests for sign-out", status: n > 1 ? "in_progress" : "pending", activeForm: "Writing tests for sign-out" },
  { content: "Run the test suite", status: "pending", activeForm: "Running the test suite" },
  { content: "Open the pull request", status: "pending", activeForm: "Opening the pull request" },
] } }] } });
const LOG_1 = [
  j({ type: "system", subtype: "init", model: "claude-opus-5-5", cwd: "/work/.worktrees/app/cr-sign-out" }),
  todos(1),
  j({ type: "assistant", message: { content: [{ type: "text", text: "The menu lives in src/menu/AccountMenu.tsx:24, next to Settings." }] } }),
  todos(2),
  "FAIL  src/menu/AccountMenu.test.tsx:31:7",
  "  Expected the Sign out item to call signOut() once.",
  "  at Object.<anonymous> (src/menu/AccountMenu.test.tsx:31:7)",
  "Dev server ready at http://localhost:5173/",
];
const LOG_2 = [j({ type: "item.updated", item: { id: "item_1", type: "todo_list", items: [
  { text: "Add a sessions table", completed: true }, { text: "Write the store", completed: false }, { text: "Test it", completed: false },
] } })];
const FILE = `import { signOut } from "../auth/session";

export function AccountMenu() {
  return (
    <Menu>
      <Menu.Item to="/profile">Profile</Menu.Item>
      <Menu.Item to="/settings">Settings</Menu.Item>
      <Menu.Item onSelect={() => signOut()}>Sign out</Menu.Item>
    </Menu>
  );
}
`.repeat(1);
const TEST_FILE = Array.from({ length: 40 }, (_, i) =>
  i === 30 ? '    expect(signOut).toHaveBeenCalledTimes(1);' : i === 0 ? 'import { render, screen } from "@testing-library/react";' : i === 29 ? '    await user.click(screen.getByText("Sign out"));' : `  // line ${i + 1}`,
).join("\n");
const NOTE = `# Session design

Sessions expire after **30 minutes** idle. A session's age is

$$
t_{\\text{idle}} = t_{\\text{now}} - t_{\\text{last}} \\quad\\text{and it ends when}\\quad t_{\\text{idle}} > 1800\\,\\text{s}
$$

Inline math reads like $p = 1 - e^{-\\lambda t}$, and a price stays text: it costs $5 and $10 a month.

\`\`\`mermaid
flowchart LR
  A[Request] --> B{Session valid?}
  B -- yes --> C[Serve page]
  B -- no --> D[Sign-in page]
  C --> E[Touch last seen]
\`\`\`
`;

async function mockApp(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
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
          (this.listeners.get("open") ?? []).forEach((fn) => fn(new Event("open")));
          this.onopen?.();
        }, 30);
      }
      addEventListener(type: string, fn: (e: Event) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: Source, configurable: true });
  });
  const ok = (json: unknown) => ({ json });
  await page.route("**/workspace/projects", (r) => r.fulfill(ok([])));
  await page.route("**/workspace/projects/archived", (r) => r.fulfill(ok([])));
  await page.route("**/auth/session", (r) => r.fulfill(ok({ registered: true, signed_in: true, user: "ben" })));
  await page.route("**/inbox**", (r) => r.fulfill(ok({ items: [], since: [] })));
  await page.route("**/office", (r) => r.fulfill(ok([])));
  await page.route("**/admin", (r) => r.fulfill(ok({ bootstrap: false, actions: [], members: [{ id: "mem_1", org_id: "o", user_name: "ben", display_name: "Sam", status: "active" }], registry: { qualifications: [] } })));
  await page.route("**/captures", (r) => r.fulfill(ok([])));
  await page.route("**/packages", (r) => r.fulfill(ok(packages)));
  await page.route("**/packages/*", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    const outputs = id === "WP-4" ? [{ path: "docs/session-design.md", digest: { algorithm: "sha256", value: "ab".repeat(32) } }] : [];
    return r.fulfill(ok({ package: packages.find((p) => p.id === id), runs: runsOf[id] ?? [], outputs, decisions: [], subject_digest: { algorithm: "sha256", value: "0".repeat(64) }, originators: ["ben"] }));
  });
  await page.route("**/packages/*/actions", (r) => r.fulfill(ok([])));
  // A running author's changes so far (LiveChanges): none yet.
  await page.route("**/packages/*/folder-diff**", (r) => r.fulfill(ok({ run_id: "", base: "", files: [], added: 0, removed: 0 })));
  await page.route("**/packages/*/person-verifications", (r) => r.fulfill(ok([])));
  await page.route("**/packages/*/runs/*/events**", (r) => r.fulfill(ok({ events: [] })));
  await page.route("**/packages/*/runs/*/log", (r) => r.fulfill(ok({ lines: r.request().url().includes("/R-2/") ? LOG_2 : LOG_1 })));
  await page.route("**/packages/*/outputs/**", (r) => r.fulfill({ status: 200, contentType: "text/markdown", body: NOTE }));
  await page.route("**/packages/*/folder-file**", (r) => {
    const path = new URL(r.request().url()).searchParams.get("path") ?? "";
    const content = path.endsWith(".test.tsx") ? TEST_FILE : FILE;
    return r.fulfill(ok({ path, content, size: content.length, truncated: false }));
  });
  await page.route("**/packages/*/terminal", (r) => r.fulfill(ok({ folder: "/work/.worktrees/app/cr-sign-out", terminal: null })));
  await page.route("**/runtimes", (r) => r.fulfill(ok({ runtimes: [], pins: [] })));
  await page.route("**/scrams", (r) => r.fulfill(ok({ scrams: [] })));
  // The top bar's Control Room chip counts active runs from this read.
  await page.route("**/runs/active", (r) => r.fulfill(ok([])));
  await page.route("**/subscriptions", (r) => r.fulfill(ok({ reported: true, platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] })));
  await page.route("**/update-notice", (r) => r.fulfill(ok(null)));
  await page.route("**/usage/limits", (r) => r.fulfill(ok({ providers: [] })));
  return errors;
}

async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), ...(clip ? { clip } : {}) });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("cards say what they wait on and which step the agent is on", async ({ page }) => {
  const errors = await mockApp(page);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/");
  await expect(page.getByText("Step 3 of 5: Writing tests for sign-out")).toBeVisible();
  await expect(page.getByText("Step 2 of 3: Write the store")).toBeVisible();
  await expect(page.getByText("Starts once the card it needs is accepted")).toBeVisible();
  const waiting = page.getByRole("button", { name: "Add the session store" }).last();
  await expect(page.getByText("Waiting on:")).toBeVisible();
  await shot(page, "1-board-card-lines");
  await waiting.click();
  await expect(page.getByRole("heading", { name: "Add the session store" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a file:line in the run log opens the file over the log, and Back returns to the log", async ({ page }) => {
  const errors = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Add sign-out to the account menu", exact: true }).click();
  await page.getByRole("button", { name: /^Agent runs/ }).click();
  await page.getByRole("button", { name: "Open full log" }).first().click();
  await expect(page.getByRole("log", { name: /full log/ })).toBeVisible();
  await shot(page, "2-run-log-links");
  await page.getByRole("button", { name: "src/menu/AccountMenu.test.tsx:31:7" }).first().click();
  await expect(page.locator(".folder-file-lines li[data-target]")).toContainText("toHaveBeenCalledTimes(1)");
  await shot(page, "3-file-at-line");
  await page.getByRole("button", { name: /Back to Author log/ }).click();
  await expect(page.getByRole("log", { name: /full log/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "http://localhost:5173/" })).toHaveAttribute("target", "_blank");
  expect(errors).toEqual([]);
});

test("the markdown viewer draws Mermaid diagrams and math", async ({ page }) => {
  const errors = await mockApp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Write the session design note", exact: true }).click();
  await page.getByRole("button", { name: /^Outputs/ }).click();
  await expect(page.locator(".md-diagram-svg svg")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".katex-display")).toBeVisible();
  await expect(page.getByText("it costs $5 and $10 a month.")).toBeVisible();
  await shot(page, "4a-markdown-in-card");
  const expand = page.getByRole("button", { name: "Expand" });
  await expand.click();
  await expect(page.locator(".file-screen .md-diagram-svg svg")).toBeVisible({ timeout: 15_000 });
  await shot(page, "4-markdown-diagram-math");
  expect(errors).toEqual([]);
});
