import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { liveFallback, usageInterval } from "../lib/live.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { HoldQueueModule } from "../components/control-room/HoldQueueModule.js";
import { LiveRunsModule } from "../components/control-room/LiveRunsModule.js";
import { LocalInferenceModule } from "../components/control-room/LocalInferenceModule.js";
import { RefuelTimeline } from "../components/control-room/RefuelTimeline.js";
import { jumpToSeat, SeatStrip } from "../components/control-room/SeatStrip.js";
import { ShiftAnnunciator } from "../components/control-room/ShiftAnnunciator.js";
import { TelemetryBackdrop } from "../components/control-room/TelemetryBackdrop.js";
import { TelemetryTape } from "../components/control-room/TelemetryTape.js";
import { UsageLimits } from "../components/UsageLimits.js";
import { useScrams } from "../features/office/Scram.js";
import { countSeats, deriveSeats } from "../lib/seats.js";
import { lowestReserve } from "../lib/usage-limits.js";
import {
  applyPreset,
  loadLayout,
  moveTo,
  saveLayout,
  SHIFT_PRESETS,
  type Layout,
  type ModuleWidth,
} from "../lib/control-room-layout.js";
import { usePresenting } from "../lib/presenting.js";
import { OPEN_MODAL, useSingleKeysOn } from "../lib/singleKeys.js";
import { MetricsPanel } from "./Usage.js";
import "./control-room.css";

interface ModuleContext {
  now: number;
  summary: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.controlRoomSummary>>>>;
  limits: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.usageLimits>>>>;
  activeRuns: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.activeRuns>>>>;
  scrams: ReturnType<typeof useScrams>;
}

/** One entry per module. Adding a module is adding an entry here. */
interface ModuleDef {
  id: string;
  title: string;
  /** Nameplate text on the instrument frame. */
  caption: string;
  /** Columns of 12 on a wide screen; a phone always shows one column. */
  width: ModuleWidth;
  render: (ctx: ModuleContext) => ReactNode;
}

export const MODULES: ModuleDef[] = [
  {
    id: "annunciator",
    title: "Right now",
    caption: "Status & agents ready",
    width: 12,
    render: ({ now, summary, limits, scrams }) => (
      <ShiftAnnunciator
        summary={summary.data}
        summaryError={summary.isError}
        limits={limits.data}
        scrams={scrams.data}
        scramsError={scrams.isError}
        now={now}
      />
    ),
  },
  {
    id: "usage-limits",
    title: "Usage limits",
    caption: "What is left & how fast it goes",
    width: 12,
    render: () => <UsageLimits />,
  },
  {
    id: "refuel-timeline",
    title: "Limit resets",
    caption: "When usage comes back",
    width: 12,
    render: ({ now, limits, summary, activeRuns }) => (
      <RefuelTimeline
        providers={limits.data?.providers ?? summary.data?.providers ?? []}
        activeRuns={activeRuns.data}
        now={now}
        readAt={limits.data?.read_at ?? summary.data?.read_at ?? null}
      />
    ),
  },
  {
    id: "local-inference",
    title: "Local models",
    caption: "Local oMLX",
    width: 6,
    render: ({ now, limits, summary }) => (
      <LocalInferenceModule report={limits.data?.local_inference ?? summary.data?.local_inference} now={now} />
    ),
  },
  {
    id: "hold-queue",
    title: "Waiting cards",
    caption: "Paused on limits",
    width: 6,
    render: ({ now, activeRuns, limits, summary }) => (
      <HoldQueueModule
        activeRuns={activeRuns.data}
        isError={activeRuns.isError}
        providers={limits.data?.providers ?? summary.data?.providers ?? []}
        now={now}
        readAt={limits.data?.read_at ?? summary.data?.read_at ?? null}
      />
    ),
  },
  {
    id: "live-runs",
    title: "Live runs",
    caption: "Active author & checker",
    width: 6,
    render: ({ activeRuns }) => <LiveRunsModule activeRuns={activeRuns.data} isError={activeRuns.isError} />,
  },
  {
    id: "earning-its-place",
    title: "Is it earning its place?",
    caption: "Work metrics",
    width: 6,
    render: () => <MetricsPanel bare />,
  },
];

const IDS = MODULES.map((m) => m.id);

function useClock(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const id = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms]);
  return now;
}

function Grip(props: {
  title: string;
  onKey: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  gripRef: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      type="button"
      className="cr-grip"
      ref={props.gripRef}
      aria-label={`Move ${props.title}. Drag, or press the up and down arrow keys.`}
      onKeyDown={props.onKey}
      onPointerDown={props.onDown}
    >
      <svg viewBox="0 0 12 16" width="12" height="16" aria-hidden="true" focusable="false">
        {[3, 9].flatMap((x) => [3, 8, 13].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="currentColor" />))}
      </svg>
    </button>
  );
}

export function ControlRoom() {
  const qc = useQueryClient();
  const [layout, setLayout] = useState<Layout>(() => loadLayout(IDS));
  const [announce, setAnnounce] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [modulesOpen, setModulesOpen] = useState(false);
  const [arrangeMode, setArrangeMode] = useState(false);

  const grid = useRef<HTMLDivElement>(null);
  const popoverWrap = useRef<HTMLDivElement>(null);
  const modulesBtn = useRef<HTMLButtonElement>(null);
  /** The pointer that owns the current drag; every other pointer is ignored. */
  const dragPointer = useRef<number | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const nudges = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<{ id: string; target: "grip" | "earlier" | "later" } | null>(null);

  const now = useClock(30_000);
  const presenting = usePresenting();
  const singleKeys = useSingleKeysOn();

  const summary = useQuery({
    queryKey: ["control-room-summary"],
    queryFn: api.controlRoomSummary,
    refetchInterval: usageInterval(30_000),
    refetchIntervalInBackground: false,
  });
  const limits = useQuery({
    queryKey: ["usage-limits"],
    queryFn: api.usageLimits,
    refetchInterval: usageInterval(60_000),
    refetchIntervalInBackground: false,
  });
  const activeRuns = useQuery({
    queryKey: ["active-runs"],
    queryFn: api.activeRuns,
    refetchInterval: () => liveFallback(15_000),
    refetchIntervalInBackground: false,
  });
  const scrams = useScrams(presenting);

  useEffect(() => saveLayout(layout), [layout]);

  // Moving a node in the DOM can drop focus in some browsers; put it back on the control that moved it.
  useLayoutEffect(() => {
    if (refocus.current) {
      const { id, target } = refocus.current;
      const btn = target === "grip" ? grips.current.get(id) : nudges.current.get(`${id}:${target}`);
      // A button that is now disabled (moved to an end) cannot hold focus; fall back to the grip.
      (btn && !btn.disabled ? btn : grips.current.get(id))?.focus();
      refocus.current = null;
    }
  }, [layout.order]);

  // Close the Modules popover on Escape or outside click.
  useEffect(() => {
    if (!modulesOpen) return;
    const onDocDown = (e: globalThis.MouseEvent) => {
      if (popoverWrap.current && !popoverWrap.current.contains(e.target as Node)) {
        setModulesOpen(false);
      }
    };
    const onDocKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setModulesOpen(false);
        modulesBtn.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onDocKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onDocKey);
    };
  }, [modulesOpen]);

  const byId = useMemo(() => new Map(MODULES.map((m) => [m.id, m])), []);
  const visibleOrder = useMemo(
    () => layout.order.filter((id) => !layout.hidden.includes(id) && byId.has(id)),
    [layout.order, layout.hidden, byId],
  );

  const selectPreset = (presetId: (typeof SHIFT_PRESETS)[number]["id"]) => {
    setLayout((cur) => applyPreset(IDS, presetId, cur.highContrast));
    const label = SHIFT_PRESETS.find((p) => p.id === presetId)?.label ?? presetId;
    setAnnounce(`Applied ${label} preset`);
  };

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ["control-room-summary"] });
    void qc.invalidateQueries({ queryKey: ["usage-limits"] });
    void qc.invalidateQueries({ queryKey: ["usage-limits-history"] });
    void qc.invalidateQueries({ queryKey: ["active-runs"] });
    void qc.invalidateQueries({ queryKey: ["metrics"] });
    setAnnounce("Refreshing the control room");
  };

  // Single-key shortcuts: r refresh, 1-4 presets (respecting user preference & open modals/inputs).
  useEffect(() => {
    if (!singleKeys) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (document.querySelector(OPEN_MODAL)) return;
      if (e.key === "r") {
        e.preventDefault();
        refreshAll();
        return;
      }
      const idx = ["1", "2", "3", "4"].indexOf(e.key);
      if (idx >= 0) {
        const preset = SHIFT_PRESETS[idx];
        if (preset) {
          e.preventDefault();
          selectPreset(preset.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const move = (id: string, index: number) => {
    const order = moveTo(layout.order, id, index);
    if (order === layout.order) return;
    setLayout({ ...layout, order, preset: "custom" });
    setAnnounce(`${byId.get(id)?.title} moved to position ${order.indexOf(id) + 1} of ${order.length}`);
  };

  const onKey = (id: string) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    const at = visibleOrder.indexOf(id);
    const to = at + dir;
    if (to < 0 || to >= visibleOrder.length) {
      setAnnounce(`${byId.get(id)?.title} is already ${dir < 0 ? "first" : "last"}`);
      return;
    }
    const targetId = visibleOrder[to]!;
    const rawTo = layout.order.indexOf(targetId);
    refocus.current = { id, target: "grip" };
    move(id, rawTo);
  };

  const nudge = (id: string, dir: -1 | 1) => () => {
    const at = visibleOrder.indexOf(id);
    const to = at + dir;
    if (to < 0 || to >= visibleOrder.length) return;
    const targetId = visibleOrder[to]!;
    const rawTo = layout.order.indexOf(targetId);
    refocus.current = { id, target: dir < 0 ? "earlier" : "later" };
    move(id, rawTo);
  };

  // The grip moves in the DOM when the order changes, which can drop its pointer capture. So the
  // stable grid container holds the capture and receives the moves; the drag ends when the
  // pointer is released, cancelled, or the capture is lost.
  const onDown = (id: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || dragPointer.current !== null) return;
    dragPointer.current = e.pointerId;
    // Capture is belt and braces: the grid still receives the moves by bubbling. A test
    // environment that never tracked the pointer (jsdom 31.3 and up) refuses the capture
    // instead of ignoring it, so ask for it without letting a refusal stop the drag.
    try {
      grid.current?.setPointerCapture?.(e.pointerId);
    } catch {
      // drag without capture
    }
    setDragging(id);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging === null || e.pointerId !== dragPointer.current) return;
    for (const [other, el] of els.current) {
      if (other === dragging) continue;
      const r = el.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        const to = layout.order.indexOf(other);
        if (to !== layout.order.indexOf(dragging)) move(dragging, to);
        break;
      }
    }
  };
  const onEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== dragPointer.current) return;
    dragPointer.current = null;
    setDragging(null);
  };

  const toggleCollapse = (id: string) =>
    setLayout((cur) => ({
      ...cur,
      collapsed: cur.collapsed.includes(id) ? cur.collapsed.filter((c) => c !== id) : [...cur.collapsed, id],
    }));

  const toggleHidden = (id: string) =>
    setLayout((cur) => {
      const hidden = cur.hidden.includes(id) ? cur.hidden.filter((h) => h !== id) : [...cur.hidden, id];
      return { ...cur, hidden, preset: "custom" };
    });

  const toggleWidth = (id: string, currentWidth: ModuleWidth) => {
    const nextWidth: ModuleWidth = currentWidth === 12 ? 6 : 12;
    setLayout((cur) => ({
      ...cur,
      widths: { ...cur.widths, [id]: nextWidth },
      preset: "custom",
    }));
    setAnnounce(`${byId.get(id)?.title} set to ${nextWidth === 12 ? "full" : "half"} width`);
  };

  const toggleContrast = () => {
    setLayout((cur) => {
      const next = !cur.highContrast;
      setAnnounce(next ? "High-contrast instrument mode enabled" : "High-contrast instrument mode disabled");
      return { ...cur, highContrast: next };
    });
  };

  // A seat tile takes you to its card in Usage limits: open the module first if it is folded or hidden.
  const [pendingSeat, setPendingSeat] = useState<string | null>(null);
  const showSeat = (seatId: string) => {
    setLayout((cur) =>
      cur.hidden.includes("usage-limits") || cur.collapsed.includes("usage-limits")
        ? {
            ...cur,
            hidden: cur.hidden.filter((h) => h !== "usage-limits"),
            collapsed: cur.collapsed.filter((c) => c !== "usage-limits"),
          }
        : cur,
    );
    setPendingSeat(seatId);
  };
  useEffect(() => {
    if (pendingSeat === null) return;
    const hold = layout.hidden.includes("usage-limits") || layout.collapsed.includes("usage-limits");
    if (!hold && document.getElementById(`seat-${pendingSeat}`)) {
      jumpToSeat(pendingSeat);
      setPendingSeat(null);
      return;
    }
    // The card may take a moment to appear (the module just mounted); give up after about a second.
    const t = window.setTimeout(() => setPendingSeat(null), 1000);
    const poll = window.setInterval(() => {
      if (document.getElementById(`seat-${pendingSeat}`)) {
        jumpToSeat(pendingSeat);
        setPendingSeat(null);
      }
    }, 100);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(poll);
    };
  }, [pendingSeat, layout.hidden, layout.collapsed]);

  const ctx: ModuleContext = { now, summary, limits, activeRuns, scrams };
  const providers = limits.data?.providers ?? summary.data?.providers ?? [];
  const localInference = limits.data?.local_inference ?? summary.data?.local_inference ?? null;
  const readAt = limits.data?.read_at ?? summary.data?.read_at ?? null;
  const runningCount = activeRuns.data
    ? activeRuns.data.filter((r) => r.status === "running").length
    : (summary.data?.active_runs ?? 0);
  const localTps = (localInference?.nodes ?? []).reduce(
    (sum, n) => (n.status !== "offline" && n.tg_tps !== undefined ? sum + n.tg_tps : sum),
    0,
  );
  const seats = useMemo(
    () => deriveSeats({ providers, now, readAt, pausedIds: new Set((limits.data?.paused_providers ?? []).map((p) => p.provider_id)) }),
    [providers, now, readAt, limits.data?.paused_providers],
  );
  const reporting = providers.filter((p) => p.source !== "none" && p.windows.length > 0);
  const lowest = reporting.length > 0 ? lowestReserve(reporting, now) : null;
  const scramActive = Boolean(summary.data?.scram?.active) || (scrams.data?.scrams ?? []).some((s) => !s.stopped);
  const room = countSeats(seats);
  const backdropTone: "ok" | "needs" | "stuck" = scramActive
    ? summary.data?.scram?.drill ? "needs" : "stuck"
    : room.allOut
      ? "stuck"
      : room.out > 0 || room.low > 0 || (summary.data?.waiting_on_you ?? 0) > 0
        ? "needs"
        : "ok";

  return (
    <div
      className="place control-room"
      data-contrast={layout.highContrast ? "high" : undefined}
      data-arrange={arrangeMode ? "true" : "false"}
    >
      <TelemetryBackdrop activeRuns={runningCount} localTps={localTps} tone={backdropTone} />

      <div className="cr-stage">
        <h1 className="sr-only">Control room</h1>

        <TelemetryTape
          activeRuns={activeRuns.data}
          providers={providers}
          localInference={localInference}
          readAt={readAt}
          now={now}
        />

        {(limits.data || providers.length > 0) && <SeatStrip seats={seats} onShow={showSeat} />}

        <div className="cr-toolbar" role="region" aria-label="Control room rack controls">
          <div className="cr-presets" role="group" aria-label="Shift presets">
            {SHIFT_PRESETS.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                className={`cr-tool-btn${layout.preset === p.id ? " active" : ""}`}
                aria-pressed={layout.preset === p.id}
                onClick={() => selectPreset(p.id)}
                title={`Preset ${idx + 1}: ${p.label}`}
              >
                <span className="cr-keycap mono" aria-hidden="true">{idx + 1}</span>
                {p.label}
              </button>
            ))}
          </div>

          <div className="cr-toolbar-right">
            <button
              type="button"
              className={`cr-tool-btn${arrangeMode ? " active" : ""}`}
              aria-pressed={arrangeMode}
              onClick={() => {
                setArrangeMode((v) => {
                  const next = !v;
                  setAnnounce(next ? "Arrange mode enabled" : "Arrange mode disabled");
                  return next;
                });
              }}
              title="Show rack arrangement controls on every instrument"
            >
              Arrange
            </button>

            <div className="cr-popover-wrap" ref={popoverWrap}>
              <button
                ref={modulesBtn}
                type="button"
                className="cr-tool-btn"
                aria-expanded={modulesOpen}
                aria-haspopup="true"
                onClick={() => setModulesOpen((o) => !o)}
              >
                Modules ({visibleOrder.length}/{MODULES.length})
              </button>
              {modulesOpen && (
                <div className="cr-popover" role="dialog" aria-label="Show or hide modules">
                  <p className="cr-popover-title mono">RACK MODULES</p>
                  <ul className="cr-popover-list">
                    {MODULES.map((m) => {
                      const shown = !layout.hidden.includes(m.id);
                      return (
                        <li key={m.id}>
                          <label className="cr-popover-check">
                            <input
                              type="checkbox"
                              checked={shown}
                              onChange={() => toggleHidden(m.id)}
                            />
                            <span>{m.title}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            <button
              type="button"
              className={`cr-tool-btn${layout.highContrast ? " active" : ""}`}
              aria-pressed={layout.highContrast}
              onClick={toggleContrast}
            >
              High contrast
            </button>

            <button type="button" className="cr-tool-btn" onClick={refreshAll} title="Refresh telemetry (r)">
              Refresh
            </button>
          </div>
        </div>

      {visibleOrder.length === 0 ? (
        <div className="cr-empty-rack">
          <p className="muted">All modules are hidden. Open Modules above or choose a Shift preset to restore instruments.</p>
        </div>
      ) : (
        <div className="cr-grid" ref={grid} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd} onLostPointerCapture={onEnd}>
          {visibleOrder.map((id, visIdx) => {
            const m = byId.get(id);
            if (!m) return null;
            const closed = layout.collapsed.includes(id);
            const width = layout.widths[id] ?? m.width;
            return (
              <section
                key={id}
                ref={(el) => {
                  if (el) els.current.set(id, el);
                  else els.current.delete(id);
                }}
                className={`cr-module w-${width}${dragging === id ? " is-dragging" : ""}${closed ? " is-collapsed" : ""}`}
                aria-labelledby={`cr-${id}-title`}
              >
                <header className="cr-strip">
                  <Grip
                    title={m.title}
                    gripRef={(el) => {
                      if (el) grips.current.set(id, el);
                      else grips.current.delete(id);
                    }}
                    onKey={onKey(id)}
                    onDown={onDown(id)}
                  />
                  <h2 id={`cr-${id}-title`}>{m.title}</h2>
                  <span className="cr-nudges">
                    <button
                      type="button"
                      className="cr-nudge"
                      ref={(el) => {
                        if (el) nudges.current.set(`${id}:earlier`, el);
                        else nudges.current.delete(`${id}:earlier`);
                      }}
                      aria-label={`Move ${m.title} earlier`}
                      title="Move earlier"
                      disabled={visIdx === 0}
                      onClick={nudge(id, -1)}
                    >
                      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2 8 L6 4 L10 8" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                    </button>
                    <button
                      type="button"
                      className="cr-nudge"
                      ref={(el) => {
                        if (el) nudges.current.set(`${id}:later`, el);
                        else nudges.current.delete(`${id}:later`);
                      }}
                      aria-label={`Move ${m.title} later`}
                      title="Move later"
                      disabled={visIdx === visibleOrder.length - 1}
                      onClick={nudge(id, 1)}
                    >
                      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2 4 L6 8 L10 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                    </button>
                  </span>
                  <span className="cr-caption" aria-hidden="true">{m.caption}</span>
                  <button
                    type="button"
                    className="cr-width-btn mono"
                    aria-label={`${width} columns — Set ${m.title} width (${width === 12 ? "full" : "half"})`}
                    onClick={() => toggleWidth(id, width)}
                    title={width === 12 ? "Switch to half width (6 cols)" : "Switch to full width (12 cols)"}
                  >
                    {width === 12 ? "12" : "6"}
                  </button>
                  <button
                    type="button"
                    className="cr-fold"
                    aria-expanded={!closed}
                    aria-controls={`cr-${id}-body`}
                    aria-label={`${closed ? "Expand" : "Collapse"} ${m.title}`}
                    onClick={() => toggleCollapse(id)}
                  >
                    {closed ? "Expand" : "Collapse"}
                  </button>
                </header>
                <div className="cr-body" id={`cr-${id}-body`} hidden={closed}>
                  {m.render(ctx)}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
      </div>
    </div>
  );
}
