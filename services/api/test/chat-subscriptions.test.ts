import { afterAll, beforeAll, expect, test } from "vitest";
import type { Message } from "../src/chat/local.js";
import { ORIGIN, restartedApp, signIn, startHarness, VirtualAuthenticator, type Harness } from "./harness.js";

const providers = ["codex", "claude", "opencode-go/kimi-k3"];
const calls: { model: string; messages: Message[] }[] = [];
let h: Harness, cookie: string, thread: string;
const solo = { question: "Explain inertia", parentTurnId: null, destinations: ["codex"], requestKey: "one" };
beforeAll(async () => {
  h = await startHarness({
    chat: {
      model: "codex",
      challenger: "claude",
      owner: "ben",
      providers,
      provider: async function* (model, messages, signal) {
        calls.push({ model, messages });
        yield "first";
        if (messages.at(-1)!.content.includes("stop early")) {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve();
            else signal.addEventListener("abort", () => resolve(), { once: true });
          });
          return;
        }
        if (messages.at(-1)!.content.includes("broken")) throw Error("private provider detail");
        yield " answer";
      },
    },
  });
  cookie = await signIn(h.app, new VirtualAuthenticator());
  thread = "threads/" + (await post("threads", {}, 200)).id;
});
afterAll(async () => {
  await h?.stop();
});
async function post(url: string, payload: Record<string, unknown>, status = 202) {
  const r = await h.app.inject({ url: "/chat/" + url, method: "POST", headers: { cookie, origin: ORIGIN }, payload });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}
async function get(url: string) {
  const r = await h.app.inject({ url: "/chat/" + url, headers: { cookie } });
  expect(r.statusCode, r.body).toBe(200);
  return r;
}
async function send(payload: Record<string, unknown>) {
  const { turnId } = await post(thread + "/turns", payload);
  expect((await get("turns/" + turnId + "/events")).body).toContain("finished");
  return (await get("turns/" + turnId)).json();
}
test("requires explicit external destinations, owner and branch selection", async () => {
  expect((await get("capabilities")).json()).toMatchObject({ cost: "subscription", providers });
  for (const bad of [
    { destinations: undefined },
    { destinations: ["agy"] },
    { seat: "primary" },
    { parentTurnId: undefined },
    { destinations: ["claude", "codex"] },
    { depth: "council" },
    { depth: "council", destinations: ["codex", "codex"] },
  ])
    await post(thread + "/turns", { ...solo, ...bad }, 400);
  expect(calls).toHaveLength(0);
});
test("replay cannot redirect, second opinions are blind and quick history is scoped", async () => {
  const a = await send(solo);
  expect(a).toMatchObject({ answer: "first answer", destinations: ["codex"] });
  await send(solo);
  await post(thread + "/turns", { ...solo, destinations: ["claude"] }, 409);
  expect(calls).toHaveLength(1);
  const second = { ...solo, requestKey: "second", parentTurnId: a.turnId, challengeOf: a.turnId };
  await post(thread + "/turns", second, 409);
  expect((await send({ ...second, destinations: ["claude"] })).model).toBe("claude");
  expect(calls.at(-1)!.messages).toHaveLength(2);
  await send({ ...solo, requestKey: "follow", parentTurnId: a.turnId });
  expect(calls.at(-1)!.messages).toHaveLength(4);
  await send({ ...solo, requestKey: "other", parentTurnId: a.turnId, destinations: ["claude"] });
  expect(calls.at(-1)!.messages).toHaveLength(2);
});
test("ordered blind panel, no implicit judge or retry on failure", async () => {
  const panel = { ...solo, depth: "council", requestKey: "group", destinations: [...providers].reverse() };
  const start = calls.length;
  const t = await send(panel);
  expect(t).toMatchObject({ model: panel.destinations[0], seats: panel.destinations, state: "completed" });
  expect(calls.slice(start).map((c) => c.model)).toEqual(panel.destinations);
  expect(calls.slice(start).every((c) => c.messages.length === 2)).toBe(true);
  expect(t.answer).not.toContain("local runtime");
  const failed = await send({ ...panel, question: "broken", requestKey: "fail" });
  expect(failed.state).toBe("failed");
  expect(JSON.stringify(failed)).not.toContain("private provider");
  expect(calls.length).toBe(start + 4);
});

test("a TSV never leaves the host even on a plan profile", async () => {
  const count = calls.length;
  const body = {
    question: "Length of P-1?",
    requestKey: "table",
    sources: [{ title: "sample.tsv", text: "Line\tLength [m]\tStyle\nP-1\t002.50\tA\nP-11\t11\tB" }],
  };
  await post(thread + "/turns", { ...body, destinations: ["claude"], parentTurnId: null }, 400);
  const t = await send(body);
  expect(t.lookup).toBe(true);
  expect(t.destinations).toBeUndefined();
  expect(calls).toHaveLength(count);
});
test("stop while streaming from the first provider prevents later calls", async () => {
  const start = calls.length;
  const { turnId } = await post(thread + "/turns", {
    ...solo,
    question: "stop early",
    depth: "council",
    requestKey: "stop",
    destinations: providers,
  });
  for (let i = 0; i < 100; i++) {
    if ((await get("turns/" + turnId)).json().answer.includes("first")) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect((await post("turns/" + turnId + "/cancel", {}, 200)).state).toBe("cancelled");
  expect((await get("turns/" + turnId + "/events")).body).toContain("cancelled");
  expect(calls.length).toBe(start + 1);
});
test("an account name mismatch denies even capability discovery", async () => {
  const other = restartedApp(h.db, process.cwd() + "/../..", {
    model: "codex",
    providers: ["codex"],
    owner: "other",
    provider: async function* () {
      yield "unexpected";
    },
  });
  try {
    expect((await other.inject({ url: "/chat/capabilities", headers: { cookie } })).statusCode).toBe(401);
  } finally {
    await other.close();
  }
});
test("a local tag sharing the provider name cannot supply history or challenge material", async () => {
  const local = restartedApp(h.db, process.cwd() + "/../..", {
    model: "codex",
    challenger: "claude",
    provider: async function* () {
      yield "private local answer";
    },
  });
  try {
    const { turnId } = (
      await local.inject({
        url: "/chat/" + thread + "/turns",
        method: "POST",
        headers: { cookie, origin: ORIGIN },
        payload: { question: "local private", requestKey: "local" },
      })
    ).json();
    expect((await get("turns/" + turnId + "/events")).body).toContain("completed");
    await post(
      thread + "/turns",
      { ...solo, requestKey: "local-alt", question: "local private", challengeOf: turnId, destinations: ["claude"] },
      409,
    );
    await send({ ...solo, requestKey: "public", parentTurnId: turnId });
    expect(calls.at(-1)!.messages).toHaveLength(2);
    expect(JSON.stringify(calls.at(-1))).not.toContain("private");
  } finally {
    await local.close();
  }
});
test("a different Go model after restart cannot act as a separate provider", async () => {
  const t = await send({ ...solo, requestKey: "before", destinations: [providers[2]] });
  const model = "opencode-go/glm-5.3";
  const updated = restartedApp(h.db, process.cwd() + "/../..", {
    model,
    providers: [model],
    owner: "ben",
    provider: async function* () {
      yield "unexpected";
    },
  });
  try {
    const r = await updated.inject({
      url: "/chat/" + thread + "/turns",
      method: "POST",
      headers: { cookie, origin: ORIGIN },
      payload: { ...solo, challengeOf: t.turnId, requestKey: "after", destinations: [model] },
    });
    expect(r.statusCode).toBe(409);
  } finally {
    await updated.close();
  }
});

test("a Gemini alias cannot start a panel, receive evidence or trigger a partial dispatch", async () => {
  const basis = await send({
    ...solo,
    requestKey: "gemini-basis",
    question: "What does the checklist require?",
    depth: "grounded",
    sources: [{ title: "checklist.txt", text: "The checklist requires a signed release record." }],
  });
  expect(basis.state).toBe("completed");
  expect(basis.citations.length).toBeGreaterThan(0);
  const count = calls.length;
  for (const alias of ["agy", "antigravity", "gemini-cli", "gemini"]) {
    const attempt = { question: basis.question, parentTurnId: basis.parentTurnId };
    await post(
      thread + "/turns",
      { ...attempt, requestKey: "panel-" + alias, depth: "council", destinations: ["codex", alias] },
      400,
    );
    await post(
      thread + "/turns",
      { ...attempt, requestKey: "challenge-" + alias, challengeOf: basis.turnId, destinations: [alias] },
      400,
    );
  }
  expect(calls).toHaveLength(count);
  const turns = (await get(thread)).json().turns;
  expect(turns.at(-1).turnId).toBe(basis.turnId);
});
