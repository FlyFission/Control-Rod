import type { ActiveRunSummary, AttentionItem, InboxView, WorkPackage, WorkspaceProject } from "../../api/types.js";
import type { EngineeringMode } from "../../lib/mode.js";
import { packageMatchesScope } from "../../lib/projects.js";
import { CLI_ECOSYSTEMS } from "../../lib/runtimes.js";

interface NextWorkInput {
  packages: readonly WorkPackage[] | undefined;
  inbox: Pick<InboxView, "items" | "waiting_on_others"> | undefined;
  runs?: readonly ActiveRunSummary[] | undefined;
  mode: EngineeringMode;
  project: WorkspaceProject | null;
  lastId?: string | null | undefined;
  stale?: boolean;
}

export interface NextWork {
  task: WorkPackage;
  state: "needs-you" | "blocked" | "running" | "queued" | "open" | "stale";
  label: string;
  action: string;
  detail: string;
  agents: string[];
  /** Only decisions in this person's inbox may supply an action target. */
  item?: AttentionItem;
  /** Additional current-revision requests. Other people's holds are descriptive only. */
  additional?: { mine: AttentionItem[]; others: string[] };
  run?: ActiveRunSummary;
}

const decisions: Record<AttentionItem["kind"], [string, string]> = {
  accept: ["Needs approval", "Review work"],
  release: ["Ready for release", "Review release"],
  confirm: ["Needs confirmation", "Review requirements"],
  question: ["Needs an answer", "View question"],
  dispute: ["In dispute", "Review dispute"],
  unfinished: ["Unfinished", "Review progress"],
  permission: ["On hold", "Review hold"],
  lost: ["Run interrupted", "Check run"],
  scram: ["Work stopped", "Review stop"],
};

const openTasks = {
  draft: ["Draft", "Review the task before release."],
  released: ["Released", "Open the task to check the next step."],
  "in-work": ["In progress", "Check the latest work."],
  "in-verification": ["In review", "Check the review progress."],
} as const;

const priority = { "needs-you": 0, blocked: 1, running: 2, queued: 3, open: 4, stale: 5 };

function byRisk(a: AttentionItem, b: AttentionItem) {
  return a.risk.rank - b.risk.rank || a.since.localeCompare(b.since);
}

function held(run: ActiveRunSummary) {
  return !run.stop_requested_at && (run.waiting_reason || run.waiting_cause);
}

function runPriority(run: ActiveRunSummary) {
  return held(run) ? 0 : run.status === "running" ? 1 : 2;
}

// Index the three feeds once so a long task list doesn't rescan the Inbox for every row.
function byRevision<T extends AttentionItem | ActiveRunSummary>(entries: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    if (!entry.package_id || entry.package_revision === undefined) continue;
    if ("href" in entry && entry.href.to === "/packages/$id" && entry.href.id !== entry.package_id) continue;
    if ("question" in entry && entry.question && (entry.question.package_id !== entry.package_id ||
        entry.question.revision !== entry.package_revision)) continue;
    const key = `${entry.package_revision}:${entry.package_id}`;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return (task: WorkPackage) => groups.get(`${task.revision}:${task.id}`) ?? [];
}

/** Join only against the current revision in this workspace. Unscoped alerts stay in the Inbox. */
export function nextWork({ packages, inbox, runs, mode, project, lastId, stale }: NextWorkInput): NextWork[] {
  if (!packages || (project && project.mode !== mode)) return [];
  const mine = byRevision(inbox?.items ?? []);
  const waiting = byRevision(inbox?.waiting_on_others ?? []);
  const activity = byRevision((runs ?? []).filter(r => r.role !== "intake"));
  const rows: NextWork[] = [];
  for (const task of packages) {
    if (task.status === "accepted" || task.status === "closed" || !packageMatchesScope(task, mode, project)) continue;
    if (stale || !inbox) {
      rows.push({ task, state: "stale", agents: [], label: "Status unavailable",
        action: "Open task", detail: "Check the task for the latest status." });
      continue;
    }
    const active = activity(task).sort((a, b) => runPriority(a) - runPriority(b));
    const run = active[0];
    const agents = active.length
      ? active.map(r => CLI_ECOSYSTEMS.find(cli => cli.id === r.runtime.provider)?.label ?? r.runtime.provider)
      : (task.agent_assignment ?? []).map(a => a.agent_baseline);
    const base = { task, agents: [...new Set(agents)], ...(run && { run }) };
    const [item, ...rest] = mine(task).sort(byRisk);
    const others = waiting(task).sort(byRisk);
    const other = others[0];
    const remaining = item ? others : others.slice(1);
    const extra = rest.length || remaining.length ? {
      additional: { mine: rest, others: remaining.map(o => o.waiting_on ? "Waiting for " + o.waiting_on : o.reason || o.detail) },
    } : {};
    if (item) {
      const [label, action] = decisions[item.kind];
      rows.push({ ...base, ...extra, state: "needs-you", item, label, action, detail: item.detail });
    } else if (other) {
      rows.push({ ...base, ...extra, state: "blocked", label: "Waiting on others", action: "View task",
        detail: other.waiting_on ? `Waiting for ${other.waiting_on}` : other.reason || other.detail });
    } else if (run && held(run)) {
      rows.push({ ...base, state: "blocked", label: "On hold", action: "Check run",
        detail: run.waiting_reason || "The run is waiting to start." });
    } else if (run?.stop_requested_at) {
      rows.push({ ...base, state: run.status, label: "Stopping", action: "Check run",
        detail: "Waiting for the agent to confirm the stop." });
    } else if (run) {
      const working = run.status === "running";
      rows.push({ ...base, state: run.status, label: working ? "Running" : "Queued", action: "View run",
        detail: run.label || (working ? "An agent is working on this task." : "Waiting for an agent to start.") });
    } else {
      const [label, detail] = openTasks[task.status];
      rows.push({ ...base, state: "open", label, action: "Open task", detail });
    }
  }
  return rows.sort((a, b) => priority[a.state] - priority[b.state]
    || (a.item && b.item ? byRisk(a.item, b.item) : 0)
    || Number(b.task.id === lastId) - Number(a.task.id === lastId));
}
