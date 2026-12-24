import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderPage } from "../../test/render.js";
import type { ControlRoomSummary } from "../../api/types.js";
import { resetLiveStatus } from "../../lib/live.js";
import { ShiftAnnunciator } from "./ShiftAnnunciator.js";

const summary = { active_runs: 0, held_cards: 0, waiting_on_you: 0, scram: { active: false }, providers: [] } as unknown as ControlRoomSummary;
const props = { limits: undefined, scrams: undefined, scramsError: false, now: Date.now() };

afterEach(() => {
  cleanup();
  resetLiveStatus();
});

describe("shift annunciator when the API is down", () => {
  it("does not say Queue clear or Idle as fact", async () => {
    await renderPage(<ShiftAnnunciator summary={summary} summaryError={true} {...props} />);
    expect(screen.queryByText("Queue clear")).toBeNull();
    expect(screen.queryByText("Idle")).toBeNull();
    expect(screen.getByText("Not live. Last known: 0")).toBeTruthy();
    expect(screen.getByText("Not live. These are the last numbers read.")).toBeTruthy();
  });

  it("still says Queue clear when the reads are current", async () => {
    await renderPage(<ShiftAnnunciator summary={summary} summaryError={false} {...props} />);
    expect(screen.getByText("Queue clear")).toBeTruthy();
  });
});

describe("shift annunciator headline when not live", () => {
  it("keeps the Not live words but takes its loudness from what was last read", async () => {
    const waiting = { ...summary, waiting_on_you: 2 } as unknown as ControlRoomSummary;
    const { container } = await renderPage(<ShiftAnnunciator summary={waiting} summaryError={true} {...props} />);
    const headline = container.querySelector(".cr-annun-headline")!;
    expect(headline.textContent).toBe("Not live. These are the last numbers read.");
    expect(headline.classList.contains("tone-needs")).toBe(true);
  });

  it("is grey when nothing last read needed anyone", async () => {
    const { container } = await renderPage(<ShiftAnnunciator summary={summary} summaryError={true} {...props} />);
    expect(container.querySelector(".cr-annun-headline")!.classList.contains("tone-note")).toBe(true);
  });
});
