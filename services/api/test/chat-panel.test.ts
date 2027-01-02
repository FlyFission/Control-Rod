import { expect, test } from "vitest";
import { council, research, type Table } from "../src/chat/panel.js";
import { samePage, type Part, type Seat } from "../src/chat/seats.js";

const good = { title: "Study", url: "https://example.org/study" };
const old = { title: "Archive", url: "https://example.org/archive" };
const redirect = { moved: "http://www.example.org/Archive/#top" };
const notes = `[Archive](${old.url}) and [Study](${good.url})`;
const question = { role: "user", content: "What holds?" } as const;

function panel() {
  const links: string[] = [];
  const table: Table = {
    signal: new AbortController().signal, replies: [], moved: new Set(),
    async emit(step) {
      if (step.kind === "link") links.push(step.link.url);
      if (step.kind === "challenge" || step.kind === "delta") {
        const reply = table.replies.find((r) => r.seat === step.seat);
        if (reply && step.kind === "challenge") reply.challenge = step.text;
        else if (reply) reply.text += step.text;
      }
    },
  };
  return { table, links, sources: () => links.filter((url) => !table.moved.has(samePage(url))) };
}

function scripted(id: string, ...rounds: Part[][]) {
  const prompts: string[] = [];
  const seat: Seat = {
    id, name: id, by: id, place: "local", web: true,
    status: async () => ({ ready: true }),
    async *ask({ messages }) {
      prompts.push(messages.at(-1)!.content);
      yield* rounds.shift()!;
    },
  };
  return { seat, prompts };
}

const ask = { question, messages: [question], web: true, challenge: true, citations: [] };

test("a Council challenge can disqualify an earlier source while keeping a good one", async () => {
  const { table, sources } = panel();
  const lead = scripted("lead", [{ link: old }, { text: notes }], [redirect, { link: good }, { text: notes }], [{ text: "Combined" }]);
  const peer = scripted("peer", [{ text: "Answer" }], [{ text: "Agreed" }]);
  await council(table, [lead.seat, peer.seat], ask);
  expect.soft(sources()).toEqual([good.url]);
  expect(lead.prompts[2]).not.toContain(old.url);
});

test("Council synthesis unlinks known redirects in both answers and critiques without rewriting either record", async () => {
  const { table, links } = panel();
  const lead = scripted("lead", [redirect, { text: notes }], [{ link: old }, { link: good }, { text: notes }], [{ text: "Combined" }]);
  const peer = scripted("peer", [{ text: "Answer" }], [{ text: "Agreed" }]);
  await council(table, [lead.seat, peer.seat], ask);
  expect(links).toEqual([good.url]);
  expect(table.replies[0]).toMatchObject({ text: notes, challenge: notes });
  expect(lead.prompts[2]).not.toContain(old.url);
  const cleaned = `Archive (this address now leads to another site) and [Study](${good.url})`;
  expect(lead.prompts[2]).toContain(`lead answered:\n${cleaned}`);
  expect(lead.prompts[2]).toContain(`lead, after testing the others:\n${cleaned}`);
});

test("Deep planning redirects are excluded from sources and report notes", async () => {
  const { table, sources } = panel();
  const lead = scripted("lead",
    [{ link: old }, { link: good }, redirect, { text: '{"tracks":[{"title":"Study","focus":"Results"}]}' }],
    [{ text: notes }], [{ text: '{"claims":[]}' }], [{ text: "Report" }],
  );
  await research(table, [lead.seat], { question: question.content, history: [], citations: [] });
  expect.soft(sources()).toEqual([good.url]);
  expect(lead.prompts[3]).not.toContain(old.url);
  expect(lead.prompts[3]).toContain(good.url);
});
