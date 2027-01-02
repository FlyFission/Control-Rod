import { beforeEach, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import type { Filing } from "./client.js";
import { fileNewThread, useHistory } from "./history.js";
import { families, forgetThread, learnPlaces, placement, rememberThread } from "./threads.js";

const scope = (project: string) => JSON.stringify(["software", project]);
const user = "reader";
const here = { user, scope: scope("prj_a") };
const origin = { thread: "main", turn: "request" };
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  for (const id of ["main", "side", "old", "gone"]) forgetThread(here, id, undefined);
});

/** A server that keeps places, and refuses a link to a request it no longer has. */
function places(stored: Record<string, Filing>, lost = false) {
  const sent: [string, Filing][] = [];
  server.use(
    http.get("*/chat/threads", () => HttpResponse.json({ threads: ["main", "side", "old", "gone"].map(id => ({ id, title: id, ...(stored[id] ? { place: stored[id] } : {}) })) })),
    http.put("*/chat/threads/:id/place", async ({ params, request }) => {
      const id = String(params["id"]), body = await request.json() as Filing;
      sent.push([id, body]);
      if (lost && body.origin) return HttpResponse.json({ code: "not-found", message: "Chat item unavailable." }, { status: 404 });
      return HttpResponse.json(stored[id] ??= body);
    }),
  );
  return sent;
}
function Page() { return <p>{useHistory().isSuccess ? "ready" : "loading"}</p>; }
const show = async () => {
  await renderPage(<WorkspaceProjectUser value={user}><Page /></WorkspaceProjectUser>);
  await screen.findByText("ready");
};

it("groups chats filed on another computer, and the server wins over this browser", async () => {
  rememberThread({ user, scope: scope("prj_b") }, "main");
  places({ main: { mode: "software", project: "prj_a" }, side: { mode: "software", project: "prj_a", origin } });
  await show();
  const threads = ["side", "main", "old"].map(id => ({ id, title: id }));
  const { rows, other } = families(here, threads);
  expect(rows.map(t => [t.id, t.depth])).toEqual([["main", 0], ["side", 1]]);
  expect(other.map(t => t.id)).toEqual(["old"]);
  expect(placement({ ...here, user: "second" }, "main")).toBeUndefined();
});

it("hands over what only this browser knew, and leaves unfiled chats alone", async () => {
  rememberThread(here, "side", origin);
  const stored: Record<string, Filing> = {};
  const sent = places(stored);
  await show();
  await waitFor(() => expect(Object.keys(stored).sort()).toEqual(["main", "side"]));
  expect(stored["side"]).toEqual({ mode: "software", project: "prj_a", origin });
  expect(sent.map(([id]) => id)).toEqual(["main", "side"]);
});

it("keeps the project when the original request is gone", async () => {
  rememberThread(here, "gone", { thread: "deleted", turn: "x" });
  const stored: Record<string, Filing> = {};
  places(stored, true);
  await show();
  await waitFor(() => expect(stored["gone"]).toEqual({ mode: "software", project: "prj_a" }));
  await waitFor(() => expect(placement(here, "gone")).toMatchObject({ scope: here.scope, origin: undefined }));
});

it("files a new side chat with its parent, and drops the link when the parent lives elsewhere", async () => {
  const stored: Record<string, Filing> = {};
  places(stored);
  expect(await fileNewThread(here, "side", origin)).toBe(true);
  expect(stored).toEqual({ main: { mode: "software", project: "prj_a" }, side: { mode: "software", project: "prj_a", origin } });
  const elsewhere = { user, scope: scope("prj_b") };
  expect(await fileNewThread(elsewhere, "old", origin)).toBe(false);
  expect(stored["old"]).toEqual({ mode: "software", project: "prj_b" });
});

it("keeps the parent's own link when a side chat is opened from an unfiled side chat", async () => {
  rememberThread(here, "side", origin);
  const stored: Record<string, Filing> = {};
  places(stored);
  expect(await fileNewThread(here, "old", { thread: "side", turn: "later" })).toBe(true);
  expect(stored["side"]?.origin).toEqual(origin);
  expect(placement(here, "side")?.origin).toEqual(origin);
});

it("still groups here when the server cannot keep a place", async () => {
  server.use(http.put("*/chat/threads/:id/place", () => HttpResponse.json({ code: "boom", message: "No" }, { status: 500 })));
  rememberThread(here, "main");
  expect(await fileNewThread(here, "main")).toBe(false);
  expect(placement(here, "main")?.scope).toBe(here.scope);
  learnPlaces(user, [{ id: "main" }]);
  expect(placement(here, "main")?.scope).toBe(here.scope);
});
