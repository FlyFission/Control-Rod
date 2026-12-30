import { posix } from "node:path";
import { usuallySecret } from "../folder-files.js";
import { getOriginRemoteUrl, gh, git, gitWithBytes } from "../repo-git.js";
import { parseGithubOwnerRepoFromUrl } from "../repo-paths.js";
import { environmentSecrets, HIDDEN, maskLines, secretFileName } from "../secret-mask.js";

/**
 * Reading one repository the person picked. Files come out of git at one recorded commit, never from
 * the folder itself, so an untracked file (where passwords usually sit) cannot be read, and every
 * assistant asked about the question reads the same version. Nothing here writes, checks out or runs
 * anything from the repository.
 */
export type Repo = { name: string; path: string; root: string; branch: string; commit: string; github: string | null };
/** A look-up the person can be told about in plain words. */
export type Found = { did: string; text: string; /** Logs that go after the text. What went wrong is at their end, so a cut keeps that. */ logs?: { title: string; text: string }[] };

export class NotFound extends Error {}
const no = (message: string): never => {
  throw new NotFound(message);
};

const TREE_LINES = 400;
const READ_LINES = 600;
const MATCHES = 120;
const LOG = 40;
const MAX_FILE = 2 * 1024 * 1024;

/** Refuses what usually holds passwords or keys, by name. */
const hidden = (path: string) => usuallySecret(path) || secretFileName(path);

const KEY_BEGINS = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_ENDS = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** What a line of source code puts around a piece of a key: quotes, commas, joins, comment signs and line breaks. */
const bare = (line: string) => line.replace(/^[\s"'`,+(#*]+|(?:\\[nr]|[\s"'`,;+)\\])+$/g, "");
/** Hides secrets line by line. A key is also hidden when code holds it as one string per line, and a long
 * run of its letters alone on a line is hidden without its first line in view, as in part of a diff. */
function mask(lines: string[]): string[] {
  let open = false;
  const known = environmentSecrets();
  return maskLines(lines.map((line) => {
    const text = bare(line);
    if (KEY_BEGINS.test(line)) open = !KEY_ENDS.test(line);
    else if (open && /^[A-Za-z0-9+/=]*$/.test(text)) return text ? HIDDEN : line;
    else open = false;
    if (!/^[A-Za-z0-9+/=]{40,}$/.test(text) || !/[A-Z]/.test(text) || !/[a-z]/.test(text) || !/\d/.test(text)) return line;
    // What follows it is the rest of the same key.
    open = true;
    return HIDDEN;
  }), { known });
}
/** Hides secrets in text that is about to be sent. */
export const clean = (text: string) => mask(text.split("\n")).join("\n");

/** How many unchanged lines a diff shows around a change. */
const AROUND = 3;
/** Every line of the files, so that hiding sees a key from its first line even when only its end changed. */
const WHOLE = "--unified=10000000";
type DiffLine = { sign: string; text: string; before: number; after: number };

/**
 * The same for a diff, whose lines carry a sign in front. Both versions of each file are hidden as a whole,
 * then cut to what changed. What git adds after the line numbers is left out: it is a line from elsewhere.
 * A diff from GitHub shows only parts of files, so there a line that ends as keys do is hidden by itself.
 */
export function cleanDiff(text: string, parts = false): string {
  return text.split(/^(?=diff --git )/m).map((file) => {
    const lines = file.split("\n");
    const first = lines.findIndex((l) => l.startsWith("@@ "));
    if (first < 0) return clean(file);
    const out = [clean(lines.slice(0, first).join("\n"))];
    let hunk: DiffLine[] = [];
    let before = 0;
    let after = 0;
    const close = () => {
      out.push(...cutHunk(hunk, parts));
      hunk = [];
    };
    for (const line of lines.slice(first)) {
      const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (at) {
        close();
        [before, after] = [Number(at[1]), Number(at[2])];
      } else if (/^[ +-]/.test(line)) {
        const sign = line[0]!;
        hunk.push({ sign, text: line.slice(1), before, after });
        if (sign !== "+") before++;
        if (sign !== "-") after++;
      }
    }
    close();
    return out.join("\n") + "\n";
  }).join("");
}

function cutHunk(lines: DiffLine[], parts: boolean): string[] {
  const shown = lines.map((l) => (parts && /^[A-Za-z0-9+/]{2,}={1,2}$/.test(bare(l.text)) ? HIDDEN : l.text));
  for (const other of ["+", "-"]) {
    const mine = lines.flatMap((l, i) => (l.sign === other ? [] : [i]));
    // Hidden in either version is hidden.
    for (const [k, m] of mask(mine.map((i) => lines[i]!.text)).entries()) if (m !== lines[mine[k]!]!.text) shown[mine[k]!] = m;
  }
  const near = new Set<number>();
  for (const [i, l] of lines.entries()) if (l.sign !== " ") for (let k = i - AROUND; k <= i + AROUND; k++) near.add(k);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!near.has(i)) continue;
    let end = i;
    while (end < lines.length && near.has(end)) end++;
    const piece = lines.slice(i, end);
    const count = (other: string) => piece.filter((l) => l.sign !== other).length;
    out.push(`@@ -${piece[0]!.before},${count("+")} +${piece[0]!.after},${count("-")} @@`, ...piece.map((l, k) => l.sign + shown[i + k]!));
    i = end;
  }
  return out;
}

const asked = (args: string[]) => ["--literal-pathspecs", "-c", "log.showSignature=false", "-c", "core.quotePath=false", ...args];
const where = (repo: Pick<Repo, "path" | "root">) => ({
  cwd: repo.path,
  workspaceRoot: repo.root,
  timeout: 20_000,
  // A partial clone would otherwise fetch missing files from the network.
  extraEnv: { GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
});
const run = (repo: Pick<Repo, "path" | "root">, args: string[]) => git(asked(args), where(repo));

/** The repository as it stands now. Everything said about it afterwards is about this commit. */
export async function openRepo(name: string, path: string, root: string): Promise<Repo> {
  const at = { path, root };
  const commit = await run(at, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).catch(() => "");
  if (!/^[0-9a-f]{40,64}$/.test(commit)) return no(`${name} has no commits to read yet.`);
  const branch = await run(at, ["symbolic-ref", "--short", "--quiet", "HEAD"]).catch(() => "");
  return { name, path, root, branch, commit, github: parseGithubOwnerRepoFromUrl(await getOriginRemoteUrl(path, root)) };
}

/** A path inside the repository, as git names it. */
export function inRepo(path: string): string {
  const p = posix.normalize(path.trim().replace(/^\.?\/+/, "") || ".");
  if (p === ".." || p.startsWith("../") || p.startsWith("/") || p.includes("\0") || p.length > 1024) return no("That path is outside the repository.");
  return p === "." ? "" : p.replace(/\/$/, "");
}

async function commitOf(repo: Repo, ref: string | undefined): Promise<string> {
  if (!ref) return repo.commit;
  if (!/^[A-Za-z0-9][\w./@{}~^-]{0,199}$/.test(ref)) return no(`${ref} is not a branch or commit name.`);
  const sha = await run(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]).catch(() => "");
  return /^[0-9a-f]{40,64}$/.test(sha) ? sha : no(`There is no branch or commit called ${ref} on this computer.`);
}

const files = async (repo: Repo, commit: string, under: string) =>
  (await run(repo, ["ls-tree", "-r", "-z", "--name-only", commit, ...(under ? ["--", under] : [])])).split("\0").filter(Boolean);

/** The files under a folder. Large folders are shown as folders with how many files each holds. */
export async function tree(repo: Repo, folder: string, ref?: string): Promise<Found> {
  const under = inRepo(folder);
  const all = await files(repo, await commitOf(repo, ref), under);
  if (!all.length) return no(`There is no folder ${under || "with files"} at this commit.`);
  const did = `Listed ${under || "the top folder"}`;
  if (all.length <= TREE_LINES) return { did, text: all.join("\n") };
  const skip = under ? under.length + 1 : 0;
  const counts = new Map<string, number>();
  for (const f of all) {
    const rest = f.slice(skip).split("/");
    const key = rest.length === 1 ? rest[0]! : rest.slice(0, rest.length > 2 ? 2 : 1).join("/") + "/";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const lines = [...counts].map(([k, n]) => (k.endsWith("/") ? `${k} (${n} files)` : k));
  return { did, text: `${all.length} files under ${under || "the top folder"}:\n` + lines.slice(0, TREE_LINES).join("\n") + (lines.length > TREE_LINES ? `\n… ${lines.length - TREE_LINES} more` : "") };
}

/** Files whose path holds every given word. */
export async function find(repo: Repo, words: string, ref?: string): Promise<Found> {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.length) return no("Say which file name to find.");
  const hits = (await files(repo, await commitOf(repo, ref), "")).filter((f) => wanted.every((w) => f.toLowerCase().includes(w)));
  return { did: `Looked for files named ${words}`, text: hits.length ? hits.slice(0, 200).join("\n") + (hits.length > 200 ? `\n… ${hits.length - 200} more` : "") : "No file has that name." };
}

export async function search(repo: Repo, text: string, folder: string, regex: boolean, ref?: string): Promise<Found> {
  if (!text || text.length > 300) return no("Give between 1 and 300 characters to search for.");
  const under = inRepo(folder);
  const commit = await commitOf(repo, ref);
  const out = await run(repo, ["grep", "-n", "-I", "-i", "-z", "--no-color", "--full-name", regex ? "-E" : "-F", "-e", text, commit, ...(under ? ["--", under] : [])]).catch(
    // git grep ends with 1 when nothing matches.
    (error: unknown) => ((error as { code?: unknown }).code === 1 ? "" : no(regex ? "That pattern could not be searched. Try plain text." : "That search gave too much or took too long. Narrow it with in:folder.")),
  );
  const hits: string[] = [];
  let more = false;
  // Each file is hidden as a whole, as when it is read: one line of a key says nothing about being one.
  const seen = new Map<string, string[] | undefined>();
  for (const line of out.split("\n")) {
    const [at, n, body] = line.split("\0");
    if (body === undefined) continue;
    const path = at!.slice(commit.length + 1);
    if (hidden(path)) continue;
    if (hits.length >= MATCHES) {
      more = true;
      break;
    }
    if (!seen.has(path)) seen.set(path, await masked(repo, commit, path));
    const shown = seen.get(path)?.[Number(n) - 1];
    if (shown === undefined) continue;
    // A match on what was hidden would let someone guess it letter by letter, so it is not told apart from none.
    if (shown !== body.replace(/\r$/, "") && (regex || !shown.toLowerCase().includes(text.toLowerCase()))) continue;
    hits.push(`${versioned(repo, path, commit)}:${n}: ${shown.slice(0, 300)}`);
  }
  const notes = more ? ["… there are more matches. Narrow it with in:folder."] : [];
  return { did: `Searched for “${text}”${under ? ` in ${under}` : ""}`, text: [hits.length ? hits.join("\n") : "Nothing matches.", ...notes].join("\n") };
}

/** The file a short name such as `app.ts` stands for: the one that was read, or the only one so named. */
export async function named(repo: Repo, file: string, read: string[], ref?: string): Promise<string> {
  const path = inRepo(file);
  const all = (await files(repo, await commitOf(repo, ref), "")).filter((f) => f === path || f.endsWith("/" + path));
  if (all.includes(path)) return path;
  const seen = all.filter((f) => read.some((r) => (r + " ").includes(`Read ${f}${ref ? "@" + ref : ""} `)));
  const [one, ...others] = seen.length ? seen : all;
  return one && !others.length ? one : path;
}

export type SourceRead = { path: string; commit: string; from: number; to: number };
export type Page = SourceRead & { total: number; lines: string[] };

/** Use the explicit commit on a versioned citation, otherwise use the recorded read. A short name
 * or overlapping line read at two revisions is not enough to choose one of them. */
export async function citedPage(repo: Repo, file: string, line: number, reads: SourceRead[] | undefined, legacy: string[]) {
  const wanted = versionIn(file);
  const path = inRepo(wanted.path);
  if (wanted.ref) {
    const commit = await commitOf(repo, wanted.ref);
    if (!commit.startsWith(wanted.ref)) return no("The cited commit is ambiguous.");
    const snapshot = { ...repo, commit };
    const target = await named(snapshot, path, legacy, wanted.ref);
    return page(snapshot, target, Math.max(1, line - 60), line + 240);
  }
  const matching = reads?.filter((r) => r.path === path || r.path.endsWith("/" + path)) ?? [];
  const exact = matching.filter((r) => r.path === path);
  const candidates = exact.length ? exact : matching;
  const covering = candidates.filter((r) => r.from <= line && line <= r.to);
  const [one, ...others] = covering.length ? covering : candidates;
  if (one && others.some((r) => r.commit !== one.commit || r.path !== one.path))
    return no("More than one file or revision matches that citation. Ask for a single version.");
  const source = one ? { ...repo, commit: one.commit } : repo;
  const target = one?.path ?? await named(repo, path, reads ? [] : legacy);
  return page(source, target, Math.max(1, line - 60), line + 240);
}

/** A path as answers name it. One read at another version says which, so that opening it shows the same lines. */
const versioned = (repo: Repo, path: string, commit: string) => (commit === repo.commit ? path : `${path}@${commit.slice(0, 12)}`);
/** The path and the version in such a name. */
export function versionIn(name: string): { path: string; ref?: string } {
  const m = /^(.+)@([0-9a-f]{12})$/.exec(name);
  return m ? { path: m[1]!, ref: m[2]! } : { path: name };
}

/** A file's lines with secrets hidden, or nothing when it is too large to be read here. */
async function masked(repo: Repo, commit: string, path: string): Promise<string[] | undefined> {
  const size = Number(await run(repo, ["cat-file", "-s", `${commit}:${path}`]).catch(() => Infinity));
  if (size > MAX_FILE) return undefined;
  return mask((await gitWithBytes(asked(["cat-file", "blob", `${commit}:${path}`]), where(repo))).toString("utf8").split(/\r?\n/));
}

/** Part of one file, with secrets hidden before the part is cut, so a key cut in half stays hidden. */
export async function page(repo: Repo, file: string, from = 1, to?: number, ref?: string): Promise<Page> {
  const path = inRepo(file);
  if (!path) return no("Name a file.");
  if (hidden(path)) return no(`${path} usually holds passwords or keys, so it is left out.`);
  const commit = await commitOf(repo, ref);
  const entry = /^(\d+) (\w+) ([0-9a-f]+)\s+(\d+|-)\t/.exec(await run(repo, ["ls-tree", "-l", commit, "--", path]).catch(() => ""));
  if (!entry || entry[2] !== "blob" || entry[1] === "120000") return no(`There is no file ${path} at this commit.`);
  if (Number(entry[4]) > MAX_FILE) return no(`${path} is too large to read here.`);
  const text = (await gitWithBytes(asked(["cat-file", "blob", entry[3]!]), where(repo))).toString("utf8").replace(/\r?\n$/, "");
  if (text.slice(0, 8000).includes("\0")) return no(`${path} is not a text file.`);
  const lines = clean(text).split("\n");
  const start = Math.min(Math.max(1, from), lines.length);
  const end = Math.min(lines.length, Math.max(start, to ?? start + READ_LINES - 1), start + READ_LINES - 1);
  return { path, commit, from: start, to: end, total: lines.length, lines: lines.slice(start - 1, end).map((l) => l.slice(0, 2000)) };
}

export async function read(repo: Repo, file: string, from?: number, to?: number, ref?: string): Promise<Found & { source: SourceRead }> {
  const p = await page(repo, file, from, to, ref);
  const whole = p.from === 1 && p.to === p.total;
  const name = versioned(repo, p.path, p.commit);
  return {
    source: { path: p.path, commit: p.commit, from: p.from, to: p.to },
    did: `Read ${name}${whole ? "" : ` lines ${p.from} to ${p.to}`}`,
    text: `${name}, lines ${p.from} to ${p.to} of ${p.total}:\n` + p.lines.map((l, i) => `${p.from + i}\t${l}`).join("\n"),
  };
}

const LINE = "--format=%h %ad %an: %s";
export async function log(repo: Repo, folder: string, since?: string, ref?: string): Promise<Found> {
  const under = inRepo(folder);
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return no("Write since: as a date, such as since:2026-01-31.");
  const out = await run(repo, ["log", LINE, "--date=iso-local", "-n", String(LOG), ...(since ? [`--since=${since}T00:00:00`] : []), await commitOf(repo, ref), ...(under ? ["--", under] : [])]);
  return { did: `Read the history${under ? ` of ${under}` : ""}${since ? ` since ${since}` : ""}`, text: clean(out) || "No commits." };
}

/** A diff of the files that may be read. Others are named, without their content. */
async function changed(repo: Repo, args: string[], only: string): Promise<string> {
  const under = inRepo(only);
  const names = (await run(repo, [...args, "--name-only", "--no-renames", "-z", ...(under ? ["--", under] : [])])).split("\0").map((n) => n.replace(/^\n+/, "")).filter(Boolean);
  const open = names.filter((n) => !hidden(n));
  const left = names.length - open.length;
  if (!names.length) return "No changes.";
  // A very wide change is listed. Its files can be read one at a time.
  const list = `Too much changed to show at once. Pick one with in:path.\n${open.join("\n")}`;
  const body = !open.length ? "" : open.length > 300 ? list
    : await run(repo, [...args, "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--stat=120", "--patch", WHOLE, "--", ...open]).then((d) => cleanDiff(d), () => list);
  return body + (left ? `\n${left} files that usually hold passwords or keys were left out.` : "");
}

export async function show(repo: Repo, ref: string, only = ""): Promise<Found> {
  const sha = await commitOf(repo, ref);
  const about = await run(repo, ["show", "--no-patch", "--format=commit %H%nAuthor: %an%nDate: %ad%n%n%B", "--date=iso-local", sha]);
  // Against the first parent, so a merge shows what it brought in.
  const body = await changed(repo, ["diff-tree", "-r", "--root", "-m", "--first-parent", "--no-commit-id", sha], only);
  return { did: `Read commit ${sha.slice(0, 8)}`, text: clean(about) + "\n\n" + body };
}

export async function diff(repo: Repo, base: string, only = "", ref?: string): Promise<Found> {
  const from = await run(repo, ["merge-base", await commitOf(repo, base), await commitOf(repo, ref)]).catch(() => no(`${base} shares no history with this commit.`));
  return { did: `Compared with ${base}`, text: await changed(repo, ["diff", from, await commitOf(repo, ref)], only) };
}

/** Work in the folder that is not committed yet, for files git already follows. */
export async function changes(repo: Repo, only = ""): Promise<Found> {
  return { did: "Read the uncommitted changes", text: await changed(repo, ["diff", "HEAD"], only) };
}

export async function branches(repo: Repo): Promise<Found> {
  const out = await run(repo, ["for-each-ref", "--sort=-committerdate", "--count=30", "--format=%(refname:short) %(objectname:short) %(committerdate:iso-local) %(contents:subject)", "refs/heads", "refs/remotes"]);
  return { did: "Listed the branches", text: clean(out) || "No branches." };
}

/* GitHub, through the sign-in already on this computer. Only reads. */

const hub = async (repo: Repo, args: string[], timeout = 20_000): Promise<string> => {
  if (!repo.github) return no("This repository is not on GitHub.");
  return gh([...args, "--repo", repo.github], { timeout, host: "github.com" }).catch(() => no("GitHub did not answer that. Check the number, or the sign-in on this computer."));
};
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const cut = (s: unknown, n: number) => {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n) + "\n… cut" : t;
};
const number = (n: string) => (/^#?[1-9]\d{0,8}$/.test(n) ? n.replace("#", "") : no("Give a number, such as 12."));

const FAILED = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
/** Every check with its result. A commit status carries state; a check run carries status and conclusion. */
const checkList = (rollup: unknown): { name: string; result: string; url: string }[] =>
  (Array.isArray(rollup) ? (rollup as Json[]) : []).map((c) => ({
    name: String(c.name ?? c.context ?? "check"),
    result: String(c.state ?? (c.status === "COMPLETED" ? c.conclusion : "RUNNING")),
    url: String(c.detailsUrl ?? ""),
  }));
export function checksWord(rollup: unknown): "failing" | "running" | "passing" | "none" {
  const all = checkList(rollup);
  if (all.some((c) => FAILED.has(c.result))) return "failing";
  if (all.some((c) => !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.result))) return "running";
  return all.length ? "passing" : "none";
}

export type Pull = { number: number; title: string; url: string; draft: boolean; checks: ReturnType<typeof checksWord>; review: string; branch: string; updated: string };
export async function openPulls(repo: Pick<Repo, "github">, limit = 30): Promise<Pull[]> {
  const list = JSON.parse(await hub(repo as Repo, ["pr", "list", "--state", "open", "--limit", String(limit), "--json", "number,title,url,isDraft,headRefName,updatedAt,reviewDecision,statusCheckRollup"])) as Json[];
  return list.map((p) => ({
    number: Number(p.number), title: clean(String(p.title)), url: String(p.url), draft: p.isDraft === true, checks: checksWord(p.statusCheckRollup),
    review: String(p.reviewDecision ?? ""), branch: String(p.headRefName), updated: String(p.updatedAt),
  }));
}
export async function prs(repo: Repo): Promise<Found> {
  const open = await openPulls(repo);
  const merged = JSON.parse(await hub(repo, ["pr", "list", "--state", "merged", "--limit", "10", "--json", "number,title,mergedAt"])) as Json[];
  return {
    did: "Listed the pull requests",
    text: "Open:\n" + (open.map((p) => `#${p.number} ${p.title} (${[p.draft ? "draft" : "ready", `checks ${p.checks}`, p.review.toLowerCase().replaceAll("_", " "), p.branch, p.updated].filter(Boolean).join(", ")})`).join("\n") || "none") +
      "\n\nLast merged:\n" + (merged.map((p) => `#${p.number} ${clean(String(p.title))} (${p.mergedAt})`).join("\n") || "none"),
  };
}
export async function pr(repo: Repo, n: string): Promise<Found> {
  const p = JSON.parse(await hub(repo, ["pr", "view", number(n), "--json", "number,title,state,isDraft,author,body,url,baseRefName,headRefName,mergeable,reviewDecision,statusCheckRollup,files,comments,reviews,mergedAt,createdAt"])) as Json;
  const said = [...(p.reviews ?? []), ...(p.comments ?? [])].filter((c: Json) => String(c.body ?? "").trim()).slice(-20) as Json[];
  return {
    did: `Read pull request ${p.number}`,
    text: clean([
      `#${p.number} ${p.title}`,
      `${p.state}${p.isDraft ? ", draft" : ""}${p.mergedAt ? `, merged ${p.mergedAt}` : ""}, ${p.headRefName} into ${p.baseRefName}, by ${p.author?.login ?? "unknown"}, opened ${p.createdAt}`,
      p.url,
      `Mergeable: ${p.mergeable}. Review: ${p.reviewDecision || "none"}. Checks: ${checksWord(p.statusCheckRollup)}${checkList(p.statusCheckRollup).filter((c) => FAILED.has(c.result)).map((c) => `, ${c.name} failed`).join("")}.`,
      cut(p.body, 12_000),
      "Files:\n" + (p.files ?? []).slice(0, 200).map((f: Json) => `${f.path} +${f.additions} -${f.deletions}`).join("\n"),
      ...said.map((c) => `Comment by ${c.author?.login ?? "unknown"} (${c.submittedAt ?? c.createdAt}):\n${cut(c.body, 3000)}`),
    ].join("\n\n")),
  };
}
export async function prdiff(repo: Repo, n: string): Promise<Found> {
  const whole = await hub(repo, ["pr", "diff", number(n), "--color", "never"], 30_000);
  let left = 0;
  const kept = whole.split(/^(?=diff --git )/m).filter((part) => {
    const names = /^diff --git (.*)/.exec(part)?.[1] ?? "";
    // Both names, and the ones git gives after --- and +++, so a renamed file cannot slip through.
    const paths = [...names.split(/ (?="?b\/)/), ...[...part.matchAll(/^(?:---|\+\+\+|rename from|rename to) (.+)$/gm)].map((m) => m[1]!)].map((x) => x.replace(/^"?(?:[ab]\/)?|"$/g, ""));
    if (!paths.some(hidden)) return true;
    left++;
    return false;
  });
  return { did: `Read the changes in pull request ${number(n)}`, text: cleanDiff(kept.join(""), true) + (left ? `\n${left} files that usually hold passwords or keys were left out.` : "") };
}
/** The checks of a pull request, with the end of the log of up to two that failed. */
export async function checks(repo: Repo, n: string): Promise<Found> {
  const p = JSON.parse(await hub(repo, ["pr", "view", number(n), "--json", "statusCheckRollup,headRefOid"])) as Json;
  const all = checkList(p.statusCheckRollup);
  const logs: NonNullable<Found["logs"]> = [];
  for (const c of all.filter((x) => FAILED.has(x.result))) {
    const job = /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/\d+\/job\/(\d+)/.exec(c.url)?.[1];
    if (!job || logs.length >= 2) continue;
    const text = await hub(repo, ["run", "view", "--job", job, "--log-failed"], 45_000).catch(() => "");
    // Each line starts with the job, the step and a time.
    const lines = text.split("\n").map((l) => l.split("\t").slice(2).join("\t").replace(/^\uFEFF?\S+Z /, "").replace(/\u001b\[[0-9;]*m/g, ""));
    if (text) logs.push({ title: `Log of ${c.name}, last ${Math.min(lines.length, 200)} lines of the failed step:`, text: clean(lines.slice(-200).join("\n")) });
  }
  return {
    did: `Read the checks of pull request ${number(n)}`,
    text: `At ${String(p.headRefOid).slice(0, 8)}:\n` + (all.map((c) => `${c.name}: ${c.result.toLowerCase()}`).join("\n") || "No checks."),
    logs,
  };
}
export async function issues(repo: Repo): Promise<Found> {
  const list = JSON.parse(await hub(repo, ["issue", "list", "--state", "open", "--limit", "50", "--json", "number,title,labels,updatedAt"])) as Json[];
  return { did: "Listed the open issues", text: clean(list.map((i) => `#${i.number} ${i.title}${i.labels?.length ? ` [${i.labels.map((l: Json) => l.name).join(", ")}]` : ""} (${i.updatedAt})`).join("\n")) || "No open issues." };
}
export async function issue(repo: Repo, n: string): Promise<Found> {
  const i = JSON.parse(await hub(repo, ["issue", "view", number(n), "--json", "number,title,state,author,body,url,comments,createdAt"])) as Json;
  return {
    did: `Read issue ${i.number}`,
    text: clean([`#${i.number} ${i.title}`, `${i.state}, by ${i.author?.login ?? "unknown"}, opened ${i.createdAt}`, i.url, cut(i.body, 12_000),
      ...((i.comments ?? []) as Json[]).slice(-20).map((c) => `Comment by ${c.author?.login ?? "unknown"} (${c.createdAt}):\n${cut(c.body, 3000)}`)].join("\n\n")),
  };
}
