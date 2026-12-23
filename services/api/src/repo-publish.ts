import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getOriginRemoteUrl, gh, git } from "./repo-git.js";
import { environmentSecrets, findSecrets, secretFileName } from "./secret-mask.js";
import {
  SAFE_OWNER_REPO,
  assertValidBranch,
  isContainedIn,
  parseGithubOwnerRepoFromUrl,
  resolveSafeWorkspaceRoot,
  resolveWithoutSymlinks,
} from "./repo-paths.js";
import { stackSecret } from "./stack-secrets.js";

/** What publishing an accepted card's checkout did. */
/**
 * The state and check rollup of a pull request on github.com, read-only, as gh prints them. Only a
 * plain https://github.com/<owner>/<repo>/pull/<n> link is read; anything else is refused.
 */
export async function readPullRequestFacts(url: string, timeout = 8_000): Promise<string> {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/[1-9][0-9]*$/.exec(url);
  if (!m || /^\.+$/.test(m[1]!) || /^\.+$/.test(m[2]!)) throw new Error("not a GitHub pull request link");
  return gh(["pr", "view", url, "--json", "state,statusCheckRollup,mergeable,reviewDecision"], { timeout, host: "github.com" });
}

/** The commit GitHub currently has as this pull request's head. Read-only. Not the status token. */
export async function readPullRequestHead(url: string, timeout = 8_000): Promise<string | null> {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/[1-9][0-9]*$/.exec(url);
  if (!m || /^\.+$/.test(m[1]!) || /^\.+$/.test(m[2]!)) return null;
  const raw = await gh(["pr", "view", url, "--json", "headRefOid"], { timeout, host: "github.com" });
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("headRefOid" in parsed)) return null;
  const sha = parsed.headRefOid;
  return typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

/** `gh pr list --head` takes a branch name. `owner:branch` is unsupported and returns nothing. */
export function existingPullRequestListArgs(owner: string, repo: string, branch: string): string[] {
  return ["pr", "list", "--repo", `${owner}/${repo}`, "--head", branch, "--state", "open", "--json", "url,headRefOid,isCrossRepository,headRefName,headRepositoryOwner"];
}

/**
 * The one open pull request already on this branch, if a second read of its head matches the list.
 * This is the binding for a card that has not been accepted, so Control Rod has not opened one.
 */
export async function findVerifiedPullRequest(owner: string, repo: string, branch: string): Promise<{ url: string; head: string } | null> {
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  if (!branch || branch.startsWith("-") || branch.includes("..")) return null;
  let raw: string;
  try {
    raw = await gh(existingPullRequestListArgs(owner, repo, branch), { timeout: 8_000, host: "github.com" });
  } catch {
    return null;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return null;
  const matches: { url: string; head: string }[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    if (!("url" in item) || !("headRefOid" in item) || !("headRefName" in item)) continue;
    const url = item.url;
    const listed = item.headRefOid;
    const ref = item.headRefName;
    if (typeof url !== "string" || typeof listed !== "string" || typeof ref !== "string") continue;
    if (ref !== branch) continue;
    if ("isCrossRepository" in item && item.isCrossRepository === true) continue;
    const ownerField = "headRepositoryOwner" in item ? item.headRepositoryOwner : undefined;
    const login = ownerField && typeof ownerField === "object" && "login" in ownerField ? ownerField.login : "";
    if (typeof login === "string" && login !== "" && login.toLowerCase() !== owner.toLowerCase()) continue;
    const verified = await readPullRequestHead(url);
    if (verified === listed) matches.push({ url, head: verified });
  }
  return matches.length === 1 ? matches[0]! : null;
}

export type PublishResult =
  | { opened: true; url: string; branch: string; head: string; reused: boolean }
  | { opened: false; reason: "not-github" | "no-changes" | "failed" | "lane" | "secret"; detail: string };

/** What goes out: exactly the accepted work, built from recorded inputs, never from the live tree. */
interface PublishInput {
  /** owner/name on github.com. */
  repo: string;
  /** The workspace root and the bound linked worktree, used only to find the repository. */
  root: string;
  path: string;
  /** The commit the card was bound to, and the commit the accepted author run ended on (same or a descendant). */
  boundHead: string;
  finalHead: string;
  /** The accepted patch output, applied on finalHead in a private index; null when the author committed instead. */
  patch: Buffer | null;
  /** A branch only this package revision publishes to, e.g. controlrod/WP-12-r0. */
  publishBranch: string;
  title: string;
  body: string;
  /** When the work was accepted (ISO time). The commit carries it, so a retry rebuilds the same commit. */
  acceptedAt: string;
  /** Git trailers naming the card, its agents and its acceptance (commitTrailers). */
  trailers?: string;
  /** The same trailers in the words an earlier version used, so a retry finds a commit made with them. */
  trailersBefore?: string;
  /** Asked right before anything leaves: may this work still go out (its lane)? */
  stillAllowed: () => Promise<boolean>;
  /** Epoch ms after which nothing new is sent: the attempt's claim (the lane barrier) may have run out. */
  deadline?: number;
  /**
   * A follow-up fix (fixup.ts): push to this existing pull request's branch instead of opening one.
   * The bound commit is the pull request's head when the fix started, and the push goes ahead only
   * while the branch on GitHub still ends there, so nobody's later commits are overwritten.
   */
  update?: { prUrl: string };
}

/** Any path inside one of Control Rod's reserved run folders. */
const RUN_DIR_PATH = /(^|\/)\.controlrod-run-[^/]*(\/|$)/i;

/**
 * Opens a draft pull request for accepted work.
 *
 * What may leave the machine is one commit (the bound commit plus the accepted patch, the
 * deliverable the checker reviewed), to one branch of its own, on one repository on github.com.
 * Nothing about the checkout may change that, so the checkout is used only as a store of objects:
 * the commit is built and pushed from an empty scratch repository made here, with no config of the
 * user's, the system's or the checkout's, no hooks, no remotes, and the target given as a URL. The
 * bound commit must already be in the default branch's history on GitHub, so the pull request holds
 * exactly the one checked commit; the commit has a fixed identity and the accept time, so a retry
 * rebuilds the very same commit. The pull request is a draft against the default branch, so the
 * owner's merge stays the check-in. The caller holds the lane barrier (see publishAccepted);
 * `stillAllowed` is asked again before the push and before the pull request, and `deadline` stops
 * a slow attempt before it sends anything once its claim could have run out.
 */
export async function publishCheckout(input: PublishInput, testing: { pushUrl?: string; onBase?: (oid: string, base: string) => Promise<boolean>; defaultBranch?: string } = {}): Promise<PublishResult> {
  const branch = assertValidBranch(input.publishBranch);
  const root = resolveSafeWorkspaceRoot(input.root);
  const path = resolveWithoutSymlinks(input.path);
  if (path === root || !isContainedIn(root, path)) return { opened: false, reason: "failed", detail: "The checkout is not inside its workspace root." };
  // A project bound to a local clone names the clone, not owner/name. When the clone's origin is on
  // GitHub, that is the repository the pull request goes to (most projects are made this way).
  let repo = input.repo;
  if (!SAFE_OWNER_REPO.test(repo)) repo = parseGithubOwnerRepoFromUrl(await getOriginRemoteUrl(path, root)) ?? "";
  if (!SAFE_OWNER_REPO.test(repo)) return { opened: false, reason: "not-github", detail: "Only a GitHub repository gets a pull request; the work stays on its local branch." };
  if (!/^[0-9a-f]{40,64}$/.test(input.boundHead) || !/^[0-9a-f]{40,64}$/.test(input.finalHead)) return { opened: false, reason: "failed", detail: "The recorded commits are not commit ids." };
  if (input.finalHead !== input.boundHead) return { opened: false, reason: "failed", detail: "The author committed on the branch, and the check reviewed only the patch, so nothing was pushed. Open the pull request yourself after reviewing those commits." };
  if (!input.patch || input.patch.toString("utf8").trim() === "") return { opened: false, reason: "no-changes", detail: "The accepted work has no patch for the repository, so there is nothing to open a pull request for." };
  const owner = repo.replace(/\.git$/i, "");
  const when = new Date(input.acceptedAt);
  if (Number.isNaN(when.getTime())) return { opened: false, reason: "failed", detail: "The accept decision has no usable time." };
  const late = () => input.deadline !== undefined && Date.now() > input.deadline;
  const scratch = mkdtempSyncSafe();
  try {
    // The checkout's object store, and nothing else of it.
    const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: path, workspaceRoot: root });
    const objects = resolveWithoutSymlinks(join(common, "objects"));
    if (!isContainedIn(root, objects)) return { opened: false, reason: "failed", detail: "The checkout's objects are outside its workspace root." };
    // An empty repository of our own: no user, system or checkout config, no hooks, no remotes.
    const repo = join(scratch, "repo.git");
    const home = join(scratch, "home");
    mkdirSync(home, { mode: 0o700 });
    const clean = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: "/dev/null", GIT_NO_REPLACE_OBJECTS: "1", HOME: home, XDG_CONFIG_HOME: home };
    await git(["init", "-q", "--bare", repo], { cwd: scratch, workspaceRoot: scratch, extraEnv: clean });
    writeFileSync(join(repo, "objects", "info", "alternates"), `${objects}\n`, { mode: 0o600 });
    const index = join(scratch, "index");
    const patchFile = join(scratch, "accepted.patch");
    writeFileSync(patchFile, input.patch, { mode: 0o600 });
    const env = { ...clean, GIT_DIR: repo, GIT_INDEX_FILE: index };
    const opts = { cwd: scratch, workspaceRoot: scratch, timeout: 60_000, extraEnv: env };
    // No redirects (a renamed repository must not take the push elsewhere), TLS always verified.
    const pinned = ["-c", "push.followTags=false", "-c", "push.recurseSubmodules=no", "-c", "push.gpgSign=false", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true"];
    await git(["cat-file", "-e", `${input.boundHead}^{commit}`], opts);
    // Build the candidate: the bound commit plus the accepted patch, in a private index.
    await git(["read-tree", input.boundHead], opts);
    await git(["apply", "--cached", "--whitespace=nowarn", patchFile], opts);
    const tree = await git(["write-tree"], opts);
    if (tree === (await git(["rev-parse", `${input.boundHead}^{tree}`], opts))) return { opened: false, reason: "no-changes", detail: "The accepted patch changes nothing in the repository, so there is nothing to open a pull request for." };
    // Nothing under a reserved run folder may change, whether added, edited or removed. Paths are
    // read NUL-separated, never as quoted text.
    const touched = await git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", input.boundHead, tree], opts);
    if (touched.split("\0").some((l) => RUN_DIR_PATH.test(l))) return { opened: false, reason: "failed", detail: "The accepted patch touches a .controlrod-run-* folder; nothing was pushed." };
    // Nothing that holds a secret may leave: a file named like one, or added text with one in it.
    const secret = (await secretInChange(input.boundHead, tree, opts)) ?? secretInTitle(input.title);
    if (secret) return { opened: false, reason: "secret", detail: secret };
    // A fixed identity and the accept time make the commit depend only on what was accepted.
    const date = `${Math.floor(when.getTime() / 1000)} +0000`;
    const who = {
      GIT_AUTHOR_NAME: "Control Rod", GIT_AUTHOR_EMAIL: "controlrod@localhost", GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: "Control Rod", GIT_COMMITTER_EMAIL: "controlrod@localhost", GIT_COMMITTER_DATE: date,
    };
    const build = (trailers?: string) => git(["commit-tree", tree, "-p", input.boundHead, "-m", input.title.slice(0, 200), "-m", "Accepted in Control Rod.", ...(trailers ? ["-m", trailers] : [])], { ...opts, extraEnv: { ...env, ...who } });
    let head = await build(input.trailers);
    const ghOpts = { timeout: 30_000, ceilingDir: root, host: "github.com" };
    const repoArg = `github.com/${owner}`;
    const base = testing.defaultBranch ?? (await gh(["repo", "view", repoArg, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"], ghOpts)).trim();
    assertValidBranch(base, "default branch");
    // The bound commit must already be in the default branch's history on GitHub (not only in a fork
    // or on another branch), so the pull request holds exactly the one checked commit.
    const onBase = testing.onBase ?? (async (oid: string, b: string) => {
      const status = await gh(["api", `repos/${owner}/compare/${encodeURIComponent(b)}...${oid}`, "--jq", ".status"], ghOpts).catch(() => "");
      return status.trim() === "identical" || status.trim() === "behind";
    });
    if (!input.update && !(await onBase(input.boundHead, base))) return { opened: false, reason: "failed", detail: `The commit this card started from is not on ${base} on GitHub, so a pull request would carry commits nobody checked. Push or merge the base first.` };
    const target = testing.pushUrl ?? `https://github.com/${owner}.git`;
    const cred = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
    // These git processes run with an empty home of their own, so `gh auth git-credential` cannot
    // find the person's GitHub sign-in there and the push is refused. The token is read once with
    // the person's own environment and given only to these git processes and their helper.
    const token = stackSecret("GH_TOKEN") || (await gh(["auth", "token", "--hostname", "github.com"], ghOpts).catch(() => ""));
    const pushOpts = token ? { ...opts, extraEnv: { ...env, GH_TOKEN: token } } : opts;
    // The branch is this package revision's own: absent, or already exactly this commit (a retry).
    const remote = await git([...pinned, ...cred, "ls-remote", target, `refs/heads/${branch}`], pushOpts);
    const there = remote.split(/\s+/)[0] ?? "";
    // A retry of an attempt made before commits carried trailers, or carried today's words in them,
    // finds that attempt's commit: the same tree, parent, message and time. It is this card's own
    // work, so it is used as is.
    if (there && there !== head && input.trailers && (there === (await build(input.trailersBefore)) || there === (await build()))) head = there;
    if (input.update) return await pushToPullRequest(input.update.prUrl, { there, head, branch, boundHead: input.boundHead, target, pinned, cred, pushOpts, ghOpts, gate: () => gateFor(input, late) });
    if (there && there !== head) return { opened: false, reason: "failed", detail: `The branch ${branch} already exists on GitHub with other work; nothing was pushed.` };
    // Before anything is sent: the lane first, then the deadline, so a slow lane read cannot outlast the claim.
    const gate = async (what: string): Promise<PublishResult | null> => {
      if (!(await input.stillAllowed())) return { opened: false, reason: "lane", detail: `The work's lane was raised, so ${what}.` };
      if (late()) return { opened: false, reason: "failed", detail: `Opening the pull request took too long, so ${what}; it is tried again later.` };
      return null;
    };
    if (!there) {
      const stop = await gate("nothing was pushed");
      if (stop) return stop;
      await git([...pinned, ...cred, "push", "--no-follow-tags", "--no-recurse-submodules", "--no-verify", `--force-with-lease=refs/heads/${branch}:`, target, `${head}:refs/heads/${branch}`], { ...pushOpts, timeout: 90_000 });
    }
    // The base may have moved while the push ran: it must still be the default branch, with the bound commit in its history.
    const baseNow = testing.defaultBranch ?? (await gh(["repo", "view", repoArg, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"], ghOpts)).trim();
    if (baseNow !== base || !(await onBase(input.boundHead, base))) return { opened: false, reason: "failed", detail: `The default branch changed while the work was pushed, so no pull request was opened; the branch ${branch} is on GitHub. It is tried again later.` };
    // Only an open draft from this repository's own branch, at exactly this head and base, is this card's.
    const listing = await gh(["pr", "list", "--repo", repoArg, "--head", branch, "--base", base, "--state", "open", "--json", "url,headRefOid,isDraft,isCrossRepository,headRepositoryOwner,headRefName"], ghOpts);
    const ownerLogin = owner.split("/")[0]!.toLowerCase();
    const found = (JSON.parse(listing || "[]") as { url: string; headRefOid: string; isDraft?: boolean; isCrossRepository?: boolean; headRepositoryOwner?: { login?: string }; headRefName?: string }[])
      .find((p) => p.headRefOid === head && p.isDraft === true && p.isCrossRepository === false && p.headRefName === branch && String(p.headRepositoryOwner?.login ?? "").toLowerCase() === ownerLogin);
    const stop = await gate(`no pull request was opened (the branch ${branch} is on GitHub; delete it there if it must not stay)`);
    if (stop) return stop;
    const url = found?.url ?? (await gh(["pr", "create", "--repo", repoArg, "--head", branch, "--base", base, "--draft", "--title", input.title.slice(0, 250), "--body", input.body.slice(0, 60_000)], ghOpts));
    const link = url.split("\n").reverse().find((l) => new RegExp(`^https://github\\.com/${owner.replace(/[.]/g, "\\.")}/pull/\\d+$`, "i").test(l.trim()))?.trim();
    if (!link) return { opened: false, reason: "failed", detail: "gh did not return a pull request link for this repository." };
    // The receipt is what GitHub holds, not what was asked for: this exact commit, on this base, as a draft from this repository.
    const pr = JSON.parse(await gh(["pr", "view", link, "--json", "headRefOid,baseRefName,isDraft,isCrossRepository,headRefName"], ghOpts)) as { headRefOid?: string; baseRefName?: string; isDraft?: boolean; isCrossRepository?: boolean; headRefName?: string };
    if (pr.headRefOid !== head || pr.baseRefName !== base || pr.isDraft !== true || pr.isCrossRepository !== false || pr.headRefName !== branch) {
      return { opened: false, reason: "failed", detail: `The pull request ${link} does not hold exactly the accepted commit as a draft against ${base}; it is not recorded as this card's.` };
    }
    return { opened: true, url: link, branch, head, reused: Boolean(there || found) };
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr || (e as Error).message || String(e);
    return { opened: false, reason: "failed", detail: msg.replace(/\s+/g, " ").trim().slice(0, 400) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The lane and deadline gate, asked right before anything is sent. */
async function gateFor(input: PublishInput, late: () => boolean): Promise<PublishResult | null> {
  if (!(await input.stillAllowed())) return { opened: false, reason: "lane", detail: "The work's lane was raised, so nothing was pushed." };
  if (late()) return { opened: false, reason: "failed", detail: "Pushing the fix took too long, so nothing was pushed; it is tried again later." };
  return null;
}

/**
 * Update mode: the fix's one commit goes onto the existing pull request's branch, as a fast-forward
 * from the head the fix started from. Anything else on the branch (a person pushed meanwhile) stops it.
 */
async function pushToPullRequest(
  prUrl: string,
  a: { there: string; head: string; branch: string; boundHead: string; target: string; pinned: string[]; cred: string[]; pushOpts: Parameters<typeof git>[1]; ghOpts: { timeout: number; ceilingDir: string; host: string }; gate: () => Promise<PublishResult | null> },
): Promise<PublishResult> {
  if (a.there !== a.head) {
    if (a.there !== a.boundHead) return { opened: false, reason: "failed", detail: `The pull request's branch ${a.branch} moved on GitHub after this fix started, so nothing was pushed. Start the fix again from the pull request.` };
    const stop = await a.gate();
    if (stop) return stop;
    await git([...a.pinned, ...a.cred, "push", "--no-follow-tags", "--no-recurse-submodules", "--no-verify", `--force-with-lease=refs/heads/${a.branch}:${a.boundHead}`, a.target, `${a.head}:refs/heads/${a.branch}`], { ...a.pushOpts!, timeout: 90_000 });
  }
  const pr = JSON.parse(await gh(["pr", "view", prUrl, "--json", "headRefOid,isCrossRepository,headRefName,state"], a.ghOpts)) as { headRefOid?: string; isCrossRepository?: boolean; headRefName?: string; state?: string };
  if (pr.headRefOid !== a.head || pr.isCrossRepository !== false || pr.headRefName !== a.branch) {
    return { opened: false, reason: "failed", detail: `The pull request ${prUrl} does not end at the fix's commit; it is not recorded as fixed.` };
  }
  return { opened: true, url: prUrl, branch: a.branch, head: a.head, reused: a.there === a.head };
}

/** The words that end every secret refusal: what is safe, and what the person can do. */
const SECRET_NEXT = "Nothing was pushed, and the work is still on the card's local branch. Take it out, or open the pull request yourself if it is safe to share.";

/** The card's title becomes the commit message and the pull request's title: it is checked too. */
function secretInTitle(title: string): string | null {
  const found = findSecrets(title, { known: environmentSecrets() })[0];
  return found ? `The card's title has ${found.kind} in it, and it would become the commit message and the pull request's title. ${SECRET_NEXT}` : null;
}

/**
 * Why this change must not be pushed, or null. Looks only at files the change adds, edits or turns
 * into another type (a link or submodule made a file; removing a secret file is fine), and at the
 * lines it adds, binary files read as text. Paths are read NUL-separated. A file whose change cannot be
 * read (too large, or git fails) is refused rather than passed unchecked. The secret itself is never
 * repeated in the answer, only its kind and where it is.
 */
export async function secretInChange(from: string, to: string, opts: Parameters<typeof git>[1], next = SECRET_NEXT): Promise<string | null> {
  const changed = (await git(["diff-tree", "-r", "-z", "--no-renames", "--diff-filter=AMT", "--name-only", from, to], opts)).split("\0").filter(Boolean);
  const named = changed.find((p) => secretFileName(p));
  if (named) return `${named} is a kind of file that usually holds passwords or keys. ${next}`;
  const known = environmentSecrets();
  const check = (path: string, added: string[]): string | null => {
    const found = findSecrets(added.join("\n"), { known })[0];
    return found ? `${path} has ${found.kind} in it. ${next}` : null;
  };
  // --text: a file git counts as binary (one NUL byte is enough) is still read line by line.
  const diffArgs = ["diff-tree", "-p", "-U0", "-r", "--text", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-filter=AMT", "--src-prefix=a/", "--dst-prefix=b/"];
  let whole: string | null = null;
  try {
    whole = await git([...diffArgs, from, to], opts);
  } catch {
    // Past git's output limit: each file on its own.
  }
  if (whole !== null) {
    // A type change (a link made a file) is printed as two diffs of the same path: removed, then added.
    const retyped = new Set((await git(["diff-tree", "-r", "-z", "--no-renames", "--diff-filter=T", "--name-only", from, to], opts)).split("\0").filter(Boolean));
    const inOrder = changed.flatMap((p) => (retyped.has(p) ? [p, p] : [p]));
    for (const [path, added] of addedLinesByFile(whole, inOrder)) {
      const why = check(path, added);
      if (why) return why;
    }
    return null;
  }
  for (const path of changed) {
    const one = await git(["--literal-pathspecs", ...diffArgs, from, to, "--", path], opts).catch(() => null);
    if (one === null) return `${path} is too large for Control Rod to check for passwords or keys. ${next}`;
    for (const [, added] of addedLinesByFile(one, [path, path])) {
      const why = check(path, added);
      if (why) return why;
    }
  }
  return null;
}

/**
 * The lines a unified diff adds, per file. Only lines inside a hunk count, so an added line that
 * itself starts with "++" is read as added text, never as a file header. Files are matched in the
 * order git printed them, against the NUL-separated names read before, so no quoted header is parsed.
 */
export function addedLinesByFile(diff: string, paths: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let file = -1;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file += 1;
      inHunk = false;
      continue;
    }
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (!inHunk || !line.startsWith("+")) continue;
    const path = paths[file] ?? `file ${file + 1}`;
    const list = out.get(path) ?? [];
    list.push(line.slice(1));
    out.set(path, list);
  }
  return out;
}

function mkdtempSyncSafe(): string {
  return mkdtempSync(join(tmpdir(), "controlrod-publish-"));
}
