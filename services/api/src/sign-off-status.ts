/**
 * Posts Control Rod's sign-off on a GitHub commit as a commit status (issue #131).
 * The token is a file under the Control Rod home, read only to call the statuses
 * endpoint. It is not an environment variable, and it is never handed to an agent.
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Db } from "./db/index.js";
import { findVerifiedPullRequest, readPullRequestHead } from "./repo-publish.js";
import { parseGithubOwnerRepoFromUrl } from "./repo-paths.js";

export const SIGN_OFF_CONTEXT = "control-rod/sign-off";
export const STATUS_TOKEN_FILE = "github-status.token";

type ExistingPullRequestFinder = (owner: string, repo: string, branch: string) => Promise<{ url: string; head: string } | null>;
let existingPullRequestFinder: ExistingPullRequestFinder = findVerifiedPullRequest;

/** Tests replace the GitHub lookup. Production reads the open pull request and checks its head again. */
export function useExistingPullRequestFinder(next: ExistingPullRequestFinder | null): void {
  existingPullRequestFinder = next ?? findVerifiedPullRequest;
}

export type SignOffReason = "accept" | "accept-with-findings" | "reject" | "return" | "in-work" | "pre-check" | "head";

export interface SignOffFacts {
  owner: string;
  repo: string;
  sha: string;
  reason: SignOffReason;
  /** True only when a person accepted this exact commit with a passkey, not under a signing policy. */
  passkey: boolean;
  signer?: string;
  signedAt?: string;
  receiptUrl?: string;
}

export interface CommitStatus {
  state: "pending" | "success" | "failure";
  description: string;
  context: typeof SIGN_OFF_CONTEXT;
  target_url?: string;
}

const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9_.-]+$/;

/** owner/name, or a GitHub remote URL. Anything else is not a status target. */
export function githubTarget(raw: string): { owner: string; repo: string } | null {
  const text = raw.trim().replace(/\.git$/i, "");
  const direct = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
  const pair = direct ? `${direct[1]}/${direct[2]}` : parseGithubOwnerRepoFromUrl(text);
  if (!pair) return null;
  const [owner, repo] = pair.split("/");
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || owner === "." || repo === ".") return null;
  return { owner, repo };
}

function clip(text: string): string {
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

/** The status GitHub should show. Null when there is no exact commit to attach it to. */
export function signOffStatus(facts: SignOffFacts): CommitStatus | null {
  if (!SHA.test(facts.sha) || !NAME.test(facts.owner) || !NAME.test(facts.repo)) return null;
  const who = facts.signer ? ` by ${facts.signer}` : "";
  const when = facts.signedAt ? ` at ${facts.signedAt}` : "";
  const target = facts.receiptUrl ? { target_url: facts.receiptUrl } : {};
  if (facts.reason === "head") {
    return { state: "pending", context: SIGN_OFF_CONTEXT, description: clip("A later commit replaced the accepted one. Sign-off is pending.") };
  }
  if (facts.reason === "in-work") {
    return { state: "pending", context: SIGN_OFF_CONTEXT, description: "In work. Sign-off is pending." };
  }
  if (facts.reason === "pre-check") {
    return { state: "pending", context: SIGN_OFF_CONTEXT, description: "Pre-check. Sign-off is pending." };
  }
  if (facts.reason === "reject" || facts.reason === "return") {
    const verb = facts.reason === "reject" ? "Rejected" : "Returned";
    return { state: "failure", context: SIGN_OFF_CONTEXT, description: clip(`${verb}${who}${when}.`) };
  }
  if (facts.passkey) {
    return { state: "success", context: SIGN_OFF_CONTEXT, description: clip(`Accepted${who}${when}.`), ...target };
  }
  return { state: "pending", context: SIGN_OFF_CONTEXT, description: "Accepted only after a passkey on this exact commit." };
}

export function statusUrl(owner: string, repo: string, sha: string): string {
  return `https://api.github.com/repos/${owner}/${repo}/statuses/${sha}`;
}

/** Posts one status. The token is the Authorization header and is not written into the body or the URL. */
export async function postSignOffStatus(fetchImpl: typeof fetch, token: string, facts: SignOffFacts): Promise<void> {
  const status = signOffStatus(facts);
  if (!status) return;
  const url = statusUrl(facts.owner, facts.repo, facts.sha);
  if (url !== `https://api.github.com/repos/${facts.owner}/${facts.repo}/statuses/${facts.sha}`) return;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "control-rod",
    },
    body: JSON.stringify(status),
  });
  if (!res.ok) throw new Error(`GitHub status post failed (${res.status})`);
}

/** The statuses-only token, or null when it is missing or readable by anyone else. */
export function readStatusToken(home = process.env.CONTROLROD_HOME || join(homedir(), ".controlrod")): string | null {
  const path = join(home, STATUS_TOKEN_FILE);
  let mode: number;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    return null;
  }
  if ((mode & 0o077) !== 0) return null;
  const token = readFileSync(path, "utf8").trim();
  if (!token || /[\r\n]/.test(token)) return null;
  return token;
}
export interface SignOffDecision {
  kind?: string;
  actor?: { kind?: string; id?: string };
  assertion?: { credential_id?: string };
  signing_policy?: unknown;
  decided_at?: string;
}

/** A stored accept that a person signed with a passkey. An actor id, or a policy's own assertion, is not one. */
export function directPasskey(decision: SignOffDecision | null | undefined): { signer: string; signedAt?: string } | null {
  if (!decision) return null;
  if (decision.kind !== "accept" && decision.kind !== "accept-with-findings") return null;
  if (decision.actor?.kind !== "human" || !decision.actor.id) return null;
  if (decision.signing_policy) return null;
  if (!decision.assertion?.credential_id) return null;
  const signed = { signer: decision.actor.id };
  return decision.decided_at ? { ...signed, signedAt: decision.decided_at } : signed;
}

export interface SignOffSources {
  owner: string;
  repo: string;
  /** The capture checkout head. Never a success target by itself. */
  captureSha?: string;
  /** The commit Control Rod published (`commit-tree`), recorded on package.pr-opened. */
  publishedSha?: string;
  /** The head GitHub reports for the pull request Control Rod published. */
  remoteSha?: string;
  /** Head of the one open pull request already on the checkout branch, re-read and matched. */
  existingSha?: string;
  /** The sha the caller observed, such as checkout_final.head. Required for a local later commit. */
  callbackSha?: string;
  reason: SignOffReason;
  decision?: SignOffDecision | null;
  receiptUrl?: string;
}

/**
 * Which commit gets the status. Success is only the remote pull-request head, and only when it is
 * still the published commit and a direct passkey decision is stored. A later local or remote
 * commit is pending on that commit, not on the capture head.
 */
export function resolveSignOff(input: SignOffSources): SignOffFacts | null {
  if (!NAME.test(input.owner) || !NAME.test(input.repo)) return null;
  const shaOk = (value: string | undefined): value is string => !!value && SHA.test(value);
  if (input.reason === "head") {
    if (!shaOk(input.callbackSha)) return null;
    return { owner: input.owner, repo: input.repo, sha: input.callbackSha, reason: "head", passkey: false };
  }
  if (shaOk(input.remoteSha) && shaOk(input.publishedSha) && input.remoteSha !== input.publishedSha) {
    return { owner: input.owner, repo: input.repo, sha: input.remoteSha, reason: "head", passkey: false };
  }
  const signed = directPasskey(input.decision);
  if ((input.reason === "accept" || input.reason === "accept-with-findings") && signed && shaOk(input.remoteSha) && input.remoteSha === input.publishedSha) {
    return {
      owner: input.owner, repo: input.repo, sha: input.remoteSha, reason: input.reason, passkey: true,
      signer: signed.signer, ...(signed.signedAt ? { signedAt: signed.signedAt } : {}),
      ...(input.receiptUrl ? { receiptUrl: input.receiptUrl } : {}),
    };
  }
  if (input.reason === "reject" || input.reason === "return") {
    const verifiedPublished = shaOk(input.remoteSha) && input.remoteSha === input.publishedSha ? input.remoteSha : undefined;
    const sha = shaOk(input.existingSha) ? input.existingSha : verifiedPublished;
    if (!sha) return null;
    if (shaOk(input.captureSha) && sha !== input.captureSha) {
      return { owner: input.owner, repo: input.repo, sha, reason: "head", passkey: false };
    }
    const who = input.decision?.actor?.kind === "human" ? input.decision.actor.id : undefined;
    return {
      owner: input.owner, repo: input.repo, sha, reason: input.reason, passkey: false,
      ...(who ? { signer: who } : {}),
      ...(input.decision?.decided_at ? { signedAt: input.decision.decided_at } : {}),
    };
  }
  if ((input.reason === "in-work" || input.reason === "pre-check") && shaOk(input.callbackSha)) {
    return { owner: input.owner, repo: input.repo, sha: input.callbackSha, reason: input.reason, passkey: false };
  }
  return null;
}

interface Checkout {
  repo?: unknown;
  branch?: unknown;
  head?: unknown;
}

interface DecisionRow {
  body: SignOffDecision;
}

interface OpenedEvent {
  body: { data?: { head?: unknown; url?: unknown } };
}

/**
 * Posts from stored rows and a live pull-request head. The capture checkout head is not the
 * success target. `sha` is the commit the caller observed (a later local head, or the working head).
 */
export async function notifySignOff(
  db: Db,
  id: string,
  revision: number,
  reason: SignOffReason,
  sha = "",
  fetchImpl: typeof fetch = fetch,
  home?: string,
  readRemoteHead: (url: string) => Promise<string | null> = readPullRequestHead,
  findExisting?: ExistingPullRequestFinder,
): Promise<void> {
  const token = readStatusToken(home);
  if (!token) return;
  const checkout = (await db.query<{ checkout: Checkout | null }>(
    `select c.body->'checkout' as checkout from packages p join captures c on c.id = p.capture_id
      where p.id = $1 and p.revision = $2`,
    [id, revision],
  )).rows[0]?.checkout;
  const target = githubTarget(String(checkout?.repo ?? ""));
  if (!target) return;
  const decision = (await db.query<DecisionRow>(
    `select body from decisions where package_id = $1 and package_revision = $2
      order by body->>'decided_at' desc nulls last limit 1`,
    [id, revision],
  )).rows[0]?.body ?? null;
  const opened = (await db.query<OpenedEvent>(
    `select body from events where body->>'subject' = $1 and body->>'type' = 'package.pr-opened'
       and (body->'data'->>'revision')::int = $2 order by seq desc limit 1`,
    [id, revision],
  )).rows[0]?.body?.data;
  const publishedSha = typeof opened?.head === "string" ? opened.head : undefined;
  const url = typeof opened?.url === "string" ? opened.url : "";
  const remoteSha = url ? await readRemoteHead(url).catch(() => null) : null;
  const branch = typeof checkout?.branch === "string" ? checkout.branch : "";
  const existing = reason === "reject" || reason === "return" ? await (findExisting ?? existingPullRequestFinder)(target.owner, target.repo, branch).catch(() => null) : null;
  const facts = resolveSignOff({
    ...target,
    ...(typeof checkout?.head === "string" ? { captureSha: checkout.head } : {}),
    ...(publishedSha ? { publishedSha } : {}),
    ...(remoteSha ? { remoteSha } : {}),
    ...(existing ? { existingSha: existing.head } : {}),
    ...(sha ? { callbackSha: sha } : {}),
    reason,
    ...(decision ? { decision } : {}),
  });
  if (!facts || (facts.passkey && facts.sha === checkout?.head && facts.sha !== publishedSha)) return;
  if (!facts) return;
  await postSignOffStatus(fetchImpl, token, facts);
}
