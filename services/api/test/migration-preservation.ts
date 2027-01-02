import { expect } from "vitest";
import { type Db, closeDb, openDb } from "../src/db/index.js";
import { TENANCY_DOWN_SQL, TENANCY_TABLES } from "../src/db/migrations/009-tenancy.js";
import { WORKBENCH_DOWN_SQL, WORKBENCH_TABLES } from "../src/db/migrations/010-workbench.js";
import { ROLES_DOWN_SQL } from "../src/db/migrations/011-roles.js";
import { ADMINISTRATION_DOWN_SQL } from "../src/db/migrations/012-administration.js";
import { DEPENDENCIES_DOWN_SQL } from "../src/db/migrations/013-dependencies.js";
import { RUN_EVENTS_DOWN_SQL } from "../src/db/migrations/014-run-events.js";
import { SCRAM_DOWN_SQL } from "../src/db/migrations/015-scram.js";
import { CHAIN_SEALS_DOWN_SQL } from "../src/db/migrations/016-chain-seals.js";
import { USAGE_ONCE_DOWN_SQL } from "../src/db/migrations/017-usage-once.js";
import { SESSION_CREDENTIALS_DOWN_SQL } from "../src/db/migrations/018-session-credentials.js";
import { WORKBENCH_LINKS_DOWN_SQL } from "../src/db/migrations/019-workbench-links.js";
import { CHECKER_ATTEMPTS_DOWN_SQL } from "../src/db/migrations/020-checker-attempts.js";
import { CHECKER_QUEUED_DIGESTS_DOWN_SQL } from "../src/db/migrations/021-checker-queued-digests.js";
import { CHECKER_NO_TRUNCATE_DOWN_SQL } from "../src/db/migrations/022-checker-no-truncate.js";
import { RUN_ATTESTATION_DOWN_SQL } from "../src/db/migrations/023-run-attestation.js";
import { CONTEXT_PROFILE_DOWN_SQL } from "../src/db/migrations/024-context-profile.js";
import { DEPENDENCY_PROVENANCE_DOWN_SQL } from "../src/db/migrations/025-dependency-provenance.js";
import { DEFAULT_WORKFLOW_DOWN_SQL } from "../src/db/migrations/026-default-workflow.js";
import { WORK_LANES_DOWN_SQL } from "../src/db/migrations/027-work-lanes.js";
import { SIGNING_POLICY_DOWN_SQL } from "../src/db/migrations/028-signing-policy.js";
import { WORKFLOW_SPECS_DOWN_SQL } from "../src/db/migrations/029-workflow-specs.js";
import { CONTROL_ROOM_V2_DOWN_SQL } from "../src/db/migrations/030-control-room-v2.js";
import { EVENT_SUBJECT_INDEX_DOWN_SQL } from "../src/db/migrations/031-event-subject-index.js";
import { CHAT_DOWN_SQL } from "../src/db/migrations/033-chat.js";
import { CHAT_PLACE_DOWN_SQL } from "../src/db/migrations/036-chat-place.js";
import { RUN_LOG_CHUNKS_DOWN_SQL } from "../src/db/migrations/035-run-log-chunks.js";
import { CHAT_FILES_DOWN_SQL } from "../src/db/migrations/034-chat-files.js";
import { RUN_LOG_TOTAL_DOWN_SQL } from "../src/db/migrations/032-run-log-total.js";
import { verifyChain } from "../src/events.js";
import { TEST_ROLE_SECRETS } from "./harness.js";

/** Tables that existed before migrations 009 and 010, except the event log, compared separately. */
async function legacyTables(db: Db): Promise<string[]> {
  const added = new Set<string>(["run_log_chunks","chat_threads","chat_turns","chat_holds","chat_files", ...TENANCY_TABLES, ...WORKBENCH_TABLES.map((t) => t.name), "delegation_revocations", "member_invitations", "package_dependencies", "run_events", "scram_restarts", "quarantine_reviews", "scram_quarantine", "scram_quarantine_batches", "scram_runs", "chain_seals", "checker_attempts", "checker_recheck_overrides", "checker_recheck_uses", "checker_queued_digests", "daemon_signing_keys", "attestation_nonces", "workflow_specs", "workflow_custom_packs", "usage_limit_snapshots", "provider_pauses", "schema_migrations", "events"]);
  const r = await db.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name",
  );
  return r.rows.map((x) => x.t).filter((t) => !added.has(t));
}

/**
 * Columns later migrations add to legacy tables. They are not legacy history: reversing their
 * migration drops them, so the comparison leaves them out (018 adds the passkey a session names, 032 a run's log line count).
 */
const ADDED_COLUMNS: Record<string, string[]> = { sessions: ["credential_id"], runs: ["log_total", "log_state"] };

/** Every row of every legacy table, byte for byte, plus the event log. */
async function snapshot(db: Db, tables: string[], chunked = true) {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const added = (ADDED_COLUMNS[t] ?? []).map((c) => ` - '${c}'`).join("");
    const visibleLog = chunked && t === "runs"
      ? " || jsonb_build_object('log', (select log from run_log_snapshots where id = x.id))" : "";
    out[t] = (await db.query<{ r: string }>(`select (to_jsonb(x)${added}${visibleLog})::text as r from ${t} x order by 1`)).rows.map((x) => x.r);
  }
  out.events = (await db.query<{ r: string }>("select to_jsonb(x)::text as r from events x order by seq")).rows.map((x) => x.r);
  return out;
}

/**
 * Run with the owner (migrator) connection. Reverses migrations 030 through 009 over the history a test built, reapplies them, and checks that
 * every legacy row and every event is unchanged and the chain verifies. `nonEmpty` names tables
 * that must hold rows, so the comparison can never pass on empty collections (review R14).
 */
export async function assertMigrationsPreserveHistory(db: Db, nonEmpty: string[]): Promise<void> {
  const tables = await legacyTables(db);
  const before = await snapshot(db, tables);
  for (const t of [...nonEmpty, "events"]) expect(before[t]?.length ?? 0, `${t} must hold history`).toBeGreaterThan(0);
  expect((await verifyChain(db)).ok).toBe(true);
  await db.query(CHAT_PLACE_DOWN_SQL);
  await db.query(RUN_LOG_CHUNKS_DOWN_SQL);
  await db.query(CHAT_FILES_DOWN_SQL);
  await db.query(CHAT_DOWN_SQL);
  await db.query(RUN_LOG_TOTAL_DOWN_SQL);
  await db.query(EVENT_SUBJECT_INDEX_DOWN_SQL);
  await db.query(CONTROL_ROOM_V2_DOWN_SQL);
  await db.query(WORKFLOW_SPECS_DOWN_SQL);
  await db.query(SIGNING_POLICY_DOWN_SQL);
  await db.query(WORK_LANES_DOWN_SQL);
  await db.query(DEFAULT_WORKFLOW_DOWN_SQL);
  await db.query(DEPENDENCY_PROVENANCE_DOWN_SQL);
  await db.query(CONTEXT_PROFILE_DOWN_SQL);
  await db.query(RUN_ATTESTATION_DOWN_SQL);
  await db.query(CHECKER_NO_TRUNCATE_DOWN_SQL);
  await db.query(CHECKER_QUEUED_DIGESTS_DOWN_SQL);
  await db.query(CHECKER_ATTEMPTS_DOWN_SQL);
  await db.query(WORKBENCH_LINKS_DOWN_SQL);
  await db.query(SESSION_CREDENTIALS_DOWN_SQL);
  await db.query(USAGE_ONCE_DOWN_SQL);
  await db.query(CHAIN_SEALS_DOWN_SQL);
  await db.query(SCRAM_DOWN_SQL);
  await db.query(RUN_EVENTS_DOWN_SQL);
  await db.query(DEPENDENCIES_DOWN_SQL);
  await db.query(ADMINISTRATION_DOWN_SQL);
  await db.query(ROLES_DOWN_SQL);
  await db.query(WORKBENCH_DOWN_SQL);
  await db.query(TENANCY_DOWN_SQL);
  expect(await snapshot(db, tables, false)).toEqual(before);
  // Upgrade through the real startup path: provision logins, migrate, verify, then the backfill command.
  const upgraded = await openDb(db.options.connectionString as string, { secrets: TEST_ROLE_SECRETS });
  await closeDb(upgraded);
  const after = await snapshot(db, tables);
  const { events: afterEvents = [], ...afterRows } = after;
  const { events: beforeEvents = [], ...beforeRows } = before;
  expect(afterRows).toEqual(beforeRows);
  // Credential records are completed in code after the migration; they append, never rewrite.
  expect(afterEvents.slice(0, beforeEvents.length)).toEqual(beforeEvents);
  expect((await verifyChain(db)).ok).toBe(true);
}
