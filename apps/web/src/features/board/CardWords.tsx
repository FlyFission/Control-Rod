import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api, explain } from "../../api/client.js";
import type { CaptureView, PackageView } from "../../api/types.js";
import { canStop } from "../../components/RunLog.js";
import { needsIndependentCheck } from "../../lib/board.js";
import { browserPasskeys, decide, type Passkeys } from "../../lib/decide.js";
import { useOfferedActions } from "../../lib/offered.js";
import { useActionLock } from "../../lib/scramLock.js";
import { sessionGeneration } from "../../lib/session.js";
import { type WordsPlan, checkoutOf, composeCaptureText, rerunDirection, splitCaptureText, withWords, wordsPlan } from "./WordsPlan.js";

/** Said when the card moved on while the person was typing. Their words stay in the box. */
export const CONFLICT = "This card changed. Reload and try again.";

/** The label of the control that opens the editor. */
export function editLabel(plan: WordsPlan): string {
  return plan.kind === "rerun" ? "Edit and run again" : "Edit";
}

export function PencilIcon() {
  return (
    <svg className="bd-pencil" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M11.3 1.7a1.6 1.6 0 0 1 2.3 2.3l-8 8L2 13l1-3.6 8.3-7.7z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The control that opens the editor, with the reason beside it when editing is not open. A pencil for
 * a draft, the words "Edit and run again" once an agent has the work. A refused control stays on the
 * page (aria-disabled, still focusable) with the server's reason in words right next to it.
 */
export function EditControl({ plan, onOpen, describedBy }: { plan: WordsPlan; onOpen: () => void; describedBy?: string }) {
  const refused = plan.kind === "refused";
  const label = refused ? "Edit, not available" : editLabel(plan);
  return (
    <button
      type="button"
      className={plan.kind === "rerun" ? "btn ghost small bd-edit-btn" : "bd-edit-btn bd-edit-icon"}
      aria-label={label}
      title={refused ? plan.why : label}
      aria-disabled={refused ? true : undefined}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
      onClick={() => {
        if (!refused) onOpen();
      }}
    >
      <PencilIcon />
      {plan.kind === "rerun" && <span> Edit and run again</span>}
    </button>
  );
}

interface FormProps {
  idBase: string;
  /** The title field; absent for a capture, which has only its words. */
  title?: string;
  onTitle?: (v: string) => void;
  body: string;
  onBody: (v: string) => void;
  bodyLabel: string;
  note?: string;
  saveLabel: string;
  busyLabel: string;
  busy: boolean;
  error: string | null;
  conflict: boolean;
  onReload?: () => void;
  onSave: () => void;
  onCancel: () => void;
  locked: boolean;
  lockWhy?: string | undefined;
  progress?: string | null;
}

/** The editor itself: fields, Save, Cancel. Enter in the title saves, Ctrl or Cmd+Enter anywhere does, Esc cancels. */
function WordsForm(p: FormProps) {
  const first = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, []);
  const noteId = `${p.idBase}-note`;
  const empty = (p.title ?? p.body).trim().length === 0;
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!p.busy) p.onCancel();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      const inTitle = (e.target as HTMLElement).tagName === "INPUT";
      if (inTitle || e.metaKey || e.ctrlKey) {
        e.preventDefault();
        if (!p.busy && !p.locked && !empty) p.onSave();
      }
    }
  }
  return (
    <form
      className="bd-words"
      aria-label="Edit the words"
      onKeyDown={onKey}
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.busy && !p.locked && !empty) p.onSave();
      }}
    >
      {p.title !== undefined && (
        <label className="field bd-words-field">
          <span>Title</span>
          <input ref={first} id={`${p.idBase}-title`} type="text" value={p.title} disabled={p.busy} aria-describedby={p.note ? noteId : undefined} onChange={(e) => p.onTitle?.(e.target.value)} />
        </label>
      )}
      <label className="field bd-words-field">
        <span>{p.bodyLabel}</span>
        <textarea
          ref={p.title === undefined ? first : undefined}
          id={`${p.idBase}-body`}
          rows={4}
          value={p.body}
          disabled={p.busy}
          aria-describedby={p.note ? noteId : undefined}
          onChange={(e) => p.onBody(e.target.value)}
        />
      </label>
      {p.note && (
        <p id={noteId} className="small muted bd-words-note">
          {p.note}
        </p>
      )}
      <div className="bd-words-actions">
        <button type="submit" className="btn primary small" disabled={p.busy || p.locked || empty} title={p.lockWhy}>
          {p.busy ? p.busyLabel : p.saveLabel}
        </button>
        <button type="button" className="btn ghost small" disabled={p.busy} onClick={p.onCancel}>
          Cancel
        </button>
        {p.conflict && p.onReload && (
          <button type="button" className="btn small" disabled={p.busy} onClick={p.onReload}>
            Reload
          </button>
        )}
      </div>
      {p.locked && p.lockWhy && <p className="small muted">{p.lockWhy}</p>}
      {p.progress && (
        <p role="status" className="small muted">
          {p.progress}
        </p>
      )}
      {p.error && (
        <p role="alert" className="error small">
          {p.error}
        </p>
      )}
    </form>
  );
}

const isStale = (e: unknown) => e instanceof ApiError && e.status === 409 && e.code === "stale";

/**
 * The title and request of a card, edited in place. A draft saves through the draft edit with the
 * ETag the person loaded (a conflict keeps what they typed). Once an agent has been given the words
 * they are never changed under it: Save then sends the card back with the corrected words as the
 * recorded direction, saves them on the new version, and releases it again.
 */
export function CardWordsEditor({ view, plan, onClose, passkeys = browserPasskeys }: { view: PackageView; plan: WordsPlan; onClose: () => void; passkeys?: Passkeys }) {
  const qc = useQueryClient();
  const pkg = view.package;
  const lock = useActionLock(pkg.project);
  const id = useId();
  const [title, setTitle] = useState(pkg.title);
  const [body, setBody] = useState(pkg.objective);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const inFlight = useRef(false);
  // The version the person opened and typed against. A draft is saved against exactly this ETag, so a
  // change made meanwhile is a conflict, never a silent overwrite. Reload moves it to the latest.
  const [loaded, setLoaded] = useState({ pkg: view.package, etag: view.draft_etag });
  const [doneNote, setDoneNote] = useState<string | null>(null);
  // Whether this save also starts the card again, fixed when the editor opened: after the card has
  // been sent back, a retry finds a draft but still means "run again".
  const [again] = useState(plan.kind === "rerun");

  function refresh() {
    for (const key of ["packages", "office", "inbox", "active-runs"]) void qc.invalidateQueries({ queryKey: [key] });
    void qc.invalidateQueries({ queryKey: ["package", pkg.id] });
    void qc.invalidateQueries({ queryKey: ["actions", pkg.id] });
  }

  async function reload() {
    setError(null);
    setConflict(false);
    try {
      const fresh = await api.packageView(pkg.id);
      setLoaded({ pkg: fresh.package, etag: fresh.draft_etag });
      qc.setQueryData(["package", pkg.id], fresh);
      setProgress("Reloaded. Your words are kept. Press Save to apply them to the latest version.");
    } catch (e) {
      setError(explain(e, "Could not reload this card."));
    }
  }

  async function save() {
    if (inFlight.current || lock.locked) return;
    const t = title.trim();
    const b = body.trim();
    if (!t) return;
    inFlight.current = true;
    const started = sessionGeneration();
    setBusy(true);
    setError(null);
    setConflict(false);
    setProgress(null);
    try {
      let base = loaded.pkg;
      let etag = loaded.etag;
      if (again) {
        let now = await api.packageView(pkg.id);
        if (now.package.status !== "draft") {
          // Sending it back is a recorded decision. Stop any run first so the old words stop being worked on.
          setProgress("Stopping the current run");
          for (const r of (now.runs ?? []).filter(canStop)) await api.stopRun(pkg.id, r.id);
          setProgress("Sending the card back with your corrected words");
          const acts = await api.packageActions(pkg.id);
          const back = acts.find((a) => a.command === "return");
          if (!back?.allowed) throw new Error(back?.reason ?? "You cannot send this card back right now.");
          await decide(
            { packageId: pkg.id, revision: now.package.revision, kind: "return", reason: rerunDirection(t, b), shownDigest: now.subject_digest, independentCheck: needsIndependentCheck(now.package), noPasskey: back.signature === "none" },
            passkeys,
          );
          now = await api.packageView(pkg.id);
        }
        base = now.package;
        etag = now.draft_etag;
      } else if (base.title === t && base.objective === b) {
        onClose();
        return;
      }
      if (etag === undefined) throw new Error("The card is not a draft yet. Reload and try again.");
      setProgress("Saving your words");
      const saved = await api.updatePackage(withWords(base, t, b), etag);
      if (started !== sessionGeneration()) return;
      setLoaded({ pkg: saved.data, etag: saved.etag ?? undefined });
      qc.setQueryData<PackageView>(["package", pkg.id], (old) => (old ? { ...old, package: saved.data, ...(saved.etag ? { draft_etag: saved.etag } : {}) } : old));
      if (again) {
        setProgress("Starting it again");
        const fresh = await api.packageView(pkg.id);
        const acts = await api.packageActions(pkg.id);
        const rel = acts.find((a) => a.command === "release");
        if (rel?.allowed) {
          await decide({ packageId: pkg.id, revision: fresh.package.revision, kind: "release", shownDigest: fresh.subject_digest, independentCheck: false, noPasskey: rel.signature === "none" }, passkeys);
        } else {
          refresh();
          setProgress(null);
          setDoneNote(`Saved as version ${fresh.package.revision + 1}. It is not started yet.${rel?.reason ? ` ${/[.!?]$/.test(rel.reason) ? rel.reason : `${rel.reason}.`}` : " Press Release to start it."}`);
          return;
        }
      }
      refresh();
      setProgress(null);
      onClose();
    } catch (e) {
      refresh();
      setProgress(null);
      if (isStale(e)) {
        setConflict(true);
        setError(CONFLICT);
      } else {
        setError(explain(e, "Could not save your words. They are kept here."));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (doneNote) {
    return (
      <div className="bd-words">
        <p role="status" className="small">
          {doneNote}
        </p>
        <button type="button" className="btn small" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  const rerunNote =
    "An agent has already been given these words, so they are kept as recorded. Saving sends the card back with your corrected words, makes a new version and starts it again.";
  return (
    <WordsForm
      idBase={`bd-words-${id}`}
      title={title}
      onTitle={setTitle}
      body={body}
      onBody={setBody}
      bodyLabel="Request"
      {...(again ? { note: rerunNote } : {})}
      saveLabel={again ? "Save and run again" : "Save"}
      busyLabel={again ? "Sending it back" : "Saving"}
      busy={busy}
      error={error}
      conflict={conflict}
      onReload={() => void reload()}
      onSave={() => void save()}
      onCancel={onClose}
      locked={lock.locked}
      lockWhy={lock.why}
      progress={progress}
    />
  );
}

/**
 * The drawer's title: the words, a way to change them, and the reason right beside it when changing
 * them is not open. Double-click the title to edit. Used by the review drawer's head.
 */
export function EditableTitle({ view, editing, setEditing, passkeys }: { view: PackageView; editing: boolean; setEditing: (v: boolean) => void; passkeys?: Passkeys }) {
  const pkg = view.package;
  const offered = useOfferedActions(pkg);
  const plan = wordsPlan(view, offered.data);
  const whyId = useId();
  if (editing && plan.kind !== "refused") {
    return <CardWordsEditor key={`${pkg.id}:${pkg.revision}`} view={view} plan={plan} onClose={() => setEditing(false)} {...(passkeys ? { passkeys } : {})} />;
  }
  return (
    <>
      <div className="bd-title-row">
        <h2
          className="bd-calm-title"
          {...(plan.kind !== "refused" ? { onDoubleClick: () => setEditing(true), title: `${editLabel(plan)} (double-click)` } : {})}
        >
          {pkg.title}
        </h2>
        <EditControl plan={plan} onOpen={() => setEditing(true)} {...(plan.kind === "refused" ? { describedBy: whyId } : {})} />
      </div>
      {plan.kind === "refused" && (
        <p id={whyId} className="small muted bd-edit-why">
          {plan.why}
        </p>
      )}
    </>
  );
}

/* ---------- a capture that has not been taken in yet ---------- */

/**
 * The words of a capture intake has not taken in. The server keeps a capture as typed, so the fix
 * is a corrected copy in the same worktree and lane, and the first one dismissed: the record shows
 * both, nothing is changed under the agent. A failed second step says so and keeps the words.
 */
export function CaptureWordsEditor({ capture, onClose, onReplaced }: { capture: CaptureView; onClose: () => void; onReplaced: (id: string | undefined) => void }) {
  const qc = useQueryClient();
  const lock = useActionLock();
  const id = useId();
  const { header, typed } = splitCaptureText(capture.text);
  const [body, setBody] = useState(typed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const added = useRef<string | undefined>(undefined);

  async function save() {
    if (inFlight.current || lock.locked) return;
    const text = body.trim();
    if (!text) return;
    if (text === typed.trim()) {
      onClose();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (added.current === undefined) {
        const lane = capture.effective_lane ?? capture.lane;
        const checkout = checkoutOf(capture);
        const made = await api.capture({ text: composeCaptureText(header, text), source: "web", ...(lane ? { lane } : {}), ...(checkout ? { checkout } : {}) });
        added.current = made?.id ?? "";
      }
      try {
        await api.dismissCapture(capture.id);
      } catch (e) {
        void qc.invalidateQueries({ queryKey: ["captures"] });
        setError(`The corrected card was added, but the first one is still there: ${explain(e, "it was not dismissed")}. Press Save to try dismissing it again.`);
        return;
      }
      void qc.invalidateQueries({ queryKey: ["captures"] });
      onReplaced(added.current || undefined);
    } catch (e) {
      setError(explain(e, "Could not add the corrected card. Your words are kept here."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <WordsForm
      idBase={`bd-cap-words-${id}`}
      body={body}
      onBody={setBody}
      bodyLabel="What should it do?"
      note="Intake has not started on this yet. Saving adds a corrected card in the same folder and dismisses this one."
      saveLabel="Save"
      busyLabel="Saving"
      busy={busy}
      error={error}
      conflict={false}
      onSave={() => void save()}
      onCancel={onClose}
      locked={lock.locked}
      lockWhy={lock.why}
    />
  );
}

