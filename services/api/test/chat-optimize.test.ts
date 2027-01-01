import { expect, test } from "vitest";
import { ORIGIN, CLI_TOKEN, DAEMON_TOKEN, registerWithInvitation, signIn, startHarness, VirtualAuthenticator } from "./harness.js";
import { OptimizerError } from "../src/optimizer/engine.js";
import type { Request } from "../src/optimizer/types.js";

test("only the signed-in browser owner can optimize or send a private question, including during SCRAM", async () => {
  const requests: Request[] = [];
  const h = await startHarness({ chat: {
    model: "fixture",
    optimize: async (_owner, input, signal) => {
      requests.push(input);
      if (input.action === "models") throw new Error("sensitive device data");
      if (input.action === "forget") throw new OptimizerError("Unknown saved model");
      if (input.action === "ask") {
        await new Promise<void>(resolve => {
          if (signal.aborted) resolve();
          else signal.addEventListener("abort", () => resolve(), { once: true });
        });
        return { answer: "late reply" };
      }
      return { saved: [] };
    },
  } });
  try {
    const key = new VirtualAuthenticator();
    const owner = await signIn(h.app, key);
    const post = (url: string, payload: object, cookie = owner) =>
      h.app.inject({ method:"POST", url, payload, headers:{origin:ORIGIN,cookie} });
    const signed = async (action: string, payload: object) => {
      const path = "/admin/commands/" + action;
      const options = await post(path + "/options", { payload });
      const result = await post(path, { payload, assertion: key.assert(options.json().options) });
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    };
    const url = "/chat/optimize";
    const payload = { action:"scan" };
    expect((await post(url,payload,"")).statusCode).toBe(401);
    for (const token of [CLI_TOKEN,DAEMON_TOKEN]) {
      const response = await h.app.inject({method:"POST",url,payload,headers:{origin:ORIGIN,authorization:"Bearer "+token}});
      expect(response.statusCode).toBe(401);
    }
    const foreign = await h.app.inject({method:"POST",url,payload,headers:{cookie:owner,origin:"https://other.invalid"}});
    expect(foreign.statusCode).toBe(403);
    const invitation = await signed("member.enroll",{user_name:"reader"});
    const peer = await registerWithInvitation(h.app, invitation.invitation.token, new VirtualAuthenticator());
    expect((await post(url,payload,peer)).statusCode).toBe(403);
    for (const bad of [{action:"peers",url:"https://other.invalid"}, {action:"models",id:"../home"},
      {action:"save",id:"demo"}, {action:"ask",id:"demo",text:"a",files:[]},
      {action:"ask",id:"demo",text:"a".repeat(4001)}, {action:"test",id:"demo",model:"../bad"}])
      expect((await post(url,bad)).statusCode).toBe(400);
    expect(requests).toEqual([]);
    const response = await post(url,payload);
    expect(response.statusCode,response.body).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(requests).toEqual([payload]);
    const failed = await post(url,{action:"models",id:"a"});
    expect(failed.statusCode).toBe(409);
    expect(failed.body).not.toContain("sensitive");
    expect((await post(url,{action:"forget",id:"x"})).body).toContain("Unknown saved model");
    const ask = post(url,{action:"ask",id:"demo",text:"hello"}).then(r=>r);
    await expect.poll(()=>requests.at(-1)?.action).toBe("ask");
    await signed("scram.pull",{scope:"organization",reason:"Test private question cancellation"});
    const stopped = await ask;
    expect(stopped.statusCode).toBe(409);
    expect(stopped.body).not.toContain("late reply");
    expect((await post(url,payload)).statusCode).toBe(409);
    expect(requests).toHaveLength(4);
  } finally { await h.stop(); }
}, 120000);
