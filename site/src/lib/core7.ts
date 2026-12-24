import { facts } from "./site";

// Plain-language names for the Core 7. The ids must match the generated pack, so a renamed or
// added skill fails the build instead of quietly falling off the site.
const plain: Record<string, { short: string; name: string; line: string; gets: string }> = {
  "questioning-attitude": { short: "Question", name: "Question the plan", line: "Before building, say what you're assuming, and name the one fact that would change the decision.", gets: "Assumptions written down before any code" },
  "rating-change-risk": { short: "Stakes", name: "Match care to stakes", line: "Pick quick or careful based on what breaks if it's wrong and how hard it is to undo, not on how big the change looks.", gets: "Care matched to what breaks if it's wrong" },
  "proving-claims": { short: "Evidence", name: "Show your evidence", line: "Every claim points to a test, a review or a stated gap. Nothing is claimed past what was shown.", gets: "Every claim backed by a test or a review" },
  "double-checking-before-acting": { short: "Check", name: "Check before you act", line: "Before a risky command, name the exact target, the expected result and when to stop. Then compare.", gets: "Risky commands checked against their target first" },
  "staying-on-mission": { short: "Mission", name: "Stay on mission", line: "Hold the work against a written goal. When it drifts or loops, re-anchor, escalate or stop.", gets: "Work held to the goal you wrote" },
  "checking-release-readiness": { short: "Ship", name: "Decide to ship on purpose", line: "Ship, hold or ship with known risk, written down with what would undo it.", gets: "Ship or hold decided on purpose, with an undo" },
  "learning-from-experience": { short: "Learn", name: "Learn from near misses", line: "When something goes wrong or almost does, fix the safeguard, not just the bug.", gets: "Near misses turn into better safeguards" },
};

export const core7 = facts.method.core.map((c) => {
  const p = plain[c.id];
  if (!p) throw new Error(`site/src/lib/core7.ts has no plain wording for Core skill "${c.id}"`);
  return { ...c, ...p };
});
