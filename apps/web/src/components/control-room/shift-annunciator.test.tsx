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
