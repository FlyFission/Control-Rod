import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { AnswerQuestion } from "./BoardReviewDrawer.js";

const question = {
  package_id: "WP-1", revision: 0, round: 1, run_id: "R-ask", asked_at: "2026-12-05T10:00:00Z",
  question: "Metric or imperial?",
  options: [{ label: "Imperial", consequence: "US customary" }, { label: "Metric", consequence: "SI throughout" }],
  recommended: 1, reason: "The site is in Canada",
};

function show(onDone = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AnswerQuestion packageId="WP-1" question={question} onDone={onDone} />
    </QueryClientProvider>,
  );
  return onDone;
}

describe("answering an agent's question", () => {
  it("leads with the recommended option, and one press sends it with any note", async () => {
    let sent: unknown;
    server.use(http.post("*/packages/WP-1/runs/R-ask/answer", async ({ request }) => {
      sent = await request.json();
      return HttpResponse.json({ answered: true, run: {} }, { status: 201 });
    }));
    const done = show();
    const buttons = screen.getAllByRole("button").filter((b) => /Metric|Imperial/.test(b.textContent ?? ""));
    expect(buttons[0]!.textContent).toContain("Metric");
    expect(buttons[0]!.textContent).toContain("Recommended");
    expect(screen.getByText("SI throughout")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add a note" }));
    await userEvent.type(screen.getByLabelText(/Your note/), "Use mm");
    await userEvent.click(buttons[0]!);
    expect(await screen.findByText(/picks the work up again/)).toBeTruthy();
    expect(sent).toEqual({ choice: 1, text: "Use mm" });
    expect(done).toHaveBeenCalled();
  });

  it("says so when the card no longer waits on that question", async () => {
    server.use(http.post("*/packages/WP-1/runs/R-ask/answer", () =>
      HttpResponse.json({ code: "no-question", reason: "This card is not waiting on that question any more." }, { status: 409 })));
    show();
    await userEvent.click(screen.getAllByRole("button").find((b) => b.textContent?.includes("Imperial"))!);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
