import { useEffect, useMemo, useRef } from "react";
import { type Shift, readings } from "./shift.js";

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The shift as two lines, running and waiting. Dragging it, or its arrow keys, shows the pool at that moment. */
export function Trace({ shift, now, at, onSeek, disabled }: { disabled: boolean; shift: Shift; now: number; at: number | undefined; onSeek: (at: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rows = useMemo(() => readings(shift, now), [shift, now]);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const draw = () => {
      const w = c.clientWidth;
      const h = c.clientHeight;
      const d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || now <= shift.from) return;
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
      g.setTransform(d, 0, 0, d, 0, 0);
      g.clearRect(0, 0, w, h);
      const bottom = h - 20;
      const span = now - shift.from;
      const x = (t: number) => ((t - shift.from) / span) * (w - 2);
      const max = Math.max(4, ...rows.map((r) => Math.max(r.running, r.waiting)));
      const y = (v: number) => bottom - (v / max) * (bottom - 22);
      const fill = g.createLinearGradient(0, 14, 0, bottom);
      fill.addColorStop(0, "rgba(70,175,255,.95)");
      fill.addColorStop(1, "rgba(30,110,200,.18)");
      // Leave gaps wherever there is no evidence. Never join a line across a gap.
      for (const [i, row] of rows.entries()) {
        const previous = rows[i - 1];
        if (!previous?.known || !row.known || shift.first === undefined) continue;
        g.beginPath();
        g.moveTo(x(previous.at), bottom);
        g.lineTo(x(previous.at), y(previous.running));
        g.lineTo(x(row.at), y(row.running));
        g.lineTo(x(row.at), bottom);
        g.fillStyle = fill;
        g.fill();
        g.beginPath();
        g.moveTo(x(previous.at), y(previous.waiting));
        g.lineTo(x(row.at), y(row.waiting));
        g.strokeStyle = "#ffb020";
        g.lineWidth = 2;
        g.stroke();
      }
      g.fillStyle = "rgba(190,220,226,.25)";
      g.fillRect(0, bottom, w, 1);
      g.font = "500 12px Inter, system-ui, sans-serif";
      g.fillStyle = "#c8d6e5";
      const marks = w < 200 ? 1 : w < 420 ? 2 : 4;
      for (let n = 0; n < marks; n++) {
        const t = shift.from + (span * n) / marks;
        g.textAlign = n ? "center" : "left";
        g.fillText(clock(t), x(t), h - 4);
      }
      g.textAlign = "right";
      g.fillText("Now", w - 1, h - 4);
      g.textAlign = "left";
      g.fillStyle = "#7cc8ff";
      g.fillText("Running", 0, 11);
      g.fillStyle = "#ffb020";
      g.fillText("Waiting", 60, 11);
      const px = Math.max(1, Math.min(w - 5, x(at ?? now)));
      g.fillStyle = "#fff";
      g.fillRect(px - 1, 16, 2, bottom - 16);
      g.beginPath();
      g.arc(px, 18, 4.5, 0, 7);
      g.fill();
    };
    draw();
    const o = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(draw);
    o?.observe(c);
    return () => o?.disconnect();
  }, [rows, shift, now, at]);
  if (now <= shift.from) return null;
  return (
    <div className="core-trace">
      <canvas ref={canvas} aria-hidden="true" />
      <input
        disabled={disabled}
        type="range"
        aria-label="Shift so far, from the record"
        aria-describedby="shift-note"
        min={shift.from}
        max={now}
        step={1}
        onKeyDown={(event) => {
          if (disabled) return;
          const current = at ?? now;
          const targets: Record<string, number> = {
            ArrowLeft: current - 60_000, ArrowDown: current - 60_000,
            ArrowRight: current + 60_000, ArrowUp: current + 60_000,
            Home: shift.from, End: now,
          };
          const target = targets[event.key];
          if (target === undefined) return;
          event.preventDefault();
          onSeek(Math.max(shift.from, Math.min(now, target)));
        }}
        value={at ?? now}
        aria-valuetext={at === undefined ? "Now" : clock(at)}
        onChange={(e) => onSeek(Number(e.target.value))}
      />
    </div>
  );
}
