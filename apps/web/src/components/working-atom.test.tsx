import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Card, type CardProps } from "../features/board/Card.js";
import { pkg } from "../test/fixtures.js";
import { renderPage } from "../test/render.js";
import { MARK_LINES } from "./flyfission-mark.js";
import { WorkingAtom } from "./WorkingAtom.js";

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};
afterEach(() => {
  vi.unstubAllGlobals();
  setHidden(false);
});
const motion = () => document.querySelector(".atom")!.getAttribute("data-motion");

describe("WorkingAtom", () => {
  it("draws the FlyFission mark whole and unchanged, with a light on each of its three orbits, all kept inside its lines", () => {
    render(<WorkingAtom />);
    const lines = (at: string) => [...document.querySelectorAll(`${at} path`)].map((p) => p.getAttribute("d"));
    expect(lines(".atom-lines")).toEqual(MARK_LINES);
    expect(lines("clipPath")).toEqual(MARK_LINES);
    expect(document.querySelectorAll(".atom-nucleus")).toHaveLength(1);
    expect(document.querySelectorAll(".atom-light[clip-path] .atom-electron")).toHaveLength(3);
  });

  it("has a name when given one, is hidden from screen readers beside words, and is never a live region", () => {
    const { rerender } = render(<WorkingAtom label="Agent running" />);
    expect(screen.getByRole("img", { name: "Agent running" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<WorkingAtom />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(document.querySelector(".atom")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("holds still with reduced motion, and is still drawn whole", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    render(<WorkingAtom label="Agent running" />);
    expect(motion()).toBe("still");
    expect(screen.getByRole("img", { name: "Agent running" }).querySelectorAll(".atom-lines path")).toHaveLength(MARK_LINES.length);
  });

  it("stops in a hidden tab and off screen, and starts again after", () => {
    let report: (on: boolean) => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) { report = (on) => cb([{ isIntersecting: on }]); }
      observe() {}
      disconnect = disconnect;
    });
    const { unmount } = render(<WorkingAtom />);
    expect(motion()).toBe("still");
    act(() => report(false));
    expect(motion()).toBe("still");
    act(() => report(true));
    expect(motion()).toBe("full");
    act(() => setHidden(true));
    expect(motion()).toBe("still");
    act(() => setHidden(false));
    expect(motion()).toBe("full");
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

describe("the atom on a board card", () => {
  const card = async (over: Partial<CardProps>) => {
    await renderPage(<Card pkg={pkg({ id: "WP-9", title: "A card" })} kinds={["code"]} column="drafting" next={{ tone: "wait", running: true, text: "Writing tests" }} onOpen={() => {}} {...over} />);
    return within(screen.getByRole("article"));
  };
  const atom = { name: "Agent running" };

  it.each([
    ["Agent running: Writing tests", {}],
    ["Writing tests", { stream: "connecting" }],
    ["Review", { stream: "connecting", next: { tone: "needs", text: "Review" } }],
    ["Waiting: Writing tests", { next: { tone: "wait", text: "Writing tests" } }],
    ["Last known: Writing tests", { lastKnown: true }],
    ["Status unknown since an unknown time", { stream: "unknown" }],
    ["Needs you: Review", { next: { tone: "needs", text: "Review" } }],
    ["Blocked: No reviewer", { next: { tone: "block", text: "No reviewer" } }],
  ] as [string, Partial<CardProps>][])("keeps the compact mark and describes the run as %s", async (label, over) => {
    await card({ compact: true, ...over });
    const row = screen.getByRole("article");
    expect(within(row).getByRole("button", { name: "A card", description: label })).toBeTruthy();
    expect(row.querySelector(".atom")).toBeNull();
    expect(row.querySelector(".bd-live") !== null).toBe(label.startsWith("Agent running"));
    expect(row.title).toBe(label);
    expect(row.querySelector(".bd-next.sr-only")?.textContent).toBe(label);
  });

  it("shows once on a card whose run is running, beside its words", async () => {
    const it = await card({});
    expect(it.getAllByRole("img", atom)).toHaveLength(1);
    expect(it.getByText("Writing tests")).toBeTruthy();
  });

  it.each([
    ["the run is queued or over", { next: { tone: "wait", text: "Writing tests" } }],
    ["the board has lost its live stream", { stream: "unknown" }],
    ["the card's own read is out of date", { lastKnown: true }],
    ["the card needs a person, though another run on it is running", { next: { tone: "needs", text: "The check waits for its agent's usage limit to reset" } }],
    ["the card is blocked, though another run on it is running", { next: { tone: "block", text: "Needs a qualified reviewer" } }],
  ] as [string, Partial<CardProps>][])("does not show when %s", async (_, over) => {
    const it = await card(over);
    expect(it.queryByRole("img", atom)).toBeNull();
    if (over.next?.tone === "needs") expect(it.getByText(/Needs you/)).toBeTruthy();
  });
});
