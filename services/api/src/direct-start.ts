import { captureTags } from "./workflow.js";

type Json = Record<string, any>;

/**
 * A simple ask goes straight to the author (issue #376): a software task typed against a repository
 * whose project starts cards on its own skips the separate intake run. Only a request this module can
 * positively read as one change to make qualifies; a question, a list of several tasks, or anything
 * else still goes through intake, which can answer, split or plan it. Product default (change record
 * direct-start).
 */

/** The words a request to change code usually opens with. Matched on the first word only. */
const CHANGE_VERBS = new Set([
  "add", "adjust", "allow", "bump", "change", "clean", "convert", "correct", "create", "delete", "disable",
  "drop", "enable", "extract", "fix", "handle", "hide", "implement", "improve", "inline", "make", "move",
  "prevent", "refactor", "remove", "rename", "replace", "reword", "rewrite", "set", "show", "simplify",
  "sort", "speed", "split", "stop", "support", "swap", "tidy", "trim", "update", "upgrade", "use", "write",
]);

const QUESTION_WORDS = /^(what|why|how|when|where|who|which|is|are|can|could|should|would|does|do|did|will|was|were)\b/i;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+\S/;

/** The request as the person typed it: the capture text without its tag header line. */
export function taskText(text: string): string {
  const [first, ...rest] = text.split(/\r?\n/);
  return (captureTags(first ?? "") !== undefined && /^\s*\[/.test(first ?? "") ? rest.join("\n") : text).trim();
}

/** Whether a request reads as exactly one change to make, so it needs no planning run first. */
export function simpleChange(task: string): boolean {
  const text = task.trim();
  if (!text || text.length > 2000) return false;
  if (text.includes("?") || QUESTION_WORDS.test(text)) return false;
  // Two or more list items are several tasks; intake may split them into several cards.
  if (text.split(/\r?\n/).filter((l) => LIST_ITEM.test(l)).length >= 2) return false;
  const first = text.replace(/^please\s+/i, "").match(/^[A-Za-z]+/)?.[0]?.toLowerCase();
  return first !== undefined && CHANGE_VERBS.has(first);
}

const CRITERION = "The change does what the request asks, and nothing it does not ask for.";

/**
 * The one package a simple ask becomes, shaped as intake would draft it for a small change: the
 * request is the objective and its own design input, each attached file is cited, and the checker
 * judges the change against the request.
 */
export function directPackage(id: string, task: string, projectId: string, lane: string, attachments: string[]): Json {
  const firstLine = task.split(/\r?\n/).find((l) => l.trim())?.trim() ?? task;
  const title = firstLine.length > 120 ? `${firstLine.slice(0, 117).trimEnd()}...` : firstLine;
  return {
    schema_version: "0.1.0",
    id,
    revision: 0,
    title,
    project: projectId,
    mode: "software",
    status: "draft",
    rigor_mode: "quick",
    data_lane: lane,
    objective: task,
    deliverables: [{ id: "DEL-1", type: "code", format: ["patch"] }],
    design_inputs: [
      { doc: "request", revision: "0", use: "What the owner asked for, in their own words." },
      ...attachments.map((name) => ({ doc: `attachment:${name}`, revision: "0", use: "A file that came with the request." })),
    ],
    agent_assignment: [{ role: "software-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: [CRITERION],
    verification: {
      method: "agent-pre-check",
      verifier: "checker",
      verifier_receives: ["deliverables", "acceptance criteria", "design inputs"],
      required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false },
    },
    workflow: "playbook",
  };
}
