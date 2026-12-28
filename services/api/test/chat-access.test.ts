import { expect, test } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createOrganization, setStatus } from "../src/tenancy.js";
import {
  CLI_TOKEN,
  DAEMON_TOKEN,
  ORIGIN,
  registerWithInvitation,
  signIn,
  startHarness,
  VirtualAuthenticator,
} from "./harness.js";

test("private Chat stays private through enrollment, concurrent organizations, revocation and an emergency stop", async () => {
  const webDir = mkdtempSync(join(tmpdir(), "chat-app-"));
  writeFileSync(join(webDir, "index.html"), "<html><head></head><body>test</body></html>");
  let calls = 0;
  const h = await startHarness({
    webDir,
    chat: {
      model: "fixture",
      provider: async function* (_, messages, signal) {
        calls++;
        yield "Initial words";
        if (messages.at(-1)?.content.includes("wait")) {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve();
            else signal.addEventListener("abort", () => resolve(), { once: true });
          });
          yield "Late text";
        }
      },
    },
  });
  try {
    const key = new VirtualAuthenticator();
    const owner = await signIn(h.app, key);
    const get = (url: string, cookie = owner) => h.app.inject({ url, headers: { cookie } });
    const post = (url: string, payload: object = {}, cookie = owner) =>
      h.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload });
    const signed = async (action: string, payload: object) => {
      const path = "/admin/commands/" + action;
      const o = await post(path + "/options", { payload });
      expect(o.statusCode, o.body).toBe(200);
      const result = await post(path, { payload, assertion: key.assert(o.json().options) });
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    };
    const top = await h.app.inject({ url: "/", headers: { accept: "text/html" } });
    expect(top.headers.location).toBe("/?launch=1");
    for (const path of ["/?launch=1", "/chat", "/board", "/index.html"]) {
      const page = await h.app.inject({ url: path, headers: { accept: "text/html" } });
      expect(page.body).toContain('<meta name="controlrod-chat" content="enabled">');
      expect(page.body).not.toContain("fixture");
    }
    const invitation = await signed("member.enroll", { user_name: "reviewer" });
    const peer = await registerWithInvitation(h.app, invitation.invitation.token, new VirtualAuthenticator());
    const { id } = (await post("/chat/threads")).json();
    const url = "/chat/threads/" + id;
    const { turnId } = (await post(url + "/turns", { question: "private-canary", requestKey: "a" })).json();
    const turn = "/chat/turns/" + turnId;
    expect((await get(turn + "/events")).body).toContain("completed");
    const proposal = (
      await post("/chat/briefs/" + id + "/proposals", { turnId, title: "review", body: "private-canary" })
    ).json();
    expect((await get("/chat/threads", peer)).json().threads).toEqual([]);
    for (const route of [url, url + "/attempts/a", turn, turn + "/events"]) {
      const r = await get(route, peer);
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toContain("private-canary");
    }
    expect((await post("/chat/proposals/" + proposal.id + "/withdraw", {}, peer)).statusCode).toBe(404);
    expect((await post(turn + "/cancel", {}, peer)).statusCode).toBe(404);
    for (const token of [CLI_TOKEN, DAEMON_TOKEN]) {
      const r = await h.app.inject({ url, headers: { authorization: "Bearer " + token } });
      expect(r.statusCode).toBe(401);
    }
    const code = (await post("/chat/devices")).json().token;
    const redeem = async () =>
      h.app.inject({
        method: "POST",
        url: "/chat/devices/exchange",
        headers: { authorization: "Bearer " + code, "sec-fetch-site": "none" },
        payload: {},
      });
    const grant = (await redeem()).json().token;
    const device = { authorization: "Bearer " + grant, "sec-fetch-site": "none" };
    const pending = (
      await h.app.inject({
        method: "POST",
        url: url + "/turns",
        headers: device,
        payload: { question: "wait on device", requestKey: "b" },
      })
    ).json();
    const active = "/chat/turns/" + pending.turnId;
    await expect.poll(async () => (await get(active)).json().answer).toBe("Initial words");
    await h.app.inject({ method: "DELETE", url: "/chat/devices", headers: { cookie: owner, origin: ORIGIN } });
    await expect.poll(async () => (await get(active)).json().state).toBe("cancelled");
    expect((await get(active)).body).not.toContain("Late text");
    expect((await h.app.inject({ url: active, headers: device })).statusCode).toBe(401);
    const running = (await post(url + "/turns", { question: "wait for emergency stop", requestKey: "c" })).json();
    const interrupted = "/chat/turns/" + running.turnId;
    await expect.poll(async () => (await get(interrupted)).json().answer).toBe("Initial words");
    await signed("scram.pull", { scope: "organization", reason: "Chat test" });
    await expect.poll(async () => (await get(interrupted)).json().state).toBe("cancelled");
    expect((await post(url + "/turns", { question: "new", requestKey: "d" })).statusCode).toBe(409);
    expect(calls).toBe(3);
    const system = { kind: "system" as const, id: "control-plane" };
    const tx = await h.admin.connect();
    try {
      await tx.query("begin");
      await createOrganization(tx, { id: "org_second", name: "Other", status: "active" }, system);
      await tx.query("commit");
      expect((await get(url)).statusCode).toBe(200);
      await tx.query("begin");
      await setStatus(tx, "organization", "org_local", "suspended", system, "Suspend during pilot");
      await tx.query("commit");
      expect((await get(url)).statusCode).toBe(401);
      expect((await get(turn + "/events")).statusCode).toBe(401);
    } finally {
      await tx.query("rollback");
      tx.release();
    }
  } finally {
    await h.stop();
    rmSync(webDir, { recursive: true, force: true });
  }
}, 120000);
