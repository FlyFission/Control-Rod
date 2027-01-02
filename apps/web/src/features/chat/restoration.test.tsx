import { afterEach, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, createMemoryHistory, useRouterState } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import { ChatSession, useDestinations } from "./session.js";
import { checkInterrupted, resumeKey } from "./restoration.js";
import { chat } from "./client.js";

afterEach(() => {
  document.head.querySelector('meta[name="controlrod-chat"]')?.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const key = resumeKey("reader", "software")!;
function Shell() {
  useDestinations(useRouterState({ select: s => s.location.pathname }));
  return <Outlet />;
}

function launch(state: string, { user = "reader", model = "local", entry = "/?launch=1" } = {}) {
  const marker = document.createElement("meta");
  marker.name = "controlrod-chat";
  marker.content = "enabled";
  document.head.append(marker);
  localStorage.setItem(key, "abc");
  const read = vi.fn();
  const start = vi.spyOn(chat, "start");
  server.use(
    http.get("*/chat/capabilities", () => HttpResponse.json({ enabled: true, model })),
    http.get("*/chat/threads/abc", () => {
      read();
      if (state === "denied") return new HttpResponse(null, { status: 403 });
      return HttpResponse.json({ id: "abc", turns: [
        { turnId: "old", state: "interrupted" }, { turnId: "last", state },
      ] });
    }),
  );
  const root = createRootRoute({ component: () =>
    <WorkspaceProjectUser value={user || undefined}><ChatSession><Shell /></ChatSession></WorkspaceProjectUser> });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [entry] }),
    routeTree: root.addChildren(["/", "/chat", "/chat/$threadId"].map(path =>
      createRoute({ getParentRoute: () => root, path, component: () => null }))),
  });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, read, start };
}

it.each(["running", "interrupted", "cancelled", "completed", "failed", "denied"])(
  "checks only the latest saved turn on launch (%s) and never submits", async state => {
    const { router, read, start } = launch(state);
    const expected = ["running", "interrupted"].includes(state) ? "/chat/abc" : "/chat";
    await waitFor(() => expect(router.state.location.pathname).toBe(expected));
    expect(read).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

// Chat stays closed until someone is signed in, so that launch lands on the Board.
it.each([{ user: "", lands: "/" }, { user: "different", lands: "/chat" }, { model: "", lands: "/chat" }])(
  "skips restoration with no scoped pointer or assistant %j", async ({ lands, ...options }) => {
    const { router, read } = launch("running", options);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(lands);
      expect(router.state.location.searchStr).toBe("");
    });
    expect(read).not.toHaveBeenCalled();
  });

it("does not reopen a chat that is filed under another project", async () => {
  localStorage.setItem("cr.thread.v1:" + JSON.stringify(["reader", "abc"]), JSON.stringify({ scope: '["software","p2"]' }));
  const { router, read } = launch("running");
  await waitFor(() => expect(router.state.location.pathname).toBe("/chat"));
  expect(read).not.toHaveBeenCalled();
});

it.each(["/chat/other", "/?launch=1#runs", "/?launch=1&card=xyz"])("keeps explicit destination %s", async entry => {
  const { router, read } = launch("running", { entry });
  await waitFor(() => expect(router.state.matches.length).toBeGreaterThan(0));
  expect(router.state.location.href).toBe(entry);
  expect(read).not.toHaveBeenCalled();
});

it("bounds launch latency and ignores late results after timeout or navigation", async () => {
  vi.useFakeTimers();
  const result: ReturnType<typeof chat.read> = Promise.resolve({ id: "abc", proposals: [], turns: [
    { turnId: "t", state: "running", seq: 1, answer: "", citations: [], depth: "quick", model: "local",
      question: "Checking", parentTurnId: null, reason: "" },
  ] });
  vi.spyOn(chat, "read").mockReturnValue(result);
  localStorage.setItem(key, "abc");
  const finish = vi.fn();
  checkInterrupted(key, finish)?.();
  checkInterrupted(key, finish);
  vi.advanceTimersByTime(750);
  await result;
  expect(finish).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledWith(undefined);
});

it("ignores invalid IDs and does not follow another tab's updated pointer", async () => {
  const read = vi.spyOn(chat, "read").mockResolvedValue({ id: "abc", proposals: [], turns: [
    { turnId: "t", state: "running", seq: 1, answer: "", citations: [], depth: "quick", model: "local",
      question: "Checking", parentTurnId: null, reason: "" },
  ] });
  const finish = vi.fn();
  localStorage.setItem(key, "..");
  checkInterrupted(key, finish);
  expect(read).not.toHaveBeenCalled();
  localStorage.setItem(key, "abc");
  checkInterrupted(key, finish);
  localStorage.setItem(key, "xyz");
  await Promise.resolve();
  expect(read).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledTimes(2);
  expect(finish).toHaveBeenLastCalledWith(undefined);
});
