import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { view } from "../../test/fixtures.js";
import { BoardReviewDrawer } from "./BoardReviewDrawer.js";

// The terminal itself needs a real browser (xterm.js draws on a canvas); here it is a stand-in, and
// the e2e suite covers the real one.
vi.mock("../../components/CardTerminal.js", () => ({
  CardTerminal: ({ packageId }: { packageId: string }) => (
    <div data-own-escape="">
      <textarea aria-label="Terminal input" />
      <p>terminal for {packageId}</p>
    </div>
  ),
}));

function serve(folder: string | null, running = false) {
  server.use(
    http.get("*/admin", () => HttpResponse.json({ members: [], registry: { qualifications: [] }, projects: [] })),
    http.get("*/packages/:id/actions", () => HttpResponse.json([])),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
    http.get("*/packages/:id/terminal", () =>
      HttpResponse.json(folder ? { folder, terminal: running ? { id: "t1", package_id: "WP-1", folder, running: true, exit_code: null } : null } : { folder: null, terminal: null, reason: "No folder" }),
    ),
    http.get("*/packages/:id", () => HttpResponse.json(view({ runs: [] }, { id: "WP-1", title: "Health check", status: "in-work" }))),
  );
}

describe("the card terminal row", () => {
  it("offers a terminal in the card's own folder and opens it over the card", async () => {
    serve("/work/.worktrees/app/cr-add-a-health-check-1a2b3c");
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    const row = await screen.findByRole("button", { name: "Terminal, opens in cr-add-a-health-check-1a2b3c, for Health check" });
    expect(row.textContent).toContain("Opens in cr-add-a-health-check-1a2b3c");
    await userEvent.click(row);
    expect(await screen.findByText("terminal for WP-1")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Terminal" })).toBeTruthy();
  });

  it("says Running when the person's terminal there is still running", async () => {
    serve("/work/.worktrees/app/cr-x", true);
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    expect((await screen.findByRole("button", { name: "Terminal, running, for Health check" })).textContent).toContain("Running");
  });

  it("is not offered for a card without a folder of its own", async () => {
    serve(null);
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await screen.findByRole("heading", { name: "Health check" });
    await screen.findByText("Details");
    expect(screen.queryByRole("button", { name: /^Terminal, / })).toBeNull();
  });

  it("leaves Escape to the shell, and Back to the card still goes back", async () => {
    serve("/work/.worktrees/app/cr-x");
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /^Terminal, / }));
    const input = await screen.findByLabelText("Terminal input");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByText("terminal for WP-1")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Back to the card/ }));
    expect(screen.queryByText("terminal for WP-1")).toBeNull();
  });
});

describe("shortFolder", () => {
  it("keeps the last three parts of a long path", async () => {
    const { shortFolder } = await vi.importActual<typeof import("../../components/CardTerminal.js")>("../../components/CardTerminal.js");
    expect(shortFolder("/Users/me/code/.worktrees/app/cr-fix-1a2b3c")).toBe("…/.worktrees/app/cr-fix-1a2b3c");
    expect(shortFolder("/tmp/app")).toBe("/tmp/app");
  });
});
