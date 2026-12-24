/**
 * "Remove the folder": one press on a finished card removes the git worktree its agent worked in.
 * Only when the work is done with it: the card was closed, or it was accepted and its pull request is
 * merged or closed (or there was nothing to open). Never while a run holds it. The card's work sits in
 * the worktree as uncommitted changes, so a clean check would refuse every time: instead every tracked
 * and untracked file is first saved as a private checkpoint ref in the repository (createCheckpoint),
 * which outlives the folder, and only then is the worktree removed. Ignored files (installed
 * dependencies, build output) are not saved. The branch stays. Nothing removes a folder on its own:
 * a person presses.
 */
import { dirname } from "node:path";
import type { Db } from "./db/index.js";
import { appendEvent, type Actor } from "./events.js";
import { command } from "./commands/executor.js";
import { Refusal } from "./refusal.js";
import type { PullRequestWatch } from "./pr-watch.js";
import { createCheckpoint, removeWorktreeSafely, type HeldCheckout } from "./repos.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */
type Json = any;

/** The event that records a card's worktree as removed. */
export const WORKTREE_REMOVED = "package.worktree-removed";

export interface TidyDeps {
  db: Db;
  actor: Actor;
  held: () => Promise<HeldCheckout[]>;
  /** What GitHub says about the card's pull request (pr-watch). */
  watch: (url: string) => Promise<PullRequestWatch | undefined>;
  /** Test seams. */
  remove?: typeof removeWorktreeSafely;
  checkpoint?: typeof createCheckpoint;
}

/** Why the work is done with its folder, or null when it may still be needed. */
async function finishedWith(deps: TidyDeps, id: string, revision: number, status: string): Promise<string | null> {
  if (status === "closed") return "closed";
  if (status !== "accepted") return null;
  const e = (await deps.db.query<{ body: Json }>(
    `select body from events where body->>'subject' = $1 and body->>'type' in ('package.pr-started', 'package.pr-opened', 'package.pr-not-opened')
       and (body->'data'->>'revision')::int = $2 order by seq desc limit 1`, [id, revision])).rows[0]?.body;
  if (e?.type === "package.pr-not-opened" && e.data?.reason === "no-changes") return "no-changes";
  // Landed in the person's own branch (repo-land.ts): the card's folder has nothing left to give.
  if (e?.type === "package.pr-not-opened" && e.data?.reason === "landed") return "landed";
  if (e?.type !== "package.pr-opened" || typeof e.data?.url !== "string") return null;
  const w = await deps.watch(e.data.url);
  return w?.state === "merged" || w?.state === "closed" ? `pull-request-${w.state}` : null;
}

/** Removes the worktree a finished card worked in. */
export async function removeCardWorktree(deps: TidyDeps, packageId: string): Promise<{ removed: string; saved?: string }> {
  const { db } = deps;
  const pkg = (await db.query<{ revision: number; status: string; capture_id: string | null }>(
    "select revision, status, capture_id from packages where id = $1 order by revision desc limit 1", [packageId])).rows[0];
  if (!pkg) throw new Refusal(404, "not-found", "No such card");
  const checkout = (await db.query<{ checkout: Json }>("select body->'checkout' as checkout from captures where id = $1", [pkg.capture_id])).rows[0]?.checkout;
  if (!checkout?.path || !checkout?.root || !checkout?.common_dir) throw new Refusal(409, "no-checkout", "This card did not work in a repository folder.");
  const done = (await db.query<{ n: number }>(
    `select count(*)::int as n from events where body->>'subject' = $1 and body->>'type' = $2`, [packageId, WORKTREE_REMOVED])).rows[0]?.n ?? 0;
  if (done > 0) throw new Refusal(409, "worktree-already-removed", "This card's folder was already removed.");
  const why = await finishedWith(deps, packageId, pkg.revision, pkg.status);
  if (!why) throw new Refusal(409, "work-still-open", "The work may still need this folder: remove it once the card is closed or its pull request is merged or closed.");
  // Another card working in the same folder keeps it.
  const shared = (await db.query<{ n: number }>(
    `select count(*)::int as n from captures c join packages p on p.capture_id = c.id
      where c.id <> $1 and c.body->'checkout'->>'path' = $2 and p.status not in ('accepted', 'closed')`, [pkg.capture_id, checkout.path])).rows[0]?.n ?? 0;
  if (shared > 0) throw new Refusal(409, "worktree-in-use", "Another open card works in this folder, so it was kept.");
  const path = String(checkout.path);
  const root = String(checkout.root);
  const repoPath = dirname(String(checkout.common_dir));
  const remove = deps.remove ?? removeWorktreeSafely;
  let removed = path;
  let saved: string | undefined;
  try {
    // Held first, so a run starting in the folder is never checkpointed and then pulled out from under it.
    const target = (await deps.held()).find((h) => h.path === path);
    if (target) throw new Refusal(409, "worktree-in-use", `Run ${target.run} is working in this folder, so it was kept.`);
    saved = (await (deps.checkpoint ?? createCheckpoint)({ repoDir: path, label: `card-${packageId}`, workspaceRoot: root })).ref;
    ({ removed } = await remove({ worktreePath: path, repoPath, workspaceRoot: root, held: deps.held, force: true }));
  } catch (e) {
    // Already gone (removed by hand): record it so the card stops offering.
    if (!(e instanceof Refusal && (e.code === "worktree-not-found" || e.code === "repo-not-found") && saved === undefined)) throw e;
  }
  await command(db, "package.tidy", (c) => appendEvent(c, WORKTREE_REMOVED, packageId, deps.actor, { revision: pkg.revision, path: removed, branch: checkout.branch ?? null, because: why, ...(saved ? { checkpoint: saved } : {}) }));
  return { removed, ...(saved ? { saved } : {}) };
}

/** When the card's worktree was removed, for the package view. */
export async function worktreeRemovedAt(db: Db, packageId: string): Promise<string | undefined> {
  const e = (await db.query<{ at: string }>(
    `select body->>'at' as at from events where body->>'subject' = $1 and body->>'type' = $2 order by seq desc limit 1`, [packageId, WORKTREE_REMOVED])).rows[0];
  return e?.at ?? undefined;
}
