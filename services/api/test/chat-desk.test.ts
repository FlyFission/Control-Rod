import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startHarness, signIn, VirtualAuthenticator, ORIGIN, type Harness } from "./harness.js";
import { atDesk, look, parseLook, type Desk } from "../src/chat/desk.js";
import { cleanDiff, inRepo, named, openRepo, page } from "../src/chat/repo.js";
import { Reached, type Ask, type Part, type Seat } from "../src/chat/seats.js";

const KEY = "-----BEGIN PRIVATE KEY-----\n" + "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n".repeat(3) + "-----END PRIVATE KEY-----";
const TOKEN = "ghp_" + "a1B2".repeat(9);
let home: string, path: string, desk: Desk, h: Harness, cookie: string;
const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.org", ...args], { cwd: path, encoding: "utf8" }).trim();
const put = (name: string, text: string) => {
  mkdirSync(join(path, name, ".."), { recursive: true });
  writeFileSync(join(path, name), text);
};
const found = async (line: string) => (await look(desk, line)).text;

const asked: Ask[] = [];
let script: (ask: Ask, turn: number) => string[];
const seat = (id: string, place: "cloud" | "local" = "cloud"): Seat => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), by: "Labs", place, web: true,
  status: async () => ({ ready: true }),
  async *ask(ask): AsyncGenerator<Part> {
    asked.push(ask);
    for (const text of script(ask, ask.messages.filter((m) => m.content.startsWith("Look-up results")).length)) yield { text };
  },
});

beforeAll(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-desk-")));
  path = join(home, "pump-tools");
  mkdirSync(path);
  g("init", "-q", "-b", "main");
  put("src/pump.ts", "\n// Pump head\nexport const limit = 3;\nexport function head() {\n  return limit;\n}\n");
  put("old/retired.ts", "historical version");
  put(".env", `TOKEN=${TOKEN}\n`);
  put("certs/site.pem", KEY);
  put("notes/key.md", `Before\n${KEY}\nAfter ${TOKEN}\n`);
  put("lib/keys.py", `KEY = [\n${KEY.split("\n").map((l) => `  "${l}\\n",`).join("\n")}\n  "dGFpbA==\\n",\n]\nlimit = 1\n`.replace('  "-----END', '  "c2hvcnQ==\\n",\n  "-----END'));
  symlinkSync("/etc/passwd", join(path, "link.txt"));
  g("add", "-A", "-f");
  g("commit", "-qm", "First version");
  put("src/pump.ts", "\n// Pump head\nexport const limit = 4;\nexport function head() {\n  return limit;\n}\n");
  g("rm", "-q", "old/retired.ts");
  put(".env", "TOKEN=changed-value-123456\n");
  g("commit", "-qam", "Raise the limit");
  // Neither committed nor followed: the first shows only as a change, the second never.
  put("src/pump.ts", "\n// Pump head\nexport const limit = 5;\n");
  put("private.txt", "untracked words\n");
  desk = {
    about: "The repository pump-tools is open.",
    repo: await openRepo("pump-tools", path, home),
    status: async () => ({ did: "Checked what is running", text: "nothing" }),
    readRunEnd: async (id) => ({ did: "Read a log", text: id }),
  };
  h = await startHarness({
    chat: {
      model: "",
      seats: [seat("alpha"), seat("beta"), seat("local", "local")],
      work: {
        inbox: async () => ({ items: [{ title: "Approve the plan", detail: "Ready", since: "2026-01-02T00:00:00Z", package_id: "WP-1" }] }),
        repos: async () => [{ name: "pump-tools", path, folder: home, folder_path: home, available: true, kind: "git" }],
      },
    },
  });
  cookie = await signIn(h.app, new VirtualAuthenticator());
});
afterAll(async () => {
  await h?.stop();
  rmSync(home, { recursive: true, force: true });
});

test("a repository is read at its commit, with line numbers that match the file", async () => {
  expect(await found("read src/pump.ts:3-3")).toBe("src/pump.ts, lines 3 to 3 of 6:\n3\texport const limit = 4;");
  expect(await found("read src/pump.ts:3-3 at:HEAD~1")).toContain("limit = 3");
  expect(await found("search limit at:HEAD~1")).toMatch(/src\/pump\.ts@[0-9a-f]{12}:3: export const limit = 3;/);
  expect(await found("search limit in:src")).toContain("src/pump.ts:3: export const limit = 4;");
  expect(await found("grep limit = [0-9]")).toContain("src/pump.ts:3:");
  expect(await found("search -i 'LIMIT = 4'")).toContain("src/pump.ts:3:");
  expect(await found("search -iE \"limit|nothing\" in:src")).toContain("src/pump.ts:3:");
  expect(await named(desk.repo!, "pump.ts", [])).toBe("src/pump.ts");
  expect(await named(desk.repo!, "missing.ts", [])).toBe("missing.ts");
  expect(await found("find pump ts")).toBe("src/pump.ts");
  expect(await found("tree src")).toBe("src/pump.ts");
  expect(await found("log")).toMatch(/Raise the limit\n.*First version/);
  expect(await found("show HEAD")).toMatch(/Raise the limit[\s\S]*-export const limit = 3;\n\+export const limit = 4;/);
  expect(await found("diff HEAD~1 in:src")).toContain("+export const limit = 4;");
  expect(await found("changes")).toContain("+export const limit = 5;");
  expect(await found("search untracked")).toContain("Nothing matches");
});

test("files that hold secrets, and secrets inside other files, never come back", async () => {
  for (const line of ["read .env", "read certs/site.pem", "read ./src/../.env"]) await expect(look(desk, line)).rejects.toThrow("left out");
  for (const line of ["search TOKEN", "show HEAD", "show HEAD~1", "diff HEAD~1", "search MIIE", "read notes/key.md", "read notes/key.md:4-7", "read lib/keys.py", "read lib/keys.py:3-4", "grep ==", "search \"MII", "show HEAD~1 in:lib", "tree", "log"]) {
    const text = await found(line);
    expect(text, line).not.toMatch(/a1B2a1B2|changed-value|MIIEvQ|c2hvcnQ/);
  }
  // Only what comes after a key changed. The parts of it that git shows around the change stay hidden.
  put("notes/tail.txt", `${"Intro\n".repeat(9)}${KEY.replace("-----END", "dGFpbDEy\nc2hvcnQ=\n-----END")}\nLast\n`);
  g("add", "notes/tail.txt");
  g("commit", "-qm", "Add notes");
  put("notes/tail.txt", `${"Intro\n".repeat(9)}${KEY.replace("-----END", "dGFpbDEy\nc2hvcnQ=\n-----END")}\nLast\nMore\n`);
  const edited = await found("changes in:notes");
  g("commit", "-qm", "Extend notes", "--", "notes/tail.txt");
  for (const text of [edited, await found("show main in:notes")]) {
    expect(text).toMatch(/\+More/);
    expect(text).toContain("[secret hidden]");
    expect(text).not.toMatch(/dGFpbDEy|c2hvcnQ|MIIEv/);
    expect(text).toMatch(/^@@ -\d+,\d+ \+\d+,\d+ @@$/m);
    expect(text).not.toContain("Intro");
  }
  g("reset", "-q", "--soft", "HEAD~2");
  g("rm", "-q", "-f", "--cached", "notes/tail.txt");
  expect(await found("show HEAD")).toContain("1 files that usually hold passwords or keys were left out");
  // Searching for a hidden value answers the same whether the guess is right or wrong.
  for (const line of ["search ghp_a1", "grep ghp_a1", "search TOKEN=g", "search MIIEvQ", "grep a1B2", "search changed-value", "search c2hvcnQ", "grep c2hv.*="]) expect(await found(line), line).toBe("Nothing matches.");
  expect(await found("search After ghp_")).toContain("After ghp_[secret hidden]");
  expect(await found("read notes/key.md")).toMatch(/1\tBefore[\s\S]*After ghp_\[secret hidden\]/);
  // Some hundred git calls, which a busy machine runs slowly.
}, 30_000);

test("a diff from GitHub hides the parts of a key it shows, also in the line git adds after the numbers", () => {
  const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7";
  const text = cleanDiff(`diff --git a/n.txt b/n.txt\n--- a/n.txt\n+++ b/n.txt\n@@ -20,4 +20,5 @@ ${body}\n ${body}\n dGFpbDEy\n -----END PRIVATE KEY-----\n+const added = 1;\n Last\n@@ -40,2 +41,3 @@ ${body}\n c2hvcnQ=\n+more\n`, true);
  expect(text).not.toMatch(/MIIEv|dGFpbDEy|c2hvcnQ/);
  expect(text).toContain("@@ -20,4 +20,5 @@\n [secret hidden]");
  expect(text).toContain("+const added = 1;");
});

test("a look-up cannot leave the repository, follow a link or pass an option to git", async () => {
  for (const line of ["read ../x", "read /etc/passwd", "read link.txt", "show --output=x", "read a at:--help", "show HEAD:src", "diff main..HEAD", "rm src/pump.ts", "pr 1; ls"])
    await expect(look(desk, line), line).rejects.toThrow();
  // After the options git is told that only paths follow, so this is a file that does not exist.
  expect(await found("log --all")).toBe("No commits.");
  expect(() => inRepo("a/../../b")).toThrow("outside");
  expect(inRepo("/src/")).toBe("src");
  await expect(page(desk.repo!, "missing.ts")).rejects.toThrow("no file");
  expect(parseLook("- search `a b` in:src at:main")).toEqual({ verb: "search", rest: "a b", within: "src", at: "main" });
});

async function answer(s: Seat) {
  const out = { text: "", looked: [] as string[] };
  for await (const p of s.ask({ messages: [{ role: "system", content: "Rules." }, { role: "user", content: "Why?" }], web: false, signal: new AbortController().signal })) {
    if ("text" in p) out.text += p.text;
    if ("looked" in p) out.looked.push(p.looked);
  }
  return out;
}

test("an assistant looks, reads the result and answers, and only the answer is shown", async () => {
  asked.length = 0;
  script = (_a, turn) => turn === 0 ? ["Let me ", "check.\n``", "`look\nread src/pump.ts:3-3\nfly\n", "```\nThe result is 9."] : ["The limit is 4 ", "(`src/pump.ts:3`)."];
  expect(await answer(atDesk(seat("alpha"), desk))).toEqual({ text: "The limit is 4 (`src/pump.ts:3`).", looked: ["Read src/pump.ts lines 3 to 3"] });
  const last = asked[1]!.messages;
  expect(last.at(-1)!.content).toMatch(/3\texport const limit = 4;[\s\S]*no look-up called fly/);
  expect(last.at(-2)!.content).not.toContain("The result is 9");
  expect(asked[0]!.messages[0]!.content).toContain("Rules.");
});

test("an assistant that only looks is stopped, and a small model gets small results", async () => {
  script = () => ["```look\nread src/pump.ts\n```"];
  await expect(answer(atDesk(seat("alpha"), desk))).rejects.toThrow("did not reach an answer");
  const big: Desk = { ...desk, status: async () => ({ did: "Checked", text: "x".repeat(100_000) }) };
  asked.length = 0;
  script = (_a, turn) => (turn < 5 ? ["```look\nstatus\n```"] : ["Done."]);
  expect((await answer(atDesk(seat("local", "local"), big))).text).toBe("Done.");
  expect(asked.at(-1)!.messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThan(32_000);
  // One that takes less in all stops looking sooner and still answers.
  asked.length = 0;
  expect((await answer(atDesk({ ...seat("alpha"), room: 80_000 }, big))).text).toBe("Done.");
  expect(asked.at(-1)!.messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThan(90_000);
});

test("a cut log keeps its end, where the error is", async () => {
  const log = "building\n".repeat(3000) + "Error: the valve test failed";
  const long: Desk = { ...desk, readRunEnd: async () => ({ did: "Read a log", text: "Writing, failed.", logs: [{ title: "Last lines:", text: log }] }) };
  asked.length = 0;
  script = (_a, turn) => (turn ? ["Done."] : ["```look\nrunlog r1\n```"]);
  await answer(atDesk(seat("local", "local"), long));
  const got = asked[1]!.messages.at(-1)!.content;
  expect(got).toContain("Writing, failed.\n\nLast lines:\n… the start is cut.");
  expect(got).toContain("Error: the valve test failed");
  expect(got.length).toBeLessThan(7000);
});

test("an assistant that reaches for a tool of its own is told how to look and goes on, twice at most", async () => {
  const reaching = (times: number): Seat => {
    let n = 0;
    return { ...seat("alpha"), async *ask(ask) {
      asked.push(ask);
      if (n++ < times) { yield { text: "Let me see." }; throw new Reached("Stopped."); }
      yield { text: "The limit is 4." };
    } };
  };
  asked.length = 0;
  expect((await answer(atDesk(reaching(2), desk))).text).toBe("The limit is 4.");
  expect(asked[1]!.messages.at(-1)!.content).toContain("You have no tools of your own here");
  await expect(answer(atDesk(reaching(3), desk))).rejects.toThrow("Stopped.");
});

const post = (url: string, payload: Record<string, unknown> = {}) => h.app.inject({ method: "POST", url: "/chat/" + url, headers: { cookie, origin: ORIGIN }, payload });
const get = (url: string) => h.app.inject({ method: "GET", url: "/chat/" + url, headers: { cookie } });
let n = 0;
async function send(body: Record<string, unknown>) {
  const { id } = (await post("threads")).json();
  const r = await post(`threads/${id}/turns`, { requestKey: "d" + n++, question: "What is the limit?", ...body });
  if (r.statusCode !== 202) return { status: r.statusCode, error: r.body };
  const events = (await get(`turns/${r.json().turnId}/events?after=0`)).body;
  return { status: 202, events, turn: (await get("turns/" + r.json().turnId)).json() };
}

test("the owner picks a repository, and the answer keeps its version and what was read", async () => {
  const { places } = (await get("places")).json();
  expect(places.map((p: any) => p.name)).toEqual(["My work", "pump-tools"]);
  expect(JSON.stringify(places)).not.toContain(home);
  const about = places[1].id;
  script = (_a, turn) => turn === 0 ? ["```look\nread src/pump.ts:3-3\n```"] : ["It is 4 (`src/pump.ts:3`)."];
  const { turn, events } = await send({ seats: ["alpha"], about });
  expect(turn).toMatchObject({ state: "completed", answer: "It is 4 (`src/pump.ts:3`).", about: { id: about, name: "pump-tools", branch: "main", commit: g("rev-parse", "HEAD") }, looked: ["Read src/pump.ts lines 3 to 3"] });
  expect(events).toContain('"kind":"look"');
  const shown = (await get(`turns/${turn.turnId}/page?path=src/pump.ts&line=3`)).json();
  expect(shown.lines[2]).toBe("export const limit = 4;");
  expect((await get(`turns/${turn.turnId}/page?path=.env`)).statusCode).toBe(404);
  // A place read at an earlier version opens that version.
  const old = g("rev-parse", "HEAD~1").slice(0, 12);
  expect((await get(`turns/${turn.turnId}/page?path=${encodeURIComponent("src/pump.ts@" + old)}&line=3`)).json().lines[2]).toBe("export const limit = 3;");
  // A short name in an answer opens the file it was read from.
  expect((await get(`turns/${turn.turnId}/page?path=pump.ts&line=3`)).json().path).toBe("src/pump.ts");
  const both = await send({ seats: ["alpha", "beta"], depth: "council", about });
  expect(both.turn.looked).toEqual(expect.arrayContaining(["Alpha: Read src/pump.ts lines 3 to 3", "Beta: Read src/pump.ts lines 3 to 3"]));
});

test("a historical citation follows the commit read, even after deleting the file and moving the branch", async () => {
  const about = (await get("places")).json().places[1].id;
  const original = g("rev-parse", "HEAD~1");
  g("branch", "prior", original);
  script = (_a, round) => round === 0
    ? ["```look\nread src/pump.ts:3-3 at:prior\nread old/retired.ts at:prior\n```"]
    : ["It was 3 (`pump.ts:3`, `retired.ts:1`)."];
  const { id } = (await post("threads")).json();
  const { turnId } = (await post(`threads/${id}/turns`, { seats: ["alpha", "beta"], depth: "council", about,
    question: "What was the limit?", requestKey: "prior-version" })).json();
  const events = (await get(`turns/${turnId}/events?after=0`)).body;
  expect(events).not.toContain('"sourceReads"');
  const turn = (await get("turns/" + turnId)).json();
  expect(turn.state).toBe("completed");
  expect(turn).not.toHaveProperty("sourceReads");
  expect((await get("threads/" + id)).json().turns[0]).not.toHaveProperty("sourceReads");
  expect(turn.looked).toContain(`Alpha: Read src/pump.ts@${original.slice(0, 12)} lines 3 to 3`);
  g("branch", "-f", "prior", "HEAD");
  for (const path of ["src/pump.ts", "pump.ts", "pump.ts@" + original.slice(0, 12)]) {
    const shown = (await get(`turns/${turnId}/page?path=${path}&line=3&commit=HEAD`)).json();
    expect(shown.commit).toBe(original);
    expect(shown.lines[2]).toBe("export const limit = 3;");
  }
  expect((await get(`turns/${turnId}/page?path=retired.ts&line=1`)).json()).toMatchObject({
    path: "old/retired.ts", commit: original, lines: ["historical version"],
  });
});

test("unqualified citations cannot silently choose between revisions read for the same lines", async () => {
  const about = (await get("places")).json().places[1].id;
  script = (_a, round) => round === 0
    ? ["```look\nread src/pump.ts:3-3 at:HEAD~1\nread src/pump.ts:3-4\n```"]
    : ["Two versions (`pump.ts:3`)."];
  const { turn } = await send({ seats: ["alpha"], about });
  expect((await get(`turns/${turn.turnId}/page?path=pump.ts&line=3`)).statusCode).toBe(404);
  expect((await get(`turns/${turn.turnId}/page?path=src/pump.ts&line=4`)).json().commit).toBe(g("rev-parse", "HEAD"));
});

test("looking into work keeps the web off, and a place that is not on the list is refused", async () => {
  const about = "work";
  expect((await send({ seats: ["alpha"], about, web: true })).error).toContain("Turn web search off");
  expect((await send({ seats: ["alpha"], about, depth: "deep" })).status).toBe(409);
  expect((await send({ seats: ["alpha"], about: "repo-" + "0".repeat(24) })).error).toContain("no longer in your Repo folders");
  expect((await send({ seats: ["alpha"], about: "/etc" })).status).toBe(400);
  expect((await h.app.inject({ method: "GET", url: "/chat/status" })).statusCode).toBe(401);
  const status = (await get("status")).json();
  expect(status).toMatchObject({ needsYou: [{ title: "Approve the plan", card: "WP-1" }], running: [], finished: [], pulls: [], read: [], unread: [] });
  // A link that came with a look-up is not said to be from memory. One that did not come from there is.
  const real = "https://github.com/example/pump/pull/7";
  put("LINKS.md", real + "\n");
  g("add", "LINKS.md");
  g("commit", "-qm", "Add a link");
  const repo = (await get("places")).json().places[1].id;
  for (const [link, said] of [[real, false], ["https://example.com/other", true]] as const) {
    script = (_a, turn) => (turn ? [`See ${link}`] : ["```look\nread LINKS.md\n```"]);
    expect((await send({ seats: ["alpha"], about: repo })).turn.answer.includes("from memory")).toBe(said);
  }
});
