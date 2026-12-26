import type { CouncilFlow, FlowEdge, FlowStep } from "./councilFlow.js";

/**
 * Deterministic Process Flow Diagram (PFD) drill simulator.
 * Given a CouncilFlow and a set of fault/governance toggles, computes the exact
 * execution trace (visited stations, traversed streams, numbered step order,
 * triggered human passkey stops, and final outcome) without mutating any state.
 */
export interface DrillScenario {
  /** Primary author is out of quota, signed out, or offline when work starts. */
  authorUnavailable: boolean;
  /** Number of blind-check failures before passing (0 = passes first try, 3 = hits dispute). */
  checkFailures: 0 | 1 | 2 | 3;
  /** Change touches a trust surface (e.g. .github/CODEOWNERS, policies/, kernel/). */
  touchesTrustSurface: boolean;
}

export const DEFAULT_DRILL_SCENARIO: DrillScenario = {
  authorUnavailable: false,
  checkFailures: 0,
  touchesTrustSurface: false,
};

export interface DrillTrace {
  activeStepIds: Set<string>;
  activeEdgeIds: Set<string>;
  /** 1-indexed execution order for each visited station on the PFD. */
  stepOrder: Map<string, number>;
  outcome: "accepted" | "dispute" | "blocked";
  stopsTriggered: string[];
  summary: string;
}

function findEdge(edges: readonly FlowEdge[], from: string, to: string, kind?: FlowEdge["kind"]): FlowEdge | undefined {
  return edges.find((e) => e.from === from && e.to === to && (!kind || e.kind === kind));
}

function stepById(steps: readonly FlowStep[], id: string): FlowStep | undefined {
  return steps.find((s) => s.id === id);
}

export function simulateCouncilDrill(flow: CouncilFlow, scenario: DrillScenario): DrillTrace {
  const activeStepIds = new Set<string>();
  const activeEdgeIds = new Set<string>();
  const stepOrder = new Map<string, number>();
  const stopsTriggered: string[] = [];
  let seq = 0;

  const visit = (id: string) => {
    const step = stepById(flow.steps, id);
    if (!step) return;
    if (!activeStepIds.has(id)) {
      activeStepIds.add(id);
      seq += 1;
      stepOrder.set(id, seq);
    }
    if (step.kind === "you" && (step.stop === "on" || step.stop === "always")) {
      if (!stopsTriggered.includes(step.title)) {
        stopsTriggered.push(step.title);
      }
    }
  };

  const traverse = (from: string, to: string, kind?: FlowEdge["kind"]) => {
    const e = findEdge(flow.edges, from, to, kind);
    if (e) activeEdgeIds.add(e.id);
  };

  // 1. Intake & plan approval
  visit("ask");
  traverse("ask", "plan");
  visit("plan");
  traverse("plan", "approve");
  visit("approve");

  if (scenario.touchesTrustSurface && !stopsTriggered.some((s) => /trust surface/i.test(s))) {
    stopsTriggered.push("Trust-surface human signature required (CODEOWNERS)");
  }

  // 2. Authoring branch: primary author vs stand-in author
  const hasAuthorDecision = Boolean(stepById(flow.steps, "pick"));
  const hasFallback = Boolean(stepById(flow.steps, "fallback"));

  let usedStandIn = false;
  let lastEntry = "approve";

  if (hasAuthorDecision) {
    traverse("approve", "pick");
    visit("pick");
    lastEntry = "pick";
  }

  const afterCheckTarget = stepById(flow.steps, "see-check") ? "see-check" : "verdict";

  if (scenario.authorUnavailable && hasFallback) {
    usedStandIn = true;
    traverse(lastEntry, "fallback");
    visit("fallback");
    if (stepById(flow.steps, "see-fallback")) {
      traverse("fallback", "see-fallback");
      visit("see-fallback");
      if (stepById(flow.steps, "fallback-check")) {
        traverse("see-fallback", "fallback-check");
        visit("fallback-check");
        traverse("fallback-check", afterCheckTarget);
      } else {
        traverse("see-fallback", "check");
        visit("check");
        traverse("check", afterCheckTarget);
      }
    } else if (stepById(flow.steps, "fallback-check")) {
      traverse("fallback", "fallback-check");
      visit("fallback-check");
      traverse("fallback-check", afterCheckTarget);
    }
  } else {
    traverse(lastEntry, "author");
    visit("author");
    if (stepById(flow.steps, "see-work")) {
      traverse("author", "see-work");
      visit("see-work");
      traverse("see-work", "check");
    } else {
      traverse("author", "check");
    }
    visit("check");
    traverse("check", afterCheckTarget);
  }

  if (afterCheckTarget === "see-check") {
    visit("see-check");
    traverse("see-check", "verdict");
  }

  // 3. Pass? decision (`verdict`) + recycle send-backs
  visit("verdict");

  if (scenario.checkFailures > 0) {
    const sendBackEdge = flow.edges.find((e) => e.kind === "send-back");
    if (sendBackEdge) {
      activeEdgeIds.add(sendBackEdge.id);
    }
  }

  let outcome: DrillTrace["outcome"] = "accepted";

  if (scenario.checkFailures >= 3 && stepById(flow.steps, "dispute")) {
    outcome = "dispute";
    traverse("verdict", "dispute");
    visit("dispute");
  } else {
    outcome = "accepted";
    traverse("verdict", "merge");
    visit("merge");
    traverse("merge", "ship");
    visit("ship");
  }

  // 4. Build concise process-engineer summary
  const parts: string[] = [];
  if (usedStandIn) {
    const standInName = stepById(flow.steps, "fallback")?.seat?.name ?? "Stand-in";
    const checkerName = stepById(flow.steps, "fallback-check")?.seat?.name ?? "independent checker";
    parts.push(`Author unavailable → ${standInName} steps in; ${checkerName} runs the blind check (independent vendor).`);
  } else if (scenario.authorUnavailable && !hasFallback) {
    outcome = "blocked";
    parts.push("Author unavailable and no stand-in seat is ready — work pauses until a seat comes online.");
  } else {
    const authorName = stepById(flow.steps, "author")?.seat?.name ?? "Author";
    const checkerName = stepById(flow.steps, "check")?.seat?.name ?? "Blind checker";
    parts.push(`${authorName} writes in sandbox → ${checkerName} checks blind.`);
  }

  if (scenario.checkFailures === 1) {
    parts.push("1 send-back recycle loop with findings, then passes on round 2.");
  } else if (scenario.checkFailures === 2) {
    parts.push("2 send-back recycle loops with findings, then passes on round 3.");
  } else if (scenario.checkFailures >= 3) {
    parts.push("3 failed checks → escalates to You settle the dispute (all evidence preserved).");
  } else if (outcome === "accepted") {
    parts.push("Passes blind check on round 1 → reaches acceptance.");
  }

  if (scenario.touchesTrustSurface) {
    parts.push("Trust-surface file touched → human signature enforced before merge.");
  }

  return {
    activeStepIds,
    activeEdgeIds,
    stepOrder,
    outcome,
    stopsTriggered,
    summary: parts.join(" "),
  };
}
