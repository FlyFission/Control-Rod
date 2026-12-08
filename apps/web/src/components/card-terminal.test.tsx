import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import type { NormalizedEvent, Run } from "../api/types.js";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { view } from "../test/fixtures.js";
import { CardTerminal } from "./CardTerminal.js";
import { COLLAPSE_LINES, DETAIL_KEY, RUN_WINDOW } from "./CardTerminalRun.js";

/**
 * The card terminal's view switch: Run (the card's agent at work, Condensed or Full) and Shell. The
 * shell itself needs a real browser, so xterm is a stand-in that counts how often it is made and
 * disposed; what matters here is that flipping views never tears the shell down.
 */

const made = vi.hoisted(() => ({ opened: 0, disposed: 0 }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    unicode = { activeVersion: "" };
    buffer = { active: { baseY: 0, cursorY: 0, getLine: () => undefined } };
    constructor() {
      made.opened++;
    }
    loadAddon() {}
    open() {}
    focus() {}
    onData() {}
    write() {}
    reset() {}
    attachCustomKeyEventHandler() {}
    dispose() {
      made.disposed++;
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { findNext() {} findPrevious() {} clearDecorations() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: class {} }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

class FakeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

class FakeSource {
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {}
}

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
  localStorage.clear();
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("ResizeObserver", FakeObserver);
});
afterEach(() => vi.unstubAllGlobals());

const tab = (name: string) => screen.findByRole("tab", { name });

describe("which view opens first", () => {
  it("is Run while the card's agent is working", async () => {
    serve([done, live]);
    await renderPage(<CardTerminal packageId="WP-1" />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Run" }).getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByText("Condensed story line")).toBeTruthy();
    expect(screen.getByText(/Author/)).toBeTruthy();
    expect(screen.getByText("running")).toBeTruthy();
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
    expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Shell" }));
    expect(await screen.findByRole("button", { name: /^Run/ })).toBeTruthy();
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
    expect(await screen.findByText("Condensed story line")).toBeTruthy();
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
});
