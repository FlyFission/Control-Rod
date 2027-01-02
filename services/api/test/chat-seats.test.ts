import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startHarness, signIn, VirtualAuthenticator, ORIGIN, type Harness } from "./harness.js";
import * as files from "../src/chat/files.js";
import { geminiSeat } from "../src/chat/gemini.js";
import { ChatFailure } from "../src/chat/local.js";
import { firstObject, leadsAway, linksIn, samePage, unlink, type Ask, type Part, type Seat } from "../src/chat/seats.js";
import { council, listen, tracksFrom, type Table } from "../src/chat/panel.js";

let h: Harness, cookie: string;
type Asked = Ask & { id: string };
const asked: Asked[] = [];
let script: (ask: Asked) => AsyncIterable<Part>;
const ready = { alpha: true, beta: true, gamma: true, local: true, delta: true, gemini: true };
const seat = (id: keyof typeof ready, name: string, by: string, web = true): Seat => ({
  id,
  name,
  by,
  web,
  place: id === "local" ? "local" : "cloud",
  ...(id === "gamma" ? { room: 40_000, searchOnly: true } : {}),
  ...(id === "alpha" || id === "beta" ? { pictures: true as const } : {}),
  status: async () => (ready[id] ? { ready: true, model: id + "-1" } : { ready: false, note: "Sign in." }),
  ask(ask) {
    asked.push({ ...ask, id });
    return script({ ...ask, id });
  },
});
const says = (id: string) => (id === "alpha" ? "Alpha" : id === "beta" ? "Beta" : "Gamma");
const system = (a: Ask) => a.messages.find((m) => m.role === "system")!.content;
const user = (a: Ask) => a.messages.at(-1)!.content;

beforeAll(async () => {
  const gemini = geminiSeat(".");
  const scripted = seat("gemini", gemini.name, gemini.by);
  h = await startHarness({
    chat: {
      model: "",
      seats: [
        seat("alpha", "Alpha", "Alpha Labs"),
        seat("beta", "Beta", "Beta Labs"),
        seat("gamma", "Gamma", "Gamma Labs"),
        seat("local", "On this computer", "This computer", false),
        seat("delta", "Delta", "Gamma Labs"),
        { ...gemini, status: scripted.status, ask: scripted.ask },
      ],
    },
  });
  cookie = await signIn(h.app, new VirtualAuthenticator());
});
afterAll(() => h?.stop());
const post = (url: string, payload: Record<string, unknown> = {}) =>
  h.app.inject({ method: "POST", url: "/chat/" + url, headers: { cookie, origin: ORIGIN }, payload });
const read = (url: string) => h.app.inject({ method: "GET", url: "/chat/" + url, headers: { cookie } });
let n = 0;
async function ask(body: Record<string, unknown>, thread?: string) {
  const id = thread ?? ((await post("threads")).json().id as string);
  asked.length = 0;
  const r = await post(`threads/${id}/turns`, { requestKey: "k" + n++, question: "Is it so?", ...body });
  if (r.statusCode !== 202) return { status: r.statusCode, error: r.body, thread: id, turn: undefined as any, events: "" };
  const events = (await read(`turns/${r.json().turnId}/events?after=0`)).body;
  return { status: 202, error: "", thread: id, turn: (await read("turns/" + r.json().turnId)).json(), events };
}

test("Chat lists who is at the table and what each one needs", async () => {
  const c = (await read("capabilities")).json();
  expect(c.cost).toBe("subscription");
  expect(c.seats.map((s: any) => [s.id, s.by, s.ready, s.web])).toEqual([
    ["alpha", "Alpha Labs", true, true],
    ["beta", "Beta Labs", true, true],
    ["gamma", "Gamma Labs", true, true],
    ["local", "This computer", true, false],
    ["delta", "Gamma Labs", true, true],
    ["gemini", "Google", true, true],
  ]);
});

test("one question goes to the chosen seat only, and the next one carries the conversation", async () => {
  script = async function* (a) {
    yield { stage: "Reading a page" };
    if (a.web) yield { link: { url: "https://example.org/a", title: "A page" } };
    yield { text: `${says(a.id)} says yes, see [B](https://example.org/b).` };
  };
  const first = await ask({ seats: ["beta"], web: true });
  expect(first.turn).toMatchObject({ state: "completed", model: "Beta", web: true });
  expect(asked.map((a) => [a.id, a.web])).toEqual([["beta", true]]);
  expect(first.turn.links.map((l: any) => l.url)).toEqual(["https://example.org/a", "https://example.org/b"]);
  expect(first.events).toContain("Reading a page");
  const second = await ask({ seats: ["alpha"], question: "Why?" }, first.thread);
  expect(second.turn.model).toBe("Alpha");
  expect(asked[0]!.web).toBe(false);
  expect(asked[0]!.messages.slice(1).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  expect(second.turn.links).toBeUndefined();
});

test("a seat that is missing, signed out or unable is refused by name, never swapped", async () => {
  expect((await ask({ seats: ["nobody"] })).status).toBe(409);
  expect((await ask({ depth: "deep", seats: ["alpha", "nobody"] })).status).toBe(409);
  expect(asked).toHaveLength(0);
  const web = await ask({ seats: ["local"], web: true });
  expect(web.error).toContain("cannot search the web");
  expect((await ask({ depth: "council", seats: ["alpha"] })).error).toContain("at least two");
  expect((await ask({ depth: "deep", seats: ["local"] })).error).toContain("search the web");
  expect((await ask({ seats: ["alpha", "beta"] })).error).toContain("Council");
  expect(asked).toHaveLength(0);
});

test("council answers are blind, a failed seat is shown, and the second round hides names", async () => {
  script = async function* (a) {
    if (system(a).includes("testing answers")) yield { text: "- Answer A **Holds**" };
    else if (system(a).includes("Set out what")) yield { text: "The council agrees." };
    else if (a.id === "gamma") throw new ChatFailure("Gamma needs you to sign in again on this computer.");
    else yield { text: `${a.id} view` };
  };
  const { turn } = await ask({ depth: "council", seats: ["alpha", "beta", "gamma"], challenge: true });
  expect(turn.state).toBe("completed");
  expect(turn.replies.map((r: any) => [r.seat, r.state, r.text, r.challenge ?? r.reason])).toEqual([
    ["alpha", "answered", "alpha view", "- Beta's answer **Holds**"],
    ["beta", "answered", "beta view", "- Alpha's answer **Holds**"],
    ["gamma", "failed", "", "Gamma needs you to sign in again on this computer."],
  ]);
  const firstRound = asked.slice(0, 3);
  for (const a of firstRound) expect(user(a)).toBe("Is it so?");
  const secondRound = asked.filter((a) => system(a).includes("testing answers"));
  expect(secondRound).toHaveLength(2);
  expect(secondRound.map(user).join()).not.toMatch(/Alpha|Beta/);
  expect(turn.answer).toContain("The council agrees.");
  expect(turn.answer).toContain("Combined by Alpha. Gamma did not finish.");
});

test("a failed critique is absent from both leads, the saved replies, links and replay", async () => {
  script = async function* (a) {
    if (system(a).includes("testing answers")) {
      if (a.id === "alpha") {
        yield { looked: "Read src/pump.ts lines 3 to 3" };
        yield { link: { url: "https://example.org/discard", title: "unfinished" } };
        throw new ChatFailure("Synthetic failure https://example.org/diagnostic");
      }
      yield { link: { url: "https://example.org/keep", title: "completed" } };
      yield { text: "Answer A missed a timeout." };
    } else if (system(a).includes("Set out what")) {
      if (a.id === "alpha") throw new ChatFailure("Lead unavailable");
      yield { text: "They disagree." };
    } else yield { text: a.id + " view" };
  };
  const { turn, events } = await ask({ depth: "council", seats: ["alpha", "beta"], challenge: true, web: true });
  expect(asked.map(a => a.id)).toEqual(["alpha", "beta", "alpha", "beta", "alpha", "beta"]);
  for (const lead of asked.slice(-2)) {
    expect(user(lead)).not.toContain("Synthetic failure");
    expect(user(lead)).not.toContain("Read src/pump.ts");
    expect(user(lead)).toContain("alpha view");
    expect(user(lead)).toContain("beta view");
    expect(user(lead)).toContain("Alpha's answer missed a timeout.");
  }
  expect(turn.state).toBe("completed");
  expect(turn.replies[0].challenge).toBeUndefined();
  expect(turn.looked).toEqual(["Alpha: Read src/pump.ts lines 3 to 3"]);
  expect(events).toContain('"kind":"look"');
  expect(turn.replies[1].challenge).toBe("Alpha's answer missed a timeout.");
  expect(turn.links.map((l: any) => l.url)).toEqual(["https://example.org/keep"]);
  expect(turn.answer).toContain("1 of 2 critiques completed");
  expect(turn.answer).toContain("Missing critique from Alpha");
  expect(turn.answer).toContain("Combined by Beta.");
  expect(events).not.toMatch(/Synthetic failure|discard|diagnostic/);
  expect(events.match(/1 of 2 critiques completed/g)).toHaveLength(1);
});

test("a completed critique and its distinct sources survive Stop while a peer is still working", async () => {
  script = async function* (a) {
    if (!system(a).includes("testing answers")) {
      yield { text: a.id + " view" };
    } else if (a.id === "alpha") {
      for (let i = 0; i < 201; i++) yield { link: { url: "https://example.org/first#" + i, title: "First" } };
      yield { link: { url: "https://example.org/second", title: "Second" } };
      yield { text: "Completed critique" };
    } else {
      yield { link: { url: "https://example.org/pending", title: "Pending" } };
      await new Promise<void>(resolve => a.signal.addEventListener("abort", () => resolve(), { once: true }));
    }
  };
  const id = (await post("threads")).json().id;
  const r = await post(`threads/${id}/turns`, {
    requestKey: "stop-review", question: "go", depth: "council", seats: ["alpha", "beta"], challenge: true, web: true,
  });
  const url = "turns/" + r.json().turnId;
  try {
    await expect.poll(async () => (await read(url)).json().replies?.[0]?.challenge).toBe("Completed critique");
  } finally {
    await post(url + "/cancel");
  }
  const saved = (await read(url)).json();
  expect(saved.state).toBe("cancelled");
  expect(saved.replies[0].challenge).toBe("Completed critique");
  expect(saved.replies[1].challenge).toBeUndefined();
  expect(saved.links.map((l: any) => l.title)).toEqual(["First", "Second"]);
});

test("blank and oversized critiques leave only original answers, even if both leads fail", async () => {
  script = async function* (a) {
    if (system(a).includes("testing answers")) yield { text: a.id === "alpha" ? " " : "x".repeat(65_537) };
    else if (system(a).includes("Set out what")) throw new Error("Unavailable");
    else yield { text: a.id + " view" };
  };
  const { turn, events } = await ask({ depth: "council", seats: ["beta", "alpha"], challenge: true });
  expect(turn.answer).toContain("0 of 2 critiques completed. Missing critique from Beta, Alpha.");
  expect(turn.answer).toContain("Only the original answers");
  expect(turn.answer).toContain("could not be combined");
  expect(events).not.toMatch(/"kind":"challenge"|empty answer|character limit/);
  for (const lead of asked.slice(-2)) {
    expect(system(lead)).toContain("challenge round was incomplete");
    expect(user(lead)).not.toContain("after testing");
  }
});

test("a partial lead cannot hide incomplete coverage or trigger another synthesis", async () => {
  script = async function* (a) {
    if (system(a).includes("testing answers")) throw new ChatFailure("Reviewer timed out");
    if (system(a).includes("Set out what")) {
      yield { text: "Partway" };
      throw new ChatFailure("Lead interrupted");
    }
    yield { text: a.id + " view" };
  };
  const { turn } = await ask({ depth: "council", seats: ["alpha", "beta"], challenge: true });
  expect(turn.state).toBe("failed");
  expect(turn.answer).toMatch(/^\*0 of 2 critiques completed[\s\S]+Partway$/);
  expect(asked).toHaveLength(5);
});

test.each(["abort", "storage", "lookup storage"])("challenge %s stops the turn before synthesis", async (cause) => {
  const ctrl = new AbortController();
  const failure = new Error(cause);
  let writes = 0;
  const table: Table = {
    signal: ctrl.signal, replies: [], moved: new Set(),
    async emit(step) {
      if ((step.kind === "challenge" || step.kind === "look") && ++writes === 1) throw failure;
      if (step.kind === "delta" && step.seat)
        table.replies.find(r => r.seat === step.seat)!.text += step.text;
    },
  };
  asked.length = 0;
  script = async function* (a) {
    if (a.messages[0]?.content.includes("testing answers")) {
      if (cause === "abort") ctrl.abort(failure);
      if (cause === "lookup storage") yield { looked: "Read src/pump.ts lines 3 to 3" };
    }
    yield { text: "answer" };
  };
  await expect(council(table, [seat("alpha", "Alpha", "A"), seat("beta", "Beta", "B")], {
    question: { role: "user", content: "Question" }, messages: [], citations: [], web: false, challenge: true,
  })).rejects.toBe(failure);
  expect(writes).toBe(cause === "abort" ? 0 : 1);
  expect(asked.some(a => a.messages[0]?.content.includes("Set out what"))).toBe(false);
});

test("a quiet seat's deadline ends that review without aborting the parent turn", async () => {
  const ctrl = new AbortController();
  script = async function* (a) {
    await new Promise<void>(resolve => a.signal.addEventListener("abort", () => resolve(), { once: true }));
    yield { text: "Too late" };
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const result = listen(seat("alpha", "Alpha", "A"), [], false, ctrl.signal);
    const check = expect(result).rejects.toThrow("went quiet");
    await vi.advanceTimersByTimeAsync(300_001);
    await check;
    expect(ctrl.signal.aborted).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test("an oversized answer explains recovery and cannot contribute to the comparison", async () => {
  script = async function* (a) {
    if (a.id === "alpha") {
      yield { text: "Incomplete view" };
      yield { text: "x".repeat(65_536) };
    } else yield { text: a.id + " view" };
  };
  const { turn } = await ask({ depth: "council", seats: ["alpha", "beta", "gamma"] });
  expect(turn.replies[0]).toMatchObject({ state: "failed", text: "Incomplete view" });
  expect(turn.replies[0].reason).toMatch(/65,536.*incomplete.*one section/);
  expect(user(asked.at(-1)!)).not.toContain("Incomplete view");
  expect(turn.answer).not.toContain("critiques completed");
  expect(asked).toHaveLength(4);
  for (const size of [65_535, 65_536]) {
    script = async function* () { yield { text: "x".repeat(size) }; };
    await expect(listen(seat("beta", "Beta", "B"), [], false, new AbortController().signal)).resolves.toHaveLength(size);
  }
});

test("the terminal's second opinion goes to the other assistant without the first answer", async () => {
  script = async function* (a) {
    yield { text: a.id + " says" };
  };
  const first = await ask({ seats: ["beta"] });
  expect(first.turn.model).toBe("Beta");
  const second = await ask({ seats: ["alpha"], challengeOf: first.turn.turnId }, first.thread);
  expect(second.turn).toMatchObject({ model: "Alpha", challengeOf: first.turn.turnId, answer: "alpha says" });
  expect(asked[0]!.messages).toHaveLength(2);
  expect((await ask({ seats: ["beta"], challengeOf: second.turn.turnId }, first.thread)).status).toBe(409);
});

test("a council of one says so instead of claiming agreement", async () => {
  script = async function* (a) {
    if (a.id !== "beta") throw new Error("boom");
    yield { text: "beta view" };
  };
  const { turn } = await ask({ depth: "council", seats: ["alpha", "beta"] });
  expect(turn.answer).toBe("Only Beta answered, so there is nothing to compare. Alpha did not finish.");
  expect(turn.replies[0].reason).toBe("Alpha did not finish. Try again.");
});

test("deep research plans, reads in parallel, checks claims with another company and cites the report", async () => {
  let reading = 0;
  let together = 0;
  script = async function* (a) {
    const s = system(a);
    if (s.includes("Split the question"))
      yield { text: 'Here:\n{"tracks":[{"title":"For","focus":"for"},{"title":"Against","focus":"against"}]}' };
    else if (s.includes("one track of")) {
      together = Math.max(together, ++reading);
      await new Promise((r) => setTimeout(r, 30));
      reading--;
      yield { text: `- Finding [page](https://example.org/${user(a).includes("track: For") ? "for" : user(a).includes("track: Gap") ? "gap" : "against"})` };
    } else if (s.includes("Name at most one gap"))
      yield { text: '{"gap":{"title":"Gap","focus":"fill it"},"claims":["It is so (https://example.org/for)"]}' };
    else if (s.includes("Check each claim")) yield { text: "- It is so. **Confirmed** [page](https://example.org/for)" };
    else yield { text: "It is so ([page](https://example.org/for)), and also ([x](https://made-up.example/))." };
  };
  const all = script;
  // One reader finds that a page now belongs to someone else.
  script = async function* (a) {
    if (system(a).includes("Check each claim")) yield { moved: "http://www.example.org/Against#top" };
    yield* all(a);
  };
  const { turn, events } = await ask({ depth: "deep", seats: ["alpha", "beta"] });
  expect(turn.state).toBe("completed");
  expect(together).toBe(2);
  expect(turn.replies.map((r: any) => [r.seat, r.name])).toEqual([
    ["track-1", "For · Alpha"],
    ["track-2", "Against · Beta"],
    ["track-3", "Gap · Beta"],
    ["check", "Claim check · Beta"],
  ]);
  expect(turn.answer).toContain("Check these links yourself. They are not in the research notes: https://made-up.example/");
  expectResearchFooter(turn.answer, events, "Main claims checked by Beta (Beta Labs), a different provider.");
  expect(turn.links.map((l: any) => l.url)).toContain("https://example.org/gap");
  expect(turn.links.map((l: any) => l.url)).not.toContain("https://example.org/against");
  expect(user(asked.at(-1)!)).toContain("page (this address now leads to another site)");
});

function expectResearchFooter(answer: string, events: string, label: string) {
  const deltas = [...events.matchAll(/^data: (.*)$/gm)].map(m => JSON.parse(m[1]!)).filter(e => e.kind === "delta" && !e.seat);
  const footer = deltas.at(-1)?.text;
  expect(footer).toContain("from the notes below. " + label + "*");
  expect(answer.endsWith(footer)).toBe(true);
}

const unusable = "The gap review did not return a usable list of claims.";
test.each([
  ["interrupted", undefined, "The gap review failed."],
  ["malformed", '{"claims":', unusable],
  ["absent", "{}", unusable],
  ["wrong type", '{"claims":"Example"}', unusable],
  ["blank", '{"claims":["  ",null]}', unusable],
  ["empty", '{"gap":null,"claims":[]}', "The gap review returned no claims."],
] as const)("research explains why the claim check was skipped (%s)", async (_, response, reason) => {
  script = async function* (a) {
    if (!system(a).includes("Name at most one gap")) yield { text: "Example" };
    else if (response === undefined) {
      yield { text: '{"claims":["Discard this partial result"]}' };
      throw new ChatFailure("Gap review interrupted");
    } else yield { text: response };
  };
  const { turn, events } = await ask({ depth: "deep", seats: ["alpha", "gamma"] });
  expect(turn.state).toBe("completed");
  expect(asked.some(a => system(a).includes("Check each claim"))).toBe(false);
  expectResearchFooter(turn.answer, events, "No claim check was completed. " + reason);
  expect(turn.answer).not.toMatch(/replaced|checked by|Discard this partial result/);
  expect(user(asked.at(-1)!)).toContain(reason);
  expect(user(asked.at(-1)!)).not.toContain("Discard this partial result");
});

test.each([
  [["alpha"], "self", "alpha", "Self-check by Alpha. No independent review."],
  [["alpha", "gamma"], "substitute", "alpha", "Alpha replaced Gamma for the claim check. Self-check by Alpha. No independent review."],
  [["alpha", "gemini"], "self", "alpha", "Self-check by Alpha. No independent review."],
  [["gemini"], "search", "gemini", "Search results only. Self-check by Gemini. No independent review."],
  [["gamma"], "search", "gamma", "Search results only. Self-check by Gamma. No independent review."],
  [["gamma", "delta"], "same", "delta", "Delta replaced Gamma for the claim check. Same-provider review by Delta (Gamma Labs)."],
  [["alpha", "gamma"], "failed", "alpha", "Alpha replaced Gamma for the claim check. Alpha failed to complete the claim check."],
  [["alpha", "beta"], "failed", "beta", "Beta failed to complete the claim check."],
] as const)("research reports the actual check for %j (%s)", async (seats, result, reviewer, label) => {
  script = async function* (a) {
    if (system(a).includes("Name at most one gap"))
      yield { text: '{"claims":["Example"]}' };
    else if (system(a).includes("Check each claim") && result === "failed") {
      yield { text: "Partial check" };
      throw new ChatFailure("Reader unavailable");
    } else yield { text: "Example" };
  };
  const { turn, events } = await ask({ depth: "deep", seats });
  expect(turn.state).toBe("completed");
  expect(asked.filter(a => system(a).includes("Check each claim")).map(a => a.id)).toEqual([reviewer]);
  expectResearchFooter(turn.answer, events, label);
  expect(turn.answer).not.toMatch(/Main claims checked by|Partial check/);
  if (result === "failed") expect(user(asked.at(-1)!)).not.toContain("Partial check");
});

test("Stop ends every seat at once", async () => {
  let stopped = 0;
  script = async function* (a) {
    yield { text: "start" };
    await new Promise<void>((r) => a.signal.addEventListener("abort", () => r(), { once: true }));
    stopped++;
  };
  const id = (await post("threads")).json().id;
  const r = await post(`threads/${id}/turns`, { requestKey: "stop", question: "go", depth: "council", seats: ["alpha", "beta"] });
  const turn = r.json().turnId;
  await expect.poll(async () => (await read("turns/" + turn)).json().replies?.length).toBe(2);
  await expect.poll(async () => (await read("turns/" + turn)).json().replies?.map((x: any) => x.text).join()).toBe("start,start");
  expect((await post(`turns/${turn}/cancel`)).json().state).toBe("cancelled");
  await expect.poll(() => stopped).toBe(2);
});

test("plans and links are read from untidy text", () => {
  expect(firstObject('x {bad} {"a":{"b":"}"}} y')).toEqual({ a: { b: "}" } });
  expect(tracksFrom("no plan", "Q").map((t) => t.title)).toEqual(["Main evidence", "Evidence against"]);
  expect(linksIn("see https://a.example/x). and [T](https://a.example/y) javascript:alert(1)").map((l) => l.url)).toEqual([
    "https://a.example/x",
    "https://a.example/y",
  ]);
  // A real address that holds brackets, written the three ways models write it.
  const form = "https://a.example/QA-(NQA-1-2022)-rev-8.pdf";
  for (const text of [`[T](${form}).`, `[T](<${form}>)`, `see ${form}.`]) expect(linksIn(text).map((l) => l.url)).toEqual([form]);
});

test("each council answer carries its own step, and an unused conversation is not listed", async () => {
  script = async function* (a) {
    yield { stage: `${says(a.id)} is reading a page` };
    yield { stage: `${says(a.id)} is reading a page` };
    yield { text: "Yes." };
  };
  const r = await ask({ seats: ["alpha", "beta"], depth: "council" });
  const steps = [...r.events.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1]!)).filter((e) => e.kind === "stage" && e.seat);
  expect(steps.map((e) => [e.seat, e.text]).sort()).toEqual([
    ["alpha", "Reading a page"],
    ["beta", "Reading a page"],
  ]);
  const empty = (await post("threads")).json().id;
  const listed = (await read("threads")).json().threads.map((t: any) => t.id);
  expect(listed).toContain(r.thread);
  expect(listed).not.toContain(empty);
});

test("three answers may run at once, and a fourth is told what to do", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  script = async function* () {
    await held;
    yield { text: "Done." };
  };
  const start = async () => {
    const id = (await post("threads")).json().id as string;
    return post(`threads/${id}/turns`, { requestKey: "k" + n++, question: "Wait?", seats: ["alpha"] });
  };
  const going = [await start(), await start(), await start()];
  expect(going.map((r) => r.statusCode)).toEqual([202, 202, 202]);
  const fourth = await start();
  expect(fourth.statusCode).toBe(409);
  expect(fourth.json().message).toBe("Three answers are already running. Wait for one or stop it.");
  release();
  await Promise.all(going.map((r) => read(`turns/${r.json().turnId}/events?after=0`)));
});

test("one page under several spellings counts once, and a page that leads to another site loses its link", () => {
  expect(samePage("https://www.nrc.gov/docs/A.pdf#page=3")).toBe(samePage("https://nrc.gov/Docs/a.pdf"));
  expect(samePage("https://nrc.gov/a?n=1")).not.toBe(samePage("https://nrc.gov/a?n=2"));
  expect(leadsAway("https://old.example/a.pdf", "https://shop.other/")).toBe(true);
  expect(leadsAway("https://example.org/a", "https://www.example.org/b")).toBe(false);
  expect(leadsAway("https://doi.org/10.1/x", "https://publisher.example/x")).toBe(false);
  expect(unlink("See [the preview](https://old.example/a.pdf) and [B](https://b.example/).", new Set([samePage("https://old.example/a.pdf")])))
    .toBe("See the preview (this address now leads to another site) and [B](https://b.example/).");
});

test("cloud history leaves out private exchanges and keeps the rest", async () => {
  script = async function* (a) { yield { text: a.id + " response" }; };
  const local = await ask({ seats: ["local"], question: "Private original" });
  expect(local.turn.state).toBe("completed");
  const next = await ask({ seats: ["beta"], question: "Public follow-up" }, local.thread);
  expect(next.turn.state).toBe("completed");
  expect(JSON.stringify(asked)).not.toMatch(/Private original|local response/);
  expect(next.turn).not.toHaveProperty("sharedWithCloud");
  expect((await read("threads/" + local.thread)).body).not.toContain("sharedWithCloud");
  // A private question in between does not cost a cloud assistant what it was already told.
  await ask({ seats: ["local"], question: "Private again" }, local.thread);
  expect(JSON.stringify(asked)).toContain("Private original");
  expect(JSON.stringify(asked)).toContain("beta response");
  await ask({ seats: ["alpha"], question: "And now?" }, local.thread);
  expect(asked[0]!.messages.slice(1).map((m) => m.content)).toEqual(["Public follow-up", "beta response", "And now?"]);
});

test("a second opinion cannot follow a changed recipient", async () => {
  script = async function* () { yield { text: "First" }; };
  const first = await ask({ seats: ["alpha"] });
  const challengeOf = first.turn.turnId;
  expect((await ask({ challengeOf, seats: ["gamma"] }, first.thread)).status).toBe(409);
  expect(asked).toHaveLength(0);
  expect((await ask({ challengeOf, seats: ["beta"] }, first.thread)).turn.model).toBe("Beta");
});

test("neither streamed nor quoted private addresses become source cards", async () => {
  script = async function* () {
    yield { link: { url: "https://computer.tail.ts.net/", title: "Private" } };
    yield { text: "See http://127.0.0.1/ and https://example.org/report" };
  };
  const result = await ask({ seats: ["alpha"], web: true });
  expect(result.turn.links.map((l: { url: string }) => l.url)).toEqual(["https://example.org/report"]);
  expect(result.events).not.toContain("computer.tail.ts.net");
});

test("old clients cannot implicitly route a question to a cloud assistant", async () => {
  for (const body of [{}, { seat: "challenger" }, { depth: "council" }, { depth: "deep" }]) {
    expect((await ask(body)).status).toBe(409);
    expect(asked).toHaveLength(0);
  }
});

const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40, 1)]).toString("base64");
const picture = { title: "Pump curve.png", type: "image/png", data: png };

test("a picture goes to assistants that can see, stays for the follow-up and is readable by its owner only", async () => {
  script = async function* (a) { yield { text: a.id + " looked" }; };
  const first = await ask({ seats: ["alpha"], question: "What is this?", pictures: [picture] });
  expect(first.turn.state).toBe("completed");
  expect(asked[0]!.messages.at(-1)!.images).toEqual([picture]);
  expect(first.turn.files).toEqual([{ id: expect.any(String), title: "Pump curve.png", kind: "image", type: "image/png", size: 48 }]);
  expect(JSON.stringify(first.turn)).not.toContain(png);
  // Another assistant that can see is asked next, and still has the picture.
  await ask({ seats: ["beta"], question: "And the peak?" }, first.thread);
  expect(asked[0]!.messages[1]!.images).toEqual([picture]);
  // One that cannot is told what it is missing.
  await ask({ seats: ["gamma"], question: "And now?" }, first.thread);
  expect(asked[0]!.messages.some((m) => m.images)).toBe(false);
  expect(asked[0]!.messages[1]!.content).toContain("not included now: Pump curve.png");
  const file = await read("files/" + first.turn.files[0].id);
  expect(file.rawPayload.toString("base64")).toBe(png);
  expect(file.headers["content-type"]).toBe("application/octet-stream");
  expect((await read("files/nope")).statusCode).toBe(404);
  expect((await h.app.inject({ method: "GET", url: "/chat/files/" + first.turn.files[0].id })).statusCode).toBe(401);
  await h.app.inject({ method: "DELETE", url: "/chat/threads/" + first.thread, headers: { cookie, origin: ORIGIN } });
  expect((await read("files/" + first.turn.files[0].id)).statusCode).toBe(404);
});

test("a picture is refused by name where it cannot be seen, and when its bytes are something else", async () => {
  const blind = await ask({ depth: "council", seats: ["alpha", "gamma"], pictures: [picture] });
  expect(blind.error).toContain("Gamma cannot see pictures");
  expect((await ask({ depth: "deep", seats: ["alpha"], pictures: [picture] })).error).toContain("text only");
  const fake = await ask({ seats: ["alpha"], pictures: [{ ...picture, data: Buffer.from("<svg onload=x>").toString("base64") }] });
  expect(fake.error).toContain("not a PNG");
  expect(asked).toHaveLength(0);
});

test("every seat of a council sees the picture, in both rounds and when the answers are combined", async () => {
  script = async function* (a) { yield { text: a.id + " view" }; };
  const r = await ask({ depth: "council", seats: ["alpha", "beta"], challenge: true, pictures: [picture] });
  expect(r.turn.state).toBe("completed");
  expect(asked).toHaveLength(5);
  expect(asked.every((a) => a.messages.at(-1)!.images?.length === 1)).toBe(true);
});

test("a long document reaches a cloud assistant whole and stays for the follow-up", async () => {
  script = async function* (a) { yield { text: a.id + " read it" }; };
  const text = "[Page 1]\n" + "Relief valve set at the design pressure.\n".repeat(2000) + "[Page 9]\nThe last line.";
  const first = await ask({ seats: ["alpha"], question: "What matters here?", sources: [{ title: "Spec.pdf", text }] });
  expect(first.turn.state).toBe("completed");
  expect(asked[0]!.messages.at(-1)!.content).toContain("The last line.\n</document>");
  expect(system(asked[0]!)).toContain("name the document and the page");
  expect(first.turn.citations).toEqual([]);
  expect(JSON.stringify(first.turn).length).toBeLessThan(2000);
  await ask({ seats: ["beta"], question: "And page 9?" }, first.thread);
  expect(asked[0]!.messages[1]!.content).toContain("The last line.");
  // A model on this computer reads less. It is told what it did not get.
  await ask({ seats: ["local"], question: "Anything else?" }, first.thread);
  expect(asked[0]!.messages[1]!.content).toContain("not included now: Spec.pdf");
  const over = await ask({ seats: ["alpha"], sources: [1, 2].map((i) => ({ title: `Book ${i}`, text: "x y\n".repeat(60000) })) });
  expect(over.error).toContain("more text than one question can carry");
  // One that takes less is named, before anyone is asked. As a follow-up it is told what it did not get.
  const small = await ask({ depth: "council", seats: ["alpha", "gamma"], sources: [{ title: "Spec.pdf", text }] });
  expect(small.error).toContain("Gamma reads about 20 pages at a time");
  expect(asked).toEqual([]);
  // Its limit counts bytes, which other alphabets use more of.
  expect((await ask({ seats: ["gamma"], sources: [{ title: "Doc.txt", text: "Насос ".repeat(6000) }] })).error).toContain("Gamma reads about 20 pages");
  await ask({ seats: ["gamma"], question: "And you?" }, first.thread);
  expect(asked[0]!.messages[1]!.content).toContain("not included now: Spec.pdf");
});

test("a private file never follows into a cloud question", async () => {
  script = async function* (a) { yield { text: a.id + " ok" }; };
  const local = await ask({ seats: ["local"], question: "Summarize this", sources: [{ title: "Private.txt", text: "Secret alloy" }] });
  await ask({ seats: ["alpha"], question: "Hello?" }, local.thread);
  expect(JSON.stringify(asked)).not.toMatch(/Secret alloy|Private\.txt/);
});

test("a second opinion gets the same picture, or a refusal when that assistant cannot see it", async () => {
  script = async function* (a) { yield { text: a.id + " looked" }; };
  const first = await ask({ seats: ["alpha"], question: "What is this?", pictures: [picture] });
  const second = await ask({ seats: ["beta"], question: "What is this?", challengeOf: first.turn.turnId, parentTurnId: null }, first.thread);
  expect(asked[0]!.messages.at(-1)!.images).toEqual([picture]);
  expect(asked[0]!.messages).toHaveLength(2);
  // A follow-up to the second opinion still has the picture.
  expect(second.turn.files).toEqual(first.turn.files);
  await ask({ seats: ["beta"], question: "And its color?", parentTurnId: second.turn.turnId }, first.thread);
  expect(asked[0]!.messages[1]!.images).toEqual([picture]);
});

test.each([
  { cited: true, text: "Maple marker." },
  { cited: false, text: "A synthetic passage. ".repeat(4000) + "Maple marker." },
])("a sibling second opinion recalls only the files it needs and keeps both (cited: $cited)", async ({ cited, text }) => {
  script = async function* (a) { yield { text: a.id + " replied" }; };
  const first = await ask({ seats: ["alpha"], pictures: [picture], sources: [{ title: "Notes.txt", text }] });
  const refs: files.FileRef[] = first.turn.files;
  expect(refs.map((f) => f.kind)).toEqual(["text", "image"]);
  expect(first.turn.citations.length > 0).toBe(cited);

  const recall = vi.spyOn(files, "recall");
  try {
    const second = await ask({ seats: ["beta"], parentTurnId: null, challengeOf: first.turn.turnId }, first.thread);
    expect(recall.mock.calls.map(([, turns]) => turns)).toEqual([
      [{ question: first.turn.question, answer: "", files: cited ? [refs[1]] : refs }],
    ]);
    expect(second.turn).toMatchObject({ state: "completed", files: refs, citations: first.turn.citations });
    const messages = asked[0]!.messages;
    expect(messages.flatMap((m) => m.images ?? [])).toEqual([picture]);
    expect(messages.map((m) => m.content).join("").match(/Maple marker/g)).toHaveLength(1);
    expect(user(asked[0]!).includes("<document ")).toBe(!cited);

    await ask({ seats: ["beta"], parentTurnId: second.turn.turnId, question: "What next?" }, first.thread);
    expect(recall.mock.calls[1]![1]).toMatchObject([{ files: refs }]);
    expect(asked[0]!.messages[1]!.images).toEqual([picture]);
    expect(asked[0]!.messages[1]!.content).toContain(text);
  } finally {
    recall.mockRestore();
  }
});

test("a sibling second opinion retains the picture and whole document for its own follow-ups", async () => {
  script = async function* (a) { yield { text: a.id + " read it" }; };
  const text = "Pump speed and pressure.\n".repeat(3000) + "Final requirement.";
  const first = await ask({ seats: ["alpha"], pictures: [picture], sources: [{ title: "Pump.pdf", text }] });
  const second = await ask({ seats: ["beta"], parentTurnId: null, challengeOf: first.turn.turnId }, first.thread);
  expect(second.turn).toMatchObject({ state: "completed", parentTurnId: null, files: first.turn.files });
  expect(second.turn.files).toHaveLength(2);
  expect(JSON.stringify(second.turn)).not.toContain("Final requirement.");
  expect(asked[0]!.messages).toHaveLength(2);
  expect(user(asked[0]!)).toContain("Final requirement.");
  expect(asked[0]!.messages.at(-1)!.images).toEqual([picture]);
  await ask({ seats: ["beta"], parentTurnId: second.turn.turnId, question: "What next?" }, first.thread);
  expect(asked[0]!.messages[1]!.images).toEqual([picture]);
  expect(asked[0]!.messages[1]!.content).toContain("Final requirement.");
  expect(JSON.stringify(asked)).not.toContain("alpha read it");
  await ask({ seats: ["gamma"], parentTurnId: second.turn.turnId, question: "What now?" }, first.thread);
  expect(asked[0]!.messages[1]!.content).toContain("not included now: Pump.pdf, Pump curve.png");
  expect(JSON.stringify(asked)).not.toContain("Final requirement.");
});

test("a second opinion cannot replace inherited evidence or borrow files from a different thread", async () => {
  script = async function* (a) { yield { text: a.id + " read it" }; };
  const first = await ask({ seats: ["alpha"], pictures: [picture] });
  const challenge = { seats: ["beta"], challengeOf: first.turn.turnId };
  expect((await ask({ ...challenge, pictures: [{ ...picture, title: "New.png" }] }, first.thread)).status).toBe(400);
  expect(asked).toHaveLength(0);
  expect((await ask(challenge)).status).toBe(409);
  expect(asked).toHaveLength(0);
  const second = await ask(challenge, first.thread);
  expect(second.turn.files).toEqual(first.turn.files);
  await ask({ seats: ["alpha"], parentTurnId: second.turn.turnId, question: "What changed?" }, first.thread);
  expect(asked[0]!.messages.flatMap(m => m.images ?? [])).toEqual([picture]);
});
