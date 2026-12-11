import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { Terminals } from "./Terminals.js";

const row = (over: Record<string, unknown>) => ({
  id: "t1",
  package_id: "WP-1",
  title: "Controller patch",
  folder: "/work/.worktrees/app/cr-controller-patch",
  running: true,
  exit_code: null,
  cols: 100,
  rows: 30,
  started_at: new Date(Date.now() - 4 * 60_000).toISOString(),
  ...over,
});

describe("Terminals", () => {
  it("lists each shell with its card, folder and state, running ones counted, and opens one full window", async () => {
    server.use(http.get("*/terminals", () => HttpResponse.json([row({}), row({ id: "t2", package_id: "WP-2", title: "Lighting layout", folder: "/work/cr-lighting", running: false, exit_code: 1 })])));
    await renderPage(<Terminals />);
    expect(await screen.findByText("1 running.")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Your terminals" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first!.textContent).toContain("Controller patch");
    expect(first!.textContent).toContain("cr-controller-patch");
    expect(first!.textContent).toMatch(/Running, started 4m ago/);
    expect(within(first!).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/packages/WP-1/terminal");
    expect(second!.textContent).toContain("Ended, exit 1");
    expect(within(second!).queryByRole("button", { name: "End" })).toBeNull();
  });

  it("ends a running terminal and reads the list again", async () => {
    let ended = "";
    let rows = [row({})];
    server.use(
      http.get("*/terminals", () => HttpResponse.json(rows)),
      http.delete("*/terminals/:id", ({ params }) => {
        ended = String(params.id);
        rows = [row({ running: false, exit_code: null })];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderPage(<Terminals />);
    await userEvent.click(await screen.findByRole("button", { name: "End" }));
    expect(ended).toBe("t1");
    await waitFor(() => expect(screen.getByText("No terminal is running. Open one from a card.")).toBeTruthy());
    expect(screen.getByRole("listitem").textContent).toContain("Ended");
  });

  it("says when nothing is open", async () => {
    server.use(http.get("*/terminals", () => HttpResponse.json([])));
    await renderPage(<Terminals />);
    expect(await screen.findByText("No terminal is running. Open one from a card.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Your terminals" })).toBeNull();
  });
});
