import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClippedText, SHOW_CHARS, headOf, sizeWords } from "./ClippedText.js";
import { Block } from "./CardTerminalRun.js";
import { LogBody } from "./LogViewer.js";
import { preview } from "./RunLog.js";
import { SERVER_LINE_LIMIT } from "./run-transcript-model.js";

const huge = "HEAD " + "0123456789abcdef".repeat(SERVER_LINE_LIMIT / 16);

describe("text held to its first characters", () => {
  it("never ends inside a surrogate pair", () => {
    const text = "a".repeat(SHOW_CHARS - 1) + "😀" + "tail";
    expect(headOf(text)).toBe("a".repeat(SHOW_CHARS - 1));
    expect(headOf("a".repeat(SHOW_CHARS - 2) + "😀" + "tail")).toBe("a".repeat(SHOW_CHARS - 2) + "😀");
    expect(headOf("short")).toBe("short");
  });

  it("names the size of what is hidden", () => {
    expect(sizeWords(4500)).toBe("4,500 characters");
    expect(sizeWords(256 * 1024)).toBe("256 KB");
  });

  it("draws short text as it is, with no button", () => {
    render(<p data-testid="p"><ClippedText text="a short line" /></p>);
    expect(screen.getByTestId("p").textContent).toBe("a short line");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("starts a 256 KiB line at its first 4,000 characters and draws the rest on request", async () => {
    render(<p data-testid="p"><ClippedText text={huge} /></p>);
    const p = screen.getByTestId("p");
    expect(p.textContent!.length).toBeLessThan(SHOW_CHARS + 100);
    await userEvent.click(screen.getByRole("button", { name: /^Show all 256 KB/ }));
    expect(p.textContent!.length).toBeGreaterThan(SERVER_LINE_LIMIT);
    await userEvent.click(screen.getByRole("button", { name: /^Show less/ }));
    expect(p.textContent!.length).toBeLessThan(SHOW_CHARS + 100);
  });
});

describe("the names of the buttons", () => {
  it("say what they open, and start with the visible label", () => {
    render(<><Block text={huge} what="of this Read result" /><p><ClippedText text={huge} what="of line 7" /></p></>);
    expect(screen.getByRole("button", { name: "Show all 256 KB of this Read result" }).textContent).toBe("Show all 256 KB");
    expect(screen.getByRole("button", { name: "Show all 256 KB of line 7" }).textContent).toBe("Show all 256 KB");
  });
});

describe("a Block with one enormous line", () => {
  it("starts collapsed at 4,000 characters even though it has no newline", async () => {
    const { container } = render(<Block text={huge} />);
    const pre = container.querySelector("pre.ct-block")!;
    expect(pre.textContent).toBe(huge.slice(0, SHOW_CHARS));
    await userEvent.click(screen.getByRole("button", { name: /^Show all 256 KB/ }));
    expect(pre.textContent).toBe(huge);
    await userEvent.click(screen.getByRole("button", { name: /^Show less/ }));
    expect(pre.textContent).toBe(huge.slice(0, SHOW_CHARS));
  });

  it("keeps the line count for long text with newlines, and leaves short text alone", () => {
    const rows = Array.from({ length: 50 }, (_, i) => `row ${i}`).join("\n");
    const { container, unmount } = render(<Block text={rows} />);
    expect(screen.getByRole("button", { name: "Show all 50 lines" })).toBeTruthy();
    expect(container.querySelector("pre")!.textContent!.split("\n")).toHaveLength(40);
    unmount();
    render(<Block text="one short line" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("holds a block that is long by lines and by characters to 4,000 characters", () => {
    const text = Array.from({ length: 45 }, () => "y".repeat(SHOW_CHARS)).join("\n");
    const { container } = render(<Block text={text} />);
    expect(container.querySelector("pre")!.textContent!.length).toBe(SHOW_CHARS);
  });

  it("with collapseLines off, offers no line count and short multi-line text is whole", () => {
    render(<Block text={"line\n".repeat(100)} collapseLines={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the other places a long line is drawn", () => {
  it("the full-log viewer draws a 256 KiB line at 4,000 characters, with the rest on request", async () => {
    const { container } = render(<LogBody title="Run log" summary="S" lines={["before", huge, "after"]} />);
    const items = container.querySelectorAll("ol.log-viewer-lines > li");
    expect(items).toHaveLength(3);
    expect(items[1]!.textContent!.length).toBeLessThan(SHOW_CHARS + 100);
    expect(items[0]!.textContent).toBe("before");
    await userEvent.click(screen.getByRole("button", { name: /^Show all 256 KB/ }));
    expect(items[1]!.textContent!.length).toBeGreaterThan(SERVER_LINE_LIMIT);
  });

  it("the small preview shortens a long line and says how much is left", () => {
    expect(preview("short")).toBe("short");
    const p = preview(huge);
    expect(p.length).toBeLessThan(SHOW_CHARS + 120);
    expect(p).toContain("more characters; open the full log");
  });
});
