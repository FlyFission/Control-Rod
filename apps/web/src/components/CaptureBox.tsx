import { useRef, useState, type DragEvent } from "react";
import { useActionLock } from "../lib/scramLock.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { DataLane, WorkspaceProject } from "../api/types.js";
import { useActiveProject } from "../lib/projects.js";
import { LanePicker, defaultLaneFor } from "./LanePicker.js";
import { CAPTURE_LIMITS, FILE_LIMIT, composeCapture, readBytes, toBase64, type Attached } from "../lib/attachments.js";

/** The capture contract caps what a person types (20,000 characters). Files ride as attachments. */
export const CAPTURE_LIMIT = CAPTURE_LIMITS.visibleText;

/**
 * The header a capture from this box carries: the sidebar's project, when one is open, so the card
 * shows on that project's Board (captureMatchesScope). With no project open it carries none and shows
 * on every Board view of All projects.
 */
export function captureBoxHeader(project: WorkspaceProject | null): string {
  return project ? `[mode:${project.mode}] [project-id:${project.id}]\n\n` : "";
}

export function CaptureBox() {
  const activeProject = useActiveProject();
  // The capture goes to the sidebar's project when one is open, so that project's SCRAM locks it too.
  const scramLock = useActionLock(activeProject?.id ?? null);
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attached[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [lane, setLane] = useState<DataLane>(defaultLaneFor(activeProject));
  const input = useRef<HTMLInputElement>(null);

  const send = useMutation({
    mutationFn: (body: string) => api.capture({ text: body, source: "web", lane }),
    onSuccess: () => {
      setText("");
      setFiles([]);
      void qc.invalidateQueries({ queryKey: ["captures"] });
    },
    onError: (e) => setError(explain(e, "Could not send.")),
  });

  async function attach(list: FileList | null | undefined) {
    setError(null);
    if (list === null || list === undefined) return;
    const added: Attached[] = [];
    const kept = files.filter((c) => !Array.from(list).some((f) => f.name === c.name)).length;
    for (const f of Array.from(list)) {
      if (f.size > FILE_LIMIT) {
        setError(`${f.name} is over ${Math.round(FILE_LIMIT / (1024 * 1024))} MB.`);
        continue;
      }
      if (kept + added.length >= CAPTURE_LIMITS.attachments) {
        setError(`One capture can carry up to ${CAPTURE_LIMITS.attachments} files. ${f.name} was not added.`);
        continue;
      }
      try {
        added.push({ name: f.name, base64: toBase64(await readBytes(f)) });
      } catch {
        setError(`Could not read ${f.name}.`);
      }
    }
    setFiles((cur) => [...cur.filter((c) => !added.some((a) => a.name === c.name)), ...added]);
  }

  const typed = text.trim();
  const tooLong = typed.length > CAPTURE_LIMIT;
  const empty = typed.length === 0 && files.length === 0;

  function submit() {
    setError(null);
    if (empty || scramLock.locked) return;
    if (tooLong) {
      setError(`Too long for one capture (${typed.length.toLocaleString()} of ${CAPTURE_LIMIT.toLocaleString()} characters).`);
      return;
    }
    send.mutate(captureBoxHeader(activeProject) + composeCapture(text, files));
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setOver(false);
    void attach(e.dataTransfer.files);
  }

  return (
    <section className="panel capture" aria-labelledby="capture-title">
      <h2 id="capture-title">What needs doing?</h2>
      <div
        className={over ? "dropzone over" : "dropzone"}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <label className="sr-only" htmlFor="capture-text">
          What needs doing?
        </label>
        <textarea
          id="capture-text"
          rows={4}
          value={text}
          placeholder="Draft a scope of work for the pump replacement. Or ask a quick question."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          }}
        />
      </div>
      <div className="capture-actions">
        <input
          ref={input}
          type="file"
          multiple
          className="sr-only"
          id="capture-file"
          // The visible button opens it; it is labelled for assistive technology and not a second tab stop.
          aria-label="Attach a file"
          tabIndex={-1}
          accept=".geojson,.json,.pdf,.png,.jpg,.jpeg,.txt,.csv,.zip"
          onChange={(e) => {
            void attach(e.target.files);
            e.target.value = "";
          }}
        />
        <button type="button" className="btn ghost" onClick={() => input.current?.click()}>
          Attach a file
        </button>
        {files.map((f) => (
          <span key={f.name} className="chip">
            {f.name}
            <button
              type="button"
              className="chip-x"
              aria-label={`Remove ${f.name}`}
              onClick={() => setFiles((cur) => cur.filter((c) => c.name !== f.name))}
            >
              x
            </button>
          </span>
        ))}
        <LanePicker id="capture-lane" value={lane} onChange={setLane} />
        <span className={tooLong ? "count error" : "count muted"} aria-live="polite">
          {typed.length.toLocaleString()} / {CAPTURE_LIMIT.toLocaleString()}
        </span>
        <button type="button" className="btn primary" onClick={submit} disabled={send.isPending || empty || scramLock.locked} title={scramLock.why}>
          {send.isPending ? "Sending" : "Send"}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
