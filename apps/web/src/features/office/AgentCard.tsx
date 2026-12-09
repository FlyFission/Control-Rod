import { useState } from "react";
import { CardLink } from "../../components/CardPanel.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api/client.js";
import type { ActionDescriptor, AgentFigure, PackageView } from "../../api/types.js";
import { AgentBadge } from "../../components/AgentBadge.js";
import { AgentPanel } from "../../components/AgentPanel.js";
import { STATE_INFO, StateMark } from "../../components/StateMark.js";
import { VendorBadge } from "../../components/VendorBadge.js";
import { acceptVerified, blockUnverifiedAccept, boardColumn, needsIndependentCheck, verificationRead } from "../../lib/board.js";
import { MODE_COPY, useMode } from "../../lib/mode.js";
import { STATUS_LABEL, independenceText, shortDigest, time } from "../../lib/format.js";
import { useBayNames } from "./lanes.js";

/**
 * The agent card (specification 13; OV-06, OV-08, OV-10, OV-11): what the agent is doing and why,
 * the package at a glance, rigor and independence in words, who may sign, and the actions on the
 * agent, each a governed command or stated as not yet available with the reason. It reads the same
 * package view and action descriptors the package page and case view do, so live events refresh it.
 */

const HOUR = 3600e3;
function howLong(since: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(since));
  if (ms < 60e3) return "under a minute";
  if (ms < HOUR) return `${Math.round(ms / 60e3)} min`;
  if (ms < 48 * HOUR) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / (24 * HOUR))} days`;
}

const RIGOR: Record<string, string> = {
  administrative: "Administrative",
  quick: "Quick",
  standard: "Standard",
  "high-consequence": "High consequence",
};
const GRADE: Record<string, string> = { safety: "Safety grade", material: "Material grade", "general-service": "General service grade" };

/** Actions a card cannot offer until the agent has a live session channel (plan task 7.2). */
const NEEDS_SESSION = "Call to my office, give direction and park are not available yet: each needs a live session channel to the agent, which arrives with the session adapter (plan task 7.2).";

const SHIFT_ORDER = ["needs", "stuck", "changed", "waiting", "working"];

function runtimeOf(f: AgentFigure): string | undefined {
  const r = (f as AgentFigure & { runtime?: string | { provider?: string } }).runtime;
  return typeof r === "string" ? r : r?.provider;
}

export function AgentCard({
  figure: f,
  lens,
  figures,
  hot,
  onHot,
  onSelect,
  onClear,
}: {
  figure: AgentFigure | undefined;
  lens: string | undefined;
  figures?: readonly AgentFigure[] | undefined;
  hot?: string | undefined;
  onHot?: ((id: string | undefined) => void) | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onClear?: (() => void) | undefined;
}) {
  const bays = useBayNames();
  if (!f) {
    const active = figures ? [...figures].sort((a, b) => SHIFT_ORDER.indexOf(a.state) - SHIFT_ORDER.indexOf(b.state)) : [];
    const now = Date.now();
    return (
      <aside className="office-card" aria-label="Selected agent">
        <p className="office-note">Select an agent to see what it is doing and why.</p>
        {active.length > 0 && (
          <div className="shift-console" aria-label="Active shift roster">
            <div className="shift-console-head">
              <span className="shift-console-title">On shift</span>
              <span className="shift-console-count">{active.length}</span>
            </div>
            <ul className="shift-console-list">
              {active.slice(0, 12).map((fig) => (
                <li key={fig.id}>
                  <button
                    type="button"
                    className="shift-console-row"
                    data-state={fig.state}
                    data-hot={hot === fig.id ? "" : undefined}
                    onClick={() => onSelect?.(fig.id)}
                    onMouseEnter={() => onHot?.(fig.id)}
                    onMouseLeave={() => onHot?.(undefined)}
                    onFocus={() => onHot?.(fig.id)}
                    onBlur={() => onHot?.(undefined)}
                  >
                    <span className="shift-console-badge">
                      <AgentBadge runtime={runtimeOf(fig)} role={fig.role} size={15} />
                    </span>
                    <span className="shift-console-main">
                      <span className="shift-console-name">{fig.title}</span>
                      <span className="shift-console-meta">
                        {bays.name(fig.place)} · {howLong(fig.since, now)}
                      </span>
                    </span>
                    <span className="shift-console-state">
                      <StateMark kind={fig.state} size={10} title={STATE_INFO[fig.state].label} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {active.length > 12 && <p className="muted small">+{active.length - 12} more active on the floor</p>}
          </div>
        )}
      </aside>
    );
  }
  return <Card key={f.id} f={f} lens={lens} onClear={onClear} />;
}

function Card({ f, lens, onClear }: { f: AgentFigure; lens: string | undefined; onClear?: (() => void) | undefined }) {
  const now = Date.now();
  const bay = useBayNames().name(f.place);
  const isPackage = f.href.to === "/packages/$id";
  const view = useQuery({ queryKey: ["package", f.package_id], queryFn: () => api.packageView(f.package_id), enabled: isPackage });
  const actions = useQuery({ queryKey: ["actions", f.package_id], queryFn: () => api.packageActions(f.package_id), enabled: isPackage });
  // Needed only to apply the acceptance rule (ruling 16) to what the card says the viewer may sign.
  const independent = view.data !== undefined && needsIndependentCheck(view.data.package);
  const verifications = useQuery({ queryKey: ["person-verifications", f.package_id], queryFn: () => api.personVerifications(f.package_id), enabled: isPackage && independent });
  // Unknown (not read, or a failed refresh) for independent-check work; null for other work, which needs no verification.
  const verified: boolean | "unknown" | null = view.data === undefined ? null : independent ? verificationRead(view.data.package, verifications) : null;
  const offered = actions.data && view.data ? blockUnverifiedAccept(view.data.package, actions.data, independent ? acceptVerified(view.data.package, verifications) : true) : actions.data;
  const marks = [
    f.marks.gate && "A gate decision waits on this package",
    f.marks.changed_input && `Input ${f.marks.changed_input} changed`,
    f.marks.loop && `Round ${f.marks.loop}`,
    f.marks.safety && "Safety grade",
  ].filter(Boolean) as string[];
  return (
    <aside className="office-card" aria-label="Selected agent">
      {onClear && (
        <button type="button" className="shift-back link small" onClick={onClear}>
          ← All agents on shift
        </button>
      )}
      <h2>{f.title}</h2>
      <p className="mono small">
        {f.package_id}
        {isPackage ? ` · revision ${f.package_revision}` : ""}
      </p>
      <p className="office-state">
        <StateMark kind={f.state} size={12} /> {STATE_INFO[f.state].label} for {howLong(f.since, now)}
      </p>
      <p>{f.cause}</p>
      {f.waiting_on && <p>Waiting on {f.waiting_on}.</p>}
      <p className="muted small">
        {bay}
        {f.lane_name && f.lane_name !== bay ? ` (this project's ${f.lane_name} lane)` : ""}
        {f.place_defaulted ? ": shown here because no lane tag, repository path or discipline word places the work, so it stands in the project's general lane" : ""}
      </p>
      {marks.length > 0 && (
        <ul className="office-marks" aria-label="Marks">
          {marks.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      {lens && <p className="small">{lens}</p>}
      {f.observability && <p className="muted small">This runtime cannot report permission waits: {f.observability}.</p>}
      {isPackage && <AgentPanel packageId={f.package_id} runId={f.id} showStop={false} />}
      {isPackage && <Glance f={f} view={view.data} actions={offered} verified={verified} failed={view.isError || actions.isError} />}
      <AgentActions f={f} view={view.data} />
      {isPackage ? (
        <CardLink id={f.package_id} {...(f.href.hash ? { hash: f.href.hash } : {})} className="btn small">
          Open the package
        </CardLink>
      ) : (
        <Link to="/packages" className="btn small">
          Open captures and packages
        </Link>
      )}
    </aside>
  );
}

/** The package at a glance (OV-08), rigor and independence (OV-10), and who may sign (OV-11). */
function Glance({ f, view, actions, verified, failed }: { f: AgentFigure; view: PackageView | undefined; actions: ActionDescriptor[] | undefined; verified: boolean | "unknown" | null; failed: boolean }) {
  const columnNames = MODE_COPY[useMode()].boardColumns;
  if (failed) return <p className="office-note">The package details could not be loaded, so they are not shown.</p>;
  if (!view || !actions) return <p className="office-note">Loading the package details…</p>;
  const pkg = view.package;
  // The step uses the verification read like the board: unverified independent-check work is at
  // Person verifies, and an unread verification is an unknown step, never Needs signature.
  const pre = view.pre_check ? "passed" : "none";
  const stepUnknown = verified === "unknown" && pkg.status === "in-verification" && pre === "passed";
  const step = stepUnknown ? null : boardColumn(pkg, pre, verified === "unknown" ? false : verified);
  const lastRun = [...view.runs].sort((a, b) => Date.parse(b.finished_at ?? b.started_at ?? b.queued_at) - Date.parse(a.finished_at ?? a.started_at ?? a.queued_at))[0];
  const checker = [...view.runs].reverse().find((r) => r.role === "pre-check");
  const CHECKER_STATUS: Record<string, string> = { queued: "queued, not started", running: "checking now", succeeded: "finished", failed: "failed", stopped: "stopped", lost: "lost" };
  // The signature this rung opens: release for a draft, acceptance once the work is in verification.
  const gate = pkg.status === "draft" ? "release" : pkg.status === "in-verification" ? "accept" : null;
  const sign = gate ? actions.find((a) => a.command === gate) : undefined;
  const independence = view.pre_check ? independenceText(view.pre_check) : null;
  const interfaces = (pkg.interfaces?.consumes?.length ?? 0) + (pkg.interfaces?.exports?.length ?? 0);
  // Only what is established: a changed or current pinned package input, or an input whose freshness
  // is unknown. Documents and other sources are not compared here, and the card says so.
  const inputs = [
    f.marks.changed_input && `Input ${f.marks.changed_input} changed since the preparation pinned it.`,
    f.current_inputs?.length && `Current as pinned: ${f.current_inputs.join(", ")}.`,
    f.unverified_inputs?.length && `Freshness unknown for ${f.unverified_inputs.join(", ")}: no preparation pinned the revision it used.`,
    !f.marks.changed_input && !f.current_inputs?.length && !f.unverified_inputs?.length && "No package input revisions were pinned, so freshness is not established.",
    "Documents and other sources are not compared here.",
  ].filter(Boolean).join(" ");
  return (
    <dl className="office-glance">
      <dt>Rung</dt>
      <dd>
        {STATUS_LABEL[pkg.status ?? ""] ?? pkg.status}
        {stepUnknown ? "; step unknown until the person verifications are read" : step ? `; step: ${columnNames[step]}` : ""}
      </dd>
      <dt>Due</dt>
      <dd>No due date is recorded for this package.</dd>
      <dt>Inputs</dt>
      <dd>{inputs}</dd>
      <dt>Last run activity</dt>
      <dd>{lastRun ? `${time(lastRun.finished_at ?? lastRun.started_at ?? lastRun.queued_at)} (${lastRun.role}, ${lastRun.status})` : "No run yet"}</dd>
      <dt>Rigor</dt>
      <dd>
        {RIGOR[pkg.rigor_mode] ?? pkg.rigor_mode}
        {pkg.grade ? `, ${GRADE[pkg.grade] ?? pkg.grade}` : ""}
      </dd>
      <dt>Checker</dt>
      <dd>
        {checker ? (
          <>
            {checker.agent_baseline} on {checker.runtime.provider} <VendorBadge provider={checker.runtime.provider} />
            {`, ${CHECKER_STATUS[checker.status] ?? checker.status}`}
          </>
        ) : (
          "No pre-check run is recorded"
        )}
        {view.pre_check ? `; recorded pre-check outcome: ${view.pre_check.outcome}` : ""}
      </dd>
      {independence && (
        <>
          <dt>Independence</dt>
          <dd>{independence}</dd>
        </>
      )}
      <dt>Signer</dt>
      <dd>
        {!sign
          ? "No signature is open at this rung."
          : sign.allowed
            ? `You may ${sign.label.toLowerCase()} it.`
            : `You may not ${sign.label.toLowerCase()} it: ${sign.reason ?? "refused"}${sign.missing?.length ? ` (missing: ${sign.missing.join(", ")})` : ""}.`}
      </dd>
      <dt>Interfaces</dt>
      <dd>{interfaces === 0 ? "None recorded" : `${pkg.interfaces?.consumes?.length ?? 0} consumed, ${pkg.interfaces?.exports?.length ?? 0} exported`}</dd>
      <dt>Spend</dt>
      <dd>{spendWords(f)}</dd>
    </dl>
  );
}

/** The agent's tightest budget in words (OV-08): use against the limit, or why it is not known. Never zero by default. */
function spendWords(f: AgentFigure): string {
  const s = f.spend;
  if (!s) return "No budget applies to this agent's work.";
  const unit = s.unit === "minute" ? "minutes of run time" : s.unit === "token" ? "tokens" : "USD";
  const mode = s.mode === "hard-cap" ? "hard cap" : s.mode;
  if (s.used === undefined) return `Budget ${s.budget_id} (${mode}, ${s.limit} ${unit} in ${s.period}): no runtime here reports ${unit}, so use is not known.`;
  // Some runs reported nothing: the total is a floor, whether or not it already passes the limit.
  if (s.unreported_runs)
    return `At least ${s.used} of ${s.limit} ${unit} in ${s.period} on budget ${s.budget_id} (${mode})${s.state === "over" ? ", over its limit" : ""}: ${s.unreported_runs} runs reported none, so the total is not known.`;
  const where = s.state === "over" ? "over its limit" : s.state === "near" ? "near its limit" : "within its limit";
  return `${s.used} of ${s.limit} ${unit} in ${s.period} on budget ${s.budget_id} (${mode}), ${where}.`;
}

/** The actions on the agent (OV-06): each a governed command, or said plainly to be unavailable. */
function AgentActions({ f, view }: { f: AgentFigure; view: PackageView | undefined }) {
  const qc = useQueryClient();
  const [showReach, setShowReach] = useState(false);
  // The same rule the run log applies (canStop): queued, or running with no stop asked for yet. The
  // projection carries the run's status, so intake agents (with no package view) are covered too.
  const live = f.run_status === "queued" || (f.run_status === "running" && !f.stop_requested);
  const stop = useMutation({
    mutationFn: () => api.stopRun(f.package_id, f.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["package", f.package_id] });
      void qc.invalidateQueries({ queryKey: ["office-figures"] });
    },
  });
  const isPackage = f.href.to === "/packages/$id";
  return (
    <section className="office-actions" aria-label="Actions on this agent">
      <h3>Actions</h3>
      <ul>
        <li>
          {isPackage ? (
            <Link to="/packages/$id/case" params={{ id: f.package_id }} className="btn small">
              Watch live
            </Link>
          ) : (
            <button type="button" className="btn small" disabled aria-describedby={`why-watch-${f.id}`}>
              Watch live
            </button>
          )}
          {!isPackage && (
            <span id={`why-watch-${f.id}`} className="muted small">
              {" "}
              An intake run's story opens from its capture.
            </span>
          )}
        </li>
        <li>
          <button type="button" className="btn small" onClick={() => setShowReach((v) => !v)} aria-expanded={showReach}>
            Inputs and reach
          </button>
          {showReach && <Reach f={f} view={view} />}
        </li>
        <li>
          <button type="button" className="btn small" disabled={!live || stop.isPending} aria-describedby={`why-stop-${f.id}`} onClick={() => stop.mutate()}>
            Stop
          </button>
          <span id={`why-stop-${f.id}`} className="muted small">
            {" "}
            {live
              ? "Stops this run where it stands; the control plane records who stopped it."
              : f.stop_requested
                ? "A stop was asked for; the daemon has not confirmed it yet."
                : "Only a queued or running run can be stopped."}
          </span>
          {stop.error && (
            <p className="error" role="alert">
              {stop.error.message}
            </p>
          )}
        </li>
        <li className="office-unavailable">
          {(["Call to my office", "Give direction", "Park"] as const).map((label) => (
            <button key={label} type="button" className="btn small" disabled aria-describedby={`why-session-${f.id}`}>
              {label}
            </button>
          ))}
          <p id={`why-session-${f.id}`} className="muted small">
            {NEEDS_SESSION}
          </p>
        </li>
      </ul>
    </section>
  );
}

/** What the agent reads and where it may reach: its recorded inputs, its lane and its runtime. */
function Reach({ f, view }: { f: AgentFigure; view: PackageView | undefined }) {
  const run = view?.runs.find((r) => r.id === f.id);
  const inputs = view?.package.design_inputs ?? [];
  // The provider and its version (OV-13): what the run launched, from its trace, and the pin for its role.
  const runtimes = useQuery({ queryKey: ["runtimes"], queryFn: api.runtimes });
  const provider = run?.runtime.provider;
  const pin = runtimes.data?.pins.find((p) => p.runtime === provider && p.role === f.role);
  const tool = (run as { trace?: { tool?: { version?: string; digest?: { algorithm: string; value: string } } } } | undefined)?.trace?.tool;
  return (
    <div className="office-reach">
      <p className="small">
        Lane: {f.data_lane}. {run ? `Runtime: ${run.runtime.provider}${run.runtime.model && run.runtime.model !== "any" ? ` ${run.runtime.model}` : ""}.` : ""}
        {run && <VendorBadge provider={run.runtime.provider} />}
      </p>
      {provider && provider !== "any" && (
        <p className="small">
          {tool?.version ? `Launched ${provider} ${tool.version}${tool.digest ? ` (${shortDigest(tool.digest as never)})` : ""}. ` : ""}
          {!runtimes.data
            ? "The pin for this role is not known yet."
            : pin
              ? `Pinned for ${f.role}: ${shortDigest(pin.artifact_digest)}.`
              : `Not pinned for ${f.role}: it launches the ${provider} file the daemon last checked.`}
        </p>
      )}
      {inputs.length === 0 ? (
        <p className="small muted">No design inputs are recorded.</p>
      ) : (
        <ul className="small">
          {inputs.map((i) => (
            <li key={i.doc}>{i.doc}</li>
          ))}
        </ul>
      )}
      <p className="small muted">Sandbox reach is recorded per run once runs are sandboxed (plan task 6.4).</p>
    </div>
  );
}
