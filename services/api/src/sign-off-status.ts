/**
 * Posts Control Rod's sign-off on a GitHub commit as a commit status (issue #131).
 * The token is a file under the Control Rod home, read only to call the statuses
 * endpoint. It is not an environment variable, and it is never handed to an agent.
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Db } from "./db/index.js";
import { parseGithubOwnerRepoFromUrl } from "./repos.js";

export const SIGN_OFF_CONTEXT = "control-rod/sign-off";
export const STATUS_TOKEN_FILE = "github-status.token";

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

interface Checkout {
  repo?: unknown;
  head?: unknown;
}

/** Reads the bound checkout and the latest decision, then posts. No token, no GitHub checkout: does nothing. */
export async function notifySignOff(
  db: Db,
  id: string,
  revision: number,
  reason: SignOffReason,
  fetchImpl: typeof fetch = fetch,
  home?: string,
): Promise<void> {
  const token = readStatusToken(home);
  if (!token) return;
  const row = (await db.query<{ status: string; checkout: Checkout | null }>(
    `select p.status, c.body->'checkout' as checkout from packages p join captures c on c.id = p.capture_id
      where p.id = $1 and p.revision = $2`,
    [id, revision],
  )).rows[0];
  const target = githubTarget(String(row?.checkout?.repo ?? ""));
  const sha = String(row?.checkout?.head ?? "");
  if (!row || !target || !SHA.test(sha)) return;
  let passkey = false;
  let signer: string | undefined;
  let signedAt: string | undefined;
  if (reason === "accept" || reason === "accept-with-findings" || reason === "reject" || reason === "return") {
    const event = (await db.query<{ body: { at?: string; actor?: { id?: string }; data?: { signing_policy?: string } } }>(
      `select body from events where body->>'subject' = $1 and body->>'type' = $2
         and (body->'data'->>'revision')::int = $3 order by seq desc limit 1`,
      [id, `decision.${reason}`, revision],
    )).rows[0]?.body;
    signer = event?.actor?.id;
    signedAt = event?.at;
    passkey = (reason === "accept" || reason === "accept-with-findings") && !event?.data?.signing_policy && Boolean(signer);
  }
  await postSignOffStatus(fetchImpl, token, { ...target, sha, reason, passkey, ...(signer ? { signer } : {}), ...(signedAt ? { signedAt } : {}) });
}
