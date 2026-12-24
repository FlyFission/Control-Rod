import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkPackage } from "../../api/types.js";

const runLog = vi.fn(async () => ({
  lines: [
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            name: "TodoWrite",
            input: {
              todos: [
                { content: "Read the code", status: "completed", activeForm: "Reading the code" },
                { content: "Write tests", status: "in_progress", activeForm: "Writing tests" },
                { content: "Fix it", status: "pending", activeForm: "Fixing it" },
              ],
            },
          },
        ],
      },
    }),
  ],
}));
vi.mock("../../api/client.js", async (orig) => {
  const real = await orig<typeof import("../../api/client.js")>();
  return { ...real, api: { ...real.api, runLog } };
});

const { Card } = await import("./Card.js");

const pkg = { id: "P-9", title: "Add sign-out", status: "released", revision: 0, agent_assignment: [] } as unknown as WorkPackage;

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe("card lines", () => {
  it("says which card it waits on, and opens that card", async () => {
    const onOpenCard = vi.fn();
    wrap(
      <Card
        pkg={pkg}
        kinds={["code"]}
        column="drafting"
        next={{ tone: "wait", text: "Starts once the card it needs is accepted" }}
        onOpen={() => undefined}
        waitingOn={[{ id: "P-1", title: "Add the login page" }, { id: "P-2", title: "Add the users table" }]}
        onOpenCard={onOpenCard}
      />,
    );
    expect(screen.getByText("Waiting on:")).toBeTruthy();
    expect(screen.getByText("and 1 more")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add the login page" }));
    expect(onOpenCard).toHaveBeenCalledWith("P-1");
  });

  it("shows the step of the agent's own plan while its run is running", async () => {
    wrap(
      <Card
        pkg={pkg}
        kinds={["code"]}
        column="drafting"
        next={{ tone: "wait", text: "Edit: auth.ts", since: new Date().toISOString() }}
        onOpen={() => undefined}
        runRunning
        runningRunId="R-1"
      />,
    );
    expect(await screen.findByText("Step 2 of 3: Writing tests")).toBeTruthy();
    expect(runLog).toHaveBeenCalledWith("P-9", "R-1");
  });

  it("puts no space before the comma that ends the step and starts the time", async () => {
    wrap(<Card pkg={pkg} kinds={["code"]} column="drafting" next={{ tone: "wait", text: "Tool: run_terminal_command ", since: new Date().toISOString() }} onOpen={() => undefined} runRunning runningRunId="R-1" />);
    await screen.findByText("Step 2 of 3: Writing tests");
    expect(document.querySelector(".bd-next")!.textContent).toMatch(/Tool: run_terminal_command, /);
  });

  it("reads no log for a card whose run is not running", () => {
    runLog.mockClear();
    wrap(<Card pkg={pkg} kinds={["code"]} column="ready" next={{ tone: "wait", text: "Waiting for a free agent" }} onOpen={() => undefined} runningRunId="R-1" />);
    expect(runLog).not.toHaveBeenCalled();
    expect(screen.queryByText(/Step \d of/)).toBeNull();
  });
});
