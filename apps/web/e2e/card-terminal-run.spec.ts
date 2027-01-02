import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { sampleRun } from "../src/components/run-story-fixture.js";

/** What the API keeps of one log line (MAX_RUN_LOG_LINE_BYTES in services/api/src/work.ts). */
const SERVER_LINE_LIMIT = 256 * 1024;

/**
 * The card terminal's Run view in a real browser, against recorded API answers: the default view,
 * Condensed and Full, following the tail, holding still when the reader scrolls or opens a result,
 * and leaving the hidden shell alone.
 *
 * Run: pnpm -C apps/web exec playwright test -c playwright.board.config.ts e2e/card-terminal-run.spec.ts --project=chromium
 * (the board config keeps the JSON evidence file untouched). Set RUN_VIEW_SHOTS=<folder> to also save the
 * screenshots the visual review uses.
 */
test.skip(process.env["THEME_TEST_LEGACY"] === "true", "Dedicated legacy rollback run");
test.skip(process.env["THEME_TEST_RELEASE"] === "true", "Dedicated release artifact run");

const SHOTS = process.env["RUN_VIEW_SHOTS"];

const base = {
  schema_version: "0.1.0", revision: 0, project: "general", mode: "capital-projects", rigor_mode: "quick", data_lane: "internal",
  objective: "Do the work.", design_inputs: [], agent_assignment: [{ role: "author", agent_baseline: "site-author", baseline_revision: 1 }],
  acceptance_criteria: ["It is right."],
  verification: { method: "agent-pre-check", verifier: "site-checker", verifier_receives: ["deliverable"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  deliverables: [{ id: "D1", type: "patch", format: ["diff"] }], grade: "general-service",
};
const packages = [
  { ...base, id: "WP-1", title: "Controller patch", status: "in-work" },
  { ...base, id: "WP-2", title: "Lighting layout", status: "in-work" },
  { ...base, id: "WP-3", title: "Cable schedule", status: "draft" },
];
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const runOf = (id: string, pkg: string, status: "running" | "succeeded", extra: Record<string, unknown> = {}) => ({
  schema_version: "0.1.0", id, package_id: pkg, package_revision: 0, role: "author", agent_baseline: "site-author", round: 1, status,
  runtime: { kind: "local", provider: "claude", model: "any" }, queued_at: ago(400), started_at: ago(380), ...extra,
});
const runsOf: Record<string, unknown[]> = {
  "WP-1": [runOf("R-1", "WP-1", "running")],
  "WP-2": [runOf("R-2", "WP-2", "succeeded", { finished_at: ago(20) })],
  "WP-3": [],
};

type Ev = { seq: number; event: Record<string, unknown> };

/** A realistic Claude Code run: events for Condensed, and the raw stream-json lines behind them for Full. */
function script() {
  const events: Ev[] = [];
  const lines: string[] = [];
  const at = new Date().toISOString();
  let seq = 0;
  let id = 0;
  const j = (v: unknown) => JSON.stringify(v);
  const ev = (event: Record<string, unknown>) => events.push({ seq: ++seq, event: { at, ...event } });
  lines.push(j({ type: "system", subtype: "init", model: "claude-opus-5-5", tools: ["Bash", "Read", "Edit"], cwd: "/work/.worktrees/app/cr-controller-patch" }));
  const say = (text: string) => {
    ev({ kind: "message", text });
    lines.push(j({ type: "assistant", message: { content: [{ type: "text", text }], usage: { input_tokens: 1200 + seq * 31, output_tokens: 80 + seq } } }));
  };
  const tool = (name: string, summary: string, input: Record<string, unknown>, result: string, ok = true) => {
    const call = `toolu_${++id}`;
    ev({ kind: "tool_start", tool: name, summary, call_id: call });
    lines.push(j({ type: "assistant", message: { content: [{ type: "tool_use", id: call, name, input }] } }));
    ev({ kind: "tool_end", tool: name, call_id: call, ok });
    lines.push(j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: call, content: result, ...(ok ? {} : { is_error: true }) }] } }));
  };
  say("Reading the brief and the current controller code before changing anything.");
  tool("Read", "Read: BRIEF.md", { file_path: "/work/inputs/BRIEF.md" }, "# Brief\nAdd a watchdog to the pump controller.\nKeep the public API unchanged.");
  tool("Bash", "Run: git", { command: "git status --short && git log --oneline -5" }, " M src/controller.ts\n3f2a9c1 Add pump state machine\n8d1e004 Initial import");
  tool("Read", "Read: controller.ts", { file_path: "/work/src/controller.ts" }, Array.from({ length: 30 }, (_, i) => `${i + 1}\tconst step${i} = () => ${i};`).join("\n"));
  say("The state machine has no timeout. I will add a watchdog that trips after three missed heartbeats.");
  tool("Edit", "Edit: controller.ts", { file_path: "/work/src/controller.ts", old_string: "const MAX_MISSED = 0;\nlet missed = 0;", new_string: "const MAX_MISSED = 3;\nlet missed = 0;\nfunction trip() {\n  state = \"fault\";\n}" }, "The file /work/src/controller.ts has been updated.");
  tool("Bash", "Run: pnpm", { command: "pnpm test --run src/controller.test.ts" }, "\u001b[1m\u001b[7m\u001b[36m RUN \u001b[39m\u001b[27m\u001b[22m \u001b[36mv5.1.0\u001b[39m\n\n \u001b[32m✓\u001b[39m src/controller.test.ts \u001b[2m(4 tests)\u001b[22m\n \u001b[31m×\u001b[39m watchdog trips after three misses\n   \u001b[31mAssertionError: expected 'idle' to be 'fault'\u001b[39m\nprogress 10%\rprogress 60%\rprogress 100%\n\u001b[32m1 passed\u001b[39m | \u001b[31m1 failed\u001b[39m", false);
  lines.push(j({ type: "stream_event", event: { type: "content_block_delta", index: 0 } }));
  lines.push(j({ type: "stream_event", event: { type: "content_block_delta", index: 1 } }));
  lines.push(j({ type: "stream_event", event: { type: "content_block_stop", index: 1 } }));
  say("One test fails: the watchdog does not run while the controller is idle. I will check the loop.");
  tool("Bash", "Run: grep", { command: "grep -rn 'heartbeat' src | head -20" }, "src/controller.ts:12:  heartbeat();\nsrc/loop.ts:8:export function heartbeat() {}");
  tool("Bash", "Run: pnpm", { command: "pnpm test --run" }, Array.from({ length: 120 }, (_, i) => `test ${String(i + 1).padStart(3, "0")} ... ok`).join("\n"));
  for (let i = 0; i < 6; i++) {
    say(`Checking ${["the idle loop", "the timer reset", "the fault latch", "the reset input", "the alarm output", "the docs"][i]}.`);
    tool("Read", `Read: file-${i}.ts`, { file_path: `/work/src/file-${i}.ts` }, `export const value${i} = ${i};\nexport default value${i};`);
  }
  // A file read so large that the server keeps only the first 256 KiB of the line.
  const big = Array.from({ length: 8000 }, (_, i) => `row ${i}: ${"abcdefghij".repeat(3)}`).join("\n");
  const bigCall = `toolu_${++id}`;
  ev({ kind: "tool_start", tool: "Read", summary: "Read: telemetry.csv", call_id: bigCall });
  lines.push(j({ type: "assistant", message: { content: [{ type: "tool_use", id: bigCall, name: "Read", input: { file_path: "/work/data/telemetry.csv" } }] } }));
  ev({ kind: "tool_end", tool: "Read", call_id: bigCall, ok: true });
  const bigLine = j({ type: "user", message: { content: [{ tool_use_id: bigCall, type: "tool_result", content: big }] } });
  if (bigLine.length < SERVER_LINE_LIMIT) throw new Error("the cut line must be longer than the limit");
  lines.push(bigLine.slice(0, SERVER_LINE_LIMIT));
  for (let i = 0; i < 5; i++) {
    tool("Edit", `Edit: step-${i}.ts`, { file_path: `/work/src/step-${i}.ts`, old_string: `return ${i};`, new_string: `return ${i} + 1;` }, "The file has been updated.");
    say(`Step ${i + 1} of 5 is in place.`);
  }
  tool("Bash", "Run: pnpm", { command: "pnpm test --run src/controller.test.ts" }, "\u001b[32m✓\u001b[39m src/controller.test.ts \u001b[2m(5 tests)\u001b[22m\n\u001b[32m5 passed\u001b[39m");
  say("All five tests pass. Writing the summary of the change.");
  lines.push("[stderr] npm warn config production Use `--omit=dev` instead.");
  return { events, lines };
}

const TERMINAL_STATUS = {
  git: { branch: "cr-controller-patch", changed: 3, ahead: 1, behind: 0, upstream: "origin/main" },
  agent: { runtime: "claude", model: "claude-opus-5-5", model_source: "reported", role: "author", status: "running", tokens: { input: 12_400, output: 3100, cached: null, cumulative: true } },
  live: null,
  run: [{ id: "checks", label: "Run the checks", command: "pnpm test" }],
  resume: [],
};

interface Mock {
  lines: string[];
  events: Ev[];
  resizes: number;
  errors: string[];
}

/**
 * What the shell prints on screen in the browser. RUN_VIEW_SHELL_CAPTURE names a file holding the real
 * output of a real shell with the card prompt (see the research folder's capture script); without it the
 * screen shows a stand-in with the plain stock prompt.
 */
const STOCK_SHELL = "\u001b[32myou@laptop\u001b[0m cr-controller-patch % ls\r\nREADME.md  package.json  src  tests\r\n\u001b[32myou@laptop\u001b[0m cr-controller-patch % git status -sb\r\n## cr-controller-patch...origin/main [ahead 1]\r\n M src/controller.ts\r\n\u001b[32myou@laptop\u001b[0m cr-controller-patch % ";

async function mockApp(page: Page, shellText = STOCK_SHELL): Promise<Mock> {
  const mock: Mock = { ...script(), resizes: 0, errors: [] };
  page.on("console", (m) => {
    if (m.type() === "error") mock.errors.push(m.text());
  });
  page.on("pageerror", (e) => mock.errors.push(String(e)));
  await page.addInitScript(() => {
    window.localStorage.setItem("cr.look", "a");
    window.localStorage.setItem("cr.mode", "capital-projects");
    // The event stream opens and stays quiet until a test sends a frame through it (beat below).
    class Source {
      listeners = new Map<string, ((e: Event) => void)[]>();
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readyState = 1;
      constructor() {
        (window as unknown as { __sources?: Source[] }).__sources = [...((window as unknown as { __sources?: Source[] }).__sources ?? []), this];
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
  const ok = (json: unknown) => ({ json });
  await page.route("**/workspace/projects", (r) => r.fulfill(ok([])));
  await page.route("**/workspace/projects/archived", (r) => r.fulfill(ok([])));
  await page.route("**/auth/session", (r) => r.fulfill(ok({ registered: true, signed_in: true, user: "ben" })));
  await page.route("**/inbox**", (r) => r.fulfill(ok({ items: [], since: [] })));
  await page.route("**/office", (r) => r.fulfill(ok([])));
  await page.route("**/admin", (r) => r.fulfill(ok({ bootstrap: false, actions: [], members: [{ id: "mem_ben", org_id: "o", user_name: "ben", display_name: "Ben", status: "active" }], registry: { qualifications: [] } })));
  await page.route("**/captures", (r) => r.fulfill(ok([])));
  await page.route("**/packages", (r) => r.fulfill(ok(packages)));
  await page.route("**/packages/*", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    return r.fulfill(ok({ package: packages.find((p) => p.id === id), runs: runsOf[id] ?? [], outputs: [], decisions: [], subject_digest: { algorithm: "sha256", value: "0".repeat(64) }, originators: ["ben"] }));
  });
  await page.route("**/packages/*/actions", (r) => r.fulfill(ok([])));
  // A running author's changes so far (LiveChanges): none yet.
  await page.route("**/packages/*/folder-diff**", (r) => r.fulfill(ok({ run_id: "", base: "", files: [], added: 0, removed: 0 })));
  await page.route("**/packages/*/person-verifications", (r) => r.fulfill(ok([])));
  await page.route("**/packages/*/runs/*/events**", (r) => {
    const after = Number(new URL(r.request().url()).searchParams.get("after") ?? 0);
    return r.fulfill(ok({ events: mock.events.filter((e) => e.seq > after) }));
  });
  await page.route("**/packages/*/runs/*/log", (r) => r.fulfill(ok({ lines: mock.lines })));
  await page.route("**/packages/*/terminal", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    const folder = `/work/.worktrees/app/cr-${id.toLowerCase()}`;
    return r.fulfill(ok(r.request().method() === "POST" ? { id: `t-${id}`, package_id: id, folder, running: true, exit_code: null } : { folder, terminal: null }));
  });
  await page.route("**/terminals/*/status", (r) => r.fulfill(ok(TERMINAL_STATUS)));
  // The list the full window's tabs read; a test that needs terminals in it routes its own.
  await page.route("**/terminals", (r) => (r.request().resourceType() === "document" ? r.fallback() : r.fulfill(ok([]))));
  // The card terminal's live connection prints a few lines of shell and counts the sizes it is told.
  await page.routeWebSocket("**/terminals/*/socket", (ws) => {
    ws.onMessage((m) => {
      if (typeof m === "string" && "r" in (JSON.parse(m) as object)) mock.resizes++;
    });
    setTimeout(() => ws.send(Buffer.from(shellText)), 30);
  });
  // What the app's own shell asks for on every screen.
  await page.route("**/runtimes", (r) => r.fulfill(ok({ runtimes: [], pins: [] })));
  await page.route("**/scrams", (r) => r.fulfill(ok({ scrams: [] })));
  // The top bar's Control Room chip counts active runs from this read.
  await page.route("**/runs/active", (r) => r.fulfill(ok([])));
  await page.route("**/subscriptions", (r) => r.fulfill(ok({ reported: true, platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] })));
  await page.route("**/update-notice", (r) => r.fulfill(ok(null)));
  await page.route("**/usage/limits", (r) => r.fulfill(ok({ providers: [{ id: "claude", source: "oauth", windows: [{ id: "five_hour", window_minutes: 300, used_percent: 42, resets_at: new Date(Date.now() + 3_600_000).toISOString(), status: "ok" }] }] })));
  return mock;
}

async function openTerminal(page: Page, title: string) {
  await page.goto("/");
  await page.getByRole("button", { name: title, exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  await expect(page.getByRole("tablist", { name: "View" })).toBeVisible();
}

const isRunView = (page: Page) => page.getByRole("tab", { name: "Run" });
const log = (page: Page) => page.getByRole("log", { name: /^Run, / });
const gap = (l: Locator) => l.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

async function shot(page: Page, name: string, width = 1440) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`) });
}

test.beforeEach(async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // These tests read the shell's text from xterm's DOM rows, which WebGL drawing replaces with a
  // canvas: they run with the DOM drawing the terminal falls back to. The WebGL test keeps it.
  if (!info.title.includes("WebGL")) {
    await page.addInitScript(() => {
      delete (window as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext;
    });
  }
});

test("opens on Run for a working card and Shell for a finished or empty one", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await expect(isRunView(page)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Reading the brief and the current controller code")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Condensed" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Terminal status")).toContainText("Live");
  await shot(page, "run-condensed");

  await page.goto("/");
  await page.getByRole("button", { name: "Lighting layout", exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  await expect(page.getByRole("tab", { name: "Shell" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Shell" })).toBeVisible();
  await page.getByRole("tab", { name: "Run" }).click();
  await expect(page.getByRole("radio", { name: "Condensed" })).toBeVisible();
  await expect(page.getByText("author").first()).toBeVisible();
  await shot(page, "run-finished");

  await page.goto("/");
  await page.getByRole("button", { name: "Cable schedule", exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  await expect(page.getByRole("tab", { name: "Shell" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Run" }).click();
  await expect(page.getByText("No agent has run on this card yet.")).toBeVisible();
  await shot(page, "run-empty");
  expect(mock.errors).toEqual([]);
});

test("shows the shell, with its own controls, and keeps it when flipping views", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm")).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  await expect(page.locator(".ct-top").getByRole("button", { name: /^Run checks/ })).toBeVisible();
  await shot(page, "shell");
  await page.getByRole("tab", { name: "Run" }).click();
  await expect(page.locator(".ct-top").getByRole("button", { name: "More", exact: true })).toHaveCount(0);
  await expect(page.locator(".ct-top").getByRole("button", { name: /^Run checks/ })).toHaveCount(0);
  await expect(page.locator(".xterm")).toBeHidden();
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  expect(mock.errors).toEqual([]);
});

test("draws the shell with WebGL where the browser can", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("tab", { name: "Shell" }).click();
  const screen = page.locator(".xterm-screen");
  await expect(screen.locator("canvas").first()).toBeVisible();
  // Drawn, not blank: a picture of the screen holds far more than one of an empty box its size
  // (an empty dark box compresses to almost nothing).
  const box = (await screen.boundingBox())!;
  const blank = await page.evaluate(({ width, height }) => {
    const d = document.createElement("div");
    d.id = "blank-probe";
    Object.assign(d.style, { position: "fixed", left: "0", top: "0", width: `${width}px`, height: `${height}px`, background: "#0b111b", zIndex: "99999" });
    document.body.append(d);
    return true;
  }, box);
  expect(blank).toBe(true);
  const empty = (await page.locator("#blank-probe").screenshot()).length;
  await page.evaluate(() => document.getElementById("blank-probe")?.remove());
  await expect.poll(async () => (await screen.screenshot()).length).toBeGreaterThan(empty * 3);
  await shot(page, "shell-webgl");
  expect(mock.errors).toEqual([]);
});

test("Condensed and Full switch, and the choice survives a reload", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await expect(page.getByText("The state machine has no timeout.")).toBeVisible();
  await page.getByRole("radio", { name: "Full" }).click();
  // The whole command and a coloured result, with its colour codes gone.
  await expect(log(page)).toContainText("pnpm test --run src/controller.test.ts");
  await expect(log(page)).toContainText("1 passed | 1 failed");
  await expect(log(page)).not.toContainText("[31m");
  await expect(log(page)).toContainText("progress 100%");
  await expect(log(page)).not.toContainText("progress 10%");
  await expect(log(page)).toContainText("Session started · claude-opus-5-5");
  await expect(log(page)).toContainText("stream_event × 3");
  await expect(log(page)).toContainText("This line was cut at 256 KB when it was saved.");
  await expect(log(page)).toContainText("Failed · Bash");
  await expect.poll(() => gap(log(page))).toBeLessThan(4);
  await shot(page, "run-full");

  await page.reload();
  await page.getByRole("button", { name: "Controller patch", exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  await expect(page.getByRole("radio", { name: "Full" })).toHaveAttribute("aria-checked", "true");
  await expect(log(page)).toContainText("pnpm test --run src/controller.test.ts");
  expect(mock.errors).toEqual([]);
});

/**
 * The stream's heartbeat for the running run, with the log and event cursors the mock now holds, as the
 * API sends about every 10 s. A view that holds less reads the run again; no view polls while the stream is up.
 */
async function beat(page: Page, mock: Mock) {
  const runs = [{ runId: "R-1", packageId: "WP-1", log: mock.lines.length, events: Math.max(0, ...mock.events.map((e) => e.seq)) }];
  await page.evaluate((data) => {
    for (const s of (window as unknown as { __sources?: { emit(e: Event): void }[] }).__sources ?? []) s.emit(new MessageEvent("heartbeat", { data }));
  }, JSON.stringify({ runs }));
}

test("follows new lines while at the tail, and holds still once the reader scrolls up", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("radio", { name: "Full" }).click();
  const box = log(page);
  await expect(box).toContainText("npm warn config production");
  await expect.poll(() => gap(box)).toBeLessThan(4);
  await expect(page.getByRole("button", { name: "Jump to latest" })).toHaveCount(0);

  mock.lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "TAIL-MARKER-ONE: a new line at the end." }] } }));
  await beat(page, mock);
  await expect(box).toContainText("TAIL-MARKER-ONE");
  await expect.poll(() => gap(box)).toBeLessThan(4);
  await expect(page.getByText("TAIL-MARKER-ONE")).toBeInViewport();

  await box.hover();
  await page.mouse.wheel(0, -900);
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  // The button shows on the wheel event, which can come before the browser has moved the box.
  await expect.poll(() => gap(box)).toBeGreaterThan(800);
  await shot(page, "run-full-scrolled-up");
  const held = await box.evaluate((el) => el.scrollTop);
  for (let i = 0; i < 3; i++) mock.lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: `TAIL-MARKER-LATER-${i}` }] } }));
  await beat(page, mock);
  await expect(box).toContainText("TAIL-MARKER-LATER-2");
  expect(Math.abs((await box.evaluate((el) => el.scrollTop)) - held)).toBeLessThanOrEqual(1);

  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(page.getByRole("button", { name: "Jump to latest" })).toHaveCount(0);
  await expect.poll(() => gap(box)).toBeLessThan(4);
  mock.lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "TAIL-MARKER-AFTER-JUMP" }] } }));
  await beat(page, mock);
  await expect(box).toContainText("TAIL-MARKER-AFTER-JUMP");
  await expect.poll(() => gap(box)).toBeLessThan(4);
  expect(mock.errors).toEqual([]);
});

test("opening a long result does not move what the reader is looking at", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("radio", { name: "Full" }).click();
  const box = log(page);
  const more = page.getByRole("button", { name: "Show all 120 lines" });
  await expect(box).toContainText("npm warn config production");
  await box.hover();
  for (let i = 0; i < 40 && !(await more.isVisible() && (await more.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top > 200 && r.bottom < innerHeight - 100; }))); i++) {
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(60);
  }
  await expect(more).toBeInViewport();
  const before = (await more.boundingBox())!;
  await more.click();
  await expect(page.getByRole("button", { name: "Show fewer lines" }).first()).toBeVisible();
  const after = (await page.getByRole("button", { name: "Show fewer lines" }).first().boundingBox())!;
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
  await expect(box).toContainText("test 120 ... ok");
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await shot(page, "run-full-expanded");
  // New lines arriving now do not pull the reader away from the result they opened.
  const y = (await page.getByRole("button", { name: "Show fewer lines" }).first().boundingBox())!.y;
  mock.lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "LATE-LINE-AFTER-OPEN" }] } }));
  await beat(page, mock);
  await expect(box).toContainText("LATE-LINE-AFTER-OPEN");
  expect(Math.abs((await page.getByRole("button", { name: "Show fewer lines" }).first().boundingBox())!.y - y)).toBeLessThanOrEqual(2);
  expect(mock.errors).toEqual([]);
});

test("sends the shell no resize while it is hidden, and none when its size is unchanged", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  await page.waitForTimeout(700);
  const settled = mock.resizes;
  for (let i = 0; i < 3; i++) {
    await page.getByRole("tab", { name: "Run" }).click();
    await expect(page.locator(".xterm")).toBeHidden();
    await page.waitForTimeout(400);
    expect(mock.resizes).toBe(settled);
    await page.getByRole("tab", { name: "Shell" }).click();
    await expect(page.locator(".xterm")).toBeVisible();
    await page.waitForTimeout(400);
    expect(mock.resizes).toBe(settled);
  }
  expect(mock.errors).toEqual([]);
});

test("reads well on a phone", async ({ page }) => {
  const mock = await mockApp(page);
  // The widest header: a token total beside the status and the clock.
  mock.events.push({ seq: mock.events.length + 1000, event: { at: new Date().toISOString(), kind: "usage", input_tokens: 123456, output_tokens: 7890, cumulative: true } });
  await page.setViewportSize({ width: 390, height: 844 });
  await openTerminal(page, "Controller patch");
  await expect(page.getByText("Reading the brief and the current controller code")).toBeVisible();
  await expect(page.locator(".ct-run-head")).toContainText("123k in · 7.9k out");
  // Neither switch crowds the other, nothing runs off the screen sideways.
  const head = page.locator(".ct-run-head");
  expect(await head.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, "run-condensed", 390);
  await page.getByRole("radio", { name: "Full" }).click();
  await expect(log(page)).toContainText("npm warn config production");
  await shot(page, "run-full", 390);
  expect(mock.errors).toEqual([]);
});

test("one 256 KiB line with no newline starts collapsed, and Show all draws the rest on request", async ({ page }) => {
  const mock = await mockApp(page);
  const head = "HUGE-LINE-HEAD ";
  // Not JSON, so it is a raw entry: a single run of characters the page could not lay out quickly.
  mock.lines.push(head + "0123456789abcdef".repeat(SERVER_LINE_LIMIT / 16));
  mock.lines.push("AFTER-THE-HUGE-LINE");
  await openTerminal(page, "Controller patch");
  await page.getByRole("radio", { name: "Full" }).click();
  const box = log(page);
  await expect(box).toContainText("AFTER-THE-HUGE-LINE");
  await expect(box).toContainText(head);
  // Only the first 4,000 characters are in the page until the reader asks.
  const drawn = await box.evaluate((el) => el.textContent?.length ?? 0);
  expect(drawn).toBeLessThan(120_000);
  const more = box.getByRole("button", { name: "Show all 256 KB of this line" });
  await expect(more).toBeVisible();
  await more.click();
  await expect(box.getByRole("button", { name: "Show less of this line" })).toBeVisible();
  expect(await box.evaluate((el) => el.textContent?.length ?? 0)).toBeGreaterThan(SERVER_LINE_LIMIT);
  await box.getByRole("button", { name: "Show less of this line" }).click();
  expect(await box.evaluate((el) => el.textContent?.length ?? 0)).toBeLessThan(drawn + 1000);
  expect(mock.errors).toEqual([]);
});

test("the app asks for the log with If-None-Match itself, and a 304 changes nothing on screen", async ({ page }) => {
  const mock = await mockApp(page);
  const seen: { inm: string | undefined; status: number }[] = [];
  // Replaces the plain answer with one that has a tag, as the API does; the tag changes with the lines.
  await page.route("**/packages/*/runs/*/log", (r) => {
    const tag = `"t${mock.lines.length}"`;
    const inm = r.request().headers()["if-none-match"];
    const status = inm === tag ? 304 : 200;
    seen.push({ inm, status });
    return status === 304
      ? r.fulfill({ status, headers: { etag: tag, "cache-control": "private, no-store" } })
      : r.fulfill({ status, contentType: "application/json", headers: { etag: tag, "cache-control": "private, no-store" }, body: JSON.stringify({ lines: mock.lines }) });
  });
  await openTerminal(page, "Controller patch");
  await page.getByRole("radio", { name: "Full" }).click();
  await expect(log(page)).toContainText("pnpm test --run src/controller.test.ts");
  // This mock sends no log cursor header, so each heartbeat has the view ask again, with the tag it holds.
  await beat(page, mock);
  await expect.poll(() => seen.filter((s) => s.status === 304).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  expect(seen[0]).toEqual({ inm: undefined, status: 200 });
  for (const s of seen.slice(1)) expect(s.inm).toBe(`"t${mock.lines.length}"`);
  await expect(log(page)).toContainText("pnpm test --run src/controller.test.ts");
  // A changed log is fetched whole and shown.
  mock.lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "TAG-CHANGED-LINE" }] } }));
  await beat(page, mock);
  await expect(log(page)).toContainText("TAG-CHANGED-LINE");
  expect(mock.errors).toEqual([]);
});

test("the browser keeps nothing of a no-store log: a plain fetch never sends a validator", async ({ page }) => {
  const seen: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/log")) seen.push(req.headers["if-none-match"]);
    res.writeHead(200, { "cache-control": "private, no-store", etag: '"v1"', "content-type": "application/json" });
    res.end(JSON.stringify({ lines: ["one"] }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    for (let i = 0; i < 3; i++) await page.evaluate(async () => (await fetch("/packages/P/runs/R/log")).json());
    expect(seen).toEqual([undefined, undefined, undefined]);
  } finally {
    server.close();
  }
});

/** Every piece of the status bar that is shown, with whether its text fits whole. */
const barState = (page: Page) =>
  page.getByLabel("Terminal status").evaluate((bar) => ({
    fits: bar.scrollWidth <= bar.clientWidth + 1,
    text: bar.textContent ?? "",
    clipped: [...bar.querySelectorAll<HTMLElement>(".ct-seg")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
  }));

// The bar measured itself before the bundled fonts arrived, gave up pieces for the wider fallback
// text, and never took them back once the fonts loaded (seen on a slow CI runner: no usage window).
test("the status bar measures again once its fonts load, and takes back what fits", async ({ page }) => {
  let release: () => void = () => undefined;
  const fontsHeld = new Promise<void>((r) => (release = r));
  await page.route("**/fonts/**", async (r) => {
    await fontsHeld;
    await r.continue();
  });
  // Room for every piece with any system's fallback glyphs (the branch and change marks are not in
  // the bundled mono): 1440 px fits here but is a few pixels short on the CI runner.
  await page.setViewportSize({ width: 1920, height: 1100 });
  await mockApp(page);
  // Fallback text far wider than the bundled mono, as on a machine whose fallback runs wide.
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = ".ct-status { letter-spacing: 3px; }";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(style));
    (window as unknown as { __unwiden: () => void }).__unwiden = () => style.remove();
  });
  // The page's load waits for the held fonts, so do not wait for it.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Controller patch", exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  const bar = page.getByLabel("Terminal status");
  await expect(bar).toContainText("author running");
  await expect(bar).not.toContainText("5h 42%");
  // The fonts arrive (and the text narrows with them): the bar measures again from everything.
  await page.evaluate(() => (window as unknown as { __unwiden: () => void }).__unwiden());
  release();
  await expect(bar).toContainText("5h 42%");
});

test("the status bar shows the card run's model, tokens and usage wide, and sheds them in order on a phone", async ({ page }) => {
  // Wide enough for every piece with any system's fallback glyphs (see the test above).
  await page.setViewportSize({ width: 1920, height: 1100 });
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  const bar = page.getByLabel("Terminal status");
  await expect(bar).toContainText("claude-opus-5-5");
  await expect(bar).toContainText("15.5k tok");
  await expect(bar).toContainText("author running");
  await expect(bar).toContainText("5h 42%");
  expect(await barState(page)).toMatchObject({ fits: true, clipped: [] });
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  await page.waitForTimeout(300);
  await shot(page, "status-bar", 1440);

  // Phone: the agent's name stays whole, and what gives way gives way in the stated order.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bar).not.toContainText("5h 42%");
  // Usage disappears before the remaining pieces finish adapting to the narrower bar.
  await expect.poll(() => barState(page)).toMatchObject({ fits: true, text: expect.stringContaining("Claude Code · running") });
  const phone = await barState(page);
  expect(phone.fits).toBe(true);
  // Only the branch's name may be cut (with an ellipsis, its changes marker kept); the agent never is.
  expect(phone.clipped.filter((t) => !t!.includes("⎇"))).toEqual([]);
  expect(await page.locator(".ct-agent").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // The branch keeps a readable part of its name, not just the marker.
  expect(await page.locator(".ct-bname").evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(60);
  for (const kept of ["Live", "⎇", "✱3", "↑1", "Claude Code", "running"]) expect(phone.text).toContain(kept);
  for (const gone of ["5h 42%", "15.5k tok", "claude-opus-5-5", "×"]) expect(phone.text).not.toContain(gone);
  await page.waitForTimeout(600);
  await shot(page, "status-bar", 390);

  // In between, the pieces leave one at a time and only in the stated order: size, usage, tokens, model
  // (so a piece is never shown while one that goes before it is gone), and none comes back as it narrows.
  const seen: { room: number; code: string }[] = [];
  for (const width of [1600, 1440, 1200, 1000, 900, 800, 700, 600, 520, 470, 430, 410, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(600);
    const t = (await barState(page)).text;
    const room = await page.getByLabel("Terminal status").evaluate((b) => b.clientWidth);
    seen.push({ room, code: ["×", "5h 42%", "tok", "claude-opus"].map((p) => (t.includes(p) ? "1" : "0")).join("") });
  }
  // Judged by the bar's own width: the panel around it is not a straight line of the window's width.
  seen.sort((a, b) => b.room - a.room);
  const where = seen.map((s) => `${s.room}px=${s.code}`).join(" ");
  for (const { code } of seen) expect(code, where).toMatch(/^(1111|0111|0011|0001|0000)$/);
  const present = seen.map((s) => s.code.split("").filter((x) => x === "1").length);
  expect(present, where).toEqual([...present].sort((a, b) => b - a));
  expect(seen.at(-1)!.code, where).toBe("0000");
  expect(mock.errors).toEqual([]);
});

test("shows the card prompt in a real shell's own output", async ({ page }) => {
  const capture = process.env["RUN_VIEW_SHELL_CAPTURE"];
  test.skip(!capture, "needs RUN_VIEW_SHELL_CAPTURE: the bytes of a real zsh with the card prompt");
  const { readFileSync } = await import("node:fs");
  const mock = await mockApp(page, readFileSync(capture!, "utf8"));
  await openTerminal(page, "Controller patch");
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("❯");
  await shot(page, "shell-prompt", 1440);
  expect(mock.errors).toEqual([]);
});

test("the more menu offers the card prompt choice", async ({ page }) => {
  const mock = await mockApp(page);
  await openTerminal(page, "Controller patch");
  await page.getByRole("tab", { name: "Shell" }).click();
  await page.getByTestId("side").getByRole("button", { name: "More", exact: true }).click();
  const item = page.getByRole("menuitem", { name: "Card prompt: on" });
  await expect(item).toBeVisible();
  await shot(page, "menu-card-prompt", 1440);
  await item.click();
  await expect(page.getByText(/Card prompt off\. It applies to the next terminal/)).toBeVisible();
  expect(mock.errors).toEqual([]);
});

/** The owner's recorded run, told as a story: sentences lead, steps fold, tokens leave the transcript. */
const asStory = (mock: Mock, opts: Parameters<typeof sampleRun>[0] = { rounds: 3 }) => mock.events.splice(0, mock.events.length, ...sampleRun(opts));

test("Condensed tells a running run as sentences with a live group open", async ({ page }) => {
  const mock = await mockApp(page);
  asStory(mock);
  await openTerminal(page, "Controller patch");
  const box = log(page);
  await expect(box.getByText("Web: 1604 of 1604 tests pass.")).toBeVisible();
  const strip = page.getByRole("region", { name: "Run summary" });
  await expect(strip).toContainText("Running for");
  await expect(strip).toContainText("Now: Web: 1604 of 1604 tests pass.");
  await expect(strip).toContainText("skipped (needed permission)");
  await expect(strip).toContainText("The agent was blocked from some commands and worked around them.");
  await expect(box.getByText("Running node…")).toBeVisible();
  // No token line anywhere, and the live group is the only one open.
  await expect(box).not.toContainText(/Used \d+ input/);
  await expect(box).not.toContainText("Print mode");
  await expect(box.locator(".rs-toggle[aria-expanded=true]")).toHaveCount(1);
  expect(await box.locator(".rs-toggle[aria-expanded=false]").count()).toBeGreaterThan(5);
  await expect.poll(() => gap(box)).toBeLessThan(4);
  await shot(page, "story-running");
  // The tail is followed as the run goes on.
  mock.events.push({ seq: 100000, event: { at: new Date().toISOString(), kind: "message", text: "TAIL-SENTENCE-ONE: a new sentence." } });
  // The heartbeat reports a newer event than the view holds, so Condensed reads again.
  await beat(page, mock);
  await expect(box).toContainText("TAIL-SENTENCE-ONE");
  await expect.poll(() => gap(box)).toBeLessThan(4);
  expect(mock.errors).toEqual([]);
});

test("a finished run reads folded, and a group opens in place without moving the reader", async ({ page }) => {
  const mock = await mockApp(page);
  asStory(mock, { rounds: 3, finished: true });
  await openTerminal(page, "Lighting layout");
  await isRunView(page).click();
  const box = log(page);
  await expect(box.getByText("The run ended.")).toBeVisible();
  await expect(box.getByText("Used 1.2M tokens in all, most of them cached.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Run summary" })).toContainText("Finished in");
  await expect(box.locator(".rs-toggle[aria-expanded=true]")).toHaveCount(0);
  await expect(box).not.toContainText(/Used \d+ input/);
  await shot(page, "story-finished");
  // Open one group near the top of the view: it grows below, the reader's place holds.
  await box.hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -500);
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  const toggle = box.getByRole("button", { name: /ran node ×8/ }).first();
  await expect(toggle).toBeInViewport();
  const before = (await toggle.boundingBox())!;
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(Math.abs((await toggle.boundingBox())!.y - before.y)).toBeLessThanOrEqual(2);
  await expect(box.getByText("Run: node").first()).toBeVisible();
  await expect(box.getByText("×8").first()).toBeVisible();
  await expect(box.getByText("go: updates to go.mod needed").first()).toBeVisible();
  await shot(page, "story-group-open");
  // From the keyboard too.
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(mock.errors).toEqual([]);
});

test("refusals read in plain words, Show them filters, and Show every step opens everything and is remembered", async ({ page }) => {
  const mock = await mockApp(page);
  asStory(mock, { rounds: 1, finished: true });
  await openTerminal(page, "Lighting layout");
  await isRunView(page).click();
  const box = log(page);
  await page.getByRole("button", { name: "Show them" }).click();
  await expect(box.getByText("Skipped: cat. It needed your permission, and an agent running on its own cannot ask.")).toBeVisible();
  await expect(box.getByText(/^Skipped: a shell command\./).first()).toBeVisible();
  await expect(box).not.toContainText("GOTELEMETRYoff");
  await expect(box).not.toContainText("Run: null");
  await shot(page, "story-permission");
  await page.getByRole("button", { name: "Show everything" }).click();
  await page.getByRole("checkbox", { name: "Show every step" }).check();
  await expect(box.getByRole("button", { expanded: true }).first()).toBeVisible();
  await expect(box.locator(".rs-toggle[aria-expanded=false]")).toHaveCount(0);
  await expect(box.getByText("×8").first()).toBeVisible();
  await shot(page, "story-every-step");
  await page.reload();
  await page.getByRole("button", { name: "Lighting layout", exact: true }).click();
  await page.getByRole("button", { name: /^Terminal, / }).click();
  await isRunView(page).click();
  await expect(page.getByRole("checkbox", { name: "Show every step" })).toBeChecked();
  expect(mock.errors).toEqual([]);
});

test("Condensed reads on a phone", async ({ page }) => {
  const mock = await mockApp(page);
  asStory(mock);
  await page.setViewportSize({ width: 390, height: 800 });
  await openTerminal(page, "Controller patch");
  const box = log(page);
  await expect(box.getByText("Running node…")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, "story-narrow", 390);
  expect(mock.errors).toEqual([]);
});

/**
 * The status bar never cuts a piece off at its right end, and search never covers the screen: the
 * scoreboard on a 1600 px window found "resets 2:00 A" cut and the search box over the end of the prompt.
 */
for (const width of [1280, 1600, 1920]) {
  test(`at ${width} px the status bar fits and search covers nothing (${width})`, async ({ page }) => {
    const mock = await mockApp(page, `${"\u001b[32myou@laptop\u001b[0m ".repeat(1)}${"cr-docs-desktop-md-add-a-short-troubles-268c1c".repeat(3)} % git status\r\nOn branch cr/docs\r\n`);
    await page.setViewportSize({ width, height: 1000 });
    await openTerminal(page, "Lighting layout");
    await expect(page.locator(".xterm-rows")).toContainText("git status");
    const bar = page.getByLabel("Terminal status");
    await expect(bar).toContainText("Live");
    // Every piece the bar shows ends inside it, whole.
    const cut = await bar.evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return Array.from(el.querySelectorAll<HTMLElement>(".ct-seg, .ct-seg *"))
        .filter((c) => c.getBoundingClientRect().width > 0 && (c.getBoundingClientRect().right > edge + 0.5 || c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).overflow === "hidden" && !c.classList.contains("ct-bname")))
        .map((c) => c.textContent);
    });
    expect(cut).toEqual([]);
    const before = (await page.locator(".xterm-screen").boundingBox())!;
    await page.locator(".ct-top").getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /Search/ }).click();
    const search = page.getByRole("textbox", { name: "Search the terminal" });
    await expect(search).toBeFocused();
    // Opening search never moves or resizes the terminal under a running program.
    expect(await page.locator(".xterm-screen").boundingBox()).toEqual(before);
    const s = (await search.locator("xpath=..").boundingBox())!;
    const screen = (await page.locator(".xterm-screen").boundingBox())!;
    const overlaps = s.x < screen.x + screen.width && s.x + s.width > screen.x && s.y < screen.y + screen.height && s.y + s.height > screen.y;
    expect(overlaps).toBe(false);
    await shot(page, "fit-search", width);
    expect(mock.errors).toEqual([]);
  });
}

/** A card whose agent stopped to ask, with its usage window nearly used up: one alarm and one alert. */
async function raiseAlarms(page: Page) {
  const question = {
    package_id: "WP-2",
    revision: 1,
    round: 1,
    run_id: "R-2",
    asked_at: ago(2),
    question: "Pin PostgreSQL 16 or move to 17?",
    options: [{ label: "Keep 16", consequence: "Matches CI today." }, { label: "Move to 17" }],
    recommended: 0,
  };
  await page.route("**/packages/WP-2", (r) =>
    r.fulfill({ json: { package: packages.find((p) => p.id === "WP-2"), runs: runsOf["WP-2"], question, outputs: [], decisions: [], subject_digest: { algorithm: "sha256", value: "0".repeat(64) }, originators: ["ben"] } }),
  );
  await page.route("**/usage/limits", (r) =>
    r.fulfill({ json: { providers: [{ id: "claude", source: "oauth", windows: [{ id: "five_hour", window_minutes: 300, used_percent: 91, resets_at: new Date(Date.now() + 3_600_000).toISOString(), status: "warning" }] }] } }),
  );
}

test("raises the agent's question and low usage as alerts, each with its one action", async ({ page }) => {
  const mock = await mockApp(page);
  await raiseAlarms(page);
  await openTerminal(page, "Lighting layout");
  await page.getByRole("tab", { name: "Shell" }).click();
  const board = page.getByRole("region", { name: "Alarms and alerts" });
  // One severity rule (lib/severity.ts): a question needs the person, so it is amber, not red.
  const asking = board.locator(".ct-tile[data-level=alert]").filter({ hasText: "is asking" });
  const usage = board.locator(".ct-tile[data-level=alert]").filter({ hasText: "Usage nearly used up" });
  await expect(board.locator(".ct-tile[data-level=alarm]")).toHaveCount(0);
  await expect(asking).toContainText("ALERT");
  await expect(asking).toContainText("is asking: Pin PostgreSQL 16 or move to 17?");
  await expect(usage).toContainText("ALERT");
  // The tile owns the action: the strip shows no primary while something is raised.
  await expect(page.locator(".ct-top").getByRole("button", { name: /^Run checks/ })).toHaveCount(0);
  await shot(page, "alarm");
  // A blocking question is never shelved: the run waits on it.
  await expect(asking.getByRole("button", { name: "Shelve 1 h" })).toHaveCount(0);
  // Answer opens the agent's options in place.
  await asking.getByRole("button", { name: "Answer" }).click();
  await expect(page.getByRole("group", { name: "Answer the agent" })).toBeVisible();
  await asking.getByRole("button", { name: "Answer" }).click();
  // Shelving the usage alert hides it for an hour, across a reload.
  await usage.getByRole("button", { name: "Shelve 1 h" }).click();
  await expect(usage).toHaveCount(0);
  await openTerminal(page, "Lighting layout");
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(asking).toBeVisible();
  await expect(usage).toHaveCount(0);
  expect(mock.errors).toEqual([]);
});

test("the alarm board reads on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mock = await mockApp(page);
  await raiseAlarms(page);
  await openTerminal(page, "Lighting layout");
  await page.getByRole("tab", { name: "Shell" }).click();
  const board = page.getByRole("region", { name: "Alarms and alerts" });
  await expect(board.locator(".ct-tile")).toHaveCount(2);
  // Every control in the strip and the tiles stays inside the panel.
  const outside = await page.locator(".card-terminal").evaluate((el) => {
    const edge = el.getBoundingClientRect().right;
    return Array.from(el.querySelectorAll<HTMLElement>(".ct-top button, .ct-tile button")).filter((b) => b.getBoundingClientRect().right > edge + 0.5).map((b) => b.textContent);
  });
  expect(outside).toEqual([]);
  await shot(page, "alarm", 390);
  expect(mock.errors).toEqual([]);
});

test("Terminals lists every shell, and Open shows one full window", async ({ page }) => {
  const mock = await mockApp(page);
  const started = new Date(Date.now() - 6 * 60_000).toISOString();
  await page.route("**/terminals", (r) =>
    r.request().resourceType() === "document"
      ? r.fallback()
      : r.fulfill({
          json: [
            { id: "t-WP-1", package_id: "WP-1", title: "Controller patch", folder: "/work/.worktrees/app/cr-wp-1", running: true, exit_code: null, cols: 100, rows: 30, started_at: started },
            { id: "t-WP-2", package_id: "WP-2", title: "Lighting layout", folder: "/work/.worktrees/app/cr-wp-2", running: false, exit_code: 0, cols: 100, rows: 30, started_at: started },
          ],
        }),
  );
  await page.goto("/terminals");
  const list = page.getByRole("list", { name: "Your terminals" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByText("1 running.")).toBeVisible();
  await shot(page, "terminals");
  await list.getByRole("listitem").first().getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/terminals\/work\?a=WP-1$/);
  await page.getByRole("tab", { name: "Shell" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  // The full window gives the shell most of the page.
  const box = (await page.locator(".card-terminal").boundingBox())!;
  expect(box.height).toBeGreaterThan(700);
  await shot(page, "terminal-full-window");
  expect(mock.errors).toEqual([]);
});

test("shows the last command's exit code from the shell's marks, and offers its output", async ({ page }) => {
  const A = "\u001b]133;A\u0007";
  const C = "\u001b]133;C\u0007";
  const D = (n: number) => `\u001b]133;D;${n}\u0007`;
  const mock = await mockApp(page, `${A}% pnpm test\r\n${C}1 passed\r\n${D(0)}${A}% pnpm lint\r\n${C}src/app.ts:4:1 error\r\n${D(1)}${A}% `);
  await openTerminal(page, "Lighting layout");
  await page.getByRole("tab", { name: "Shell" }).click();
  const bar = page.getByLabel("Terminal status");
  await expect(bar.locator(".ct-last")).toHaveText(/^exit 1 · /);
  await expect(bar.locator(".ct-last")).toHaveAttribute("data-level", "full");
  await page.locator(".ct-top").getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Copy last output" })).toBeVisible();
  await shot(page, "command-marks");
  expect(mock.errors).toEqual([]);
});

test("Open a shell starts one in a repository with no card, on a page of its own", async ({ page }) => {
  const mock = await mockApp(page);
  await page.route("**/terminals", (r) => (r.request().resourceType() === "document" ? r.fallback() : r.fulfill({ json: [] })));
  await page.route("**/repos/local", (r) =>
    r.fulfill({ json: [{ name: "app", path: "/work/repos/app", folder: "~/repos", folder_path: "/work/repos", available: true, kind: "git" }] }),
  );
  let opened: unknown = null;
  await page.route("**/repos/terminal", (r) => {
    opened = r.request().postDataJSON();
    return r.fulfill({ json: { id: "t-repo", package_id: "repo:/work/repos/app", folder: "/work/repos/app", running: true, exit_code: null, kind: "repo" } });
  });
  await page.goto("/terminals");
  await page.getByRole("button", { name: "Open a shell" }).click();
  await shot(page, "terminals-open-a-shell");
  await page.getByRole("group", { name: "Open a shell in a repository" }).getByRole("button", { name: /app/ }).click();
  await expect(page).toHaveURL(/\/terminals\/repo\?path=/);
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  await expect(page.getByRole("tab", { name: "Run" })).toHaveCount(0);
  expect(opened).toMatchObject({ path: "/work/repos/app" });
  await shot(page, "repo-shell");
  expect(mock.errors).toEqual([]);
});

test("a full-window terminal fits the window, above the bar at the bottom, at narrow sizes too", async ({ page }) => {
  const mock = await mockApp(page);
  await page.route("**/repos/terminal", (r) =>
    r.fulfill({ json: { id: "t-repo", package_id: "repo:/work/repos/app", folder: "/work/repos/app", running: true, exit_code: null, kind: "repo" } }),
  );
  // One page, resized in place: the person drags the window; a reload per size would also cancel
  // the page's open requests, which WebKit reports as errors.
  await page.goto(`/terminals/repo?path=${encodeURIComponent("/work/repos/app")}`);
  await expect(page.locator(".xterm-rows")).toContainText("README.md");
  for (const [width, height] of [[1440, 900], [1024, 768], [800, 600], [600, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const fit = await page.evaluate(() => {
      const term = document.querySelector(".card-terminal")!.getBoundingClientRect();
      const bar = document.querySelector<HTMLElement>(".bottom-bar");
      const barTop = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
      return { bottom: term.bottom, limit: Math.min(barTop, window.innerHeight) };
    });
    expect(fit.bottom, `${width}x${height}`).toBeLessThanOrEqual(fit.limit);
    if (width === 800) await shot(page, "repo-shell-800");
  }
  expect(mock.errors).toEqual([]);
});

test("tabs show every running terminal, and Split puts two side by side or stacked", async ({ page }) => {
  const mock = await mockApp(page);
  const started = new Date(Date.now() - 6 * 60_000).toISOString();
  await page.route("**/terminals", (r) =>
    r.request().resourceType() === "document"
      ? r.fallback()
      : r.fulfill({
          json: [
            { id: "t-WP-1", package_id: "WP-1", title: "Controller patch", folder: "/work/.worktrees/app/cr-wp-1", running: true, exit_code: null, cols: 100, rows: 30, started_at: started, kind: "card" },
            { id: "t-repo", package_id: "repo:/work/repos/app", title: "app", folder: "/work/repos/app", running: true, exit_code: null, cols: 100, rows: 30, started_at: started, kind: "repo" },
          ],
        }),
  );
  await page.route("**/repos/terminal", (r) =>
    r.fulfill({ json: { id: "t-repo", package_id: "repo:/work/repos/app", folder: "/work/repos/app", running: true, exit_code: null, kind: "repo" } }),
  );
  await page.goto("/terminals/work?a=WP-1");
  const tabs = page.getByRole("tablist", { name: "Your terminals" });
  await expect(tabs.getByRole("tab")).toHaveCount(2);
  await expect(tabs.getByRole("tab", { name: /Controller patch/ })).toHaveAttribute("aria-selected", "true");
  // A tab shows its terminal in place of the one on screen.
  await tabs.getByRole("tab", { name: /app/ }).click();
  await expect(page).toHaveURL(/a=repo%3A%2Fwork%2Frepos%2Fapp$/);
  await expect(page.locator(".card-terminal")).toHaveCount(1);
  // Split: the other running terminal beside it.
  await page.getByRole("button", { name: "Split" }).click();
  await expect(page).toHaveURL(/b=WP-1/);
  const panes = page.locator(".terminal-pane");
  await expect(panes).toHaveCount(2);
  await expect(panes.nth(0).locator(".xterm-rows")).toContainText("README.md");
  await panes.nth(1).getByRole("tab", { name: "Shell" }).click();
  await expect(panes.nth(1).locator(".xterm-rows")).toContainText("README.md");
  let [one, two] = [(await panes.nth(0).boundingBox())!, (await panes.nth(1).boundingBox())!];
  expect(two.x).toBeGreaterThan(one.x + one.width - 1);
  expect(Math.abs(two.y - one.y)).toBeLessThan(2);
  await shot(page, "terminals-split-side");
  // Stacked: one above the other, both inside the window.
  await page.getByRole("button", { name: "Stack" }).click();
  await expect(page).toHaveURL(/dir=stack/);
  await expect(page.locator(".terminal-panes")).toHaveAttribute("data-dir", "stack");
  [one, two] = [(await panes.nth(0).boundingBox())!, (await panes.nth(1).boundingBox())!];
  expect(two.y).toBeGreaterThan(one.y + one.height - 1);
  expect(two.y + two.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await shot(page, "terminals-split-stack");
  // A tab for the terminal in the other pane swaps the two rather than showing one twice.
  await panes.nth(0).locator(".xterm").click();
  await tabs.getByRole("tab", { name: /Controller patch/ }).click();
  await expect(page).toHaveURL(/a=WP-1&b=repo/);
  // One terminal keeps the pane last typed in.
  await page.getByRole("button", { name: "One terminal" }).click();
  await expect(page.locator(".terminal-pane")).toHaveCount(1);
  await expect(page).toHaveURL(/\?a=WP-1$/);
  // Left and right move between the tabs.
  await tabs.getByRole("tab", { name: /Controller patch/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: /app/ })).toBeFocused();
  expect(mock.errors).toEqual([]);
});
