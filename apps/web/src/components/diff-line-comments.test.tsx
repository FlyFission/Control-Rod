import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { DiffView } from "./DiffView.js";
import { type DiffComment, DiffCommentContext } from "../lib/diffComments.js";
import { DiffCommentsTray } from "../features/board/DiffCommentsTray.js";
import type { DecisionSigner } from "./DecisionBar.js";
import type { PackageView } from "../api/types.js";
import { writeNote } from "../lib/usage.js";
import { DiffCommentsProvider } from "../features/board/DiffCommentsTray.js";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const patch = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n keep\n-old line\n+new line\n";

const view = (revision: number) => ({ package: { id: "pkg-1", revision } }) as unknown as PackageView;

function Harness({ onSend }: { onSend?: (reason: string) => void }) {
  const [comments, setComments] = useState<DiffComment[]>([]);
  const value = { comments, add: (c: DiffComment) => setComments((x) => [...x, c]), remove: (c: DiffComment) => setComments((x) => x.filter((y) => y !== c)) };
  const d = {
    current: true,
    busy: false,
    scramLock: { locked: false },
    allowed: ["return"],
    reason: "",
    choose: vi.fn(),
    setReason: (r: string) => onSend?.(r),
  } as unknown as DecisionSigner;
  return (
    <DiffCommentContext.Provider value={value}>
      <DiffCommentsTray view={view(1)} d={d} />
      <DiffView text={patch} />
    </DiffCommentContext.Provider>
  );
}

describe("comment on a line of the change (zed#59157 pattern)", () => {
  it("offers no comment button on a read-only diff", () => {
    render(<DiffView text={patch} />);
    expect(screen.queryByRole("button", { name: /Comment on/ })).toBeNull();
  });

  it("adds a comment under its line and sends them all back as one note", async () => {
    const user = userEvent.setup();
    const sent = vi.fn();
    render(<Harness onSend={sent} />);
    await user.click(screen.getByRole("button", { name: "Comment on src/a.ts line 2" }));
    await user.type(screen.getByRole("textbox", { name: "Your comment on src/a.ts line 2" }), "Name it newLine");
    await user.click(screen.getByRole("button", { name: "Add comment" }));
    await user.click(screen.getByRole("button", { name: "Comment on src/a.ts removed line 2" }));
    await user.type(screen.getByRole("textbox", { name: /removed line 2/ }), "Keep this");
    await user.click(screen.getByRole("button", { name: "Add comment" }));
    expect(screen.getByText("Your comments on the change (2)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send back with these comments" }));
    expect(sent).toHaveBeenCalledWith(
      "Please fix these, from my comments on the change:\n1. src/a.ts line 2 (`new line`): Name it newLine\n2. src/a.ts removed line 2 (`old line`): Keep this",
    );
  });

  it("closes the comment box on Escape without saving", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Comment on src/a.ts line 1" }));
    await user.type(screen.getByRole("textbox", { name: /line 1/ }), "draft{Escape}");
    expect(screen.queryByRole("textbox", { name: /line 1/ })).toBeNull();
    expect(screen.queryByText(/Your comments on the change/)).toBeNull();
  });

  it("keeps Escape inside the box and puts focus back on the line's button", async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Comment on src/a.ts line 1" }));
    await user.type(screen.getByRole("textbox", { name: /line 1/ }), "{Escape}");
    window.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Comment on src/a.ts line 1" }));
  });

  it("skips the line buttons with Tab until Comment on lines is pressed", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const plus = screen.getByRole("button", { name: "Comment on src/a.ts line 1" });
    expect(plus.tabIndex).toBe(-1);
    await user.click(screen.getByRole("button", { name: "Comment on lines" }));
    expect(plus.tabIndex).toBe(0);
  });

  it("starts from the card's saved note for the next run", async () => {
    const user = userEvent.setup();
    writeNote("pkg-1", 1, "Run the slow tests too.");
    const sent = vi.fn();
    render(<Harness onSend={sent} />);
    await user.click(screen.getByRole("button", { name: "Comment on src/a.ts line 1" }));
    await user.type(screen.getByRole("textbox", { name: /line 1/ }), "Rename");
    await user.click(screen.getByRole("button", { name: "Add comment" }));
    await user.click(screen.getByRole("button", { name: "Send back with this comment" }));
    expect(sent.mock.calls[0]?.[0]).toMatch(/^Run the slow tests too\.\n\nPlease fix this/);
  });

  it("loads the next version's comments once when the version changes", () => {
    const d = { allowed: ["return"] } as unknown as DecisionSigner;
    let renders = 0;
    function Parent({ revision }: { revision: number }) {
      // Like the drawer: the provider hands its value up into parent state.
      const [, setHeld] = useState<unknown>(null);
      renders++;
      return (
        <DiffCommentsProvider view={view(revision)} d={d} onValue={setHeld}>
          <span />
        </DiffCommentsProvider>
      );
    }
    const { rerender } = render(<Parent revision={1} />);
    renders = 0;
    rerender(<Parent revision={2} />);
    expect(renders).toBeLessThan(5);
  });
});
