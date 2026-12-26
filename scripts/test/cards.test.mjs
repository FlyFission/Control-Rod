// `controlrod card add` and `controlrod cards` against a stand-in for the running app.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sendPrompt, cardStatus, addCard, addCardHere, CardError, client, listCards, pickProject } from "../lib/cards.mjs";

const projects = [
  { id: "PRJ-1", name: "Sandbox", mode: "software", repo: "FlyFission/control-rod-sandbox", repoStrategy: "worktree", workspaceRoot: "", lane: "public" },
  { id: "PRJ-2", name: "Notes", mode: "capital-projects", repo: "", repoStrategy: "worktree", workspaceRoot: "", lane: "internal" },
];

function app(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ method: init.method, path, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    const a = answers[`${init.method} ${path}`];
    const [status, body] = typeof a === "function" ? a(calls.at(-1).body) : a ?? [404, { message: "no route" }];
    return { ok: status < 300, status, text: async () => JSON.stringify(body) };
  };
  const home = mkdtempSync(join(tmpdir(), "cr-cards-"));
  writeFileSync(join(home, "cli.token"), "tok\n");
  return { call: client({ home, port: 7300, fetchImpl }), calls };
}

test("adds a card to a worktree project the way quick add does", async () => {
  const { call, calls } = app({
    "GET /workspace/projects": [200, projects],
    "GET /repos": [200, { workspace_root: "/Users/x/projects" }],
    "POST /repos/materialize": (b) => [200, { local_path: `/Users/x/projects/.worktrees/${b.branch}`, branch: b.branch }],
    "POST /captures": (b) => [201, { id: "C-1", ...b }],
  });
  const { capture, project } = await addCard(call, "Add a hello line", { project: "sandbox", rand: () => 0 });
  assert.equal(project.id, "PRJ-1");
  assert.equal(capture.text, "[mode:software] [project-id:PRJ-1] [repo:FlyFission/control-rod-sandbox]\n\nAdd a hello line");
  assert.equal(capture.lane, "public");
  assert.equal(capture.checkout.branch, "cr/add-a-hello-line-000000");
  assert.equal(capture.checkout.workspace_root, "/Users/x/projects");
  assert.ok(calls.every((c) => c.auth === "Bearer tok"));
});

test("a project without a repository gets no worktree", async () => {
  const { call, calls } = app({ "GET /workspace/projects": [200, projects], "POST /captures": (b) => [201, { id: "C-2", ...b }] });
  const { capture } = await addCard(call, "Write a memo", { project: "PRJ-2" });
  assert.equal(capture.checkout, undefined);
  assert.equal(capture.text, "[mode:capital-projects] [project-id:PRJ-2]\n\nWrite a memo");
  assert.ok(!calls.some((c) => c.path.startsWith("/repos")));
});

test("names the projects when the one asked for does not exist, and refuses empty text", async () => {
  assert.throws(() => pickProject(projects, "nope"), /No project called nope\. Projects: Sandbox, Notes\./);
  const { call } = app({});
  await assert.rejects(addCard(call, "  "), CardError);
});

test("asks which project when there is more than one and none was named", async () => {
  const { call, calls } = app({ "GET /workspace/projects": [200, projects] });
  await assert.rejects(addCard(call, "Fix the login typo"), /more than one project; say which with --project\. Projects: Sandbox, Notes\./);
  assert.equal(calls.some((c) => c.method === "POST"), false);
});

// #470: a capture not planned yet was listed under its own C-<id>, then came back under its package
// id, so reading the list twice showed two different cards. It now says its id is to come.
test("lists new captures and cards by column", async () => {
  const { call } = app({
    "GET /workspace/projects": [200, projects],
    "GET /packages": [200, [{ id: "P-1", title: "README hello", status: "in-verification", project: "PRJ-1" }, { id: "P-3", title: "Odd", status: "something-new-and-long", project: "PRJ-1" }, { id: "P-2", title: "Other", status: "accepted", project: "PRJ-2" }]],
    "GET /captures": [200, [{ id: "C-9", disposition: "pending", text: "[mode:software] [project-id:PRJ-1]\n\nFix it" }]],
  });
  assert.deepEqual(await listCards(call, { project: "Sandbox" }), ["New              (gets its id once planned)  Fix it", "Being checked    P-1  README hello", "something-new-and-long  P-3  Odd"]);
});

// #444: a card whose pre-check passed is ready to accept on the board, but the command line said
// "Being checked". It reads the same office items the board does; an older app without them stays as before.
test("says ready to accept or needs you for a card in checking, from its pre-check", async () => {
  const { call } = app({
    "GET /workspace/projects": [200, projects],
    "GET /packages": [200, [
      { id: "P-1", title: "Passed", status: "in-verification", revision: 2, project: "PRJ-1" },
      { id: "P-2", title: "Disputed", status: "in-verification", revision: 1, project: "PRJ-1" },
      { id: "P-3", title: "Still checking", status: "in-verification", revision: 3, project: "PRJ-1" },
    ]],
    "GET /captures": [200, []],
    "GET /office": [200, [
      { package_id: "P-1", package_revision: 2, kind: "accept" },
      { package_id: "P-2", package_revision: 1, kind: "dispute" },
      { package_id: "P-3", package_revision: 2, kind: "accept" },
    ]],
  });
  assert.deepEqual(await listCards(call, { project: "Sandbox" }), [
    "Ready to accept  P-1  Passed",
    "Needs you        P-2  Disputed",
    "Being checked    P-3  Still checking",
  ]);
});

// An author that asked a question ends its run and the card waits on the person, yet the command
// line still said "Agent working" (seen Dec 11 on two cards that sat for an hour).
test("says needs you for a card whose author stopped to ask a question", async () => {
  const { call } = app({
    "GET /workspace/projects": [200, projects],
    "GET /packages": [200, [
      { id: "P-1", title: "Asked", status: "in-work", revision: 1, project: "PRJ-1" },
      { id: "P-2", title: "Working", status: "in-work", revision: 1, project: "PRJ-1" },
      { id: "P-3", title: "Asked on an older revision", status: "in-work", revision: 2, project: "PRJ-1" },
    ]],
    "GET /captures": [200, []],
    "GET /office": [200, [
      { package_id: "P-1", package_revision: 1, kind: "question" },
      { package_id: "P-3", package_revision: 1, kind: "question" },
    ]],
  });
  assert.deepEqual(await listCards(call, { project: "Sandbox" }), [
    "Needs you        P-1  Asked",
    "Agent working    P-2  Working",
    "Agent working    P-3  Asked on an older revision",
  ]);
});

test("says to start Control Rod when there is no token, and to restart when it is refused", async () => {
  assert.throws(() => client({ home: mkdtempSync(join(tmpdir(), "cr-none-")), port: 1 }), /controlrod start/);
  const { call } = app({ "GET /packages": [403, { message: "Refused: this request did not come from the Control Rod app" }] });
  await assert.rejects(call("GET", "/packages"), /controlrod restart/);
  // Inside the checkout the person types `pnpm cr`, so the hint says that.
  assert.throws(() => client({ home: mkdtempSync(join(tmpdir(), "cr-none-")), port: 1, me: "pnpm cr" }), /`pnpm cr start` first/);
});

test("a reply that is not JSON gives a plain sentence, never a raw parse error", async () => {
  const home = mkdtempSync(join(tmpdir(), "cr-html-"));
  writeFileSync(join(home, "cli.token"), "tok\n");
  const fetchImpl = async () => ({ ok: false, status: 502, text: async () => "<html>Bad gateway</html>" });
  const call = client({ home, port: 7300, fetchImpl });
  await assert.rejects(call("GET", "/packages"), (e) => {
    assert.ok(e instanceof CardError);
    assert.match(e.message, /port 7300 answered 502 with a reply that is not JSON/);
    assert.doesNotMatch(e.message, /Unexpected token|SyntaxError/);
    return true;
  });
});

// Finding (Dec 11, Ubuntu card runs): `card add` inside a repository made a card with no repo and said nothing.
test("card add inside a repository sends the task to that repository, never a repo-less card", async () => {
  const { call, calls } = app({
    "GET /workspace/projects": [200, projects],
    "POST /prompt": (b) => [201, { project_id: "PRJ-1", expected_to_start: true, ...b }],
  });
  const line = await addCardHere(call, "Fix the login typo", { repoTop: "/home/x/code/control-rod-sandbox" });
  assert.equal(line, "Added to Sandbox; it starts on its own.");
  assert.deepEqual(calls.find((c) => c.path === "/prompt").body, { repo_path: "/home/x/code/control-rod-sandbox", text: "Fix the login typo" });
  assert.ok(!calls.some((c) => c.path === "/captures"));
});

test("card add inside a repository outside the Repo folders says so and names the fix", async () => {
  const { call } = app({
    "POST /prompt": [400, { code: "repo-not-in-folders", message: "That repository is not inside one of your Repo folders." }],
  });
  await assert.rejects(
    addCardHere(call, "Fix the login typo", { repoTop: "/home/x/elsewhere/app" }),
    /not inside one of your Repo folders\.\nAdd its folder with: controlrod folders add \/home\/x\/elsewhere/,
  );
});

test("a card that ends up with no repo says so plainly, with what to do", async () => {
  const answers = { "GET /workspace/projects": [200, projects], "POST /captures": (b) => [201, { id: "C-9", ...b }] };
  const outside = await addCardHere(app(answers).call, "Write a memo", { project: "Notes" });
  assert.equal(outside, "Added C-9 to Notes. Watch it with `controlrod cards`.\nThis card has no repo, so it gets no branch or pull request. To work in a repo, run it from inside that repo.");
  const inside = await addCardHere(app(answers).call, "Write a memo", { project: "Notes", repoTop: "/home/x/code/app" });
  assert.match(inside, /This card has no repo, so it gets no branch or pull request\. To work in app, run it again without --project\.$/);
  const withRepo = await addCardHere(
    app({ ...answers, "GET /repos": [200, { workspace_root: "/w" }], "POST /repos/materialize": (b) => [200, { local_path: "/w/x", branch: b.branch }] }).call,
    "Add a line", { project: "Sandbox" },
  );
  assert.doesNotMatch(withRepo, /no repo/);
});

test("answers a card's question by option number or in words (#494)", async () => {
  const office = [{ kind: "question", package_id: "P-1", question: { run_id: "R-1", question: "Metric or imperial?", options: [{ label: "Metric" }, { label: "Imperial" }] } }];
  const { call, calls } = app({ "GET /office": [200, office], "POST /packages/P-1/runs/R-1/answer": [201, { answered: true }] });
  const { answerCard } = await import("../lib/cards.mjs");
  assert.match(await answerCard(call, "P-1", { option: "2" }), /Answered "Imperial"/);
  assert.deepEqual(calls.at(-1).body, { choice: 1 });
  await answerCard(call, "P-1", { text: "Use mm" });
  assert.deepEqual(calls.at(-1).body, { text: "Use mm" });
  await assert.rejects(answerCard(call, "P-1", { option: "3" }), /from 1 to 2/);
  await assert.rejects(answerCard(call, "P-1", { option: "1.5" }), /from 1 to 2/);
  await assert.rejects(answerCard(call, "P-1", {}), /Metric or imperial\?[\s\S]*1\. Metric/);
  await assert.rejects(answerCard(call, "P-2", { option: "1" }), /not waiting on a question/);
});

test("sends a note to the card's newest working author, and says when none is working (#383)", async () => {
  const runs = [
    { id: "R-old", role: "author", status: "stopped", package_revision: 0, queued_at: "2026-12-13T10:00:00Z" },
    { id: "R-new", role: "author", status: "running", package_revision: 0, queued_at: "2026-12-13T11:00:00Z" },
    { id: "R-chk", role: "pre-check", status: "running", package_revision: 0, queued_at: "2026-12-13T12:00:00Z" },
  ];
  const { call, calls } = app({
    "GET /packages/P-1": [200, { package: { id: "P-1", revision: 0 }, runs }],
    "POST /packages/P-1/runs/R-new/follow-up": [201, { restarts: true }],
    "GET /packages/P-2": [200, { package: { id: "P-2", revision: 0 }, runs: [runs[0]] }],
  });
  const { noteCard } = await import("../lib/cards.mjs");
  assert.match(await noteCard(call, "P-1", "Use the v2 endpoint"), /stops and starts again/);
  assert.deepEqual(calls.at(-1), { method: "POST", path: "/packages/P-1/runs/R-new/follow-up", auth: "Bearer tok", body: { text: "Use the v2 endpoint" } });
  await assert.rejects(noteCard(call, "P-2", "x"), /No agent is working/);
  await assert.rejects(noteCard(call, "P-1", "  "), /Write what/);
});

test("a card whose run ended reads Did not finish, with why; a held one says what holds it (#392)", async () => {
  const pkg = (id, status) => ({ id, revision: 1, project: "PRJ-1", title: `Card ${id}`, status });
  const item = (package_id, kind, detail, package_revision = 1) => ({ package_id, package_revision, kind, detail });
  const office = [
    item("P-1", "unfinished", "Run failed: timeout"),
    item("P-2", "lost", "Author run lost: the daemon stopped answering."),
    item("P-3", "unfinished", "Run failed: an older revision", 0),
    item("P-4", "permission", "No agent is ready to do this.\u001b[2J\nOpen Setup."),
    item("P-5", "accept", "Pre-check passed. Review and accept."),
    item("P-6", "unfinished", `Run failed: ${"x".repeat(300)}`),
  ];
  const { call } = app({
    "GET /workspace/projects": [200, [{ id: "PRJ-1", name: "app" }]],
    "GET /packages": [200, [pkg("P-1", "in-work"), pkg("P-2", "in-work"), pkg("P-3", "in-work"), pkg("P-4", "released"), pkg("P-5", "in-verification"), pkg("P-6", "in-verification")]],
    "GET /captures": [200, [{ id: "C-1", text: "[mode:software]\n\nWaiting task", disposition: "pending" }, { id: "C-2", text: "Being planned", disposition: "pending" }]],
    "GET /office": [200, office],
    "GET /office/figures": [200, { figures: [{ package_id: "C-1", state: "waiting", cause: "No agent is ready, so intake can't start." }, { package_id: "C-2", state: "working", cause: "Planning" }] }],
  });
  const lines = await listCards(call);
  assert.deepEqual(lines.slice(0, 7), [
    "New              (gets its id once planned)  Waiting task (No agent is ready, so intake can't start.)",
    "New              (gets its id once planned)  Being planned",
    "Did not finish   P-1  Card P-1 (Run failed: timeout)",
    "Did not finish   P-2  Card P-2 (Author run lost: the daemon stopped answering.)",
    "Agent working    P-3  Card P-3",
    "Ready            P-4  Card P-4 (No agent is ready to do this.[2J Open Setup.)",
    "Ready to accept  P-5  Card P-5",
  ]);
  assert.ok(lines[7].endsWith("…)") && lines[7].length < 190, lines[7]);
  assert.equal(cardStatus(pkg("P-9", "in-work"), null), "Agent working");
});

test("offers once to add the repository's folder, then sends the task; a no adds nothing (#402)", async () => {
  const answers = { "GET /workspace/projects": [200, [{ id: "PRJ-1", name: "app" }]] };
  const refusal = [409, { code: "repo-not-in-folders", message: "That repository is not inside one of your Repo folders." }];
  const asked = [];
  let known = false;
  const { call, calls } = app({ ...answers, "POST /prompt": () => (known ? [201, { card_id: "P-1", project_id: "PRJ-1", expected_to_start: true }] : refusal) });
  const yes = async (folder) => { asked.push(folder); known = true; return true; };
  assert.equal(await sendPrompt(call, "/work/app", "fix it", { offerFolder: yes }), "Added to app; it starts on its own.");
  assert.deepEqual(asked, ["/work"]);
  assert.equal(calls.filter((c) => c.path === "/prompt").length, 2);

  const still = app({ ...answers, "POST /prompt": refusal });
  let times = 0;
  // Added, but still refused: it says so rather than ask again.
  await assert.rejects(sendPrompt(still.call, "/work/app", "fix it", { offerFolder: async () => { times++; return true; } }), /folders add \/work/);
  assert.equal(times, 1);
  const no = app({ ...answers, "POST /prompt": refusal });
  await assert.rejects(sendPrompt(no.call, "/work/app", "fix it", { offerFolder: async () => false }), /folders add \/work/);
  assert.equal(no.calls.filter((c) => c.path === "/prompt").length, 1);
});
