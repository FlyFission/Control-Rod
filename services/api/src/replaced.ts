import type { Db } from "./db/index.js";
import { ISSUE_EVENT, namedIssue } from "./issues.js";
import { SAFE_OWNER_REPO } from "./repo-paths.js";
import { captureTags } from "./workflow.js";

/**
 * Stopped cards whose GitHub issue another card has since finished (issue 583). Worked out from the
 * record each time it is read: no decision is made or stored, so running the card again, or a new card
 * for the issue, needs nothing undone first. The person's Close card stays the only way to end a card.
 */
type Json = Record<string, any>;

export interface ReplacedCard {
  package_id: string;
  /** The accepted card that finished the issue. */
  replaced_by: string;
  title: string;
  issue: number;
}

interface CardRow {
  id: string;
  status: string;
  title: string | null;
  capture_id: string;
  text: string | null;
  checkout_repo: string | null;
  checkout_root: string | null;
  captured: Date;
  accepted: Date | null;
  issue: Json | null;
  /** A run of it is queued or running, or was lost and nobody has settled what it did: still in play. */
  live: boolean;
}

/** "owner/repo" or a local folder's name, as both halves of a match are compared. */
const repoKey = (repo: unknown) => String(repo ?? "").replace(/\.git$/i, "").toLowerCase();

/** The issue a card's request is about: the one it was brought in from, else the one its words name. */
function issueKey(c: Pick<CardRow, "text" | "checkout_repo" | "checkout_root" | "issue">): { key: string; number: number } | null {
  const brought = Number(c.issue?.number);
  if (Number.isInteger(brought) && brought > 0 && repoKey(c.issue?.repo)) return { key: `${repoKey(c.issue!.repo)}#${brought}`, number: brought };
  const text = c.text ?? "";
  const tags = captureTags(text);
  const repo = repoKey(c.checkout_repo || tags?.find((t) => t.key === "repo")?.value.trim());
  if (!repo) return null;
  // The board's tags are a header line of their own; the person's first line follows it.
  const number = namedIssue(tags ? text.split(/\r?\n/).slice(1).join("\n") : text, repo);
  // A bare folder name is one repository only inside its workspace folder: two can hold an "app".
  const key = SAFE_OWNER_REPO.test(repo) ? repo : c.checkout_root && `${c.checkout_root}/${repo}`;
  return number && key ? { key: `${key}#${number}`, number } : null;
}

/** Ended without a result and nothing queued: a run waiting its turn, a question or a sign-off is not stopped. */
const STOPPED = new Set(["unfinished", "dispute", "lost"]);
const isStopped = (i: Json) => STOPPED.has(i.kind);

export async function replacedCards(db: Db, orgId: string, items: readonly Json[]): Promise<ReplacedCard[]> {
  const waiting = new Set(items.filter((i) => !isStopped(i)).map((i) => i.package_id));
  const stopped = new Set(items.filter((i) => isStopped(i) && !waiting.has(i.package_id)).map((i) => String(i.package_id)));
  if (stopped.size === 0) return [];
  // The stopped cards, and every card of a request that has an accepted one.
  const rows = (await db.query<CardRow>(
    `with cards as (
       select distinct on (p.id) p.id, p.revision, p.status, p.capture_id, p.body->>'title' as title from packages p
         join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1
        order by p.id, p.revision desc)
     select k.id, k.status, k.title, k.capture_id, c.body->>'text' as text, c.body->'checkout'->>'repo' as checkout_repo, c.body->'checkout'->>'root' as checkout_root, c.created_at as captured,
            (select max(d.created_at) from decisions d where d.package_id = k.id and d.package_revision = k.revision and d.kind in ('accept', 'accept-with-findings')) as accepted,
            (select e.body->'data' from events e where e.body->>'type' = $3 and e.body->>'subject' = k.capture_id order by e.seq desc limit 1) as issue,
            exists (select 1 from runs r where r.package_id = k.id and (r.status in ('queued', 'running') or (r.body ? 'outcome_unknown' and not r.body ? 'reconciliation'))) as live
       from cards k join captures c on c.id = k.capture_id
      where k.id = any($2::text[]) or k.capture_id in (select capture_id from cards where status = 'accepted')`,
    [orgId, [...stopped], ISSUE_EVENT])).rows;

  // A request finishes its issue once every card drafted from it is accepted, at the last of those sign-offs.
  const byCapture = new Map<string, CardRow[]>();
  for (const r of rows) byCapture.set(r.capture_id, [...(byCapture.get(r.capture_id) ?? []), r]);
  const finished = new Map<string, CardRow & { accepted: Date }>();
  for (const cards of byCapture.values()) {
    if (!cards.every((c) => c.status === "accepted" && c.accepted)) continue;
    const last = (cards as (CardRow & { accepted: Date })[]).reduce((a, b) => (b.accepted > a.accepted ? b : a));
    const key = issueKey(last)?.key;
    if (!key) continue;
    const held = finished.get(key);
    if (!held || last.accepted > held.accepted) finished.set(key, last);
  }
  const out: ReplacedCard[] = [];
  for (const card of rows) {
    if (!stopped.has(card.id) || card.live) continue;
    const issue = issueKey(card);
    const by = issue && finished.get(issue.key);
    // A card asked for after the issue was finished is a new try at it, so it stays in the Inbox.
    if (by && by.accepted > card.captured) out.push({ package_id: card.id, replaced_by: by.id, title: by.title ?? by.id, issue: issue!.number });
  }
  return out;
}
