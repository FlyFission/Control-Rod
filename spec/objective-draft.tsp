import "@typespec/json-schema";
import "./workbench.tsp";

using JsonSchema;

/**
 * Private software planning proposals. Membership and ownership come from the
 * server, never the request. None of these records authorize an action.
 */
@jsonSchema
@id("https://controlrod.dev/schemas/v0")
namespace ControlRod.Records;

/** A task identifier local to one objective. */
@pattern("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
scalar ObjectiveTaskId extends string;

/** Plain text. The preview trims surrounding whitespace. */
@pattern("\\S")
@maxLength(2048)
scalar ObjectiveText extends string;

/** The project, repository, lane and base must match one current enrollment. */
@extension("unevaluatedProperties", false)
model ObjectiveDraftNode {
  id: ObjectiveTaskId;
  @pattern("^prj_[A-Za-z0-9-]{1,64}$") projectId: string;
  @minLength(1) @maxLength(128) repoId: string;
  base: GitObjectId;
  lane: DataLane;
  outcome: ObjectiveText;
  check: ObjectiveText;
  /** Every edge must refer to a task in this draft. Cycles are refused. */
  @maxItems(31) @uniqueItems needs: ObjectiveTaskId[];
}

/** A complete replacement proposal. Zero denotes a new objective. */
@extension("unevaluatedProperties", false)
model ObjectiveDraftInput {
  @minValue(0) @maxValue(9007199254740990) expectedVersion: safeint;
  goal: ObjectiveText;
  @minItems(1) @maxItems(32) nodes: ObjectiveDraftNode[];
}

/** Proposed revision. Storing it requires rechecking scope and version together. */
@extension("unevaluatedProperties", false)
model ObjectiveDraft {
  @minValue(1) @maxValue(9007199254740991) version: safeint;
  goal: ObjectiveText;
  @minItems(1) @maxItems(32) nodes: ObjectiveDraftNode[];
}

/** Only compute after authorizing both current and proposed task membership. */
@extension("unevaluatedProperties", false)
model ObjectivePreview {
  draft: ObjectiveDraft;
  @minItems(1) @maxItems(32) @uniqueItems order: ObjectiveTaskId[];
  @maxItems(32) @uniqueItems affected: ObjectiveTaskId[];
  @maxItems(32) @uniqueItems removed: ObjectiveTaskId[];
}
