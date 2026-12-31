import "@typespec/json-schema";
import "./tenancy.tsp";

using JsonSchema;

/**
 * Proposed read-only owner snapshot. No HTTP route or tool is enabled here.
 * Resolve the owner and organization from the session. Verify every enrollment
 * before fetching, filtering and paging, and again before delivering any page.
 * A revoked or changed scope invalidates all pages, including cached results.
 */
@jsonSchema
@id("https://controlrod.dev/schemas/v0")
namespace ControlRod.Records;

@pattern("^prj_[A-Za-z0-9-]{1,64}$")
scalar SnapshotProjectId extends string;

@minLength(1)
@maxLength(512)
@pattern("^[a-zA-Z0-9_-]+$")
scalar SnapshotToken extends string;

/** An opaque continuation bound to owner, organization, enrollment revision,
 * sorted project set, source and stable read snapshot. Never accept a raw offset. */
@extension("unevaluatedProperties", false)
model SnapshotContinuation {
  access_revision: SnapshotToken;
  cursor: SnapshotToken;
}

/** Read each source separately. A slow pull list must never delay local decisions. */
@extension("unevaluatedProperties", false)
model WorkspaceSnapshotQuery {
  @minItems(1) @maxItems(100) @uniqueItems project_ids: SnapshotProjectId[];
  source: "inbox" | "active" | "finished" | "pulls";
  continuation?: SnapshotContinuation;
}

/** Stable order within a source by time descending, then project and record IDs
 * ascending. Render as data only. A row grants no decision or execution rights. */
@extension("unevaluatedProperties", false)
model SnapshotRow {
  project_id: SnapshotProjectId;
  @minLength(1) @maxLength(256) record_id: string;
  @minLength(1) @maxLength(512) title: string;
  @minLength(1) @maxLength(128) state: string;
  at: utcDateTime;
}

/** An empty source is known only after a complete first page with zero rows. */
@extension("unevaluatedProperties", false)
model SnapshotComplete {
  coverage: "complete";
  @maxItems(100) rows: SnapshotRow[];
}

/** More authorized rows exist in this same snapshot. */
@extension("unevaluatedProperties", false)
model SnapshotMore {
  coverage: "more";
  @minItems(1) @maxItems(100) rows: SnapshotRow[];
  next_cursor: SnapshotToken;
}

/** Re-read this source before claiming complete coverage. No raw upstream errors. */
@extension("unevaluatedProperties", false)
model SnapshotPartial {
  coverage: "partial";
  @maxItems(100) rows: SnapshotRow[];
  reason: "missing-origin" | "unreachable" | "limited" | "stale";
}

/** A read failure cannot return cached rows or an empty list. */
@extension("unevaluatedProperties", false)
model SnapshotFailed {
  coverage: "failed";
  reason: "unreachable" | "expired" | "unavailable";
}

/** The server must match the original request and reject rows outside its project set. */
@extension("unevaluatedProperties", false)
model WorkspaceSnapshotPage {
  @minItems(1) @maxItems(100) @uniqueItems project_ids: SnapshotProjectId[];
  source: "inbox" | "active" | "finished" | "pulls";
  access_revision: SnapshotToken;
  read_at: utcDateTime;
  result: SnapshotComplete | SnapshotMore | SnapshotPartial | SnapshotFailed;
}

/** No previous grant, revision, counts, titles or identifiers on denial. */
@extension("unevaluatedProperties", false)
model SnapshotDenied {
  denied: true;
}

union WorkspaceSnapshotResult {
  page: WorkspaceSnapshotPage,
  denied: SnapshotDenied,
}
