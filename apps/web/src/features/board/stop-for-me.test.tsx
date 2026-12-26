import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SigningSteps } from "../../api/types.js";
import { StopForMe, stopSteps } from "./StopForMe.js";

afterEach(cleanup);

const light: SigningSteps = { release: "auto", accept: "auto", return: "click", reject: "click" };

describe("Stop for me", () => {
  it("is off when cards pass on their own, and turning it on stops only that step", async () => {
    const onChange = vi.fn();
    render(<StopForMe step="release" steps={light} pending={false} onChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Three-way" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await userEvent.setup().click(box);
    expect(onChange).toHaveBeenCalledWith({ ...light, release: "click" });
  });

  it("is on when the step waits for a press, and turning it off lets cards pass", async () => {
    const onChange = vi.fn();
    render(<StopForMe step="accept" steps={{ ...light, accept: "passkey" }} pending={false} onChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Stop for me" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await userEvent.setup().click(box);
    expect(onChange).toHaveBeenCalledWith({ ...light, accept: "auto" });
  });

  it("cannot be pressed while a change is saving", () => {
    render(<StopForMe step="release" steps={light} pending onChange={() => undefined} />);
    expect((screen.getByRole("checkbox", { name: "Three-way" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("names the switch before work three-way communication, and says what it does", () => {
    render(<StopForMe step="release" steps={{ ...light, release: "click" }} pending={false} onChange={() => undefined} />);
    expect(screen.getByRole("checkbox", { name: "Three-way" }).closest("label")?.getAttribute("title")).toMatch(/reads its plan back to you, and starts once you confirm/);
  });

  it("keeps the other steps as they are", () => {
    expect(stopSteps(light, "accept", true)).toEqual({ ...light, accept: "click" });
  });
});
