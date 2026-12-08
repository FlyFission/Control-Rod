import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Db } from "./db/index.js";
import { Refusal } from "./refusal.js";
import { requireOwnedRun } from "./run-reads.js";

/** Maximum file size served for preview (same limit as run-outputs). */
const MAX_FILE_BYTES = 256 * 1024;

export interface WorkspaceFileResult {
  path: string;
  content: string;
  line_count: number;
}

/**
 * Read a file from the run's checkout workspace. The path may be relative (resolved against the
 * checkout root) or absolute (must still fall inside the checkout root). Paths that escape the
 * workspace, or runs with no checkout, are refused.
 */
export async function runWorkspaceFile(
  db: Db,
  orgId: string,
  packageId: string,
  runId: string,
  path: string | undefined,
): Promise<WorkspaceFileResult> {
  if (typeof path !== "string" || !path) {
    throw new Refusal(400, "invalid", "Choose a file path");
  }

  await requireOwnedRun(db, orgId, packageId, runId);

  const { rows } = await db.query<{ checkout: { path: string } | null }>(
    "select body->'checkout' as checkout from runs where id = $1",
    [runId],
  );
  const checkout = rows[0]?.checkout;
  if (!checkout?.path) {
    throw new Refusal(404, "no-workspace", "This run has no workspace checkout to browse");
  }

  const workspaceRoot = resolve(checkout.path);

  // Resolve relative paths against the workspace; keep absolute paths as-is.
  const resolved = path.startsWith("/") ? resolve(path) : resolve(join(workspaceRoot, path));

  // Security: the resolved path must be inside the workspace root.
  const prefix = workspaceRoot.endsWith("/") ? workspaceRoot : workspaceRoot + "/";
  if (resolved !== workspaceRoot && !resolved.startsWith(prefix)) {
    throw new Refusal(403, "outside-workspace", "The path is outside this run's workspace");
  }

  if (!existsSync(resolved)) {
    throw new Refusal(404, "not-found", "No such file in this run's workspace");
  }

  const stat = statSync(resolved);
  if (!stat.isFile()) {
    throw new Refusal(400, "not-a-file", "The path does not refer to a regular file");
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Refusal(400, "too-large", "This file is too large to preview");
  }

  const bytes = readFileSync(resolved);
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Refusal(400, "not-text", "This file is not valid UTF-8 text");
  }

  return { path, content, line_count: content.split("\n").length };
}
