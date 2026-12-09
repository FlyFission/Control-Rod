import { useEffect, useState } from "react";
import { CloseX } from "./CloseX.js";
import { newer, strictVersion } from "../lib/semver.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { AgentUpdate } from "../api/types.js";

/**
 * Agent updates (change record agent-update-prompt). When the app opens, the daemon's startup check
 * says which agent CLIs have a newer version. Each shows installed and latest version and the exact
 * command to run in a terminal, with a Copy button. Nothing here installs anything: the person runs
 * the command, or `controlrod agents update`, which asks before each one. Nothing runs on a timer.
 *
 * The idea is from Orchestrator (agent-orchestrator, Apache-2.0); no code was copied.
 */
const DISMISSED = "controlrod.agent-updates.dismissed";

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
  const q = useQuery({ queryKey: ["runtimes"], queryFn: api.runtimes, refetchOnWindowFocus: "always", refetchOnMount: "always" });
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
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
  const shown = (q.data?.agent_updates ?? []).filter((u, i, all) => isUpdate(u) && !dismissed.includes(keyOf(u)) && all.findIndex((o) => keyOf(o) === keyOf(u)) === i);
  if (shown.length === 0) return null;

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

  return (
    <section className="agent-updates" aria-labelledby="agent-updates-title">
      <header className="au-head">
        <div>
          <h2 id="agent-updates-title">
            {shown.length} {noun}
          </h2>
          <p className="muted small">Newer versions bring bug fixes, new models and features. Update between runs.</p>
        </div>
        <CloseX onClose={() => dismiss(shown.map(keyOf))} label="Dismiss agent updates" />
      </header>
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
              {updateCommand(u) && fresh ? (
                <button type="button" className="btn small" onClick={() => void copy(u)}>
                  {copied === keyOf(u) ? "Copied" : "Copy command"}
                </button>
              ) : updateCommand(u) ? (
                <button type="button" className="btn small" onClick={() => void q.refetch()}>
                  Check again
                </button>
              ) : null}
            </div>
            {updateCommand(u) && fresh ? (
              <>
                <p className="small muted">
                  Run in a terminal: <code>{updateCommand(u)}</code>
                </p>
                {!npmCommand(u) ? (
                  <p className="small muted">
                    Found: {u.note}. If {u.agent} in your terminal is a different copy, this updates that one.
                  </p>
                ) : null}
                {u.agent === "codex" ? (
                  <p className="small muted">
                    After updating, run <code>controlrod doctor</code>. A newer Codex can turn on features Control Rod has not qualified, and Codex is not offered for work until it has.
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
      <footer className="au-foot">
        <p className="small muted">
          Or run <code>controlrod agents update</code> to review and install each one.
        </p>
      </footer>
    </section>
  );
}
