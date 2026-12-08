import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LOG_TAIL_WINDOW, LogBody } from "./LogViewer.js";
import { BOTTOM_PIN_THRESHOLD_PX, isNearBottom } from "./AgentPanel.js";
import { STORY_TEXT_CAP, StoryLine } from "../features/case/StoryLine.js";
import type { StoryStep } from "../features/case/story.js";

describe("LogBody tail-windowing", () => {
  it("renders at most LOG_TAIL_WINDOW (500) li nodes initially for a 10,000-line log and preserves 1-based line numbers", () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => `log line ${i + 1}`);
    const { container } = render(<LogBody title="Run log" summary="Summary" lines={lines} />);
    const items = container.querySelectorAll("ol.log-viewer-lines > li");
    expect(items).toHaveLength(LOG_TAIL_WINDOW);
    expect(items[0]?.getAttribute("value")).toBe(String(10_000 - LOG_TAIL_WINDOW + 1));
    expect(items[items.length - 1]?.getAttribute("value")).toBe("10000");
    expect(screen.getByRole("button", { name: /Show earlier lines \(9500 remaining\)/ })).toBeTruthy();
  });

  it("copies all 10,000 lines when Copy log is clicked while tail-windowed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const lines = Array.from({ length: 10_000 }, (_, i) => `line-${i + 1}`);
    render(<LogBody title="Run log" summary="Summary" lines={lines} />);
    await userEvent.click(screen.getByRole("button", { name: "Copy log" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied.split("\n")).toHaveLength(10_000);
    expect(copied.startsWith("line-1\n")).toBe(true);
    expect(copied.endsWith("\nline-10000")).toBe(true);
  });

  it("expands by LOG_TAIL_WINDOW on Show earlier lines and shows all on Show all", async () => {
    const lines = Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`);
    const { container } = render(<LogBody title="Run log" summary="Summary" lines={lines} />);
    expect(container.querySelectorAll("ol.log-viewer-lines > li")).toHaveLength(500);

    await userEvent.click(screen.getByRole("button", { name: /Show earlier lines \(700 remaining\)/ }));
    expect(container.querySelectorAll("ol.log-viewer-lines > li")).toHaveLength(1000);

    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.querySelectorAll("ol.log-viewer-lines > li")).toHaveLength(1200);
    expect(screen.queryByRole("button", { name: /Show earlier lines/ })).toBeNull();
  });

  it("filters Only problem lines across the full array including lines outside the initial tail window", async () => {
    const lines = Array.from({ length: 1000 }, (_, i) => (i === 0 ? "FATAL early failure" : `ok line ${i + 1}`));
    const { container } = render(<LogBody title="Run log" summary="Summary" lines={lines} />);
    // Line 1 is outside the initial 500-line tail window.
    expect(screen.queryByText("FATAL early failure")).toBeNull();

    await userEvent.click(screen.getByRole("checkbox", { name: /Only problem lines \(1\)/ }));
    const items = container.querySelectorAll("ol.log-viewer-lines > li");
    expect(items).toHaveLength(1);
    expect(items[0]?.getAttribute("value")).toBe("1");
    expect(screen.getByText("FATAL early failure")).toBeTruthy();
  });
});

describe("StoryLine bounded text and lazy expand", () => {
  it("clips long text to STORY_TEXT_CAP and lazily expands on click", async () => {
    const longText = "A".repeat(STORY_TEXT_CAP + 40);
    const step: StoryStep = { seq: 1, kind: "tool", text: longText, ok: true, detail: "Hidden tool detail" };
    render(
      <ol>
        <StoryLine step={step} />
      </ol>,
    );
    expect(screen.queryByText(longText)).toBeNull();
    expect(screen.queryByText("Hidden tool detail")).toBeNull();

    const toggle = screen.getByRole("button", { name: "Show more" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);

    expect(screen.getByText(longText)).toBeTruthy();
    expect(screen.getByText("Hidden tool detail")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("renders gracefully with unknown or missing event fields", () => {
    const weird = { seq: 7, kind: "unknown_future_kind", text: undefined } as unknown as StoryStep;
    const { container } = render(
      <ol>
        <StoryLine step={weird} />
      </ol>,
    );
    expect(container.querySelector('li[data-story-seq="7"]')).toBeTruthy();
  });
});

describe("LogBody file:line reference links", () => {
  it("renders a file:line reference as a keyboard-reachable button with accessible name", () => {
    render(<LogBody title="Test log" summary="ok" lines={["error in src/app.ts:42 here"]} onOpenFile={() => {}} />);
    const btn = screen.getByRole("button", { name: /Open src\/app\.ts at line 42/ });
    expect(btn).toBeTruthy();
    expect(btn.textContent).toBe("src/app.ts:42");
  });

  it("calls onOpenFile with path and line when clicked", async () => {
    const onOpenFile = vi.fn();
    render(<LogBody title="Log" summary="ok" lines={["src/main.rs:7:3 syntax error"]} onOpenFile={onOpenFile} />);
    await userEvent.click(screen.getByRole("button", { name: /Open src\/main\.rs at line 7/ }));
    expect(onOpenFile).toHaveBeenCalledWith("src/main.rs", 7);
  });

  it("activates with Enter (keyboard navigation)", async () => {
    const onOpenFile = vi.fn();
    render(<LogBody title="Log" summary="ok" lines={["see src/app.ts:10"]} onOpenFile={onOpenFile} />);
    const btn = screen.getByRole("button", { name: /Open src\/app\.ts at line 10/ });
    btn.focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalledWith("src/app.ts", 10);
  });

  it("does not render a button when onOpenFile is not provided", () => {
    render(<LogBody title="Log" summary="ok" lines={["src/app.ts:42 error"]} />);
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("renders surrounding text unchanged", () => {
    render(<LogBody title="Log" summary="ok" lines={["before src/app.ts:1 after"]} onOpenFile={() => {}} />);
    const item = screen.getByRole("listitem");
    expect(item.textContent).toBe("before src/app.ts:1 after");
  });

  it("does not linkify a URL like http://host:8080", () => {
    render(<LogBody title="Log" summary="ok" lines={["connect to http://host:8080 now"]} onOpenFile={() => {}} />);
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("does not linkify a timestamp like 12:30:45", () => {
    render(<LogBody title="Log" summary="ok" lines={["started at 12:30:45"]} onOpenFile={() => {}} />);
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("does not linkify a bare word with a colon", () => {
    render(<LogBody title="Log" summary="ok" lines={["key: value"]} onOpenFile={() => {}} />);
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });
});

describe("isNearBottom threshold", () => {
  it("returns true within 96px of bottom and false when scrolled 300px above bottom", () => {
    const el = document.createElement("div");
    Object.defineProperties(el, {
      scrollHeight: { value: 2000, configurable: true },
      clientHeight: { value: 500, configurable: true },
      scrollTop: { value: 1500 - BOTTOM_PIN_THRESHOLD_PX, writable: true, configurable: true },
    });
    expect(isNearBottom(el)).toBe(true);

    el.scrollTop = 1500 - 300;
    fireEvent.scroll(el);
    expect(isNearBottom(el)).toBe(false);
  });
});
