import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api/client.js";
import { PullRequestLine } from "./PullRequestLine.js";

/** The pull request line in words (change record pr-watch). */
const url = "https://github.com/o/r/pull/1";
const opened = (watch?: { state: "open" | "merged" | "closed"; checks: "passing" | "failing" | "pending" | "none"; conflicts?: boolean; failing_checks?: string[]; changes_requested?: boolean }) => ({
  state: "opened" as const, url, at: "2026-11-28T01:00:00Z",
  ...(watch ? { watch: { ...watch, read_at: "2026-11-28T02:00:00Z" } } : {}),
});

describe("PullRequestLine", () => {
  it("reads as before until GitHub has been read", () => {
    render(<PullRequestLine pr={opened()} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Draft pull request opened: o\/r\/pull\/1$/);
  });

  it("says what GitHub last said, keeps the link, and names when it was checked", () => {
    render(<PullRequestLine pr={opened({ state: "open", checks: "failing" })} />);
    const line = screen.getByRole("status");
    expect(line.textContent).toMatch(/^Pull request open, checks failing \(checked .+\): o\/r\/pull\/1$/);
    expect(screen.getByRole("link").getAttribute("href")).toBe(url);
  });

  it("names the failing checks when GitHub gave them", () => {
    render(<PullRequestLine pr={opened({ state: "open", checks: "failing", failing_checks: ["api tests", "lint"] })} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Pull request open, checks failing \(api tests, lint\) \(checked .+\): o\/r\/pull\/1$/);
  });

  it("says a conflicting branch in plain words, and keeps the link", () => {
    render(<PullRequestLine pr={opened({ state: "open", checks: "passing", conflicts: true })} />);
    const line = screen.getByRole("status");
    expect(line.textContent).toMatch(/^Pull request open, it conflicts with work merged since \(checked .+\): o\/r\/pull\/1$/);
    expect(screen.getByRole("link").getAttribute("href")).toBe(url);
  });

  it("says merged and closed in plain words", () => {
    const { rerender } = render(<PullRequestLine pr={opened({ state: "merged", checks: "passing" })} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Pull request merged/);
    rerender(<PullRequestLine pr={opened({ state: "closed", checks: "none" })} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Pull request closed without merging/);
  });

  it("shows an address that is not https as text, not a link", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "http://github.com/o/r/pull/1"]) {
      const { unmount } = render(<PullRequestLine pr={{ ...opened(), url: bad }} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain(bad);
      unmount();
    }
  });

  describe("fix the failing checks (change record check-fixup)", () => {
    const withQuery = (ui: React.ReactElement) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;

    it("offers one press only for an open pull request whose checks fail, and only with the card's id", () => {
      const { rerender } = render(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "failing" })} packageId="WP-1" />));
      expect(screen.getByRole("button", { name: "Fix the failing checks" })).toBeTruthy();
      for (const watch of [
        { state: "open" as const, checks: "passing" as const },
        { state: "merged" as const, checks: "failing" as const },
      ]) {
        rerender(withQuery(<PullRequestLine pr={opened(watch)} packageId="WP-1" />));
        expect(screen.queryByRole("button")).toBeNull();
      }
      rerender(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "failing" })} />));
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("offers only a redo when the pull request conflicts, whatever else is wrong with it", async () => {
      const spy = vi.spyOn(api, "redo").mockResolvedValue({ card_id: "C-7" });
      render(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "failing", conflicts: true, changes_requested: true })} packageId="WP-1" />));
      expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Redo on the latest code"]);
      fireEvent.click(screen.getByRole("button"));
      expect(await screen.findByText(/A card to redo this is on the board/)).toBeTruthy();
      expect(spy).toHaveBeenCalledWith("WP-1");
      spy.mockRestore();
    });

    it("offers a review fix when a reviewer asked for changes and the checks are not failing", async () => {
      const spy = vi.spyOn(api, "fixReview").mockResolvedValue({ card_id: "C-8" });
      const { rerender } = render(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "passing", changes_requested: true })} packageId="WP-1" />));
      expect(screen.getByRole("status").textContent).toMatch(/^Pull request open, a reviewer asked for changes/);
      fireEvent.click(screen.getByRole("button", { name: "Fix from review comments" }));
      expect(await screen.findByText("A card to answer the review is on the board.")).toBeTruthy();
      expect(spy).toHaveBeenCalledWith("WP-1");
      spy.mockRestore();
      // Failing checks come first: one button at a time.
      rerender(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "failing", changes_requested: true })} packageId="WP-2" />));
      expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Fix the failing checks"]);
    });

    it("starts the follow-up card and says where it went", async () => {
      const spy = vi.spyOn(api, "fixChecks").mockResolvedValue({ card_id: "C-9" });
      render(withQuery(<PullRequestLine pr={opened({ state: "open", checks: "failing" })} packageId="WP-1" />));
      fireEvent.click(screen.getByRole("button", { name: "Fix the failing checks" }));
      expect(await screen.findByText("A card to fix the checks is on the board.")).toBeTruthy();
      expect(spy).toHaveBeenCalledWith("WP-1");
      spy.mockRestore();
    });
  });
});

describe("PullRequestLine: work landed in a repository with no GitHub origin", () => {
  const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

  it("names the branch it landed on and offers Undo, which asks once", async () => {
    const undo = vi.spyOn(api, "undoLanding").mockResolvedValue({ undone: true, commit: "d".repeat(40) });
    wrap(<PullRequestLine packageId="WP-1" pr={{ state: "landed", branch: "main", commit: "c".repeat(40), merged: false, at: "x" }} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Committed to main\./);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(undo).toHaveBeenCalledWith("WP-1"));
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("says when it merged onto newer work, when it was undone, and when it could not land", () => {
    const { rerender } = wrap(<PullRequestLine pr={{ state: "landed", branch: "main", merged: true, at: "x" }} />);
    expect(screen.getByRole("status").textContent).toBe("Committed to main, merged with changes made since the card started.");
    rerender(<QueryClientProvider client={new QueryClient()}><PullRequestLine pr={{ state: "landed", branch: "main", undone: true, at: "x" }} /></QueryClientProvider>);
    expect(screen.getByRole("status").textContent).toBe("Undone: taken back out of main.");
    rerender(<QueryClientProvider client={new QueryClient()}><PullRequestLine pr={{ state: "landed", at: "x" }} /></QueryClientProvider>);
    expect(screen.getByRole("status").textContent).toBe("Applied to your folder.");
    rerender(<QueryClientProvider client={new QueryClient()}><PullRequestLine pr={{ state: "held", branch: "controlrod/WP-1-r0", detail: "main changed in the same places since this card started, so nothing was applied.", at: "x" }} /></QueryClientProvider>);
    expect(screen.getByRole("status").textContent).toMatch(/^Not applied to your repository\. main changed/);
  });
});
