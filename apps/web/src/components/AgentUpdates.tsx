import { useEffect, useState } from "react";
import { liveFallback } from "../lib/live.js";
import { useMutation } from "@tanstack/react-query";
import { CloseX } from "./CloseX.js";
import { newer, strictVersion } from "../lib/semver.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { AgentUpdate, AgentUpdateRequest } from "../api/types.js";

/**
 * Agent updates (change records agent-update-prompt, one-button-agent-updates). The daemon's check
 * says which agent CLIs have a newer version. Each shows installed and latest version. An agent the
 * daemon can update (can_update) gets an Update button, and two or more get Update all: the request
 * names agents only, and the daemon runs the updater it picks for the copy it found (npm, Homebrew
 * or the agent's own), between runs, then checks the new build so it is offered for work at once.
 * An agent it cannot update shows the command to run in a terminal, with a Copy button.
 *
 * The idea is from Orchestrator (agent-orchestrator, Apache-2.0); no code was copied.
 */
const DISMISSED = "controlrod.agent-updates.dismissed";
/** The finished update request whose results the person closed. */
const SEEN_RESULT = "controlrod.agent-updates.seen-result";

const keyOf = (u: AgentUpdate) => `${u.agent}@${u.latest}`;

/** The npm package each built-in agent is published as. Antigravity has none. */
const PACKAGE: Partial<Record<AgentUpdate["agent"], string>> = {
  claude: "@anthropic-ai/claude-code",
  codex: "@openai/codex",
  opencode: "opencode-ai",
  grok: "@xai-official/grok",
};

/**
 * Whether the entry is an update at all: both versions strict SemVer (without build metadata, as
 * the contract requires) and `latest` newer than `installed` by SemVer precedence. An entry without
 * an installed version, or with one equal to or past `latest`, is no update and is not shown.
 */
const isUpdate = (u: AgentUpdate) => strictVersion(u.installed) && strictVersion(u.latest) && newer(u.latest, u.installed);

/**
 * The command shown and copied, built here from fixed parts: never text from the daemon or the
 * control plane. Undefined unless the entry is an update and the daemon found npm's global copy.
 */
export function npmCommand(u: AgentUpdate): string | undefined {
  const pkg = PACKAGE[u.agent];
  if (!u.npm_global || !pkg || !isUpdate(u)) return undefined;
  return `npm install --global ${pkg}@${u.latest}`;
}

/**
 * The agents that update themselves, and the command that does it. Used when the daemon found the
 * agent outside npm's global folder (npm_global is not true): the agent's own updater updates the
 * copy it belongs to, so no second copy is left. Fixed here; never text from the daemon.
 */
const SELF_UPDATE: Partial<Record<AgentUpdate["agent"], string>> = {
  claude: "claude update",
  codex: "codex update",
};

/** The start of the daemon's note for an agent it found outside npm's global folder (agentupdate.OutsideNpmNote). */
const OUTSIDE_NPM = "installed outside npm (";

/** The command to show and copy: npm's when the daemon found npm's global copy, else the agent's own updater, but only for an entry whose note carries the daemon's "outside npm" finding: a row kept from an earlier check (R-12) has none and offers no command. */
export function updateCommand(u: AgentUpdate): string | undefined {
  const npm = npmCommand(u);
  if (npm) return npm;
  const own = SELF_UPDATE[u.agent];
  if (!u.npm_global && own && isUpdate(u) && u.note?.startsWith(OUTSIDE_NPM)) return own;
  return undefined;
}

function readDismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED) ?? "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function writeDismissed(keys: string[]) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify(keys));
  } catch {
    /* a private window keeps the dismissal for this page only */
  }
}

export function AgentUpdates() {
  // Mounting and coming back to the window refetch, so a card the control plane has cleared goes away (no timer).
  // While an update the person asked for waits or runs, the list is read every 2 seconds so its
  // progress shows; that stops as soon as it is done. Nothing is read on a timer otherwise.
  const q = useQuery({
    queryKey: ["runtimes"],
    queryFn: api.runtimes,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    refetchInterval: (query) => (open(query.state.data?.agent_update_request) ? liveFallback(2000) : false),
  });
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  const [seenResult, setSeenResult] = useState<string | null>(() => readKey(SEEN_RESULT));
  const start = useMutation({
    mutationFn: (agents: string[]) => api.requestAgentUpdate(agents),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["runtimes"] }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelAgentUpdate(id),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["runtimes"] }),
  });
  const [copied, setCopied] = useState<string | null>(null);
  // The list's update time as of mount, and again whenever the person comes back to the window. A
  // command is shown only once the list has been updated after that mark, so a cached list never
  // offers a command the control plane may already have cleared, even if it was written in the same
  // millisecond as the mark.
  const qc = useQueryClient();
  const updatedAt = () => qc.getQueryState(["runtimes"])?.dataUpdatedAt ?? 0;
  const [mark, setMark] = useState(updatedAt);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "hidden") return;
      setMark(qc.getQueryState(["runtimes"])?.dataUpdatedAt ?? 0);
      void qc.refetchQueries({ queryKey: ["runtimes"] });
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [qc]);
  const fresh = q.isSuccess && !q.isError && q.dataUpdatedAt > mark;

  // An entry whose version is not strict SemVer is not shown at all, and one agent at one version
  // is shown once.
  const request = q.data?.agent_update_request;
  const busy = open(request) || start.isPending;
  const result = request?.state === "done" && request.id !== seenResult ? request : undefined;
  // An agent the finished update brought to its latest version is not offered again while the
  // daemon's next report is on its way.
  const last = request?.state === "done" ? request : undefined;
  const doneWith = (u: AgentUpdate) => !!last?.results?.some((r) => r.agent === u.agent && r.installed && !newer(u.latest, r.installed));
  const shown = (q.data?.agent_updates ?? []).filter(
    (u, i, all) => isUpdate(u) && !dismissed.includes(keyOf(u)) && !doneWith(u) && all.findIndex((o) => keyOf(o) === keyOf(u)) === i,
  );
  if (shown.length === 0 && !open(request) && !result) return null;
  const updatable = shown.filter((u) => u.can_update);
  const update = (agents: string[]) => {
    if (result) closeResult(result.id);
    start.mutate(agents);
  };
  const closeResult = (id: string) => {
    setSeenResult(id);
    writeKey(SEEN_RESULT, id);
  };

  const dismiss = (keys: string[]) => {
    const next = [...new Set([...dismissed, ...keys])];
    setDismissed(next);
    writeDismissed(next);
  };
  // Copy asks the control plane first and copies only if the same agent and version are still
  // offered with the same command; otherwise the refetched list has already hidden the card.
  const copy = async (u: AgentUpdate) => {
    const fresh = await q.refetch();
    const still = (fresh.data?.agent_updates ?? []).find((o) => keyOf(o) === keyOf(u) && isUpdate(o) && updateCommand(o) === updateCommand(u));
    if (!still || fresh.isError) {
      setCopied(null);
      return;
    }
    try {
      await navigator.clipboard.writeText(updateCommand(still)!);
      setCopied(keyOf(u));
    } catch {
      setCopied(null); /* the command stays on screen to copy by hand */
    }
  };
  const noun = shown.length === 1 ? "agent update" : "agent updates";
  // A failed update is never headed "Agents updated", even when no newer version is listed any more.
  const failed = !!result?.results?.some((r) => r.outcome === "failed");
  const title = open(request) ? "Updating agents" : shown.length > 0 ? `${shown.length} ${noun}` : failed ? "Update did not finish" : "Agents updated";
  const names = (ids: string[]) => ids.map((id) => q.data?.agent_updates?.find((u) => u.agent === id)?.name ?? AGENT_NAMES[id] ?? id).join(" and ");

  return (
    <section className="agent-updates" aria-labelledby="agent-updates-title">
      <header className="au-head">
        <div>
          <h2 id="agent-updates-title">{title}</h2>
          <p className="muted small" role="status">
            {request?.state === "waiting"
              ? "Starts as soon as running cards finish. New cards wait until it is done."
              : request?.state === "running"
                ? `Updating ${names(request.agents)}. This takes a minute or two.`
                : start.isError
                  ? refusalText(start.error)
                  : shown.length > 0
                    ? "Newer versions bring bug fixes, new models and features."
                    : failed
                      ? "What happened is below."
                      : "Your agents are on their newest versions."}
          </p>
        </div>
        <CloseX
          onClose={() => {
            if (result) closeResult(result.id);
            dismiss(shown.map(keyOf));
          }}
          label="Dismiss agent updates"
        />
      </header>
      {result?.results?.length ? (
        <ul className="au-list au-results" aria-label="Update results">
          {result.results.map((r) => (
            <li key={r.agent} className={`au-item au-${r.outcome}`}>
              <p className="small">
                <span aria-hidden="true">{r.outcome === "updated" || r.outcome === "current" ? "✓ " : "! "}</span>
                {r.message ?? `${AGENT_NAMES[r.agent] ?? r.agent}: ${r.outcome}`}
                {r.outcome === "updated" && ready(q.data, r.agent, result.finished_at) ? " Ready for work." : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {open(request) ? (
        <footer className="au-foot">
          {request?.state === "waiting" ? (
            <button type="button" className="btn small" disabled={cancel.isPending} onClick={() => cancel.mutate(request.id)}>
              Cancel
            </button>
          ) : (
            <span className="au-spinner" aria-hidden="true" />
          )}
        </footer>
      ) : null}
      {shown.length > 0 ? (
      <ul className="au-list">
        {shown.map((u) => (
          <li key={keyOf(u)} className="au-item">
            <div className="au-row">
              <strong>{u.name}</strong>
              <button type="button" className="au-close" aria-label={`Dismiss ${u.name} update`} onClick={() => dismiss([keyOf(u)])}>
                ×
              </button>
            </div>
            <div className="au-row">
              <span className="mono small">
                <span className="muted">v{u.installed}</span> → <strong>v{u.latest}</strong>
              </span>
              {u.can_update ? (
                <button type="button" className="btn small primary" disabled={busy} onClick={() => update([u.agent])}>
                  {busy && request?.agents.includes(u.agent) ? "Updating…" : "Update"}
                </button>
              ) : updateCommand(u) && fresh ? (
                <button type="button" className="btn small" onClick={() => void copy(u)}>
                  {copied === keyOf(u) ? "Copied" : "Copy command"}
                </button>
              ) : updateCommand(u) ? (
                <button type="button" className="btn small" onClick={() => void q.refetch()}>
                  Check again
                </button>
              ) : null}
            </div>
            {u.can_update ? null : updateCommand(u) && fresh ? (
              <>
                <p className="small muted">
                  Run in a terminal: <code>{updateCommand(u)}</code>
                </p>
                {!npmCommand(u) ? (
                  <p className="small muted">
                    Found: {u.note}. If {u.agent} in your terminal is a different copy, this updates that one.
                  </p>
                ) : null}
              </>
            ) : updateCommand(u) ? (
              <p className="small muted">Checking that this update is still current before showing its command.</p>
            ) : (
              <p className="small muted">{u.note ?? "Update it with the tool you installed it with."}</p>
            )}
          </li>
        ))}
      </ul>
      ) : null}
      {updatable.length > 1 ? (
        <footer className="au-foot">
          <button type="button" className="btn primary" disabled={busy} onClick={() => update(updatable.map((u) => u.agent))}>
            Update all
          </button>
        </footer>
      ) : null}
    </section>
  );
}

const AGENT_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex CLI", agy: "Antigravity CLI", opencode: "OpenCode", grok: "Grok CLI" };

/** Whether an update the person asked for still waits or runs. */
function open(r: AgentUpdateRequest | undefined): boolean {
  return r?.state === "waiting" || r?.state === "running";
}

/**
 * Whether the daemon's probe of the new build found the agent ready for work: only a report sent
 * after the update finished speaks for the new build.
 */
function ready(report: { reported_at?: string; runtimes: { runtime: string; ready: boolean }[] } | undefined, agent: string, finishedAt?: string): boolean {
  if (!report?.reported_at || !finishedAt || Date.parse(report.reported_at) <= Date.parse(finishedAt)) return false;
  return report.runtimes.some((s) => s.runtime === agent && s.ready);
}

/** The server's plain reason for refusing an update request. */
function refusalText(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  return m || "The update could not start. Try again.";
}

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* a private window keeps it for this page only */
  }
}
