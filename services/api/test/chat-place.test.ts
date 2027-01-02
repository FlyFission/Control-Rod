import { afterAll, beforeAll, expect, it } from "vitest";
import { type Harness, ORIGIN, VirtualAuthenticator, registerWithInvitation, signIn, startHarness } from "./harness.js";

/** Chats are grouped by project on the server, so every computer shows the same groups. */
let h: Harness;
let owner: string;
let peer: string;
const key = new VirtualAuthenticator();
type Json = Record<string, any>;

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = owner) =>
  h.app.inject({ method, url, headers: { cookie, origin: ORIGIN }, ...(payload ? { payload } : {}) });
const admin = async (name: string, payload: object) => {
  const o = await call("POST", `/admin/commands/${name}/options`, { payload });
  const r = await call("POST", `/admin/commands/${name}`, { payload, assertion: key.assert(o.json().options) });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
beforeAll(async () => {
  h = await startHarness({ chat: { model: "fixture", provider: async function* () { yield "Words"; } } });
  owner = await signIn(h.app, key);
  peer = await registerWithInvitation(h.app, (await admin("member.enroll", { user_name: "reviewer" })).invitation.token, new VirtualAuthenticator());
}, 120_000);
afterAll(async () => h?.stop());

async function asked(cookie = owner) {
  const { id } = (await call("POST", "/chat/threads", {}, cookie)).json();
  const { turnId } = (await call("POST", `/chat/threads/${id}/turns`, { question: "What next?", requestKey: "a" }, cookie)).json();
  await call("GET", `/chat/turns/${turnId}/events`, undefined, cookie);
  return { thread: id as string, turn: turnId as string };
}
const placeOf = async (id: string) => ((await call("GET", "/chat/threads")).json().threads as Json[]).find((t) => t.id === id)?.place;

it("files a chat once, in a project of this organization, and lists it with its place", async () => {
  const project = "prj_chat";
  await h.admin.query("insert into projects (body) values ($1)", [{ id: project, org_id: "org_local", name: "Chat", status: "active" }]);
  const main = await asked();
  expect(await placeOf(main.thread)).toBeUndefined();
  const place = { mode: "software", project };
  const put = (id: string, body: object, cookie = owner) => call("PUT", `/chat/threads/${id}/place`, body, cookie);
  expect((await put(main.thread, { ...place, project: "prj_missing" })).statusCode).toBe(404);
  expect((await put(main.thread, place)).json()).toEqual(place);
  // Filing again never moves it.
  expect((await put(main.thread, { mode: "capital-projects" })).json()).toEqual(place);
  expect(await placeOf(main.thread)).toEqual(place);

  const side = await asked();
  expect((await put(side.thread, { ...place, origin: { thread: main.thread, turn: "missing" } })).statusCode).toBe(404);
  expect((await put(side.thread, { ...place, origin: side })).statusCode).toBe(400);
  const linked = { ...place, origin: main };
  expect((await put(side.thread, linked)).json()).toEqual(linked);
  expect(await placeOf(side.thread)).toEqual(linked);
});

it("refuses another person's chat, another person's request and anything but IDs", async () => {
  const mine = await asked();
  const theirs = await asked(peer);
  const place = { mode: "software" };
  expect((await call("PUT", `/chat/threads/${theirs.thread}/place`, place)).statusCode).toBe(404);
  expect((await call("PUT", `/chat/threads/${mine.thread}/place`, { ...place, origin: theirs })).statusCode).toBe(404);
  for (const bad of [{}, { mode: "office" }, { ...place, title: "private" }, { ...place, origin: { thread: theirs.thread } }]) {
    expect((await call("PUT", `/chat/threads/${mine.thread}/place`, bad)).statusCode).toBe(400);
  }
  expect(await placeOf(mine.thread)).toBeUndefined();
});
