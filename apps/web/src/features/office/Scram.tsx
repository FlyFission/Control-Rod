import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { liveFallback } from "../../lib/live.js";
import { CloseX } from "../../components/CloseX.js";
import { backdropClose } from "../../lib/dismiss.js";
import "./scram-banner.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import type { ScramDetail, ScramEvent, ScramSummary } from "../../api/types.js";
import { NOTE_FALLBACK, type Passkeys, browserPasskeys, noteOr, signAdmin } from "../../lib/decide.js";
import { time } from "../../lib/format.js";
import { projectDisplayName, useActiveProject, useProjects } from "../../lib/projects.js";
import { markScram } from "../../lib/scramTiming.js";

/**
 * SCRAM from the office (specification 22a; plan task 4.10; OV-12). The scope, and what it will stop,
 * is stated before anything fires, counted by the control plane with the pull's own selection; firing
 * needs a reason and one press (stopping is always safe, so no passkey); the control plane stops the runs, revokes their credentials
 * and quarantines whatever they report. The office then shows the stop as it happens and its recorded
 * latency, and the staged way back: review what each stopped run reported, then restart by package,
 * discipline or everything, each with a reason.
 */

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How long the count may take before the person is offered to stop without it. */
export const COUNT_PATIENCE_MS = 6000;

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])';

/**
 * The SCRAM control. It stays available while presenting, since an emergency stop is never hidden;
 * presenting, its count names no runs.
 */
export function ScramControl({ passkeys = browserPasskeys, presenting = false, patienceMs = COUNT_PATIENCE_MS }: { passkeys?: Passkeys; presenting?: boolean; patienceMs?: number }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Focus goes back to the control that opened the dialog.
  const close = () => {
    setOpen(false);
    queueMicrotask(() => trigger.current?.focus());
  };
  return (
    <>
      <button ref={trigger} type="button" className="btn small danger scram-trigger" onClick={() => setOpen(true)} aria-haspopup="dialog">
        SCRAM
      </button>
      {open && <ScramDialog passkeys={passkeys} presenting={presenting} patienceMs={patienceMs} onClose={close} />}
    </>
  );
}

export function ScramDialog({ passkeys, presenting, patienceMs, onClose }: { passkeys: Passkeys; presenting: boolean; patienceMs: number; onClose: () => void }) {
  const qc = useQueryClient();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const firstScope = useRef<HTMLInputElement>(null);
  const admin = useQuery({ queryKey: ["admin"], queryFn: () => api.admin() });
  // Starts on the project open in the sidebar, if one is: the usual reason to reach for SCRAM.
  const active = useActiveProject();
  const [scope, setScope] = useState<"organization" | "project">(active ? "project" : "organization");
  const [project, setProject] = useState(active?.id ?? "");
  // Prefilled so an emergency stop is never held up by typing; the person can say more.
  const [reason, setReason] = useState("Emergency stop.");
  const [drill, setDrill] = useState(false);
  const [uncounted, setUncounted] = useState(false);
  const chosen = scope === "organization" || project !== "";
  // Counted by the control plane with the selection the pull itself makes, so the count is what fires.
  const preview = useQuery({
    queryKey: ["scram-preview", scope, project, presenting],
    queryFn: () => api.scramPreview(scope, scope === "project" ? project : undefined, presenting),
    enabled: chosen,
    refetchInterval: () => liveFallback(5000),
  });
  // The organization's projects; the workspace list stands in until (or if) that read has none.
  const workspace = useProjects();
  const adminProjects = admin.data?.projects ?? [];
  const projects: { id: string; name: string }[] = adminProjects.length > 0 ? adminProjects : workspace;
  const where = scope === "organization" ? "the whole organization" : `the project ${projects.find((p) => p.id === project)?.name ?? project}`;
  const pull = useMutation({
    mutationFn: () => api.adminPress<ScramEvent>("scram.pull", { scope, ...(scope === "project" ? { project_id: project } : {}), reason: noteOr(reason, NOTE_FALLBACK["scram-pull"]), ...(drill ? { drill: true } : {}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["scrams"] });
      void qc.invalidateQueries({ queryKey: ["office-figures"] });
      onClose();
    },
  });
  // The count is stated before anything fires. If it fails, or does not arrive in time, the stop must
  // still be possible, but only once the person says they stop without it; until then nothing fires.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    setUncounted(false);
    if (!chosen) return;
    const t = setTimeout(() => setStalled(true), patienceMs);
    return () => clearTimeout(t);
  }, [scope, project, chosen, patienceMs]);
  const waivable = !preview.isSuccess && (preview.isError || stalled);
  const counted = preview.isSuccess || (waivable && uncounted);
  const ready = chosen && counted;
  // A disabled button always says why, in one line, next to it.
  const blocker = !chosen
    ? "Choose the project to stop, or choose the whole organization."
    : !counted
      ? waivable
        ? "Tick \u201cStop without a count\u201d to stop now."
        : "Still counting what this stops. It can fire once the count is in."
      : undefined;
  // Once the stop is in flight its payload is fixed, so nothing in the form may change.
  const frozen = pull.isPending;

  // A native modal: the page behind it is inert. Where showModal is missing it still opens.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    // A dialog takes focus when it opens. Focus is moved here, once the dialog is open, because
    // React's autoFocus runs before showModal, while the dialog is still closed.
    firstScope.current?.focus();
    return () => {
      if (typeof d.close === "function") d.close();
    };
  }, []);
  // Nothing closes the dialog while the stop is in flight: closing would not cancel it.
  const dismiss = () => {
    if (!pull.isPending) onClose();
  };
  // Focus stays inside: Tab from the last control goes to the first, Shift+Tab from the first to the last.
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      dismiss();
      return;
    }
    if (e.key !== "Tab" || !dialog.current) return;
    const all = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!all.length) return;
    const first = all[0]!;
    const last = all.at(-1)!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !dialog.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialog.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  const p = preview.data;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="office-dialog"
      onKeyDown={onKeyDown}
      onClick={backdropClose(dismiss, () => pull.isPending)}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div className="office-dialog-head">
        <div>
          <p className="office-dialog-eyebrow" aria-hidden="true">
            Emergency reactor trip
          </p>
          <h2 id={titleId}>Pull SCRAM</h2>
        </div>
        <CloseX onClose={dismiss} label="Close SCRAM" disabled={pull.isPending} />
      </div>
      <fieldset disabled={frozen}>
        <legend>Scope</legend>
        <label className="office-choice">
          <input ref={firstScope} type="radio" name="scram-scope" checked={scope === "organization"} onChange={() => setScope("organization")} /> The whole organization
        </label>
        <label className="office-choice">
          <input type="radio" name="scram-scope" checked={scope === "project"} onChange={() => setScope("project")} /> One project
        </label>
        {scope === "project" && (
          <label className="field">
            <span>Project</span>
            <select value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">{projects.length > 0 ? "Choose a project" : "No projects yet: stop the whole organization"}</option>
              {projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>
      {/* The scope stated before anything fires (OV-12). */}
      <div className="office-scram-scope" role="status">
        {!chosen ? (
          <p>Choose the project to see what this stops.</p>
        ) : waivable ? (
          <>
            <p>
              This stops every running agent in {where} where it stands. {preview.isError ? "How many could not be counted just now." : "Counting what it stops is taking too long."}
            </p>
            <label className="office-choice">
              <input type="checkbox" checked={uncounted} disabled={frozen} onChange={(e) => setUncounted(e.target.checked)} /> Stop without a count
            </label>
          </>
        ) : !p ? (
          <p>Counting what this stops…</p>
        ) : (
          <>
            <p>
              This stops every running agent in {where} where it stands. Counted at {time(p.counted_at)}: {plural(p.running_count, "run", "runs")} running now{" "}
              {p.running_count === 1 ? "stops" : "stop"}, and {plural(p.queued_count, "queued run is", "queued runs are")} held. Their credentials are revoked at once and
              anything they report afterwards is quarantined, never applied.
            </p>
            <p className="small">SCRAM selects again at the moment it fires, so a run that starts before you press Stop is stopped too.</p>
            {p.presenting ? (
              <p className="small">Which runs is not shown while presenting.</p>
            ) : (
              (p.running?.length ?? 0) + (p.queued?.length ?? 0) > 0 && (
                <details>
                  <summary>Which runs</summary>
                  <ul className="small mono">
                    {p.running?.map((id) => (
                      <li key={id}>{id} (running)</li>
                    ))}
                    {p.queued?.map((id) => (
                      <li key={id}>{id} (queued)</li>
                    ))}
                  </ul>
                </details>
              )
            )}
          </>
        )}
      </div>
      <label className="field">
        <span>Why (optional)</span>
        <textarea rows={2} value={reason} disabled={frozen} data-prefilled={reason === "Emergency stop." ? "" : undefined} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="office-choice">
        <input type="checkbox" checked={drill} disabled={frozen} onChange={(e) => setDrill(e.target.checked)} /> This is a drill (everything still stops for real; the time to stop is recorded as a drill)
      </label>
      {pull.error && (
        <p className="error" role="alert">
          {pull.error.message}
        </p>
      )}
      <div className="office-dialog-actions">
        <button type="button" className="btn small danger scram-confirm" disabled={!ready || pull.isPending} onClick={() => pull.mutate()}>
          {pull.isPending ? "Stopping…" : "Stop now"}
        </button>
        <button type="button" className="btn small" disabled={pull.isPending} onClick={dismiss}>
          Cancel
        </button>
      </div>
      {blocker && !pull.isPending && (
        <p className="small office-scram-blocker" role="status">
          {blocker}
        </p>
      )}
    </dialog>
  );
}

/**
 * The SCRAMs in force. One read shared by the shell (banner, rod gauge, locks) and the Plant (rods),
 * so they never disagree. It polls every 2 s while a stop is still landing and every 30 s otherwise;
 * a live `scram` event invalidates it sooner (lib/live.ts).
 */
export function useScrams(presenting = false) {
  const q = useQuery({
    queryKey: ["scrams", presenting],
    queryFn: () => api.scrams(presenting),
    // While a SCRAM is still stopping work, its progress is read every 2 s whatever the stream says: an
    // emergency is not the moment to trust one channel. Otherwise the stream's scram.* and run frames refresh it.
    refetchInterval: (query) => (query.state.data?.scrams.some((s) => !s.stopped) ? 2000 : liveFallback(30_000)),
  });
  // Dev only: the second of the three moments in the 1 s budget (lib/scramTiming.ts).
  useEffect(() => {
    if (q.dataUpdatedAt > 0) markScram("refreshed");
  }, [q.dataUpdatedAt]);
  return q;
}

const SCOPE_GLYPH = <path d="M3 3 L13 13 M13 3 L3 13" />;

/** The scope in words: "organization" or "project <name>". */
export function scopeWords(scram: ScramSummary["scram"], projects: readonly { id: string; name: string }[]): string {
  return scram.scope === "organization" ? "organization" : `project ${projectDisplayName(scram.project_id ?? "unknown", projects as never)}`;
}

/**
 * Every SCRAM in force, as a hazard banner: a diagonal stripe edge, a solid dark body, a shape glyph
 * and words, with the scope named ("SCRAM: organization", "SCRAM: project <name>"). It sits in the
 * shell, so it shows on every screen. A drill is a striped DRILL plate and never the trip palette.
 * It shows the stop as it happens and its recorded latency, and the way back. Presenting, the control
 * plane sends only that each holds and over what scope, and the review and restart are not offered.
 */
export function ScramBanner({ passkeys = browserPasskeys, presenting = false }: { passkeys?: Passkeys; presenting?: boolean }) {
  const q = useScrams(presenting);
  const shown = q.data?.scrams.length ?? 0;
  // Dev only: the third moment, once the banner has been drawn.
  useEffect(() => {
    if (shown === 0) return;
    const id = requestAnimationFrame(() => markScram("visible"));
    return () => cancelAnimationFrame(id);
  }, [shown]);
  if (q.isError) return <p className="office-error" role="alert">Whether a SCRAM is in force could not be loaded.</p>;
  if (!q.data?.scrams.length) return null;
  return (
    <section className="scram-banner" aria-label="SCRAM in force">
      {q.data.scrams.map((s) => (
        <ScramStatus key={s.scram.id} summary={s} passkeys={passkeys} presenting={presenting} />
      ))}
    </section>
  );
}

function ScramStatus({ summary: s, passkeys, presenting }: { summary: ScramSummary; passkeys: Passkeys; presenting: boolean }) {
  const [open, setOpen] = useState(false);
  const projects = useProjects();
  const drill = Boolean(s.scram.drill);
  const scope = s.scram.scope === "organization" ? "the whole organization" : `project ${s.scram.project_id}`;
  const reason = "reason" in s.scram ? s.scram.reason : undefined;
  return (
    <div className="scram-banner-item" data-kind={drill ? "drill" : "trip"} data-scope={s.scram.scope}>
      <div className="scram-banner-head">
        <svg className="scram-banner-glyph" viewBox="0 0 16 16" width="22" height="22" aria-hidden="true" focusable="false">
          {SCOPE_GLYPH}
        </svg>
        {drill && <span className="scram-banner-plate">DRILL</span>}
        <p className="scram-banner-scope">
          {drill ? "SCRAM drill" : "SCRAM"}: {scopeWords(s.scram, projects)}
        </p>
      </div>
      {/* Pulled is not stopped: the stop is claimed only once the control plane records it. */}
      <p>
        <strong>SCRAM {s.scram.id}</strong> {drill ? "(drill) " : ""}pulled on {scope}
        {s.pulled_at ? ` at ${time(s.pulled_at)}` : ""}
        {reason ? `: ${reason}` : ""}
      </p>
      {/* Stop latency, once every run in scope has stopped (OV-12). */}
      <p role="status">
        {s.stopped
          ? `Stopped at ${time(s.stopped.at)}, ${seconds(s.stopped.ms_to_stop)} after the pull: ${plural(s.stopped.runs, "run", "runs")} stopped where ${s.stopped.runs === 1 ? "it" : "they"} stood.`
          : `Stopping ${plural(s.run_count, "run", "runs")}; each stops at its next heartbeat.`}
      </p>
      {presenting ? (
        <p className="muted small">Its reason, the runs it stopped and the way back are not shown while presenting.</p>
      ) : (
        <>
          <button type="button" className="btn small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            Review and restart
          </button>
          {open && <ScramDetailPanel id={s.scram.id} passkeys={passkeys} />}
        </>
      )}
    </div>
  );
}

function ScramDetailPanel({ id, passkeys }: { id: string; passkeys: Passkeys }) {
  const q = useQuery({ queryKey: ["scram", id], queryFn: () => api.scram(id) });
  if (q.isError) return <p className="error" role="alert">This SCRAM could not be loaded.</p>;
  if (!q.data) return <p className="office-note">Loading…</p>;
  return (
    <div className="office-scram-detail" role="region" aria-label="Review and restart" tabIndex={0}>
      <h3>What it stopped</h3>
      {q.data.runs.length === 0 ? (
        <p className="small">No run was running when it was pulled; nothing is quarantined.</p>
      ) : (
        <ul>
          {q.data.runs.map((r) => (
            <RunReview key={r.run_id} scramId={id} run={r} passkeys={passkeys} />
          ))}
        </ul>
      )}
      <Restart detail={q.data} passkeys={passkeys} />
    </div>
  );
}

type StoppedRun = ScramDetail["runs"][number];

function RunReview({ scramId, run: r, passkeys }: { scramId: string; run: StoppedRun; passkeys: Passkeys }) {
  const qc = useQueryClient();
  const [disposition, setDisposition] = useState<"discard" | "retain">("discard");
  const [reason, setReason] = useState("");
  const newest = r.batches.at(-1)?.id ?? 0;
  // The reports a review covers are frozen when the reviewer starts: a report that lands while they
  // write never joins a review they did not see it in.
  const [basis, setBasis] = useState(newest);
  const drafting = reason.trim() !== "" || disposition !== "discard";
  useEffect(() => {
    if (!drafting) setBasis(newest);
  }, [newest, drafting]);
  const moved = newest !== basis;
  const reviewedThrough = Math.max(0, ...r.reviews.map((v) => v.covers_batch ?? 0));
  const needsReview = r.status !== "running" && (r.reviews.length === 0 || reviewedThrough < newest);
  const review = useMutation({
    mutationFn: () => signAdmin("scram.review", { scram_id: scramId, run_id: r.run_id, disposition, reason: noteOr(reason, NOTE_FALLBACK["scram-review"]), ...(basis > 0 ? { covers_batch: basis } : {}) }, passkeys),
    onSuccess: () => {
      setReason("");
      setDisposition("discard");
      void qc.invalidateQueries({ queryKey: ["scram", scramId] });
      void qc.invalidateQueries({ queryKey: ["scrams"] });
    },
  });
  const startOver = () => {
    setReason("");
    setDisposition("discard");
    setBasis(newest);
  };
  const shown = r.batches.filter((b) => b.id <= basis || !drafting);
  const late = r.batches.filter((b) => b.id > basis && drafting);
  return (
    <li className="office-scram-run">
      <p className="small">
        <span className="mono">{r.run_id}</span> ({r.role} on {r.subject} <span className="mono">{r.subject_id}</span>): {r.status === "running" ? "still stopping" : r.status}
        {r.outcome_unknown ? "; its outcome is unknown and must be reconciled before it can restart" : ""}.
        {r.reviews.length > 0 ? ` Reviewed: ${r.reviews.map((v) => `${v.disposition}${v.covers_batch ? ` through report ${v.covers_batch}` : ""}`).join(", ")}.` : ""}
      </p>
      {/* What it reported, output by output with its digest, before any disposition is offered. */}
      {r.batches.length === 0 ? (
        <p className="small">It reported nothing after the SCRAM; nothing is quarantined.</p>
      ) : (
        <ol className="office-scram-batches small" aria-label={`What ${r.run_id} reported`}>
          {shown.map((b) => (
            <Batch key={b.id} batch={b} />
          ))}
        </ol>
      )}
      {needsReview && (
        <fieldset className="office-scram-form" disabled={review.isPending}>
          {moved && (
            <div className="office-scram-new" role="alert">
              <p className="small">
                {plural(late.length, "new report", "new reports")} arrived while you were writing. Your review covers only what you saw, through report {basis}; start over to
                review the new material.
              </p>
              <ol className="office-scram-batches small" aria-label="Reports that arrived while you were writing">
                {late.map((b) => (
                  <Batch key={b.id} batch={b} />
                ))}
              </ol>
              <button type="button" className="btn small" onClick={startOver}>
                Start over with every report
              </button>
            </div>
          )}
          <label className="office-choice">
            <input type="radio" name={`disp-${r.run_id}`} checked={disposition === "discard"} onChange={() => setDisposition("discard")} /> Discard the partial work
          </label>
          <label className="office-choice">
            <input type="radio" name={`disp-${r.run_id}`} checked={disposition === "retain"} onChange={() => setDisposition("retain")} /> Keep it as reference only, never applied
          </label>
          <label className="field">
            <span>What the review found (optional)</span>
            <textarea rows={2} placeholder="Optional" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className="btn small" disabled={moved || review.isPending} onClick={() => review.mutate()}>
            {basis > 0 ? `Sign the review of reports 1 to ${basis}` : "Sign the review"}
          </button>
          {review.error && (
            <p className="error" role="alert">
              {review.error.message}
            </p>
          )}
        </fieldset>
      )}
    </li>
  );
}

function Batch({ batch: b }: { batch: StoppedRun["batches"][number] }) {
  return (
    <li value={b.id}>
      Report {b.id}, {b.reported} at {time(b.recorded_at)}: {b.outputs.length === 0 ? "no outputs" : plural(b.outputs.length, "output", "outputs")}
      {b.outputs.length > 0 && (
        <ul>
          {b.outputs.map((o, i) => (
            <li key={`${o.name}-${i}`}>
              {o.name} <code className="mono">sha256:{o.sha256}</code>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Restart({ detail, passkeys }: { detail: ScramDetail; passkeys: Passkeys }) {
  const qc = useQueryClient();
  const [scope, setScope] = useState<"all" | "package" | "discipline">("package");
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  // Only what this SCRAM still holds can be named; the control plane refuses anything else.
  const held = detail.packages.filter((p) => !p.lifted);
  const disciplines = [...new Set(held.flatMap((p) => (p.discipline ? [p.discipline] : [])))].sort();
  const options = scope === "package" ? held.map((p) => ({ value: p.id, label: `${p.title} (${p.id})` })) : disciplines.map((d) => ({ value: d, label: d }));
  const valid = scope === "all" || options.some((o) => o.value === target);
  // A different scope or target is a different restart: its reason is written afresh.
  const choose = (next: typeof scope) => {
    setScope(next);
    setTarget("");
    setReason("");
  };
  const restart = useMutation({
    mutationFn: () =>
      signAdmin("scram.restart", {
        scram_id: detail.scram.id,
        scope,
        ...(scope === "package" ? { package_id: target } : scope === "discipline" ? { discipline: target } : {}),
        reason: noteOr(reason, NOTE_FALLBACK["scram-restart"]),
      }, passkeys),
    onSuccess: () => {
      setReason("");
      setTarget("");
      void qc.invalidateQueries({ queryKey: ["scram", detail.scram.id] });
      void qc.invalidateQueries({ queryKey: ["scrams"] });
      void qc.invalidateQueries({ queryKey: ["office-figures"] });
    },
  });
  const ready = valid;
  const pkg = held.find((p) => p.id === target);
  const inDiscipline = held.filter((p) => p.discipline === target);
  const stoppedIn = (ids: Set<string>) => detail.runs.filter((r) => r.subject === "package" && ids.has(r.subject_id)).length;
  // The exact scope, stated before signing.
  const exact =
    scope === "all"
      ? `This lifts SCRAM ${detail.scram.id} for everything it holds: ${plural(held.length, "package", "packages")} and any intake work on captures in its scope, and the ${plural(detail.runs.length, "run", "runs")} it stopped.`
      : !valid
        ? null
        : scope === "package"
          ? `This restarts package ${pkg!.title} (${pkg!.id}) only, and the ${plural(stoppedIn(new Set([pkg!.id])), "run", "runs")} the SCRAM stopped on it.`
          : `This restarts the ${target} discipline: ${inDiscipline.map((p) => p.id).join(", ")}, and the ${plural(stoppedIn(new Set(inDiscipline.map((p) => p.id))), "run", "runs")} the SCRAM stopped on them.`;
  // Once a signature is in flight its payload is fixed, so the form that states it is too.
  return (
    <fieldset className="office-scram-form" disabled={restart.isPending}>
      <h3>Staged restart</h3>
      {detail.restarts.length > 0 && (
        <ul className="small">
          {detail.restarts.map((r) => (
            <li key={r.id}>
              Restarted {r.scope === "all" ? "everything" : r.scope === "package" ? `package ${r.package_id}` : `the ${r.discipline} discipline`}: {r.reason}
            </li>
          ))}
        </ul>
      )}
      <fieldset>
        <legend>Restart</legend>
        {(["package", "discipline", "all"] as const).map((s) => (
          <label key={s} className="office-choice">
            <input type="radio" name={`restart-${detail.scram.id}`} checked={scope === s} onChange={() => choose(s)} />{" "}
            {s === "package" ? "One package" : s === "discipline" ? "One discipline" : "Everything it stopped"}
          </label>
        ))}
      </fieldset>
      {scope !== "all" &&
        (options.length === 0 ? (
          <p className="small">{scope === "package" ? "No package in its scope is still held." : "No package it still holds records a discipline."}</p>
        ) : (
          <label className="field">
            <span>{scope === "package" ? "Package" : "Discipline"}</span>
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setReason("");
              }}
            >
              <option value="">{scope === "package" ? "Choose a package it holds" : "Choose a discipline"}</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      {exact && (
        <p className="office-scram-scope" role="status">
          {exact}
        </p>
      )}
      <label className="field">
        <span>Why it is safe to restart (optional)</span>
        <textarea rows={2} placeholder="Optional" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <p className="muted small">The control plane refuses a restart while anything in its scope has an unknown outcome or unreviewed quarantine, and says what.</p>
      <button type="button" className="btn small" disabled={!ready || restart.isPending} onClick={() => restart.mutate()}>
        Sign and restart
      </button>
      {restart.error && (
        <p className="error" role="alert">
          {restart.error.message}
        </p>
      )}
    </fieldset>
  );
}
