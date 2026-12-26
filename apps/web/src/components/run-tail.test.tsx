import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { GESTURE_WINDOW_MS, useTailFollow } from "./run-tail.js";

/** Following the tail is the reader's intent: only their gestures end it, our own writes never do. */

function Harness({ tail }: { tail: number }) {
  const t = useTailFollow(tail);
  return (
    <div>
      <div data-testid="box" ref={t.box} tabIndex={0} {...t.handlers}>
        <pre data-testid="nested">a very wide block</pre>
        <span data-testid="text">selectable words</span>
      </div>
      <span data-testid="following">{String(t.following)}</span>
      <button onClick={t.jump}>jump</button>
      <button onClick={t.control.pause}>pause</button>
    </div>
  );
}

const box = () => screen.getByTestId("box");
const following = () => screen.getByTestId("following").textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 2000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 300 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
});

describe("useTailFollow", () => {
  it("starts at the tail and follows new content", () => {
    const { rerender } = render(<Harness tail={1} />);
    expect(box().scrollTop).toBe(2000);
    box().scrollTop = 1500;
    rerender(<Harness tail={2} />);
    expect(box().scrollTop).toBe(2000);
  });

  it("is not ended by a scroll event our own write caused", () => {
    render(<Harness tail={1} />);
    fireEvent.scroll(box());
    expect(following()).toBe("true");
  });

  it("is not ended by content growth or late layout alone, nor by a scroll with no gesture", () => {
    const { rerender } = render(<Harness tail={1} />);
    box().scrollTop = 100; // the browser moved it (a layout shift), not the reader
    fireEvent.scroll(box());
    expect(following()).toBe("true");
    rerender(<Harness tail={2} />);
    expect(box().scrollTop).toBe(2000);
  });

  it("ends when the reader scrolls up with the wheel, and new content no longer drags them", () => {
    const { rerender } = render(<Harness tail={1} />);
    fireEvent.wheel(box(), { deltaY: -80 });
    box().scrollTop = 900;
    fireEvent.scroll(box());
    expect(following()).toBe("false");
    rerender(<Harness tail={2} />);
    expect(box().scrollTop).toBe(900);
  });

  it("counts momentum scroll events within the window as the reader's, and none after it", () => {
    render(<Harness tail={1} />);
    fireEvent.wheel(box(), { deltaY: 40 });
    vi.setSystemTime(1_000_000 + GESTURE_WINDOW_MS - 100);
    box().scrollTop = 600;
    fireEvent.scroll(box());
    expect(following()).toBe("false");
    vi.setSystemTime(1_000_000 + GESTURE_WINDOW_MS + 5000);
    box().scrollTop = 1700; // at the bottom, but not by a gesture
    fireEvent.scroll(box());
    expect(following()).toBe("false");
  });

  it("resumes when the reader scrolls back to the bottom by hand", () => {
    render(<Harness tail={1} />);
    fireEvent.wheel(box(), { deltaY: -80 });
    box().scrollTop = 500;
    fireEvent.scroll(box());
    expect(following()).toBe("false");
    fireEvent.wheel(box(), { deltaY: 80 });
    box().scrollTop = 1700;
    fireEvent.scroll(box());
    expect(following()).toBe("true");
  });

  it("is ended by scroll keys on the box, not by keys inside it", () => {
    render(<Harness tail={1} />);
    fireEvent.keyDown(screen.getByTestId("nested"), { key: "PageUp" });
    expect(following()).toBe("true");
    fireEvent.keyDown(box(), { key: "PageUp" });
    expect(following()).toBe("false");
  });

  it("is ended by dragging the scrollbar, however long the drag", () => {
    render(<Harness tail={1} />);
    fireEvent.pointerDown(box());
    vi.setSystemTime(1_000_000 + 10 * GESTURE_WINDOW_MS);
    box().scrollTop = 400;
    fireEvent.scroll(box());
    expect(following()).toBe("false");
    fireEvent.pointerUp(document);
  });

  it("is not ended by a scroll or a sideways wheel inside a nested block", () => {
    render(<Harness tail={1} />);
    fireEvent.wheel(screen.getByTestId("nested"), { deltaX: 60, deltaY: 3 });
    fireEvent.scroll(screen.getByTestId("nested"));
    box().scrollTop = 100;
    fireEvent.scroll(box());
    expect(following()).toBe("true");
  });

  it("holds the view still while text is selected, and catches up when the selection clears", () => {
    const { rerender } = render(<Harness tail={1} />);
    let selected = true;
    vi.spyOn(document, "getSelection").mockImplementation(
      () => ({ isCollapsed: !selected, toString: () => (selected ? "words" : ""), anchorNode: screen.getByTestId("text").firstChild }) as unknown as Selection,
    );
    box().scrollTop = 1200;
    rerender(<Harness tail={2} />);
    expect(box().scrollTop).toBe(1200);
    selected = false;
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(box().scrollTop).toBe(2000);
  });

  it("returns to the tail and follows again on jump", () => {
    render(<Harness tail={1} />);
    fireEvent.wheel(box(), { deltaY: -80 });
    box().scrollTop = 300;
    fireEvent.scroll(box());
    fireEvent.click(screen.getByText("jump"));
    expect(following()).toBe("true");
    expect(box().scrollTop).toBe(2000);
  });

  it("stays put after the reader opens something (pause), whatever arrives", () => {
    const { rerender } = render(<Harness tail={1} />);
    fireEvent.click(screen.getByText("pause"));
    box().scrollTop = 700;
    rerender(<Harness tail={2} />);
    expect(following()).toBe("false");
    expect(box().scrollTop).toBe(700);
  });
});
