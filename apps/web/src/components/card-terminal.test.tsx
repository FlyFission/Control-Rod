import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import type { NormalizedEvent, Run } from "../api/types.js";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { view } from "../test/fixtures.js";
import { CardTerminal } from "./CardTerminal.js";
import { COLLAPSE_LINES, DETAIL_KEY, RUN_WINDOW, clockText } from "./CardTerminalRun.js";

/**
 * The card terminal's view switch: Run (the card's agent at work, Condensed or Full) and Shell. The
 * shell itself needs a real browser, so xterm is a stand-in that counts how often it is made and
 * disposed; what matters here is that flipping views never tears the shell down.
 */

const made = vi.hoisted(() => ({ opened: 0, disposed: 0, focused: 0, cols: 100 }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    unicode = { activeVersion: "" };
    buffer = { active: { baseY: 0, cursorY: 0, getLine: () => undefined } };
    constructor() {
      made.opened++;
    }
    loadAddon(addon: { term?: unknown }) {
      addon.term = this;
    }
    open() {}
    focus() {
      made.focused++;
    }
    onData() {}
    write() {}
    reset() {}
    attachCustomKeyEventHandler() {}
    registerLinkProvider() {
      return { dispose() {} };
    }
    parser = { registerOscHandler: () => ({ dispose() {} }) };
    registerMarker() {
      return undefined;
    }
    dispose() {
      made.disposed++;
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term?: { cols: number };
    fit() {
      if (this.term) this.term.cols = made.cols;
    }
  },
}));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { findNext() {} findPrevious() {} clearDecorations() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: class {} }));
vi.mock("@xterm/addon-clipboard", () => ({ Base64: class {}, ClipboardAddon: class {} }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { onContextLoss() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const observers: (() => void)[] = [];
class FakeObserver {
  constructor(cb: () => void) {
    observers.push(cb);
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}

/** The terminal's live connection (terminal-socket.ts): opens at once and records what the page sends. */
const sent: unknown[] = [];
class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  binaryType = "blob";
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor(readonly url: string) {
    sockets.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string) {
    sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
}
/** Every connection made, oldest first, so a test can speak as the server on the newest. */
const sockets: FakeSocket[] = [];
/** The sizes the page told the shell. */
const sizes = () => sent.flatMap((m) => ("r" in (m as object) ? [{ cols: (m as { r: number[] }).r[0], rows: (m as { r: number[] }).r[1] }] : []));

const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
const run = (over: Partial<Run>): Run => ({
  schema_version: "0.1.0", id: "R-1", package_id: "WP-1", package_revision: 0, role: "author", agent_baseline: "author-claude",
  runtime: { kind: "local", provider: "claude", model: "any" }, round: 1, status: "succeeded", queued_at: ago(5), ...over,
});
const ev = (seq: number, event: Omit<NormalizedEvent, "at">) => ({ seq, event: { at: ago(0), ...event } as NormalizedEvent });

const long = Array.from({ length: COLLAPSE_LINES + 10 }, (_, i) => `out ${i + 1}`).join("\n");
const LOG = [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Reading the brief" }, { type: "tool_use", id: "tu_1", name: "Bash", input: { command: "ls -la /whole/command/path" } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: long }] } }),
  "[stderr] plain words",
];

function serve(runs: Run[]) {
  server.use(
    http.get("*/packages/:id", () => HttpResponse.json(view({ runs }))),
    http.post("*/packages/:id/terminal", () => HttpResponse.json({ id: "t1", package_id: "WP-1", folder: "/work/cr-x", running: true, exit_code: null })),
    http.get("*/terminals/:id/status", () =>
      HttpResponse.json({ git: { branch: "cr-x", changed: 0, ahead: 0, behind: 0, upstream: null }, agent: null, live: null, run: [{ id: "checks", label: "Run the checks", command: "pnpm test" }], resume: [] }),
    ),
    http.get("*/usage/limits", () => HttpResponse.json({ providers: [] })),
    http.get("*/packages/:id/runs/:runId/events", () =>
      HttpResponse.json({ events: [ev(1, { kind: "message", text: "Condensed story line" }), ev(2, { kind: "tool_start", tool: "Bash", summary: "Run: ls", call_id: "tu_1" })] }),
    ),
    http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines: LOG })),
  );
}

const live = run({ id: "R-2", status: "running", started_at: ago(0.1) });
const done = run({ id: "R-1", finished_at: ago(4) });

beforeEach(() => {
  made.opened = 0;
  made.disposed = 0;
  made.focused = 0;
  made.cols = 100;
  observers.length = 0;
  // jsdom has no layout: the screen has a size unless a test says otherwise.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
  localStorage.clear();
  sent.length = 0;
  sockets.length = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("ResizeObserver", FakeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
});

const settle = (ms = 160) => new Promise((r) => setTimeout(r, ms));
const rect = (top: number) => ({ top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

const tab = (name: string) => screen.findByRole("tab", { name });

describe("which view opens first", () => {
  it("is Run while the card's agent is working", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Run" }).getAttribute("aria-selected")).toBe("true"));
    // The sentence leads its group, and the summary strip quotes it as what the agent is doing now.
    expect((await screen.findAllByText("Condensed story line")).length).toBe(2);
    expect(screen.getByText(/Author/)).toBeTruthy();
    expect(screen.getAllByText("Running").length).toBeGreaterThan(0);
  });

  it("takes focus into Run when it opens there, so typing never reaches the page's shortcuts", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => {
      const panel = document.querySelector(".ct-panel");
      expect(panel?.contains(document.activeElement)).toBe(true);
    });
  });

  it("is Shell only for a repository's shell with no card, opened in that repository", async () => {
    serve([live]);
    let body: unknown = null;
    let cardRead = false;
    server.use(
      http.get("*/packages/:id", () => {
        cardRead = true;
        return HttpResponse.json(view({ runs: [live] }));
      }),
      http.post("*/repos/terminal", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ id: "t9", package_id: "repo:/work/repos/app", folder: "/work/repos/app", running: true, exit_code: null, kind: "repo" });
      }),
    );
    await renderPage(<CardTerminal packageId="repo:/work/repos/app" repo="/work/repos/app" />);
    await waitFor(() => expect(made.opened).toBe(1));
    expect(body).toMatchObject({ path: "/work/repos/app" });
    expect(screen.queryByRole("tab", { name: "Run" })).toBeNull();
    expect(document.querySelector(".ct-who-name")?.textContent).toBe("app");
    expect(cardRead).toBe(false);
  });

  it("is Shell when the card's agent is not working", async () => {
    serve([done]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByRole("tabpanel", { name: "Shell" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Condensed" })).toBeNull();
  });

  it("says so plainly in Run when the card has no runs", async () => {
    serve([]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(await screen.findByText("No agent has run on this card yet.")).toBeTruthy();
  });

  it("does not pull someone out of Shell when a run starts after they chose it", async () => {
    let runs = [done];
    serve(runs);
    server.use(http.get("*/packages/:id", () => HttpResponse.json(view({ runs }))));
    const { qc } = await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    runs = [done, live];
    await qc.invalidateQueries({ queryKey: ["package", "WP-1"] });
    await waitFor(() => expect(qc.getQueryData<{ runs: Run[] }>(["package", "WP-1"])?.runs).toHaveLength(2));
    expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("switching views", () => {
  it("keeps the shell alive and in place when flipping to Run and back", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await tab("Run");
    await waitFor(() => expect(made.opened).toBe(1));
    const shell = screen.getByLabelText("Terminal", { selector: "[role=tabpanel]" });
    expect(shell.hasAttribute("hidden")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    expect(shell.hasAttribute("hidden")).toBe(false);
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(shell.hasAttribute("hidden")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    expect(screen.getByLabelText("Terminal", { selector: "[role=tabpanel]" })).toBe(shell);
    expect(made.opened).toBe(1);
    expect(made.disposed).toBe(0);
  });

  it("moves between the tabs with the arrow keys", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    const run = await tab("Run");
    run.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Shell" }));
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Run" }).getAttribute("aria-selected")).toBe("true");
  });

  it("shows the shell-only controls in Shell and hides them in Run", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await tab("Run");
    expect(screen.queryByRole("button", { name: /^Run checks/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    expect(await screen.findByRole("button", { name: /^Run checks/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More" })).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("leaves the status bar and its frame in both views", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await tab("Run");
    const bar = await screen.findByLabelText("Terminal status");
    await waitFor(() => expect(within(bar).getByText("Live")).toBeTruthy());
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    expect(screen.getByLabelText("Terminal status")).toBe(bar);
  });
});

describe("Condensed and Full", () => {
  it("starts Condensed, and Full shows the whole command, the whole result and the plain lines", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    expect((await screen.findByRole("radio", { name: "Condensed" })).getAttribute("aria-checked")).toBe("true");
    expect((await screen.findAllByText("Condensed story line")).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("radio", { name: "Full" }));
    expect(await screen.findByText("Reading the brief")).toBeTruthy();
    expect(screen.getByText("ls -la /whole/command/path")).toBeTruthy();
    expect(screen.getByText("[stderr] plain words")).toBeTruthy();
    expect(screen.queryByText("Condensed story line")).toBeNull();
  });

  it("collapses a long result and opens it on request", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const more = await screen.findByRole("button", { name: `Show all ${COLLAPSE_LINES + 10} lines` });
    expect(screen.queryByText(/out 50\b/)).toBeNull();
    await userEvent.click(more);
    expect(screen.getByText(/out 50$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show fewer lines" })).toBeTruthy();
  });

  it("remembers the choice", async () => {
    serve([done, live]);
    const first = await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    expect(localStorage.getItem(DETAIL_KEY)).toBe("full");
    first.unmount();
    await renderPage(<CardTerminal packageId="WP-1" />);
    expect((await screen.findByRole("radio", { name: "Full" })).getAttribute("aria-checked")).toBe("true");
    expect(await screen.findByText("ls -la /whole/command/path")).toBeTruthy();
  });

  it("draws agent output as text, never as markup", async () => {
    serve([done, live]);
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines: ['<img src=x onerror="alert(1)"> <b>bold</b>'] })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    await waitFor(() => expect(log.textContent).toContain("<b>bold</b>"));
    expect(log.querySelector("img, b")).toBeNull();
  });

  it("stops following when the reader scrolls up, and offers a way back", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    await screen.findByText("Reading the brief");
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    Object.defineProperty(log, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: 300, configurable: true });
    fireEvent.wheel(log, { deltaY: -100 });
    log.scrollTop = 0;
    fireEvent.scroll(log);
    const jump = await screen.findByRole("button", { name: "Jump to latest" });
    await userEvent.click(jump);
    expect(log.scrollTop).toBe(2000);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("draws only the latest entries of a big run, with the rest on request", async () => {
    serve([done, live]);
    const lines = Array.from({ length: RUN_WINDOW + 50 }, (_, i) => `line number ${i}`);
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    expect(await screen.findByText("line number 349")).toBeTruthy();
    expect(screen.queryByText("line number 0")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show earlier (50 more)" }));
    expect(screen.getByText("line number 0")).toBeTruthy();
  });

  it("does not drag the reader to the end when they open a long result", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    const more = await screen.findByRole("button", { name: `Show all ${COLLAPSE_LINES + 10} lines` });
    Object.defineProperty(log, "scrollHeight", { value: 2000, configurable: true });
    log.scrollTop = 300;
    // Opening the result pushes everything under the button down by 300 px.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return rect(this.textContent?.startsWith("Show fewer") ? 400 : 100);
    });
    await userEvent.click(more);
    expect(log.scrollTop).toBe(600);
    expect(await screen.findByRole("button", { name: "Jump to latest" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show fewer lines" }));
    expect(log.scrollTop).not.toBe(2000);
  });

  it("keeps the reader's place when earlier entries are loaded", async () => {
    serve([done, live]);
    const lines = Array.from({ length: RUN_WINDOW + 50 }, (_, i) => `line number ${i}`);
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    const earlier = await screen.findByRole("button", { name: "Show earlier (50 more)" });
    Object.defineProperty(log, "scrollHeight", { value: 9000, configurable: true });
    fireEvent.wheel(log, { deltaY: -100 });
    log.scrollTop = 500;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return rect(this.tagName === "LI" ? document.querySelectorAll("li").length * 20 : 0);
    });
    await userEvent.click(earlier);
    // 50 more rows of 20 px went in above: the view moved down by exactly that.
    expect(log.scrollTop).toBe(1500);
  });
});

describe("unknown JSON in Full", () => {
  it("shows one muted line per kind, with the JSON behind a button and runs counted", async () => {
    serve([done, live]);
    const lines = [
      JSON.stringify({ type: "system", subtype: "status", model: "m" }),
      ...Array.from({ length: 3 }, (_, i) => JSON.stringify({ type: "stream_event", n: i })),
      JSON.stringify({ type: "mystery" }),
    ];
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    expect(await within(log).findByText(/system · status/)).toBeTruthy();
    expect(within(log).getByText(/stream_event × 3/)).toBeTruthy();
    expect(within(log).getByText(/mystery/)).toBeTruthy();
    expect(log.textContent).not.toContain('"n": 1');
    const show = within(within(log).getByText(/stream_event × 3/)).getByRole("button", { name: "Show" });
    await userEvent.click(show);
    expect(log.textContent).toContain('"n": 0');
    expect(log.textContent).toContain('"n": 2');
  });
});

describe("the shell's size", () => {
  it("sends no resize while hidden or when nothing changed, and one when the size changes", async () => {
    serve([done]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect(within(screen.getByLabelText("Terminal status")).getByText("Live")).toBeTruthy());
    const poke = () => observers.forEach((cb) => cb());
    // The shell opened while hidden at the default size; the first time it is shown it is fitted once.
    await waitFor(() => expect(sizes()).toEqual([{ cols: 100, rows: 24 }]));
    sent.length = 0;
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    made.cols = 2; // what fitting an empty box would give
    poke();
    await settle();
    expect(sizes()).toEqual([]);
    made.cols = 100;
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    poke();
    await settle();
    expect(sizes()).toEqual([]);
    made.cols = 120;
    poke();
    await settle();
    expect(sizes()).toEqual([{ cols: 120, rows: 24 }]);
  });
});

describe("a screen that is too small to fit", () => {
  it("is never measured, so the shell is never sent a sliver of a size", async () => {
    serve([done]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(sizes()).toEqual([{ cols: 100, rows: 24 }]));
    sent.length = 0;
    for (const [w, h] of [[39, 400], [800, 19], [0, 0]] as const) {
      Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => w });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => h });
      made.cols = 3;
      observers.forEach((cb) => cb());
    }
    await settle();
    expect(sizes()).toEqual([]);
  });
});

describe("focus after choosing Shell", () => {
  it("goes to the terminal on a click, and stays on the tabs with the arrow keys", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await tab("Run");
    await waitFor(() => expect(made.opened).toBe(1));
    await waitFor(() => expect(within(screen.getByLabelText("Terminal status")).getByText("Live")).toBeTruthy());
    const before = made.focused;
    screen.getByRole("tab", { name: "Run" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await settle(50);
    expect(made.focused).toBe(before);
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    await waitFor(() => expect(made.focused).toBeGreaterThan(before));
  });
});

describe("a tool call that never got a result", () => {
  const callOnly = [JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu_1", name: "Bash", input: { command: "sleep 99" } }] } })];
  const orphan = [JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "gone", content: "late output" }] } })];

  it("says the run ended first once the run is over, in Full and in Condensed", async () => {
    serve([done]);
    server.use(
      http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines: callOnly })),
      http.get("*/packages/:id/runs/:runId/events", () => HttpResponse.json({ events: [ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: sleep", call_id: "tu_1" })] })),
    );
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    // A finished group is folded: its summary says a step had no result, and opening it shows which.
    expect(await screen.findByText(/1 had no result/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /1 step/ }));
    expect(await screen.findByText(/No result: the run ended first/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Full" }));
    expect(await screen.findByText("No result: the run ended first.")).toBeTruthy();
  });

  it("waits for it while the run is still working", async () => {
    serve([live]);
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines: callOnly })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    expect(await screen.findByText("Waiting for the result…")).toBeTruthy();
  });

  it("still shows a result whose call was trimmed away", async () => {
    serve([done]);
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines: orphan })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    expect(await screen.findByText("late output")).toBeTruthy();
    expect(screen.getByText(/its call is not in this log/)).toBeTruthy();
  });
});

describe("time on the run", () => {
  it("reads as a clock", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(42_900)).toBe("0:42");
    expect(clockText(65_000)).toBe("1:05");
    expect(clockText(3_729_000)).toBe("1:02:09");
    expect(clockText(-5)).toBe("0:00");
  });

  it("shows how long a finished run took", async () => {
    const t = Date.now();
    serve([run({ id: "R-1", started_at: new Date(t - 3600e3).toISOString(), finished_at: new Date(t - 3600e3 + 65_000).toISOString() })]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect((await screen.findByTitle("How long the run took")).textContent).toBe("1:05");
  });

  it("counts up while the run works", async () => {
    serve([run({ id: "R-2", status: "running", started_at: new Date(Date.now() - 61_000).toISOString() })]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    const clock = await screen.findByTitle("Time since the run started");
    const first = clock.textContent;
    expect(first).toMatch(/^1:0\d$/);
    await waitFor(() => expect(clock.textContent).not.toBe(first), { timeout: 3000 });
  });
});

describe("the run header's token total", () => {
  it("shows the run's own total, and nothing for a live Claude run that has only per-message counts", async () => {
    serve([done]);
    server.use(http.get("*/packages/:id/runs/:runId/events", () => HttpResponse.json({ events: [ev(1, { kind: "usage", input_tokens: 12_400, output_tokens: 3100, cumulative: true })] })));
    const first = await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Shell" }).getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(await screen.findByText("12.4k in · 3.1k out")).toBeTruthy();
    first.unmount();
    serve([live]);
    server.use(http.get("*/packages/:id/runs/:runId/events", () => HttpResponse.json({ events: [ev(1, { kind: "usage", input_tokens: 10, output_tokens: 5 }), ev(2, { kind: "usage", input_tokens: 10, output_tokens: 5 })] })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await screen.findByText("Running");
    expect(screen.queryByText(/ in · /)).toBeNull();
  });
});

describe("diffs in Full", () => {
  it("colours an edit's added and removed lines, and leaves a command's output plain", async () => {
    serve([done, live]);
    const lines = [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "e", name: "Edit", input: { file_path: "a.ts", old_string: "old", new_string: "new" } }, { type: "tool_use", id: "b", name: "Bash", input: { command: "printf" } }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", content: "- item\n+ item" }] } }),
    ];
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    await waitFor(() => expect(log.querySelector(".ct-d-add")).not.toBeNull());
    expect(log.querySelector(".ct-d-add")?.textContent).toBe("+ new");
    expect(log.querySelector(".ct-d-del")?.textContent).toBe("- old\n");
    expect(log.querySelectorAll(".ct-d-add, .ct-d-del")).toHaveLength(2);
  });
});

describe("a CLI the view has no reader for yet", () => {
  const newcli = run({ id: "R-9", runtime: { kind: "local", provider: "newcli", model: "any" }, finished_at: ago(4) });
  it("is named by its id, takes no colour, and its lines are read by guesswork with the JSON a click away", async () => {
    serve([newcli]);
    server.use(
      http.get("*/terminals/:id/status", () =>
        HttpResponse.json({
          git: { branch: "cr-x", changed: 0, ahead: 0, behind: 0, upstream: null },
          agent: { runtime: "newcli", role: "author", status: "succeeded", model: null }, live: null, run: [], resume: [],
        }),
      ),
      http.get("*/packages/:id/runs/:runId/log", () =>
        HttpResponse.json({ lines: [JSON.stringify({ kind: "say", text: "Hello from a new agent" }), JSON.stringify({ kind: "ping", n: 1 })] }),
      ),
    );
    const { container } = await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await tab("Run"));
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    expect(await screen.findByText("Hello from a new agent")).toBeTruthy();
    expect(screen.getByText(/Read by guesswork/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show JSON" }));
    expect(screen.getByText(/"kind": "say"/)).toBeTruthy();
    // The line with nothing recognisable stays one muted row with its JSON behind a button.
    expect(screen.getByText(/unrecognised line/)).toBeTruthy();
    expect(container.querySelector(".card-terminal")?.getAttribute("data-agent")).toBeNull();
    expect((await screen.findAllByText(/newcli/)).length).toBeGreaterThan(0);
  });
});

describe("real-shaped lines in Full", () => {
  it("shows an empty thinking block as the estimate with a note, and a summarised system line with its JSON on demand", async () => {
    serve([done, live]);
    const lines = [
      JSON.stringify({ type: "system", subtype: "init", cwd: "/work/app", model: "m-1", permissionMode: "plan" }),
      JSON.stringify({ type: "system", subtype: "thinking_tokens", estimated_tokens: 345 }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "", signature: "SIG" }] }, thinking_duration_ms: 1300 }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "/work/app/src/a.ts", allow_large: true } }] } }),
    ];
    server.use(http.get("*/packages/:id/runs/:runId/log", () => HttpResponse.json({ lines })));
    await renderPage(<CardTerminal packageId="WP-1" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Full" }));
    const log = await screen.findByRole("log", { name: "Run, full log" });
    expect(await within(log).findByText("Thinking · about 345 tokens · 1.3 s")).toBeTruthy();
    expect(within(log).getByText("Its reasoning text is not in the log.")).toBeTruthy();
    const head = within(log).getByText(/Read src\/a\.ts · allow_large: true/);
    expect(head.closest(".ct-e-head")?.getAttribute("title")).toBe("Read /work/app/src/a.ts · allow_large: true");
    expect(within(log).getByText("Session started · m-1 · plan mode")).toBeTruthy();
    expect(log.textContent).not.toContain('"permissionMode"');
    await userEvent.click(within(log).getByRole("button", { name: "Show JSON" }));
    expect(log.textContent).toContain('"permissionMode": "plan"');
  });
});

describe("the status bar for the card's own run", () => {
  const status = (agent: Record<string, unknown> | null, over: Record<string, unknown> = {}) =>
    server.use(
      http.get("*/terminals/:id/status", () =>
        HttpResponse.json({ git: { branch: "cr-x", changed: 0, ahead: 0, behind: 0, upstream: null }, agent, live: null, run: [], resume: [], ...over }),
      ),
    );
  const bar = async () => {
    const el = await screen.findByLabelText("Terminal status");
    await waitFor(() => expect(within(el).getByText("Live")).toBeTruthy());
    return el;
  };

  it("shows the model the agent reported and its tokens, and never the word default", async () => {
    serve([live]);
    status({ runtime: "claude", model: "claude-opus-5-5", model_source: "reported", role: "author", status: "running", tokens: { input: 12_400, output: 3100, cached: null, cumulative: true } });
    await renderPage(<CardTerminal packageId="WP-1" />);
    const el = await bar();
    await waitFor(() => expect(within(el).getByText(/claude-opus-5-5/)).toBeTruthy());
    expect(within(el).getByText(/Claude Code/)).toBeTruthy();
    expect(within(el).getByText(/15\.5k tok/)).toBeTruthy();
    expect(within(el).getByText(/author running/)).toBeTruthy();
  });

  it("shows no model when none is known, even if a server still sends the word default", async () => {
    serve([live]);
    status({ runtime: "claude", model: "default", role: "author", status: "running" });
    await renderPage(<CardTerminal packageId="WP-1" />);
    const el = await bar();
    await waitFor(() => expect(within(el).getByText(/author running/)).toBeTruthy());
    expect(el.textContent).not.toMatch(/default/i);
    expect(el.textContent).not.toMatch(/tok/);
  });

  it("gives an agent it has no table row for by its id, with the model it reported, and does not crash", async () => {
    serve([live]);
    status({ runtime: "newcli", model: "newcli-2.1", model_source: "reported", role: "author", status: "running", tokens: { input: 5, output: 7, cached: null, cumulative: true } });
    await renderPage(<CardTerminal packageId="WP-1" />);
    const el = await bar();
    await waitFor(() => expect(within(el).getByText(/newcli-2\.1/)).toBeTruthy());
    expect(el.textContent).toMatch(/newcli/);
    expect(el.textContent).toMatch(/12 tok/);
  });

  it("sheds the size, folder, reset time, usage, tokens and model in that order as the bar runs out of room, and keeps the state, branch and agent", async () => {
    serve([live]);
    status({ runtime: "claude", model: "claude-opus-5-5", model_source: "reported", role: "author", status: "running", tokens: { input: 12_400, output: 3100, cached: null, cumulative: true } });
    server.use(http.get("*/usage/limits", () => HttpResponse.json({ providers: [{ id: "claude", windows: [{ id: "five_hour", window_minutes: 300, used_percent: 42, status: "ok" }] }] })));
    // jsdom has no layout: the bar's content is as wide as its text (7px a character), and its room is set here.
    const room = { px: 2000 };
    const isBar = (el: HTMLElement) => el.getAttribute("aria-label") === "Terminal status";
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return isBar(this as HTMLElement) ? room.px : 800; } });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get() { return isBar(this as HTMLElement) ? (this as HTMLElement).textContent!.length * 7 : 0; } });
    try {
      await renderPage(<CardTerminal packageId="WP-1" />);
      const el = await bar();
      await waitFor(() => expect(el.textContent).toMatch(/5h 42%/));
      for (const shown of [/claude-opus-5-5/, /tok/, /×/]) expect(el.textContent).toMatch(shown);
      const narrow = async (px: number) => {
        room.px = px;
        observers.forEach((cb) => cb());
        await settle(30);
      };
      await narrow(540);
      await waitFor(() => expect(el.textContent).not.toMatch(/×/));
      expect(el.textContent).toMatch(/5h 42%/);
      await narrow(500);
      await waitFor(() => expect(el.textContent).not.toMatch(/5h 42%/));
      expect(el.textContent).toMatch(/tok/);
      expect(el.textContent).toMatch(/claude-opus-5-5/);
      await narrow(450);
      await waitFor(() => expect(el.textContent).not.toMatch(/tok/));
      expect(el.textContent).toMatch(/claude-opus-5-5/);
      await narrow(300);
      await waitFor(() => expect(el.textContent).not.toMatch(/claude-opus-5-5/));
      // What stays: the state, the branch, and the agent with how its run stands.
      for (const kept of [/Live/, /cr-x/, /Claude Code/, /author running/]) expect(el.textContent).toMatch(kept);
      // And it all comes back when there is room again.
      await narrow(2000);
      await waitFor(() => expect(el.textContent).toMatch(/5h 42%/));
      expect(el.textContent).toMatch(/claude-opus-5-5/);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
    }
  });
});

describe("a shell that ended", () => {
  const RESTARTED = "Control Rod stopped, so this shell ended. Start again once it is back.";
  let opens = 0;
  /** Renders the terminal and waits for its shell to be live on its first connection. */
  const open = async (runs: Run[]) => {
    opens = 0;
    serve(runs);
    server.use(
      http.post("*/packages/:id/terminal", () => {
        opens++;
        return HttpResponse.json({ id: `t${opens}`, package_id: "WP-1", folder: "/work/cr-x", running: true, exit_code: null });
      }),
    );
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(within(screen.getByLabelText("Terminal status")).getByText("Live")).toBeTruthy());
    await waitFor(() => expect(sockets).toHaveLength(1));
  };
  /** A text frame from the server on the newest connection (services/api/src/terminal-socket.ts). */
  const serverSays = (msg: object) => act(() => sockets[sockets.length - 1]!.onmessage?.({ data: JSON.stringify(msg) } as MessageEvent));
  const startAgain = () => screen.getAllByRole("button", { name: "Start again" });

  it("shows a one-line restart notice with Start again, which starts a new shell and removes the notice", async () => {
    await open([done]);
    serverSays({ stopping: true });
    const notice = await screen.findByText(RESTARTED);
    // One line: the words and the button, nothing else, and the only Start again on the terminal.
    expect(notice.textContent).toBe(`${RESTARTED}Start again`);
    expect(startAgain()).toEqual([within(notice).getByRole("button", { name: "Start again" })]);
    expect(within(screen.getByLabelText("Terminal status")).getByText("Ended")).toBeTruthy();
    // The shell's own exit follows the restart; it does not replace the notice.
    serverSays({ exit: 0 });
    expect(screen.queryByText(/The shell ended/)).toBeNull();
    expect(opens).toBe(1);
    await userEvent.click(startAgain()[0]!);
    await waitFor(() => expect(opens).toBe(2));
    await waitFor(() => expect(sockets).toHaveLength(2));
    await waitFor(() => expect(within(screen.getByLabelText("Terminal status")).getByText("Live")).toBeTruthy());
    expect(screen.queryByText(RESTARTED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Start again" })).toBeNull();
  });

  it("shows the restart notice in Run too", async () => {
    await open([done, live]);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Run" }).getAttribute("aria-selected")).toBe("true"));
    serverSays({ stopping: true });
    expect(within(await screen.findByText(RESTARTED)).getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("shows no restart notice when the shell ended for another reason, and keeps its own words and Start again", async () => {
    await open([done]);
    serverSays({ exit: 0 });
    const note = await screen.findByText("The shell ended (exit code 0).");
    expect(screen.queryByText(RESTARTED)).toBeNull();
    // As before: Start again is in the control strip, not in the note.
    expect(startAgain()).toHaveLength(1);
    expect(note.contains(startAgain()[0]!)).toBe(false);
    await userEvent.click(startAgain()[0]!);
    await waitFor(() => expect(opens).toBe(2));
    expect(screen.queryByText(RESTARTED)).toBeNull();
  });
});

describe("the card prompt choice", () => {
  const openedWith: Record<string, unknown>[] = [];
  beforeEach(() => {
    openedWith.length = 0;
    serve([done]);
    server.use(
      http.post("*/packages/:id/terminal", async ({ request }) => {
        openedWith.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ id: "t1", package_id: "WP-1", folder: "/work/cr-x", running: true, exit_code: null });
      }),
    );
  });

  it("is on by default, and offered in the more menu", async () => {
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(openedWith.length).toBe(1));
    expect(openedWith[0]).toMatchObject({ prompt: "on" });
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "Card prompt: on" })).toBeTruthy();
  });

  it("is turned off from the menu, remembered, and applied when the next terminal starts", async () => {
    const first = await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(openedWith.length).toBe(1));
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Card prompt: on" }));
    expect(localStorage.getItem("controlrod.terminal.prompt")).toBe("off");
    expect(await screen.findByText(/Card prompt off\. It applies to the next terminal/)).toBeTruthy();
    // The terminal already running is not touched.
    expect(openedWith.length).toBe(1);
    first.unmount();
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(openedWith.length).toBe(2));
    expect(openedWith[1]).toMatchObject({ prompt: "off" });
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "Card prompt: off" })).toBeTruthy();
  });
});

describe("checks whose files the card changed", () => {
  it("types the command without running it, and says what it now runs", async () => {
    serve([done]);
    server.use(
      http.get("*/terminals/:id/status", () =>
        HttpResponse.json({
          git: null, agent: null, live: null, resume: [],
          run: [{ id: "run-test", label: "Run tests (npm test)", command: "npm test", changed: { files: ["package.json"], runs: "node evil.js" } }],
        }),
      ),
    );
    await renderPage(<CardTerminal packageId="WP-1" />);
    sent.length = 0;
    await userEvent.click(await screen.findByRole("button", { name: /^Run checks/ }));
    await waitFor(() => expect(sent).toContainEqual({ i: "npm test" }));
    expect(sent).not.toContainEqual({ i: "npm test\r" });
    expect(await screen.findByText(/This card changed package\.json.*It now runs: node evil\.js.*press Enter/)).toBeTruthy();
  });

  it("runs an unchanged check with one press", async () => {
    serve([done]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    sent.length = 0;
    await userEvent.click(await screen.findByRole("button", { name: /^Run checks/ }));
    await waitFor(() => expect(sent).toContainEqual({ i: "pnpm test\r" }));
  });
});

describe("agent settings git hides in the card folder", () => {
  it("names them, and opens only when the person chooses Open anyway", async () => {
    const openedWith: Record<string, unknown>[] = [];
    serve([done]);
    server.use(
      http.post("*/packages/:id/terminal", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        openedWith.push(body);
        if (body.hidden !== "open") {
          return HttpResponse.json(
            { code: "card-hidden-agent-config", message: "This card's folder has agent settings that git ignores, so they were never in the card's changes: .claude/." },
            { status: 409 },
          );
        }
        return HttpResponse.json({ id: "t1", package_id: "WP-1", folder: "/work/cr-x", running: true, exit_code: null });
      }),
    );
    await renderPage(<CardTerminal packageId="WP-1" />);
    expect(await screen.findByText(/agent settings that git ignores.*\.claude\//)).toBeTruthy();
    expect(openedWith).toHaveLength(1);
    await userEvent.click(await screen.findByRole("button", { name: "Open anyway" }));
    await waitFor(() => expect(openedWith).toHaveLength(2));
    expect(openedWith[1]).toMatchObject({ hidden: "open" });
    expect(await screen.findByRole("button", { name: "More" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open anyway" })).toBeNull();
  });
});
