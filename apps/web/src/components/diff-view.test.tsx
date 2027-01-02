import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiffCommentContext } from "../lib/diffComments.js";
import { parseUnifiedDiff } from "../lib/diff.js";
import { readingOrder } from "../lib/diffOrder.js";
import { indexDiffFiles, matchingFiles, previewFiles } from "./diffPreview.js";
import type { HighlightToken } from "./viewers/highlighter.js";

const highlightLinesMock = vi.fn<
  (lines: readonly string[], lang: string) => Promise<HighlightToken[][] | undefined>
>();

vi.mock("./viewers/highlighter.js", () => ({
  highlightLines: (lines: readonly string[], lang: string) => highlightLinesMock(lines, lang),
}));

import { DIFF_LINE_CAP, DiffView } from "./DiffView.js";

const PATCH = `--- a/f.ts
+++ b/f.ts
@@ -1,3 +1,3 @@
 same
-before
+after
 tail
`;

afterEach(() => {
  highlightLinesMock.mockReset();
});

describe("DiffView", () => {
  it("marks added and removed lines by sign and class, with both line numbers", () => {
    highlightLinesMock.mockResolvedValue(undefined);
    render(<DiffView text={PATCH} />);
    const rows = screen.getAllByRole("row").filter((r) => r.getAttribute("data-kind"));
    expect(rows.map((r) => r.getAttribute("data-kind"))).toEqual(["ctx", "del", "add", "ctx"]);
    const del = rows[1]!;
    const add = rows[2]!;
    // The sign is text, so a reader without colour still has it; the screen reader hears the word.
    expect(del.querySelector(".diff-sign")!.textContent).toContain("−");
    expect(add.querySelector(".diff-sign")!.textContent).toContain("+");
    expect(within(del).getByText(/Removed line 2/)).toBeTruthy();
    expect(within(add).getByText(/Added line 2/)).toBeTruthy();
    expect([...del.querySelectorAll(".diff-no")].map((c) => c.textContent)).toEqual(["2", ""]);
    expect([...add.querySelectorAll(".diff-no")].map((c) => c.textContent)).toEqual(["", "2"]);
    expect(screen.getByLabelText("1 files, 1 lines added, 1 lines removed")).toBeTruthy();
  });

  it("falls back to plain text when the text is not a diff", () => {
    const { container } = render(<DiffView text={"hello\nworld"} />);
    expect(container.querySelector("pre.preview-text")!.textContent).toBe("hello\nworld");
  });

  it("draws a long patch in part and shows the rest on request", async () => {
    const body = Array.from({ length: DIFF_LINE_CAP + 40 }, (_, i) => `+line ${i}`).join("\n");
    const text = `--- a/big\n+++ b/big\n@@ -0,0 +1,${DIFF_LINE_CAP + 40} @@\n${body}\n`;
    const { container } = render(<DiffView text={text} />);
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP);
    await userEvent.setup().click(screen.getByRole("button", { name: /Show all \(40 more lines\)/ }));
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP + 40);
  });

  it("finds and opens a later file by keyboard when the first match fills the entire preview", async () => {
    const body = "+row\n".repeat(DIFF_LINE_CAP + 1);
    const text = `--- a/main.src\n+++ b/main.src\n@@ -0,0 +1,${DIFF_LINE_CAP + 1} @@\n${body}` +
      "--- a/tail.src\n+++ b/tail.src\n@@ -0,0 +81 @@\n+later edit\n";
    const { container, rerender } = render(<DiffView text={text} fileFilter="TAIL" />);
    expect(screen.getByText("later edit")).toBeTruthy();
    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(container.querySelector(".diff-more")).toBeNull();
    rerender(<DiffView text={text} fileFilter=".src" />);
    expect(screen.getByText("2 / 2")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Changed files" });
    const jump = within(nav).getByRole("button", { name: /tail.src.*Outside preview/ });
    jump.focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP);
    expect(container.querySelector(".diff-more")?.textContent).toContain("2 more lines");
    const region = screen.getByRole("region", { name: "tail.src" });
    expect(region.querySelector(".diff-code")?.textContent).toBe("later edit");
    expect(region.querySelector(".diff-no:nth-child(2)")?.textContent).toBe("81");
    expect(document.activeElement).toBe(region.querySelector(".diff-file-toggle"));
  }, 15000);

  it("reapplies the cap after clearing a search or replacing a patch and ignores stale single-file filters", () => {
    const body = "+row\n".repeat(DIFF_LINE_CAP + 1);
    const large = `--- a/main.src\n+++ b/main.src\n@@ -0,0 +1,${DIFF_LINE_CAP + 1} @@\n${body}`;
    const text = large + "--- a/tail.src\n+++ b/tail.src\n@@ -0,0 +1 @@\n+tail\n";
    const { container, rerender } = render(<DiffView text={text} fileFilter="main" />);
    const more = () => container.querySelector<HTMLButtonElement>(".diff-more")!;
    expect(more().textContent).toContain("1 more line");
    fireEvent.click(more());
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP + 1);
    fireEvent.change(container.querySelector("input")!, { target: { value: "" } });
    expect(more().textContent).toContain("2 more lines");
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP);
    fireEvent.click(more());
    rerender(<DiffView text={large} fileFilter="irrelevant" />);
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(DIFF_LINE_CAP);
    expect(container.querySelector("input")).toBeNull();
  }, 20000);

  it("keeps the line budget local to the filter, even for duplicate paths and metadata", () => {
    const text = "--- a/old.ts\n+++ b/src/item.ts\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n" +
      "--- a/src/item.ts\n+++ b/src/item.ts\n@@ -0,0 +4,2 @@\n+d\n+e\n" +
      "--- a/lib/item.ts\n+++ b/lib/item.ts\n@@ -0,0 +1 @@\n+elsewhere\n" +
      "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n";
    const diff = parseUnifiedDiff(text)!;
    const index = indexDiffFiles(diff.files, readingOrder(diff.files));
    const src = matchingFiles(index, "src/");
    expect(src.map((entry) => entry.label)).toEqual(["src/item.ts (section 1)", "src/item.ts (section 2)"]);
    expect(matchingFiles(index, "old.ts")).toEqual([src[0]]);
    expect(matchingFiles(index, "item.ts")).toHaveLength(3);
    expect(previewFiles(src, 2).hidden).toBe(3);
    expect(previewFiles(src, 2, 1).files.map((entry) => entry.lines)).toEqual([["d", "e"]]);
    expect(previewFiles(index, 2, 1).files.map((entry) => entry.fileIndex)).toEqual([1, 3]);
    expect(previewFiles([], 2)).toMatchObject({ hidden: 0, files: [] });
  });

  it("matches composed names, dotted I, sigma and curly quotes without changing the displayed path", () => {
    const path = "İstanbul/Bob’s ΣΟΣ Cafe\u0301.ts";
    const text = PATCH + `--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n+here\n`;
    highlightLinesMock.mockResolvedValue(undefined);
    render(<DiffView text={text} fileFilter="ıstanbul/bob's σοσ café" />);
    expect(screen.getByRole("searchbox", { name: "Filter files" })).toBeTruthy();
    expect(screen.getByRole("region", { name: path })).toBeTruthy();
    expect(screen.getByText("1 / 2")).toBeTruthy();
  });

  it("restores the unsaved line comment when filtering, without stealing focus", async () => {
    const user = userEvent.setup();
    const add = vi.fn();
    highlightLinesMock.mockResolvedValue(undefined);
    const text = PATCH + "--- a/other.ts\n+++ b/other.ts\n@@ -0,0 +1 @@\n+elsewhere\n";
    render(<DiffCommentContext.Provider value={{ comments: [], add, remove: vi.fn() }}>
      <DiffView text={text} />
    </DiffCommentContext.Provider>);
    await user.click(screen.getByRole("button", { name: "Comment on f.ts line 2" }));
    await user.keyboard("Keep this");
    const search = screen.getByRole("searchbox", { name: "Filter files" });
    await user.type(search, "other");
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.clear(search);
    expect(document.activeElement).toBe(search);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Keep this");
    await user.click(screen.getByRole("button", { name: "Add comment" }));
    expect(add).toHaveBeenCalledWith({ path: "f.ts", side: "new", line: 2, code: "after", text: "Keep this" });
  });

  it("opens on the main code, with a lock file that fills the line cap last", () => {
    highlightLinesMock.mockResolvedValue(undefined);
    const lock = Array.from({ length: DIFF_LINE_CAP + 5 }, (_, i) => `+dep ${i}`).join("\n");
    const one = (p: string) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-old\n+new ${p}\n`;
    const text = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n--- a/pnpm-lock.yaml\n+++ b/pnpm-lock.yaml\n@@ -0,0 +1,${DIFF_LINE_CAP + 5} @@\n${lock}\n${one("src/a.test.ts")}${one("src/a.ts")}`;
    render(<DiffView text={text} />);
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["src/a.ts", "src/a.test.ts", "pnpm-lock.yaml"]);
    expect(screen.getByText("new src/a.ts")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Show all \(9 more lines\)/ })).toBeTruthy();
  });

  it("still shows a binary file that comes after the line cap", () => {
    const body = Array.from({ length: DIFF_LINE_CAP }, (_, i) => `+line ${i}`).join("\n");
    const text = `diff --git a/big.txt b/big.txt\n--- a/big.txt\n+++ b/big.txt\n@@ -0,0 +1,${DIFF_LINE_CAP} @@\n${body}\ndiff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n`;
    render(<DiffView text={text} />);
    expect(screen.getByRole("region", { name: "logo.png" })).toBeTruthy();
    expect(screen.getByText(/Binary files a\/logo.png/)).toBeTruthy();
  });

  it("shows a mode change and a rename on files that also have text edits", () => {
    highlightLinesMock.mockResolvedValue(undefined);
    const text = [
      "diff --git a/run.sh b/run.sh",
      "old mode 100644",
      "new mode 100755",
      "index 1111111..2222222",
      "--- a/run.sh",
      "+++ b/run.sh",
      "@@ -1 +1 @@",
      "-echo a",
      "+echo b",
      "diff --git a/old.md b/new.md",
      "similarity index 90%",
      "rename from old.md",
      "rename to new.md",
      "--- a/old.md",
      "+++ b/new.md",
      "@@ -1 +1 @@",
      "-x",
      "+y",
    ].join("\n");
    render(<DiffView text={text} />);
    expect(within(screen.getByRole("region", { name: "run.sh" })).getByText(/new mode 100755/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "new.md" })).getByText(/rename from old.md/)).toBeTruthy();
  });

  it("switches between Unified and Split while preserving line numbers, signs, and sr-only labels", async () => {
    highlightLinesMock.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { container } = render(<DiffView text={PATCH} />);

    const unifiedBtn = screen.getByRole("button", { name: "Unified" });
    const splitBtn = screen.getByRole("button", { name: "Split" });
    expect(unifiedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(splitBtn.getAttribute("aria-pressed")).toBe("false");

    await user.click(splitBtn);
    expect(splitBtn.getAttribute("aria-pressed")).toBe("true");
    expect(unifiedBtn.getAttribute("aria-pressed")).toBe("false");

    const splitRows = [...container.querySelectorAll(".diff-split-row")];
    // ctx("same"), paired del("before")+add("after"), ctx("tail")
    expect(splitRows).toHaveLength(3);
    const changeRow = splitRows[1]!;
    const leftSide = changeRow.querySelector(".diff-split-left")!;
    const rightSide = changeRow.querySelector(".diff-split-right")!;
    expect(leftSide.getAttribute("data-kind")).toBe("del");
    expect(rightSide.getAttribute("data-kind")).toBe("add");
    expect(leftSide.querySelector(".diff-no")!.textContent).toBe("2");
    expect(rightSide.querySelector(".diff-no")!.textContent).toBe("2");
    expect(leftSide.querySelector(".diff-sign")!.textContent).toContain("−");
    expect(rightSide.querySelector(".diff-sign")!.textContent).toContain("+");
    expect(within(leftSide as HTMLElement).getByText(/Removed line 2/)).toBeTruthy();
    expect(within(rightSide as HTMLElement).getByText(/Added line 2/)).toBeTruthy();

    await user.click(unifiedBtn);
    expect(container.querySelectorAll("tr.diff-line")).toHaveLength(4);
  });

  it("supports collapsible file sections and a file-jump bar for multi-file diffs", async () => {
    highlightLinesMock.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const multi = [
      "diff --git a/alpha.ts b/alpha.ts",
      "--- a/alpha.ts",
      "+++ b/alpha.ts",
      "@@ -1 +1 @@",
      "-oldA",
      "+newA",
      "diff --git a/beta.ts b/beta.ts",
      "--- a/beta.ts",
      "+++ b/beta.ts",
      "@@ -1 +1 @@",
      "-oldB",
      "+newB",
    ].join("\n");

    render(<DiffView text={multi} />);
    const jumpNav = screen.getByRole("navigation", { name: "Changed files" });
    expect(within(jumpNav).getAllByRole("button")).toHaveLength(2);

    const alphaRegion = screen.getByRole("region", { name: "alpha.ts" });
    const alphaToggle = within(alphaRegion).getByRole("button", { expanded: true });
    expect(within(alphaRegion).getByText("oldA")).toBeTruthy();

    await user.click(alphaToggle);
    expect(alphaToggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(alphaRegion).queryByText("oldA")).toBeNull();

    // Clicking the file's jump button re-expands it.
    await user.click(within(jumpNav).getByRole("button", { name: /alpha\.ts/ }));
    expect(alphaToggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(alphaRegion).getByText("oldA")).toBeTruthy();
  });

  it("renders Shiki tokens as safe React spans and never injects executable HTML", async () => {
    const xssPatch = `--- a/xss.html\n+++ b/xss.html\n@@ -1 +1 @@\n-<div>ok</div>\n+<script>alert(1)</script>\n`;
    highlightLinesMock.mockResolvedValue([
      [{ content: "<div>ok</div>", color: "#79c0ff" }],
      [{ content: "<script>alert(1)</script>", color: "#ff7b72" }],
    ]);

    const { container } = render(<DiffView text={xssPatch} />);

    await waitFor(() => {
      const spans = [...container.querySelectorAll(".diff-code span")];
      expect(spans.some((s) => s.textContent === "<script>alert(1)</script>")).toBe(true);
    });

    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText("<script>alert(1)</script>")).toBeTruthy();
  });

  it("discards stale async highlight promises when a newer diff arrives", async () => {
    let resolveFirst!: (value: HighlightToken[][] | undefined) => void;
    const firstPromise = new Promise<HighlightToken[][] | undefined>((res) => {
      resolveFirst = res;
    });

    highlightLinesMock
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce([[{ content: "freshToken", color: "#7ee787" }]]);

    const diffA = `--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +1 @@\n+staleLine\n`;
    const diffB = `--- a/b.ts\n+++ b/b.ts\n@@ -0,0 +1 @@\n+freshLine\n`;

    const { container, rerender } = render(<DiffView text={diffA} />);
    await waitFor(() => expect(highlightLinesMock).toHaveBeenCalledTimes(1));

    // Newer diff arrives before first highlight settles.
    rerender(<DiffView text={diffB} />);
    await waitFor(() => {
      const spans = [...container.querySelectorAll(".diff-code span")];
      expect(spans.some((s) => s.textContent === "freshToken")).toBe(true);
    });

    // Resolve the stale promise from diffA late; it must not overwrite diffB.
    await act(async () => {
      resolveFirst([[{ content: "STALE_OVERWRITE", color: "#ff0000" }]]);
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("STALE_OVERWRITE");
    expect(container.textContent).toContain("freshToken");
  });

  it("skips Shiki for unknown extensions and leaves plain text on grammar rejection", async () => {
    const unknownPatch = `--- a/notes.unknownext\n+++ b/notes.unknownext\n@@ -1 +1 @@\n-plain old\n+plain new\n`;
    render(<DiffView text={unknownPatch} />);
    expect(screen.getByText("plain old")).toBeTruthy();
    expect(highlightLinesMock).not.toHaveBeenCalled();

    highlightLinesMock.mockRejectedValueOnce(new Error("grammar load failed"));
    render(<DiffView text={PATCH} />);
    await waitFor(() => expect(highlightLinesMock).toHaveBeenCalledTimes(1));
    expect(screen.getByText("before")).toBeTruthy();
    expect(screen.getByText("after")).toBeTruthy();
    // Does not retry in a loop after rejection.
    expect(highlightLinesMock).toHaveBeenCalledTimes(1);
  });

  it("filters multi-file diffs case-insensitively without losing full summary counts or breaking Split/Shiki", async () => {
    highlightLinesMock.mockResolvedValue([
      [{ content: "oldB", color: "#ff7b72" }],
      [{ content: "newB", color: "#7ee787" }],
    ]);
    const user = userEvent.setup();
    const multi = [
      "diff --git a/src/Alpha.ts b/src/Alpha.ts",
      "--- a/src/Alpha.ts",
      "+++ b/src/Alpha.ts",
      "@@ -1 +1 @@",
      "-oldA",
      "+newA",
      "diff --git a/pkg/Beta.ts b/pkg/Beta.ts",
      "--- a/pkg/Beta.ts",
      "+++ b/pkg/Beta.ts",
      "@@ -1 +1 @@",
      "-oldB",
      "+newB",
    ].join("\n");

    // Single-file diff does not show the file filter input.
    const { unmount } = render(<DiffView text={PATCH} />);
    expect(screen.queryByRole("searchbox", { name: "Filter files" })).toBeNull();
    unmount();

    // Multi-file diff shows the filter input and supports case-insensitive substring matching.
    const { container } = render(<DiffView text={multi} fileFilter="BETA" />);
    const filterInput = screen.getByRole("searchbox", { name: "Filter files" }) as HTMLInputElement;
    expect(filterInput.value).toBe("BETA");

    // Full diff summary counts remain intact (2 files, +2, -2).
    expect(screen.getByLabelText("2 files, 2 lines added, 2 lines removed")).toBeTruthy();
    expect(screen.getByRole("region", { name: "pkg/Beta.ts" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "src/Alpha.ts" })).toBeNull();

    // Shiki highlighting still renders for the matching file, and Split mode works.
    await waitFor(() => {
      const spans = [...container.querySelectorAll(".diff-code span")];
      expect(spans.some((s) => s.textContent === "newB")).toBe(true);
    });
    await user.click(screen.getByRole("button", { name: "Split" }));
    expect(container.querySelectorAll(".diff-split-row")).toHaveLength(1);

    // Interactive typing to a non-matching query shows empty status while preserving summary.
    await user.clear(filterInput);
    await user.type(filterInput, "nonexistent");
    expect(screen.getByRole("status").textContent).toContain("nonexistent");
    expect(screen.getByLabelText("2 files, 2 lines added, 2 lines removed")).toBeTruthy();

    // Clearing the filter restores both files.
    await user.clear(filterInput);
    expect(screen.getByRole("region", { name: "src/Alpha.ts" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "pkg/Beta.ts" })).toBeTruthy();
  });
});
