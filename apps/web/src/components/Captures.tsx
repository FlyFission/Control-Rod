import { useEffect, useMemo, useRef, useState } from "react";
import { captureSummaryText } from "../features/board/CaptureCard.js";
import { CardLink } from "./CardPanel.js";
import { Link, useRouterState } from "@tanstack/react-router";
import { useIsFetching, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { api } from "../api/client.js";
import type { CaptureView, DataLane } from "../api/types.js";
import { splitAttachments } from "../lib/attachments.js";
import { time } from "../lib/format.js";
import { LanePicker, useCaptureDefaultLane } from "./LanePicker.js";

/** True when a request waits on the person: a data lane to pick, or an intake to retry. */
export function captureNeedsYou(c: CaptureView): boolean {
  if (!c.lane) return true;
  return (c.disposition ?? "pending") === "pending" && c.intake !== undefined && RETRYABLE.has(c.intake.status);
}

/**
 * The newest requests, with their intake state and what each became. Closed unless one waits on
 * the person, so the list of cards stays the first thing on the page.
 */
export function RecentCaptures() {
  const q = useQuery({ queryKey: ["captures"], queryFn: api.captures });
  const items = useMemo(
    () => [...(q.data ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 12),
    [q.data],
  );
  const waiting = items.filter(captureNeedsYou).length;
  // Opens itself once when a request waits on the person; after that the person's toggle owns it, so
  // it never collapses under them when the count drops, nor pops open on a later load.
  const needsYou = waiting > 0;
  const linked = useRouterState({ select: (s) => s.location.hash === "captures-title" });
  const loadingCards = useIsFetching({ queryKey: ["packages"], exact: true }) > 0;
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(needsYou || linked);
  const openedForYou = useRef(needsYou || linked);
  const followed = useRef(false);
  useEffect(() => {
    followed.current = false;
    if (linked) {
      openedForYou.current = true;
      setOpen(true);
    }
  }, [linked]);
  // The cards above this section can still be loading when the router
  // follows the fragment. Position once, after both lists settle.
  useEffect(() => {
    if (!linked || followed.current || loadingCards || q.isLoading) return;
    const frame = requestAnimationFrame(() => {
      followed.current = true;
      const target = summary.current;
      if (!target?.closest("details")?.open) return;
      const active = document.activeElement;
      if (active && active !== document.body && active.id !== "main" && active !== target) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [linked, loadingCards, q.isLoading]);
  useEffect(() => {
    if (!needsYou || openedForYou.current) return;
    openedForYou.current = true;
    setOpen(true);
  }, [needsYou]);
  return (
    <details className="panel captures-panel" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary ref={summary}>
        <h2 id="captures-title">Recent requests</h2>
        <span className="muted small">{waiting > 0 ? `${waiting} ${waiting === 1 ? "needs" : "need"} you` : items.length}</span>
      </summary>
      {q.isLoading && <p className="muted">Loading</p>}
      {items.length === 0 && !q.isLoading && <p className="muted">Nothing asked yet.</p>}
      <ul className="captures">
        {items.map((c) => (
          <CaptureRow key={c.id} c={c} />
        ))}
      </ul>
    </details>
  );
}

/** An unclassified capture: no AI runtime sees it until a person with lane authority picks its lane. */
function Classify({ id, text }: { id: string; text: string | undefined }) {
  const qc = useQueryClient();
  const [lane, setLane] = useState<DataLane>(useCaptureDefaultLane(text));
  const save = useMutation({
    mutationFn: () => api.classifyCapture(id, lane),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["captures"] }),
  });
  return (
    <div className="capture-intake" role="status">
      <span>Needs a data lane before any AI sees it.</span>{" "}
      <LanePicker id={`lane-${id}`} value={lane} onChange={setLane} />{" "}
      <button type="button" className="btn small" onClick={() => save.mutate()} disabled={save.isPending}>Classify</button>
      {save.isError && <span className="error small"> {save.error instanceof Error ? save.error.message : "Could not classify."}</span>}
    </div>
  );
}

/** Intake states the owner can recover from with a retry. */
const RETRYABLE = new Set(["failed", "lost", "stopped"]);

function CaptureRow({ c }: { c: CaptureView }) {
  const disposition = c.disposition ?? "pending";
  const shown = splitAttachments(c.text);
  const qc = useQueryClient();
  const [retry, setRetry] = useState<"idle" | "busy" | "error">("idle");
  const intake = c.intake;
  async function requeue() {
    if (!intake) return;
    setRetry("busy");
    try {
      await api.requeueRun(c.id, intake.run_id);
      setRetry("idle");
      void qc.invalidateQueries({ queryKey: ["captures"] });
    } catch {
      setRetry("error");
    }
  }
  return (
    <li className="capture-row">
      <div className="capture-head">
        <span className={`tag ${disposition}`}>{disposition === "package" ? "Card" : disposition === "answered" ? "Answered" : "Being read"}</span>
        <span className="muted small">{time(c.created_at)}</span>
      </div>
      {shown.text.length > 0 && <p className="capture-text">{captureSummaryText(shown.text)}</p>}
      {!c.lane && <Classify id={c.id} text={c.text} />}
      {disposition === "pending" && intake !== undefined && RETRYABLE.has(intake.status) && (
        <div className="capture-intake" role="alert">
          <span>
            Intake {intake.status}
            {intake.error ? `: ${intake.error}` : ""}
          </span>{" "}
          <button type="button" className="btn small" onClick={() => void requeue()} disabled={retry === "busy"}>
            Retry intake
          </button>
          {retry === "error" && <span className="error small"> Could not retry.</span>}
        </div>
      )}
      {shown.files.length > 0 && (
        <p className="capture-files">
          {shown.files.map((f) => (
            <span key={f} className="chip">
              {f}
            </span>
          ))}
        </p>
      )}
      {disposition === "answered" && c.answer !== undefined && (
        <div className="answer markdown">
          <Markdown>{c.answer}</Markdown>
        </div>
      )}
      {disposition === "package" && (c.package_ids ?? (c.package_id ? [c.package_id] : [])).map(id => (
        <p key={id}><CardLink id={id} className="link">Open the card {id}</CardLink></p>
      ))}
    </li>
  );
}

