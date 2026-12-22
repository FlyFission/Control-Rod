// `controlrod card add` and `controlrod cards`: add and watch cards from a terminal (or an agent
// working in one) without a browser or a passkey. They talk to the running app with the token it
// writes to <home>/cli.token, which opens only listing and adding cards (services/api/src/auth.ts,
// CLI_ROUTES). Adding a card does what the board's quick add does: the project's mode, id and repo
// tags, its default lane, and for a worktree project a worktree and branch of the card's own.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, basename, join } from "node:path";

// PackageStatus (spec/generated/json-schema/PackageStatus.json) in the board's words.
const STATUS = {
  draft: "Draft",
  released: "Ready",
  "in-work": "Agent working",
  "in-verification": "Being checked",
  accepted: "Accepted",
  closed: "Closed",
};

/** A branch name from what the card asks for, as the board makes it (apps/web/src/lib/branch.ts). */
export function cardBranchName(text, rand = Math.random) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/g, "");
  const tag = Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0");
  return `${slug ? `cr/${slug}` : "cr/work-package"}-${tag}`;
}

/** The project a name or id means: exact id, else one name matched without case. Null for none given. */
export function pickProject(projects, wanted) {
  if (!wanted) return projects.length === 1 ? projects[0] : null;
  const byId = projects.find((p) => p.id === wanted);
  if (byId) return byId;
  const byName = projects.filter((p) => p.name.toLowerCase() === wanted.toLowerCase());
  if (byName.length === 1) return byName[0];
  const names = projects.map((p) => p.name).join(", ") || "none yet";
  throw new CardError(byName.length ? `More than one project is called ${wanted}; use its id.` : `No project called ${wanted}. Projects: ${names}.`);
}

export class CardError extends Error {
  /** `status` and `code` are the app's own, when the app answered. */
  constructor(message, { status, code } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A small client for the running app. `fetchImpl` is injectable for tests; `me` is the command name its messages use. */
export function client({ home, port, fetchImpl = fetch, me = "controlrod" }) {
  let token;
  try {
    token = readFileSync(join(home, "cli.token"), "utf8").trim();
  } catch {
    throw new CardError(`Control Rod is not running (or has not started since it was updated). Run \`${me} start\` first.`);
  }
  const base = `http://127.0.0.1:${port}`;
  return async function call(method, path, body) {
    let r;
    try {
      r = await fetchImpl(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new CardError(`Control Rod is not running. Run \`${me} start\` first.`);
    }
    const text = await r.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        // Something other than Control Rod may be answering on this port, or the app sent an error
        // page. Either way the reply is not one this command can read, so it says that plainly.
        throw new CardError(
          `The app on port ${port} answered ${r.status} with a reply that is not JSON. If another program uses that port, stop it or start Control Rod on another port.`,
        );
      }
    }
    if (!r.ok) {
      const why = { status: r.status, code: json?.code };
      if (r.status === 401 || r.status === 403) throw new CardError(`${json?.message ?? "Refused"}. If Control Rod was just updated, run \`${me} restart\`.`, why);
      throw new CardError(json?.message ?? `The app answered ${r.status}`, why);
    }
    return json;
  };
}

/** Adds one card. Returns the capture the app recorded and the project it went to (or null). */
export async function addCard(call, text, { project: wanted, rand } = {}) {
  const title = text.trim();
  if (!title) throw new CardError("Say what needs doing, for example: controlrod card add \"Fix the login typo\"");
  const projects = (await call("GET", "/workspace/projects")) ?? [];
  if (!wanted && projects.length > 1)
    throw new CardError(`There is more than one project; say which with --project. Projects: ${projects.map((p) => p.name).join(", ")}.`);
  const project = pickProject(projects, wanted);
  const mode = project?.mode ?? "software";
  const prefix = `[mode:${mode}]${project ? ` [project-id:${project.id}]${project.repo ? ` [repo:${project.repo}]` : ""}` : ""}\n\n`;
  const lane = project?.lane ?? "internal";
  let checkout;
  // Worktree is the only strategy a run can be bound to, so every project with a repository gets one.
  if (project?.repo) {
    const root = project.workspaceRoot || (await call("GET", "/repos")).workspace_root;
    const made = await call("POST", "/repos/materialize", {
      repo: project.repo,
      branch: cardBranchName(title, rand),
      strategy: "worktree",
      mode: mode === "capital-projects" ? "capital-projects" : "software",
      ...(root ? { workspace_root: root } : {}),
    });
    checkout = { repo: project.repo, local_path: made.local_path, branch: made.branch, ...(root ? { workspace_root: root } : {}) };
  }
  const capture = await call("POST", "/captures", { text: prefix + title, source: "cli", lane, ...(checkout ? { checkout } : {}) });
  return { capture, project };
}

/**
 * `controlrod card add`: the one line to print. Inside a git repository with no --project, the card
 * goes to that repository, as `controlrod "<task>"` does, so it is never made without its repo. A
 * card that ends up with no repo says so, with what to do to give it one.
 */
export async function addCardHere(call, text, { project, repoTop, me = "controlrod", rand, offerFolder } = {}) {
  if (!text.trim()) throw new CardError(`Say what needs doing, for example: ${me} card add "Fix the login typo"`);
  if (!project && repoTop) return sendPrompt(call, repoTop, text.trim(), { me, offerFolder });
  const { capture, project: p } = await addCard(call, text, { project, rand });
  const added = `Added ${capture.id}${p ? ` to ${p.name}` : ""}. Watch it with \`${me} cards\`.`;
  if (capture.checkout) return added;
  const fix = repoTop
    ? `To work in ${basename(repoTop)}, run it again without --project.`
    : "To work in a repo, run it from inside that repo.";
  return `${added}\nThis card has no repo, so it gets no branch or pull request. ${fix}`;
}

/** Text an agent or a tool wrote, on one line and without control characters, so it cannot move the cursor. */
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

/** The office items for this revision of a card. */
const itemsOf = (pkg, office) => (Array.isArray(office) ? office.filter((o) => o.package_id === pkg.id && o.package_revision === pkg.revision) : []);

/** A card's status in the board's words; a card in checking by its pre-check (apps/web/src/lib/board.ts). */
export function cardStatus(pkg, office = []) {
  const mine = itemsOf(pkg, office);
  // An author that stopped to ask leaves the card in work with no run going: it waits on the person.
  if (pkg.status === "in-work" && mine.some((o) => o.kind === "question")) return "Needs you";
  if (pkg.status === "in-verification") {
    if (mine.some((o) => o.kind === "dispute")) return "Needs you";
    if (mine.some((o) => o.kind === "accept")) return "Ready to accept";
  }
  // The latest run failed, stopped or was lost (issue #392): nothing is working on it any more.
  if (mine.some((o) => ENDED.has(o.kind))) return "Did not finish";
  return STATUS[pkg.status] ?? pkg.status;
}

/** Office items for a run that ended without a result. */
const ENDED = new Set(["unfinished", "lost"]);

/** Why a card is not moving, in one short line, or "": a run that ended, a question, or a held run. */
export function cardCause(pkg, office = []) {
  const mine = itemsOf(pkg, office);
  const status = cardStatus(pkg, office);
  const why =
    status === "Did not finish" ? mine.find((o) => ENDED.has(o.kind))
    : status === "Needs you" ? mine.find((o) => o.kind === "question" || o.kind === "dispute")
    : status === "Ready to accept" ? undefined
    : mine.find((o) => o.kind === "permission"); // a run held before it could start
  return why ? short(why.detail) : "";
}

const short = (text) => {
  const s = oneLine(text);
  return s.length > 140 ? `${s.slice(0, 139).trimEnd()}…` : s;
};

const cardLine = (status, id, title, cause) => `${status.padEnd(15)}  ${id}  ${oneLine(title)}${cause ? ` (${cause})` : ""}`;

/** One line per card, newest first: column, id, title. Captures still waiting for intake come first, with no id yet. */
export async function listCards(call, { project: wanted } = {}) {
  const projects = (await call("GET", "/workspace/projects")) ?? [];
  const project = wanted ? pickProject(projects, wanted) : null;
  const packages = (await call("GET", "/packages")) ?? [];
  const captures = (await call("GET", "/captures")) ?? [];
  const lines = [];
  // A task still waiting for its plan has no card yet; the office's figures say what holds it, a
  // missing agent say. An app that does not answer leaves the line without a cause.
  const waiting = captures.some((c) => c.disposition === "pending") ? ((await call("GET", "/office/figures").catch(() => null))?.figures ?? []) : [];
  for (const c of captures) {
    if (c.disposition !== "pending") continue;
    if (project && !String(c.text).includes(`[project-id:${project.id}]`)) continue;
    const words = String(c.text).replace(/\[[a-z-]+:[^\]]*\]/g, "").trim().split("\n")[0];
    const held = waiting.find((f) => (f.capture_id ?? f.package_id) === c.id && f.state !== "working");
    // No id here (#470): the capture's C-<id> is not the card's. Planning gives the card its id, the one
    // `answer` and `note` take, so printing C-<id> first made one card read as two.
    lines.push(cardLine("New", "(gets its id once planned)", words, held ? short(held.cause) : ""));
  }
  // Where a card stands, as the board reads it: an accept from the pre-check for this revision means
  // it is ready to accept, a dispute (#444) or an author's open question means it waits for you. An app too old to
  // open the office to this token leaves every such card "Being checked", as before.
  const office = packages.some((p) => p.status === "in-verification" || p.status === "in-work" || p.status === "released") ? ((await call("GET", "/office").catch(() => [])) ?? []) : [];
  for (const p of packages) {
    if (project && p.project !== project.id) continue;
    lines.push(cardLine(cardStatus(p, office), p.id, p.title, cardCause(p, office)));
  }
  return lines;
}

/**
 * The task when `controlrod "<text>"` was typed: one argument that is not a command, not a flag, and
 * has more than one word (so a mistyped command name is never added as a card). Otherwise null.
 */
export function taskFromArgs(args, known) {
  if (args.length !== 1) return null;
  const text = args[0].trim();
  if (!text || text.startsWith("-") || known.has(args[0]) || !/\s/.test(text)) return null;
  return text;
}

/**
 * The top folder of the git repository `cwd` is in, or null. Inside a linked worktree (a card's own
 * checkout, say) that is the main repository's top folder, since the task belongs to the repository.
 */
export function gitTop(cwd) {
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  const top = r.status === 0 ? r.stdout.trim() : "";
  if (!top) return null;
  const d = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], { cwd, encoding: "utf8" });
  const [dir, common] = d.status === 0 ? d.stdout.trim().split("\n") : [];
  // A linked worktree's own git dir differs from the shared one; the shared one is <main>/.git.
  if (dir && common && dir !== common && basename(common) === ".git") return dirname(common);
  return top;
}

/**
 * Sends a task for the repository at `repoPath`. Returns the one line to print; throws CardError when
 * it did not go. `offerFolder(folder)` asks the person, once, whether to add the folder that holds a
 * repository Control Rod does not know yet (issue #402); true means it was added, so the task is sent again.
 */
export async function sendPrompt(call, repoPath, text, { me = "controlrod", offerFolder } = {}) {
  const name = basename(repoPath);
  let done;
  try {
    done = await call("POST", "/prompt", { repo_path: repoPath, text });
  } catch (e) {
    if (e instanceof CardError && e.code === "project-needs-passkey") {
      throw new CardError(`${name} has no project yet. Type this task once in the board's prompt in your browser to make it (one press).`, e);
    }
    if (e instanceof CardError && e.code === "repo-not-in-folders") {
      if (offerFolder && (await offerFolder(dirname(repoPath)))) return sendPrompt(call, repoPath, text, { me });
      throw new CardError(`${e.message}\nAdd its folder with: ${me} folders add ${dirname(repoPath)}`, e);
    }
    throw e;
  }
  let project = name;
  try {
    project = ((await call("GET", "/workspace/projects")) ?? []).find((p) => p.id === done.project_id)?.name ?? name;
  } catch {
    // The card is added either way; the folder's name stands in for the project's.
  }
  return `Added to ${project}; ${done.expected_to_start ? "it starts on its own." : `it does not start on its own. \`${me} cards\` shows what it waits for.`}`;
}

/** The question's options, numbered from 1 as the board numbers them. */
const numbered = (q) => q.options.map((o, i) => `  ${i + 1}. ${o.label}`).join("\n");

/**
 * Answers the question a card's agent stopped on (issue #494): by option number (from 1), or in the
 * person's own words with --text, or both. The question is read from the office, as the board reads it.
 */
export async function answerCard(call, cardId, { option, text } = {}) {
  const office = (await call("GET", "/office")) ?? [];
  const item = Array.isArray(office) ? office.find((o) => o.kind === "question" && o.package_id === cardId) : undefined;
  if (!item?.question?.run_id) throw new CardError(`Card ${cardId} is not waiting on a question.`);
  const q = item.question;
  const body = {};
  if (option !== undefined) {
    const n = /^\d+$/.test(String(option)) ? Number(option) : NaN;
    if (!(n >= 1 && n <= q.options.length)) throw new CardError(`Pick an option from 1 to ${q.options.length}:\n${numbered(q)}`);
    body.choice = n - 1;
  }
  if (typeof text === "string" && text.trim()) body.text = text.trim();
  if (body.choice === undefined && !body.text) {
    throw new CardError(`${q.question}\n${numbered(q)}\nAnswer with an option number, or with --text "your answer".`);
  }
  await call("POST", `/packages/${encodeURIComponent(cardId)}/runs/${encodeURIComponent(q.run_id)}/answer`, body);
  return body.choice !== undefined
    ? `Answered "${q.options[body.choice].label}". The agent starts again with your answer.`
    : "Answered. The agent starts again with your answer.";
}

/**
 * Sends a note to a card's agent while it works (issue #383): the newest author run of the card's
 * revision, running or waiting to start. A running one stops and starts again with the note.
 */
export async function noteCard(call, cardId, text) {
  const note = typeof text === "string" ? text.trim() : "";
  if (!note) throw new CardError("Write what the agent should know.");
  const view = await call("GET", `/packages/${encodeURIComponent(cardId)}`);
  const rev = view?.package?.revision;
  const run = (view?.runs ?? [])
    .filter((r) => r.role === "author" && r.package_revision === rev && (r.status === "running" || r.status === "queued"))
    .sort((a, b) => Date.parse(b.queued_at) - Date.parse(a.queued_at))[0];
  if (!run) throw new CardError(`No agent is working on card ${cardId} right now. To change finished work, send it back: controlrod send-back ${cardId} "what to change"`);
  const sent = await call("POST", `/packages/${encodeURIComponent(cardId)}/runs/${encodeURIComponent(run.id)}/follow-up`, { text: note });
  return sent?.restarts ? "Sent. The agent stops and starts again with your note and its work so far." : "Sent. The agent reads your note when it starts.";
}
