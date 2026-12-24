import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Run } from "../../api/types.js";
import { api } from "../../api/client.js";
import { TellAgent } from "./TellAgent.js";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const run = (status: string) => ({ id: "R-1", role: "author", status, package_revision: 0 }) as unknown as Run;
const show = (status = "running") => render(<QueryClientProvider client={new QueryClient()}><TellAgent packageId="P-1" run={run(status)} /></QueryClientProvider>);

describe("tell the agent something (#383)", () => {
  it("stays one link until wanted, then sends the note and says what happens next", async () => {
    const spy = vi.spyOn(api, "followUp").mockResolvedValue({ run: run("running"), restarts: true });
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Tell the agent something" }));
    expect(screen.getByText(/Sending stops this run and starts the next one/)).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "Tell the agent something" }), "Use the v2 endpoint");
    await user.click(send);
    expect(spy).toHaveBeenCalledWith("P-1", "R-1", "Use the v2 endpoint");
    expect(await screen.findByText(/The agent stops and starts again with your note/)).toBeTruthy();
  });

  it("keeps a note that was not sent, and offers to finish it", async () => {
    const user = userEvent.setup();
    const first = show();
    await user.click(screen.getByRole("button", { name: "Tell the agent something" }));
    await user.type(screen.getByRole("textbox"), "Check the v2");
    first.unmount();
    show();
    await user.click(screen.getByRole("button", { name: "Finish your note to the agent" }));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Check the v2");
  });

  it("tells a queued run's note plainly, and shows a refusal", async () => {
    vi.spyOn(api, "followUp").mockRejectedValue(new Error("A newer run is working on this card now."));
    const user = userEvent.setup();
    show("queued");
    await user.click(screen.getByRole("button", { name: "Tell the agent something" }));
    expect(screen.getByText("The agent reads your note when it starts.")).toBeTruthy();
    await user.type(screen.getByRole("textbox"), "Short answer");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/newer run/);
  });
});
