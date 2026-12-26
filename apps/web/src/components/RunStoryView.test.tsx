import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { NormalizedEvent } from "../api/types.js";
import type { Run } from "../api/types.js";
import { EVERY_KEY, RunSummary, StoryList, readEvery, stateText, writeEvery } from "./RunStoryView.js";
import { TailContext } from "./run-tail.js";
import { buildRunStory, onlySkipped, storyTotals } from "./run-story.js";
import { sampleRun } from "./run-story-fixture.js";

const story = (opts?: Parameters<typeof sampleRun>[0]) => buildRunStory(sampleRun(opts) as unknown as { seq: number; event: NormalizedEvent }[]);

afterEach(() => localStorage.clear());

describe("StoryList", () => {
  it("leads with the sentences, folds finished groups, and keeps the live one open with its live step", () => {
    render(<StoryList story={story({ rounds: 1 })} live every={false} pinned={false} />);
    expect(screen.getByText(/^Clean tree\. Now the pre-fix reproducer test\./)).toBeTruthy();
    const toggles = screen.getAllByRole("button", { expanded: false });
    expect(toggles.length).toBeGreaterThan(3);
    // The newest group is open and says what it is doing now.
    const open = screen.getAllByRole("button", { expanded: true });
    expect(open).toHaveLength(1);
    expect(screen.getByText("Running node…")).toBeTruthy();
    expect(open[0]!.textContent).toMatch(/steps so far/);
  });

  it("puts the steps before the first sentence under a neutral heading", () => {
    render(<StoryList story={story()} live={false} every={false} pinned={false} />);
    expect(screen.getByText("Getting started")).toBeTruthy();
  });

  it("opens and closes a group by pointer and by keyboard, and names what it controls", async () => {
    const user = userEvent.setup();
    render(<StoryList story={story()} live={false} every={false} pinned={false} />);
    const toggle = screen.getByRole("button", { name: /searched once, ran mkdir/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const list = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(list.hasAttribute("hidden")).toBe(true);
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(list).getByText("Run: mkdir")).toBeTruthy();
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.keyboard(" ");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows merged repeats, a red failure with its error text, and a refusal as one plain line", () => {
    render(<StoryList story={story({ rounds: 1 })} live={false} every pinned={false} />);
    expect(screen.getAllByText("Search files").length).toBeGreaterThan(0);
    expect(screen.getAllByText("×4").length).toBeGreaterThan(0);
    expect(screen.getAllByText("×8").length).toBeGreaterThan(0);
    expect(screen.getByText("go: updates to go.mod needed")).toBeTruthy();
    expect(screen.getAllByText("Skipped: cat. It needed your permission, and an agent running on its own cannot ask.")).toHaveLength(1);
    expect(screen.getAllByText(/^Skipped: a shell command\./)).toHaveLength(2);
    // The three odd names that follow each other read as one row, three times.
    expect(screen.getAllByText("×3").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/print mode/i);
    expect(document.body.textContent).not.toMatch(/GOTELEMETRYoff/);
    expect(document.body.textContent).not.toMatch(/Run: null/);
    const failed = document.querySelector('[data-status="failed"]')!;
    expect(within(failed as HTMLElement).getByRole("img", { name: "failed" }).textContent).toBe("✕");
    // "Show every step" holds every group open.
    for (const b of screen.getAllByRole("button", { expanded: true })) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("has no token line anywhere between the steps, however it is opened", () => {
    render(<StoryList story={story({ rounds: 3 })} live={false} every pinned={false} />);
    expect(document.body.textContent).not.toMatch(/Used \d[\d,]* input/);
    expect(document.body.textContent).not.toMatch(/output tokens/);
    expect(document.body.textContent).not.toMatch(/cached\)/);
  });

  it("closes with the run's own total and its end, once", () => {
    render(<StoryList story={story({ finished: true })} live={false} every={false} pinned={false} />);
    expect(screen.getAllByText("Used 1.2M tokens in all, most of them cached.")).toHaveLength(1);
    expect(screen.getByText("The run ended.")).toBeTruthy();
  });

  it("folds a group that was open while live once the run is over, unless the reader opened it", async () => {
    const user = userEvent.setup();
    const s = story();
    const { rerender } = render(<StoryList story={s} live every={false} pinned={false} />);
    const live = screen.getAllByRole("button", { expanded: true })[0]!;
    await user.click(live); // the reader closes it, then reopens: their choice stands
    await user.click(live);
    rerender(<StoryList story={s} live={false} every={false} pinned={false} />);
    expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(1);
    const other = screen.getAllByRole("button", { expanded: false })[0]!;
    expect(other).toBeTruthy();
  });

  it("keeps the reader's place through the tail control when a group opens", async () => {
    const user = userEvent.setup();
    const control = { anchor: vi.fn(), restore: vi.fn(), pause: vi.fn() };
    render(
      <TailContext.Provider value={control}>
        <StoryList story={story()} live={false} every={false} pinned={false} />
      </TailContext.Provider>,
    );
    const toggle = screen.getAllByRole("button", { expanded: false })[0]!;
    await user.click(toggle);
    expect(control.anchor).toHaveBeenCalledWith(toggle);
    expect(control.pause).toHaveBeenCalledTimes(1);
    await user.click(toggle);
    // Closing keeps the place too, but does not stop following any further.
    expect(control.anchor).toHaveBeenCalledTimes(2);
    expect(control.pause).toHaveBeenCalledTimes(1);
    expect(control.restore).toHaveBeenCalled();
  });

  it("holds a sentence's long text to its first words, with Show more", async () => {
    const user = userEvent.setup();
    const long = "word ".repeat(80).trim();
    const s = buildRunStory([{ seq: 1, event: { kind: "message", at: "2026-12-08T14:00:00Z", text: long } as unknown as NormalizedEvent }]);
    render(<StoryList story={s} live={false} every={false} pinned={false} />);
    expect(screen.queryByText(long)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByText(long, { exact: false })).toBeTruthy();
  });

  it("does not redraw groups it already drew when a later one grows", () => {
    const evs = sampleRun({ rounds: 2 }) as unknown as { seq: number; event: NormalizedEvent }[];
    const before = buildRunStory(evs.slice(0, 60));
    const after = buildRunStory(evs.slice(0, 64));
    expect(after.groups[0]!.sig).toBe(before.groups[0]!.sig);
    expect(after.groups.at(-1)!.sig).not.toBe(before.groups.at(-1)!.sig);
  });
});

const run = (extra: Partial<Run>) => ({ status: "running", started_at: "2026-12-08T14:00:00Z", ...extra }) as Run;
const T0 = Date.parse("2026-12-08T14:00:00Z");

describe("stateText", () => {
  it("says how long it has run, how long it took, or that it failed", () => {
    expect(stateText(run({}), T0 + 26 * 60_000)).toBe("Running for 26 min");
    expect(stateText(run({ status: "succeeded", finished_at: "2026-12-08T14:14:00Z" }), T0)).toBe("Finished in 14 min");
    expect(stateText(run({ status: "failed", finished_at: "2026-12-08T14:03:00Z" }), T0)).toBe("Did not finish, after 3 min");
    expect(stateText(run({ status: "failed" }), T0)).toBe("Did not finish");
    expect(stateText(run({ status: "stopped" }), T0)).toBe("Stopped");
  });
});

describe("RunSummary", () => {
  const props = (s = story({ rounds: 1 })) => ({ run: run({}), live: true, story: s, totals: storyTotals(s), filtered: false, onFiltered: vi.fn(), every: false, onEvery: vi.fn() });

  it("shows the state, what it is doing now and the counts", () => {
    const p = props();
    render(<RunSummary {...p} />);
    const strip = screen.getByRole("region", { name: "Run summary" });
    expect(strip.textContent).toMatch(/Running for/);
    expect(strip.textContent).toMatch(/Now: Web: 1604 of 1604 tests pass/);
    expect(strip.textContent).toMatch(/\d+ steps · 3 failed · 5 skipped \(needed permission\)/);
  });

  it("explains refusals calmly above the threshold, and Show them filters to them", async () => {
    const user = userEvent.setup();
    const p = props();
    render(<RunSummary {...p} />);
    expect(screen.getByText("The agent was blocked from some commands and worked around them. That is normal in the sandbox, but it slows the run.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show them" }));
    expect(p.onFiltered).toHaveBeenCalledWith(true);
  });

  it("says nothing about refusals when there are only a few", () => {
    const s = buildRunStory(sampleRun().slice(0, 12) as unknown as { seq: number; event: NormalizedEvent }[]);
    render(<RunSummary {...props(s)} />);
    expect(screen.queryByText(/blocked from some commands/)).toBeNull();
  });

  it("keeps the way back while filtered, and Show every step is a checkbox that remembers", async () => {
    const user = userEvent.setup();
    const p = { ...props(), filtered: true };
    render(<RunSummary {...p} />);
    await user.click(screen.getByRole("button", { name: "Show everything" }));
    expect(p.onFiltered).toHaveBeenCalledWith(false);
    await user.click(screen.getByRole("checkbox", { name: "Show every step" }));
    expect(p.onEvery).toHaveBeenCalledWith(true);
  });

  it("the filter shows only refused steps, pinned open", () => {
    render(<StoryList story={onlySkipped(story({ rounds: 1 }))} live={false} every={false} pinned />);
    expect(document.querySelectorAll('[data-status="ok"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-status="failed"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-status="skipped"]').length).toBeGreaterThan(0);
  });
});

describe("the Show every step setting", () => {
  it("is off until chosen, kept per browser, and off again when cleared", () => {
    expect(readEvery()).toBe(false);
    writeEvery(true);
    expect(localStorage.getItem(EVERY_KEY)).toBe("on");
    expect(readEvery()).toBe(true);
    writeEvery(false);
    expect(readEvery()).toBe(false);
  });
});
