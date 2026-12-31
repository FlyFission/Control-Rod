import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db/index.js";
import { activeRunSummaries, runLogRead } from "../run-reads.js";
import type { LocalRepoView } from "../prompt.js";
import { getOriginRemoteUrl } from "../repo-git.js";
import { parseGithubOwnerRepoFromUrl } from "../repo-paths.js";
import { clean, NotFound, openPulls, type Found, type Pull } from "./repo.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** One card, in the words already recorded for it. */
export type StatusItem = { title: string; detail: string; at?: string; card?: string; run?: string };
export type WorkStatus = {
  readAt: string;
  needsYou: StatusItem[];
  running: StatusItem[];
  finished: StatusItem[];
  pulls: (Pull & { repo: string })[];
  /** Repositories whose pull requests were read, so nobody takes the others for having none. */
  read: string[];
  /** Repositories whose pull requests could not be read just now. */
  unread: string[];
};
export type WorkSource = {
  /** What waits on this person, as the Inbox has it. */
  inbox(user: string): Promise<{ items: Json[] }>;
  repos(orgId: string): Promise<LocalRepoView[]>;
};

/** How far back "finished" looks, and how many repositories' pull requests are read. */
const RECENT_MS = 24 * 60 * 60 * 1000;
const PULL_REPOS = 8;
const PULLS_PER_REPO = 20;
const ROLE: Record<string, string> = { author: "Writing", "pre-check": "Checking", intake: "Planning" };
const role = (r: unknown) => ROLE[String(r)] ?? String(r);

/**
 * What is running, what is done and what needs the person: only recorded facts, with no model involved.
 * Pull requests come from GitHub for the repositories used last, so a repository that does not answer
 * is named instead of being shown as having none.
 */
export async function workStatus(db: Db, source: WorkSource, who: { orgId: string; userName: string }, only?: LocalRepoView): Promise<WorkStatus> {
  const now = new Date();
  const [box, active, ended, repos] = await Promise.all([
    source.inbox(who.userName),
    activeRunSummaries(db, who.orgId),
    db.query<{ id: string; package_id: string; role: string; status: string; title: string | null; error: string | null; at: string }>(
      `select r.id, r.package_id, r.role, r.status, p.body->>'title' as title, r.body->>'error' as error, r.body->>'finished_at' as at
         from runs r
         join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $1
         left join packages p on p.id = r.package_id and p.revision = r.package_revision
        where r.status not in ('queued', 'running') and (r.body->>'finished_at')::timestamptz > $2
        order by (r.body->>'finished_at')::timestamptz desc, r.id limit 40`,
      [who.orgId, new Date(now.getTime() - RECENT_MS)],
    ),
    only ? [only] : source.repos(who.orgId),
  ]);
  const looked = only ? repos : await latest(repos);
  const read: string[] = [];
  const pulls: WorkStatus["pulls"] = [];
  const unread: string[] = [];
  await Promise.all(
    looked.map(async (r) => {
      const github = parseGithubOwnerRepoFromUrl(await getOriginRemoteUrl(r.path, r.folder_path));
      if (!github) return;
      try {
        pulls.push(...(await openPulls({ github }, PULLS_PER_REPO)).map((p) => ({ ...p, repo: r.name })));
        read.push(r.name);
      } catch {
        unread.push(r.name);
      }
    }),
  );
  return {
    readAt: now.toISOString(),
    needsYou: box.items.map((i) => ({ title: String(i.title), detail: String(i.detail ?? ""), at: String(i.since), ...(i.package_id ? { card: String(i.package_id) } : {}) })),
    running: active.map((r) => ({
      title: r.title ?? "New request",
      detail: r.waiting_reason ? `Waiting: ${r.waiting_reason}` : `${role(r.role)}${r.status === "queued" ? ", next in line" : ""}${r.label ? `: ${r.label}` : ""}`,
      ...(r.role === "intake" ? {} : { card: r.package_id }),
      run: r.id,
    })),
    finished: ended.rows.map((r) => ({
      title: r.title ?? "New request",
      detail: `${role(r.role)} ${r.status}${r.error ? `: ${clean(r.error).slice(0, 300)}` : ""}`,
      at: r.at,
      ...(r.role === "intake" ? {} : { card: r.package_id }),
      run: r.id,
    })),
    pulls: pulls.sort((a, b) => b.updated.localeCompare(a.updated) || a.repo.localeCompare(b.repo) || a.number - b.number || a.url.localeCompare(b.url)),
    read: read.sort(),
    unread: unread.sort(),
  };
}

/** The repositories used last: in Control Rod first, then by when git last touched them on this computer. */
async function latest(repos: LocalRepoView[]): Promise<LocalRepoView[]> {
  const git = repos.filter((r) => r.kind === "git");
  const used = git.filter((r) => r.last_used_at);
  const touched = async (r: LocalRepoView) => ({ r, at: (await stat(join(r.path, ".git", "index")).catch(() => undefined))?.mtimeMs ?? 0 });
  const rest = used.length < PULL_REPOS ? await Promise.all(git.filter((r) => !r.last_used_at).map(touched)) : [];
  return [...used, ...rest.sort((a, b) => b.at - a.at).map((x) => x.r)].slice(0, PULL_REPOS);
}

export function statusText(s: WorkStatus): string {
  const list = (items: StatusItem[]) =>
    items.map((i) => `- ${i.title} | ${i.detail}${i.at ? ` | ${i.at}` : ""}${i.card ? ` | card ${i.card}` : ""}${i.run ? ` | run ${i.run}` : ""}`).join("\n") || "- nothing";
  return [
    `Control Rod's own record at ${s.readAt}.`,
    // Desk clips long replies from the end. Keep scope and gaps above the rows.
    "Inbox items are personal. Runs span the organization.",
    "Up to 200 queued or running and 40 finished runs. Pull requests cover up to " +
      `${PULL_REPOS} recent repositories, ${PULLS_PER_REPO} per repository. Repositories without a readable GitHub origin are skipped.`,
    (s.unread.length ? `Could not read pull requests for ${s.unread.join(", ")}. ` : "") +
      (s.read.length ? `Read pull requests for ${s.read.join(", ")}.` : "No pull request list was read."),
    "Needs the person:\n" + list(s.needsYou),
    "Running or next in line:\n" + list(s.running),
    "Finished in the last 24 hours:\n" + list(s.finished),
    "Open pull requests:\n" + (s.pulls.map((p) => `- ${p.repo} #${p.number} ${p.title} | ${p.draft ? "draft" : "ready"} | checks ${p.checks} | ${p.updated} | ${p.url}`).join("\n") || (s.read.length ? "- none in the repositories read" : "- unknown")),
  ].join("\n\n");
}

/** The end of one agent run's log, already masked when it was stored and masked again here. */
export async function readRunEnd(db: Db, orgId: string, id: string): Promise<Found> {
  const row = /^[\w.:-]{1,128}$/.test(id)
    ? (await db.query<{ package_id: string; role: string; status: string; error: string | null }>(
        `select r.package_id, r.role, r.status, r.body->>'error' as error from runs r
           join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $1 where r.id = $2`, [orgId, id])).rows[0]
    : undefined;
  if (!row) throw new NotFound(`There is no agent run ${id}.`);
  const log = await runLogRead(db, orgId, row.package_id, id);
  const lines = (log.lines ?? []).slice(-300);
  return {
    did: `Read the log of agent run ${id}`,
    text: `${role(row.role)}, ${row.status}${row.error ? `: ${row.error}` : ""}.`,
    logs: [{ title: `Last ${lines.length} of ${log.total} lines:`, text: clean(lines.join("\n")) }],
  };
}
