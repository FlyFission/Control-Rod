import { useRef } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { closeAllPopovers, usePopover } from "./popover.js";

function Drop() {
  const ref = useRef<HTMLDetailsElement>(null);
  usePopover(ref);
  return (
    <div>
      <p>Blank page</p>
      <details ref={ref} open>
        <summary>Runs</summary>
        <button type="button">Inside</button>
      </details>
    </div>
  );
}
const drop = () => screen.getByText("Runs").closest("details") as HTMLDetailsElement;

describe("usePopover: every drop-down closes the same way", () => {
  it("closes on a click on blank page, where focus never moves", () => {
    render(<Drop />);
    fireEvent.pointerDown(screen.getByText("Inside"));
    expect(drop().open).toBe(true);
    fireEvent.pointerDown(screen.getByText("Blank page"));
    expect(drop().open).toBe(false);
  });

  it("closes on Esc and gives focus back to its button", () => {
    render(<Drop />);
    screen.getByText("Inside").focus();
    fireEvent.keyDown(screen.getByText("Inside"), { key: "Escape" });
    expect(drop().open).toBe(false);
    expect(document.activeElement).toBe(screen.getByText("Runs"));
  });

  it("stays open under a dialog opened from it", () => {
    render(<><Drop /><dialog open>Sure?</dialog></>);
    fireEvent.pointerDown(screen.getByText("Blank page"));
    expect(drop().open).toBe(true);
  });

  it("closes when the page changes", () => {
    render(<Drop />);
    closeAllPopovers();
    expect(drop().open).toBe(false);
  });
});

describe("usePopover: keyboard", () => {
  it("closes when Tab takes focus out of it", () => {
    render(<><Drop /><button type="button">After</button></>);
    fireEvent.focusOut(screen.getByText("Inside"), { relatedTarget: screen.getByText("After") });
    expect(drop().open).toBe(false);
  });
});
