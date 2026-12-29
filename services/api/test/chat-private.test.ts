import { afterAll, beforeAll, expect, test } from "vitest";
import { restartedApp, startHarness, signIn, VirtualAuthenticator, ORIGIN, type Harness } from "./harness.js";
import { ChatFailure, type Message } from "../src/chat/local.js";
let h: Harness, cookie: string;
const packets: Message[][] = [];
let resume: () => void;
const held = new Promise<void>((r) => {
  resume = r;
});
beforeAll(async () => {
  h = await startHarness({
    chat: {
      model: "local",
      challenger: "second",
      provider: async function* (_m, messages, signal) {
        packets.push(messages);
        if (_m === "second" && messages.at(-1)?.content.includes("empty response probe")) {
          yield " ";
          yield "\n";
          return;
        }
        yield "First useful words";
        const q = messages.at(-1)?.content ?? "";
        if (q.includes("slow")) await held;
        if (q.includes("cancel"))
          await new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));
        yield " and the rest.";
      },
    },
  });
  cookie = await signIn(h.app, new VirtualAuthenticator());
});
afterAll(async () => {
  resume();
  await h?.stop();
});
const post = (url: string, payload: Record<string, unknown> = {}) =>
  h.app.inject({ method: "POST", url: "/chat/" + url, headers: { cookie, origin: ORIGIN }, payload });
const read = (url: string) => h.app.inject({ method: "GET", url: "/chat/" + url, headers: { cookie } });
const exchange = (code: string) =>
  h.app.inject({
    url: "/chat/devices/exchange",
    method: "POST",
    headers: { authorization: "Bearer " + code, "sec-fetch-site": "none" },
    payload: {},
  });
async function open() {
  const r = await post("threads");
  expect(r.statusCode, r.body).toBe(200);
  return r.json().id as string;
}
test("a real HTTP reader sees the first frame before the delayed provider may finish", async () => {
  const id = await open();
  const req = { question: "slow", requestKey: "a" };
  const url = "threads/" + id + "/turns";
  const [a, b] = await Promise.all([post(url, req), post(url, req)]);
  expect(a.statusCode, a.body).toBe(202);
  expect(a.json()).toEqual(b.json());
  const turn = a.json().turnId;
  const base = await h.app.listen({ host: "127.0.0.1", port: 0 });
  const response = await fetch(base + "/chat/turns/" + turn + "/events?after=0", {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  const reader = response.body!.getReader(),
    dec = new TextDecoder();
  let got = "";
  while (!got.includes("First useful words")) {
    const { done, value } = await reader.read();
    expect(done).toBe(false);
    got += dec.decode(value);
  }
  expect(got).not.toContain("finished");
  resume();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += dec.decode(value);
  }
  expect(got).toContain("completed");
  expect(packets).toHaveLength(1);
  expect((await post(url, { ...req, question: "changed" })).statusCode).toBe(409);
  const replay = await read("turns/" + turn + "/events?after=2");
  expect(replay.body).not.toContain("First useful words");
  expect(replay.body).toContain("finished");
});
test("a held proposal never creates work, and an independent challenge omits prior answers", async () => {
  const counts = async () =>
    (
      await h.db.query(
        "select (select count(*) from captures) c,(select count(*) from runs) r,(select count(*) from packages) p",
      )
    ).rows;
  const before = await counts();
  const id = await open(),
    question = "When is quarterly inspection required?";
  const body = { question, requestKey: "b", sources: [{ title: "Policy", text: "Inspection is required quarterly." }] };
  const first = (await post("threads/" + id + "/turns", body)).json().turnId;
  expect((await read("turns/" + first + "/events")).body).toContain("quarterly");
  const second = await post("threads/" + id + "/turns", { question, challengeOf: first, requestKey: "c" });
  expect(second.statusCode, second.body).toBe(202);
  await read("turns/" + second.json().turnId + "/events");
  expect(packets.at(-1)).toEqual(packets.at(-2));
  expect(JSON.stringify(packets.at(-1))).not.toContain("First useful words");
  const hold = () => post("briefs/" + id + "/proposals", { turnId: first, title: "Review", body: "Check the source." });
  const [one, two] = await Promise.all([hold(), hold()]);
  expect(one.json()).toEqual(two.json());
  expect(one.json().state).toBe("held");
  expect((await post("proposals/" + one.json().id + "/withdraw")).json().state).toBe("withdrawn");
  expect(await counts()).toEqual(before);
});
test("cancellation fences late deltas and actor-only terminal grants can be revoked", async () => {
  const id = await open();
  const result = await post("threads/" + id + "/turns", { question: "cancel", requestKey: "d" });
  const tid = result.json().turnId;
  await expect.poll(async () => (await read("turns/" + tid)).json().answer).toBe("First useful words");
  await post("turns/" + tid + "/cancel");
  const frames = await read("turns/" + tid + "/events");
  expect(frames.body).toContain("cancelled");
  expect(frames.body).not.toContain("and the rest");
  const code = (await post("devices")).json().token;
  expect((await h.app.inject({ url: "/chat/threads", headers: { authorization: "Bearer " + code } })).statusCode).toBe(
    401,
  );
  const responses = await Promise.all([exchange(code), exchange(code)]);
  expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 401]);
  const token = responses.find((r) => r.statusCode === 200)!.json().token;
  expect(token).not.toBe(code);
  expect((await exchange(token)).statusCode).toBe(401);
  const terminal = () => h.app.inject({ url: "/chat/threads/" + id, headers: { authorization: "Bearer " + token } });
  expect((await terminal()).statusCode).toBe(200);
  expect((await h.app.inject({ url: "/chat/threads/" + id })).statusCode).toBe(401);
  await h.app.inject({ method: "DELETE", url: "/chat/devices", headers: { cookie, origin: ORIGIN } });
  expect((await terminal()).statusCode).toBe(401);
});

test("Council is explicit, sends the same evidence to two fresh local passes and has no code authority", async () => {
  const id = await open();
  const url = "threads/" + id + "/turns";
  const start = packets.length;
  const res = await post(url, { question: "What is release readiness?", depth: "council", requestKey: "seat" });
  expect(res.statusCode, res.body).toBe(202);
  const output = await read("turns/" + res.json().turnId + "/events");
  expect(output.body).toContain("**local**");
  expect(output.body).toContain("**second**");
  expect(packets.length - start).toBe(2);
  expect(packets.at(-1)).toEqual(packets.at(-2));
  expect((await post(url, { question: "hi", depth: "research", requestKey: "no" })).statusCode).toBe(400);
  expect((await post(url, { question: "hi", requestKey: "bad", org: "another" })).statusCode).toBe(400);
  expect(
    (await h.app.inject({ method: "DELETE", url: "/chat/threads/" + id, headers: { cookie, origin: ORIGIN } }))
      .statusCode,
  ).toBe(200);
  expect((await read("threads/" + id)).statusCode).toBe(404);
});

test("startup retains a partial answer, invalidates grants and never repeats work", async () => {
  const id = await open();
  const req = { question: "resume", requestKey: "restore" };
  const { turnId } = (await post("threads/" + id + "/turns", req)).json();
  await read("turns/" + turnId + "/events");
  const grant = (await exchange((await post("devices")).json().token)).json().token;
  const prior = (await read("turns/" + turnId)).json();
  // Reproduce a committed prefix with no terminal event after a local process is lost.
  await h.admin.query(
    `update chat_turns set payload=payload || jsonb_build_object(
    'state','running','events',(payload->'events') - -1, 'seq',(payload->>'seq')::integer-1)
    where id=$1`,
    [turnId],
  );
  let calls = 0;
  const replacement = restartedApp(h.db, process.cwd() + "/../..", {
    model: "local",
    provider: async function* () {
      calls++;
      yield "unexpected";
    },
  });
  try {
    const base = "/chat/turns/" + turnId;
    expect((await replacement.inject({ url: base, headers: { authorization: "Bearer " + grant } })).statusCode).toBe(
      401,
    );
    const r = await replacement.inject({ url: base, headers: { cookie } });
    expect(r.json()).toMatchObject({ answer: prior.answer, state: "interrupted", seq: prior.seq });
    const tail = await replacement.inject({ url: base + "/events?after=" + (prior.seq - 1), headers: { cookie } });
    expect(tail.body).toContain("interrupted");
    const duplicate = await replacement.inject({
      method: "POST",
      url: "/chat/threads/" + id + "/turns",
      payload: req,
      headers: { cookie, origin: ORIGIN },
    });
    expect(duplicate.json()).toEqual({ turnId });
    expect(calls).toBe(0);
  } finally {
    await replacement.close();
  }
});

test("one actor cannot overrun the three-turn limit under concurrent submissions", async () => {
  const urls = (await Promise.all([open(), open(), open(), open()])).map((id) => "threads/" + id + "/turns");
  const attempts = await Promise.all(urls.map((url) => post(url, { question: "cancel", requestKey: "contend" })));
  expect(attempts.map((r) => r.statusCode).sort()).toEqual([202, 202, 202, 409]);
  await Promise.all(
    attempts.filter((r) => r.statusCode === 202).map((r) => post("turns/" + r.json().turnId + "/cancel")),
  );
});

test("foreign thread, turn, replay, cancel and proposal reads are hidden from the signed-in actor", async () => {
  const id = await open();
  const { turnId } = (await post("threads/" + id + "/turns", { question: "other", requestKey: "foreign" })).json();
  await read("turns/" + turnId + "/events");
  const hold = (await post("briefs/" + id + "/proposals", { turnId, title: "Held", body: "Private" })).json();
  // A different active member could own an otherwise identical thread.
  await h.admin.query(
    "insert into chat_threads(id,org,member) select 'other-thread',org,'other-member' from chat_threads where id=$1",
    [id],
  );
  await h.admin.query(
    "insert into chat_turns(id,thread,org,member,request_key,fingerprint,payload) select 'other-turn','other-thread',org,'other-member',request_key,fingerprint,payload from chat_turns where id=$1",
    [turnId],
  );
  await h.admin.query("update chat_holds set thread='other-thread',turn_id='other-turn' where id=$1", [hold.id]);
  for (const path of [
    "threads/other-thread",
    "threads/other-thread/attempts/foreign",
    "turns/other-turn",
    "turns/other-turn/events",
  ])
    expect((await read(path)).statusCode).toBe(404);
  expect((await post("turns/other-turn/cancel")).statusCode).toBe(404);
  expect((await post("proposals/" + hold.id + "/withdraw")).statusCode).toBe(404);
});

test("named table lookups preserve units, cells and leading zeros with no model call", async () => {
  const id = await open();
  const url = "threads/" + id + "/turns";
  const sources = [{ title: "sample.tsv", text: "Line\tLength [m]\tStyle\nP-1\t002.50\tA\nP-11\t11\tB" }];
  const before = packets.length;
  const result = await post(url, { question: "Length of P-1?", requestKey: "tsv", sources });
  expect(result.statusCode, result.body).toBe(202);
  const { turnId } = result.json();
  await read("turns/" + turnId + "/events");
  const turn = (await read("turns/" + turnId)).json();
  expect(turn.answer.trim()).toBe("P-1 · Length [m] = 002.50 [1]");
  expect(turn.citations).toMatchObject([{ locator: "R2C2", unit: "m", quote: "002.50" }]);
  expect((await post(url, { question: "Length of P?", requestKey: "vague", sources })).statusCode).toBe(400);
  expect(packets).toHaveLength(before);
});

test("Auto compares several sources once and a solo seat override applies only to the chosen turn", async () => {
  const id = await open();
  const url = "threads/" + id + "/turns";
  const question = "Compare these release checks";
  const before = packets.length;
  const sources = [
    { title: "A", text: Array.from({ length: 10 }, (_, i) => "release checks " + i).join("\n") },
    { title: "B", text: "release delayed" },
  ];
  const one = (await post(url, { question, sources, requestKey: "auto", seat: "challenger" })).json();
  await read("turns/" + one.turnId + "/events");
  const t = (await read("turns/" + one.turnId)).json();
  expect(t).toMatchObject({ depth: "research", model: "second", state: "completed" });
  expect(t.citations[1].title).toBe("B");
  expect(packets.length - before).toBe(1);
  const two = (await post(url, { question, challengeOf: one.turnId, requestKey: "check" })).json();
  await read("turns/" + two.turnId + "/events");
  expect((await read("turns/" + two.turnId)).json().model).toBe("local");
  expect(packets.at(-1)).toEqual(packets.at(-2));
  const three = (await post(url, { question: "hello", requestKey: "default" })).json();
  await read("turns/" + three.turnId + "/events");
  expect((await read("turns/" + three.turnId)).json()).toMatchObject({ depth: "quick", model: "local" });
  expect(packets.length - before).toBe(3);
  for (const bad of [
    { depth: null },
    { sources: null },
    { parentTurnId: 42 },
    { challengeOf: "" },
    { depth: "council", seat: "primary" },
    { seat: "unknown" },
    { challengeOf: one.turnId, seat: "challenger" },
  ]) {
    expect((await post(url, { question, requestKey: "bad", ...bad })).statusCode).toBe(400);
  }
  expect(packets.length - before).toBe(3);
});

test("equivalent reordered requests replay, and another model picks up the same conversation", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const one = await post(url, { question: "primary context", requestKey: "one" });
  expect(one.statusCode, one.body).toBe(202);
  await read("turns/" + one.json().turnId + "/events");
  const same = await post(url, { requestKey: "one", question: "primary context" });
  expect(same.json()).toEqual(one.json());
  const different = await post(url, { requestKey: "one", question: "primary context", seat: "challenger" });
  expect(different.statusCode).toBe(409);
  const next = await post(url, { requestKey: "two", question: "new", seat: "challenger" });
  await read("turns/" + next.json().turnId + "/events");
  expect(packets.at(-1)!.slice(1)).toEqual([
    { role: "user", content: "primary context" },
    { role: "assistant", content: "First useful words and the rest." },
    { role: "user", content: "new" },
  ]);
  expect((await read("turns/" + one.json().turnId + "/events?after=1.0")).statusCode).toBe(400);
});

test("an evidence miss is never attributed to a model or offered as a challenge", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const question = "ziggurat";
  const before = packets.length;
  const sources = [{ title: "Memo", text: "Inspection frequency" }];
  const result = await post(url, { question, requestKey: "miss", sources });
  expect(result.statusCode).toBe(202);
  const turnId = result.json().turnId;
  expect((await read("turns/" + turnId + "/events")).body).not.toContain("Waiting for local model");
  expect((await read("turns/" + turnId)).json()).toMatchObject({
    state: "completed", model: "Source check", citations: [], reason: "No matching passages. No model call.",
  });
  expect((await post(url, { question, challengeOf: turnId, requestKey: "challenge" })).statusCode).toBe(409);
  expect(packets).toHaveLength(before);
});

test("a completed Council requires actual text from both models", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const result = await post(url, { question: "empty response probe", requestKey: "blank", depth: "council" });
  const path = "turns/" + result.json().turnId;
  await read(path + "/events");
  expect((await read(path)).json()).toMatchObject({ state: "failed", answer: expect.stringContaining("First useful words") });
});

test("a stopped answer stays in the conversation, so the next question can build on it", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const first = (await post(url, { question: "please cancel this", requestKey: "s1" })).json().turnId;
  await expect.poll(async () => (await read("turns/" + first)).json().answer).toBe("First useful words");
  await post("turns/" + first + "/cancel");
  const next = (await post(url, { question: "continue", requestKey: "s2" })).json().turnId;
  await read("turns/" + next + "/events");
  expect(packets.at(-1)!.slice(1)).toEqual([
    { role: "user", content: "please cancel this" },
    { role: "assistant", content: "First useful words" },
    { role: "user", content: "continue" },
  ]);
});

test("everyday words such as latest or this report are ordinary questions, sent as typed", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const question = "What is the latest thinking on this report format?";
  const r = await post(url, { question, requestKey: "plain" });
  expect(r.statusCode, r.body).toBe(202);
  await read("turns/" + r.json().turnId + "/events");
  expect(packets.at(-1)!.at(-1)).toEqual({ role: "user", content: question });
  expect(packets.at(-1)![0]!.content).not.toMatch(/passage|evidence/i);
});

test("asking for a summary sends the whole attached text, in order", async () => {
  const url = "threads/" + (await open()) + "/turns";
  const text = Array.from({ length: 400 }, (_, i) => `Line ${i + 1} of the memo.`).join("\n");
  const r = await post(url, { question: "Summarize this", requestKey: "whole", sources: [{ title: "Memo", text }] });
  await read("turns/" + r.json().turnId + "/events");
  const { passages } = JSON.parse(packets.at(-1)!.at(-1)!.content);
  expect(passages.length).toBeGreaterThan(1);
  expect(passages.map((p: { quote: string }) => p.quote).join("\n")).toBe(text);
  // The locator names the line each passage starts on.
  for (const p of passages) expect(p.quote.split("\n")[0]).toBe(`Line ${p.location.slice(1)} of the memo.`);
});

test("a failure says what to do about it", async () => {
  const id = await open();
  const app = restartedApp(h.db, process.cwd() + "/../..", {
    model: "",
    detect: async () => "found",
    provider: async function* (model) {
      yield "Started with " + model;
      throw new ChatFailure("Start the model server.");
    },
  });
  const inject = (url: string, payload?: object) =>
    app.inject({ url: "/chat/" + url, method: payload ? "POST" : "GET", headers: { cookie, origin: ORIGIN }, ...(payload ? { payload } : {}) });
  try {
    expect((await inject("capabilities")).json()).toMatchObject({ enabled: true, model: "found" });
    const { turnId } = (await inject("threads/" + id + "/turns", { question: "hi", requestKey: "f" })).json();
    const events = (await inject("turns/" + turnId + "/events")).body;
    expect(events).toContain("Start the model server.");
    expect((await inject("turns/" + turnId)).json()).toMatchObject({ state: "failed", answer: "Started with found", reason: "Start the model server." });
  } finally {
    await app.close();
  }
});
