import { useState } from "react";
import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client.js";
import { markStreamLiveForDriver, resetLiveStatus } from "../lib/live.js";
import { WorkspaceProjectUser } from "../lib/projects.js";
import { rememberRecent } from "../lib/recentCards.js";
import { attentionItem, pkg } from "../test/fixtures.js";
import { renderPage } from "../test/render.js";
import { CommandPalette } from "./CommandPalette.js";

const cards = ["WP-1", "WP-2"].map(id => pkg({ id, title: "Card " + id, mode: "software" }));
beforeEach(() => {
  vi.spyOn(api, "packages").mockResolvedValue(cards);
  vi.spyOn(api, "packageActions").mockResolvedValue([]);
});
afterEach(() => {
  onlineManager.setOnline(true);
  resetLiveStatus();
  localStorage.clear();
  vi.restoreAllMocks();
});

it("keeps a selected card through a late Next and recent-card promotion", async () => {
  const user = userEvent.setup();
  markStreamLiveForDriver();
  rememberRecent("alice", "WP-2");
  let showNext!: () => void;
  function Palette() {
    const [ready, setReady] = useState(false);
    showNext = () => setReady(true);
    return <WorkspaceProjectUser value="alice">
      <CommandPalette open next={ready ? attentionItem() : undefined} onClose={vi.fn()} />
    </WorkspaceProjectUser>;
  }
  const { qc, router } = await renderPage(<Palette />);
  await screen.findByText("Card WP-2");
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("option", { selected: true }).textContent).toContain("Card WP-2");
  act(() => {
    showNext();
    qc.setQueryData(["session"], { signed_in: true, user: "alice" });
  });
  await screen.findByText(/Recent · WP-2/);
  expect(screen.getByRole("option", { selected: true }).textContent).toContain("Card WP-2");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/packages/WP-2"));
});

it("does not silently redirect an explicit Next selection to a replacement request", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  let replace!: () => void;
  function Palette() {
    const [id, setId] = useState("WP-1");
    replace = () => setId("WP-2");
    return <CommandPalette open onClose={close}
      next={attentionItem({ title: id, package_id: id, href: { to: "/packages/$id", id } })} />;
  }
  await renderPage(<Palette />);
  await user.keyboard("{ArrowDown}{ArrowUp}");
  expect(screen.getByRole("option", { selected: true }).textContent).toContain("Next: WP-1");
  act(replace);
  await user.keyboard("{Enter}");
  expect(close).not.toHaveBeenCalled();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(close).toHaveBeenCalledOnce();
});

it("suppresses recent hints while a cached package refresh is paused", async () => {
  markStreamLiveForDriver();
  rememberRecent("alice", "WP-2");
  const { qc } = await renderPage(<WorkspaceProjectUser value="alice">
    <CommandPalette open onClose={vi.fn()} />
  </WorkspaceProjectUser>);
  qc.setQueryData(["session"], { signed_in: true, user: "alice" });
  await screen.findByText(/Recent · WP-2/);
  onlineManager.setOnline(false);
  await act(async () => { await qc.invalidateQueries({ queryKey: ["packages"] }); });
  expect(qc.getQueryState(["packages"])?.fetchStatus).toBe("paused");
  await waitFor(() => expect(screen.queryByText(/Recent · WP-2/)).toBeNull());
  expect(screen.getByText("Card WP-2")).toBeTruthy();
  qc.clear();
});
