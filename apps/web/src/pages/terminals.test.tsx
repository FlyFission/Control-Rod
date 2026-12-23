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
    expect(within(first!).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/terminals/work?a=WP-1");
    expect(second!.textContent).toContain("Ended, exit 1");
    expect(within(second!).queryByRole("button", { name: "End" })).toBeNull();
  });

  it("puts a terminal whose card waits in the Inbox first and says so, never a repository shell", async () => {
    server.use(
      http.get("*/terminals", () => HttpResponse.json([
        row({}),
        row({ id: "t3", package_id: "repo:/work/app", kind: "repo", title: "app", folder: "/work/app" }),
        row({ id: "t2", package_id: "WP-2", title: "Lighting layout", running: false, exit_code: 0 }),
      ])),
      http.get("*/inbox", () => HttpResponse.json({ items: [{ kind: "question", package_id: "WP-2", title: "Lighting layout", detail: "Which one?", since: "2026-12-23T10:00:00Z" }, { kind: "accept", package_id: "repo:/work/app", title: "x", detail: "", since: "2026-12-23T10:00:00Z" }] })),
    );
    await renderPage(<Terminals />);
    expect(await screen.findByText("Waiting for you.")).toBeTruthy();
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector(".terminal-title")!.textContent)).toEqual(["Lighting layout", "Controller patch", "app"]);
    expect(rows[0]!.textContent).toContain("Waiting for you. Ended, exit 0");
    expect(rows[2]!.textContent).not.toContain("Waiting for you");
  });

  it("marks nothing when the Inbox cannot be read", async () => {
    server.use(http.get("*/terminals", () => HttpResponse.json([row({})])), http.get("*/inbox", () => new HttpResponse(null, { status: 500 })));
    await renderPage(<Terminals />);
    expect((await screen.findByRole("listitem")).textContent).toMatch(/Running, started 4m ago/);
    expect(screen.queryByText("Waiting for you.")).toBeNull();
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
    await waitFor(() => expect(screen.getByText("No terminal is running. Open one from a card, or open a shell in a repository.")).toBeTruthy());
    expect(screen.getByRole("listitem").textContent).toContain("Ended");
  });

  it("offers Try again when the list cannot be read, and shows the list once it can", async () => {
    let up = false;
    server.use(http.get("*/terminals", () => (up ? HttpResponse.json([row({})]) : new HttpResponse(null, { status: 500 }))));
    await renderPage(<Terminals />);
    expect(await screen.findByText(/could not be read\. Control Rod may not be running/)).toBeTruthy();
    up = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("1 running.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says when nothing is open", async () => {
    server.use(http.get("*/terminals", () => HttpResponse.json([])));
    await renderPage(<Terminals />);
    expect(await screen.findByText("No terminal is running. Open one from a card, or open a shell in a repository.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Your terminals" })).toBeNull();
  });

  it("lists a shell with no card by its repository, and opens a new one in a repository of the Repo folders", async () => {
    server.use(
      http.get("*/terminals", () => HttpResponse.json([row({ id: "t3", package_id: "repo:/work/repos/app", kind: "repo", title: "app", folder: "/work/repos/app" })])),
      http.get("*/repos/local", () => HttpResponse.json([{ name: "site", path: "/work/repos/site", folder: "~/repos", folder_path: "/work/repos", available: true, kind: "git" }])),
    );
    await renderPage(<Terminals />);
    const item = within(await screen.findByRole("list", { name: "Your terminals" })).getByRole("listitem");
    expect(item.textContent).toContain("app");
    expect(within(item).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/terminals/work?a=repo%3A%2Fwork%2Frepos%2Fapp");
    await userEvent.click(screen.getByRole("button", { name: "Open a shell" }));
    const pick = screen.getByRole("group", { name: "Open a shell in a repository" });
    expect((await within(pick).findByRole("button", { name: /site/ })).getAttribute("title")).toBe("/work/repos/site");
  });

  it("points to Setup when there is no repository to open a shell in", async () => {
    server.use(http.get("*/terminals", () => HttpResponse.json([])), http.get("*/repos/local", () => HttpResponse.json([])));
    await renderPage(<Terminals />);
    await userEvent.click(await screen.findByRole("button", { name: "Open a shell" }));
    expect(await screen.findByText(/No repository yet/)).toBeTruthy();
  });
});
