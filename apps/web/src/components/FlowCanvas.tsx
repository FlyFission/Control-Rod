import "@xyflow/react/dist/base.css";
import { Background, BackgroundVariant, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { type CouncilFlow, type EdgeKind, type FlowStep, SEND_BACKS } from "../lib/councilFlow.js";
import { type Direction, GAP, type Layout, layoutFlow } from "../lib/councilLayout.js";
import type { DrillTrace } from "../lib/drillSimulator.js";
import { AgentMark } from "./AgentMark.js";
import { KeyGlyph, STOP_LABEL } from "./workflowParts.js";

/**
 * The block flow canvas: React Flow (MIT) draws the Process Flow Diagram (PFD) blocks and
 * orthogonal streams that councilLayout placed. Loaded lazily so the rest of the app stays lean.
 */

const ROLE_LABEL = { planner: "Planner", author: "Author", fallback: "Stand-in author", checker: "Blind checker" } as const;

export interface LiveStationBadge {
  count: number;
  tone: "active" | "waiting";
  label: string;
}

interface StepNodeData extends Record<string, unknown> {
  step: FlowStep;
  direction: Direction;
  selected: boolean;
  skillCount: number;
  drillActive: boolean | null;
  drillSeq?: number;
  liveBadge?: LiveStationBadge;
  interactive: boolean;
  onSelect?: (step: FlowStep) => void;
}

type StepNode = Node<StepNodeData, FlowStep["kind"]>;

/** Hidden handles on every side, so an edge can leave or enter wherever the layout needs it. */
function Sides() {
  return (
    <>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <Fragment key={side}>
          <Handle type="target" id={`${side}-in`} position={side as Position} isConnectable={false} className="wf-handle" />
          <Handle type="source" id={`${side}-out`} position={side as Position} isConnectable={false} className="wf-handle" />
        </Fragment>
      ))}
    </>
  );
}

function drillClasses(data: StepNodeData): string {
  const parts: string[] = [];
  if (data.selected) parts.push("wf-selected");
  if (data.interactive) parts.push("wf-interactive");
  if (data.drillActive === true) parts.push("wf-drill-active");
  if (data.drillActive === false) parts.push("wf-drill-dim");
  if (data.liveBadge) parts.push(data.liveBadge.tone === "waiting" ? "wf-live-waiting" : "wf-live-active");
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function LiveBadge({ step, badge }: { step: FlowStep; badge?: LiveStationBadge | undefined }) {
  if (!badge) return null;
  return (
    <span
      className={`wf-live-badge wf-live-badge-${badge.tone}`}
      aria-label={`${step.title}: ${badge.label}`}
    >
      <span className="wf-live-dot" aria-hidden="true" />
      {badge.label}
    </span>
  );
}

function AgentBlock({ data }: NodeProps<StepNode>) {
  const { step, skillCount, drillSeq, liveBadge, onSelect } = data;
  const seat = step.seat;
  return (
    <div
      className={`wf-block wf-agent wf-role-${step.role}${seat ? "" : " wf-empty"}${drillClasses(data)}`}
      onClick={onSelect ? () => onSelect(step) : undefined}
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={onSelect ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(step); } } : undefined}
      aria-label={onSelect ? `Inspect ${step.title}` : undefined}
    >
      <Sides />
      {drillSeq !== undefined && (
        <span className="wf-drill-seq" aria-label={`Drill step ${drillSeq}`}>{drillSeq}</span>
      )}
      <LiveBadge step={step} badge={liveBadge} />
      <div className="wf-agent-head">
        {seat ? <AgentMark id={seat.id} name={seat.name} size={40} /> : <span className="agent-mark agent-mark-initial wf-seat-empty" aria-hidden="true" />}
        <div className="wf-agent-who">
          <span className="wf-role">{step.role ? ROLE_LABEL[step.role] : ""}</span>
          <strong>{seat ? seat.name : "Empty seat"}</strong>
          {seat && <span className={`wf-lamp ${seat.ready ? "ready" : "waiting"}`}>{seat.ready ? "Ready" : "Not ready yet"}</span>}
        </div>
      </div>
      <div className="wf-step-title">
        {step.title}
        {step.method && <span className="wf-method">{step.method}</span>}
        {skillCount > 0 && <span className="wf-skill-count">{skillCount} {skillCount === 1 ? "skill" : "skills"}</span>}
      </div>
      <div className="wf-step-detail">{step.detail}</div>
    </div>
  );
}

function YouBlock({ data }: NodeProps<StepNode>) {
  const { step, drillSeq, liveBadge, onSelect } = data;
  return (
    <div
      className={`wf-block wf-you wf-stop-${step.stop}${drillClasses(data)}`}
      onClick={onSelect ? () => onSelect(step) : undefined}
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={onSelect ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(step); } } : undefined}
      aria-label={onSelect ? `Inspect ${step.title}` : undefined}
    >
      <Sides />
      {drillSeq !== undefined && (
        <span className="wf-drill-seq" aria-label={`Drill step ${drillSeq}`}>{drillSeq}</span>
      )}
      <LiveBadge step={step} badge={liveBadge} />
      <div className="wf-you-head">
        <span className="wf-you-badge">
          <KeyGlyph /> You
        </span>
        <span className="wf-stop">{step.stop ? STOP_LABEL[step.stop] : ""}</span>
      </div>
      <div className="wf-step-title">{step.title}</div>
      <div className="wf-step-detail">{step.detail}</div>
    </div>
  );
}

function DecisionBlock({ data }: NodeProps<StepNode>) {
  const { step, drillSeq, liveBadge, onSelect } = data;
  return (
    <div
      className={`wf-decision${drillClasses(data)}`}
      title={step.detail}
      onClick={onSelect ? () => onSelect(step) : undefined}
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={onSelect ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(step); } } : undefined}
    >
      <Sides />
      {drillSeq !== undefined && <span className="wf-drill-seq">{drillSeq}</span>}
      <LiveBadge step={step} badge={liveBadge} />
      <span className="wf-diamond" aria-hidden="true" />
      <span className="wf-decision-text">{step.title}</span>
    </div>
  );
}

function TerminalBlock({ data }: NodeProps<StepNode>) {
  const { step, drillSeq, liveBadge, onSelect } = data;
  return (
    <div
      className={`wf-terminal wf-${step.kind}${drillClasses(data)}`}
      title={step.detail}
      onClick={onSelect ? () => onSelect(step) : undefined}
    >
      <Sides />
      {drillSeq !== undefined && <span className="wf-drill-seq">{drillSeq}</span>}
      <LiveBadge step={step} badge={liveBadge} />
      {step.title}
    </div>
  );
}

const NODE_TYPES = { agent: AgentBlock, you: YouBlock, decision: DecisionBlock, start: TerminalBlock, end: TerminalBlock };

function sides(kind: string, direction: Direction, fromLine: boolean, toLine: boolean): { from: string; to: string } {
  const lr = direction === "LR";
  if (kind === "send-back") return lr ? { from: "top", to: "top" } : { from: "right", to: "right" };
  if (fromLine && !toLine) return lr ? { from: "bottom", to: "left" } : { from: "left", to: "top" };
  return lr ? { from: "right", to: "left" } : { from: "bottom", to: "top" };
}

function loopOffset(layout: Layout, from: string, direction: Direction): number {
  const lr = direction === "LR";
  const across = (id: string) => (lr ? layout.placed.get(id)!.height : layout.placed.get(id)!.width);
  const lane = Math.max(...layout.spine.map(across));
  return (lr ? 40 : 64) + (lane - across(from)) / 2;
}

function joinStep(layout: Layout, from: string, to: string, direction: Direction): number | undefined {
  const a = layout.placed.get(from)!;
  const b = layout.placed.get(to)!;
  const lr = direction === "LR";
  const span = lr ? b.x - (a.x + a.width) : b.y - (a.y + a.height);
  if (span <= 0) return undefined;
  return Math.min(1, Math.max(0, (span - GAP[direction] / 2) / span));
}

const EDGE_CLASS: Record<EdgeKind, string> = {
  flow: "wf-edge-flow",
  yes: "wf-edge-flow",
  baton: "wf-edge-baton",
  fallback: "wf-edge-fallback",
  "send-back": "wf-edge-sendback",
  no: "wf-edge-no",
};

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export interface FlowDiagramProps {
  flow: CouncilFlow;
  selectedStepId?: string | null;
  onSelectStep?: (step: FlowStep) => void;
  skillCounts?: Record<string, number>;
  drillTrace?: DrillTrace | null;
  liveBadges?: Record<string, LiveStationBadge>;
}

/** Auto-fit down to 0.56 so the entire PFD (including Accept) never clips on desktop viewports. */
const FIT_FLOOR = 0.56;

export default function FlowDiagram({
  flow,
  selectedStepId,
  onSelectStep,
  skillCounts,
  drillTrace,
  liveBadges,
}: FlowDiagramProps) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [zoomMul, setZoomMul] = useState<number>(1);
  const direction: Direction = width > 0 && width < 720 ? "TB" : "LR";
  const layout = useMemo(() => layoutFlow(flow.steps, flow.edges, direction), [flow, direction]);

  const loopTop = direction === "LR" ? 64 : 0;
  const loopRight = direction === "TB" ? 120 : 0;
  // Auto-fit the entire PFD cleanly inside the frame; only scroll if the user explicitly zooms in or screen is ultra-narrow.
  const baseFit = width > 0 ? Math.min(1, Math.max(FIT_FLOOR, (width - 32) / (layout.width + loopRight))) : 1;
  const scale = Math.min(1.35, Math.max(0.5, baseFit * zoomMul));
  const drawnWidth = Math.ceil((layout.width + loopRight) * scale) + 32;
  const scrolls = width > 0 && drawnWidth > width;
  const height = Math.ceil((layout.height + loopTop) * scale) + 36;
  const inner = scrolls ? drawnWidth : Math.max(width, drawnWidth);

  useEffect(() => {
    const el = ref.current;
    if (el && scrolls) el.scrollLeft = direction === "TB" ? el.scrollWidth : 0;
  }, [ref, scrolls, direction, inner]);

  const offsetX = Math.max(16, (inner - (layout.width + loopRight) * scale) / 2);

  const nodes: StepNode[] = flow.steps.map((step) => {
    const p = layout.placed.get(step.id)!;
    const isDrill = Boolean(drillTrace);
    const drillActive = isDrill ? drillTrace!.activeStepIds.has(step.id) : null;
    const drillSeq = isDrill ? drillTrace!.stepOrder.get(step.id) : undefined;
    const liveBadge = liveBadges?.[step.id];
    return {
      id: step.id,
      type: step.kind,
      position: { x: p.x, y: p.y + loopTop },
      data: {
        step,
        direction,
        selected: selectedStepId === step.id,
        skillCount: skillCounts?.[step.id] ?? 0,
        drillActive,
        ...(drillSeq !== undefined ? { drillSeq } : {}),
        ...(liveBadge ? { liveBadge } : {}),
        interactive: Boolean(onSelectStep),
        ...(onSelectStep ? { onSelect: onSelectStep } : {}),
      },
      width: p.width,
      height: p.height,
      draggable: false,
      selectable: false,
      focusable: false,
    };
  });

  const edges: Edge[] = flow.edges.map((e) => {
    const fromLine = layout.spine.includes(e.from);
    const toLine = layout.spine.includes(e.to);
    const s = sides(e.kind, direction, fromLine, toLine);
    const step = !fromLine && toLine && e.kind !== "send-back" ? joinStep(layout, e.from, e.to, direction) : undefined;
    const drillEdgeClass = drillTrace
      ? drillTrace.activeEdgeIds.has(e.id)
        ? " wf-edge-drill-active"
        : " wf-edge-drill-dim"
      : "";
    return {
      id: e.id,
      source: e.from,
      target: e.to,
      sourceHandle: `${s.from}-out`,
      targetHandle: `${s.to}-in`,
      type: "smoothstep",
      animated: Boolean(drillTrace && drillTrace.activeEdgeIds.has(e.id)),
      className: `${EDGE_CLASS[e.kind]}${drillEdgeClass}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      pathOptions: {
        borderRadius: 10,
        offset: e.kind === "send-back" ? loopOffset(layout, e.from, direction) : 18,
        ...(step !== undefined ? { stepPosition: step } : {}),
      },
      ...(e.label
        ? {
            label: direction === "TB" && e.kind === "send-back" ? `No: again, ≤${SEND_BACKS}×` : e.label,
            labelBgPadding: [6, 3] as [number, number],
            labelBgBorderRadius: 4,
            labelShowBg: true,
          }
        : {}),
      focusable: false,
      selectable: false,
    };
  });

  return (
    <div
      ref={ref}
      className={`wf-canvas${scrolls ? " wf-scrolls" : ""}${drillTrace ? " wf-canvas-drill" : ""}`}
      style={{ height: height + (scrolls ? 12 : 0) }}
      {...(scrolls ? { role: "region", "aria-label": "Workflow diagram, scrolls sideways", tabIndex: 0 } : {})}
    >
      <div className="wf-zoom-controls" role="group" aria-label="Diagram zoom controls">
        <button
          type="button"
          className="wf-zoom-btn"
          aria-label="Zoom out"
          onClick={() => setZoomMul((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
        >
          −
        </button>
        <button
          type="button"
          className="wf-zoom-btn wf-zoom-fit"
          aria-label="Fit diagram to view"
          onClick={() => setZoomMul(1)}
        >
          {zoomMul === 1 ? "Fit" : `${Math.round(scale * 100)}%`}
        </button>
        <button
          type="button"
          className="wf-zoom-btn"
          aria-label="Zoom in"
          onClick={() => setZoomMul((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
        >
          +
        </button>
      </div>

      {width > 0 && (
        <div className="wf-inner" style={{ width: inner, height }}>
          <ReactFlow
            key={`${direction}-${Math.round(width)}-${layout.width}x${layout.height}-${flow.steps.length}-${zoomMul}`}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            defaultViewport={{ x: offsetX, y: 14, zoom: scale }}
            minZoom={0.2}
            maxZoom={1.5}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag={false}
            panOnScroll={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            proOptions={{ hideAttribution: true }}
            forceColorMode="dark"
          >
            <Background variant={BackgroundVariant.Lines} gap={24} className="wf-grid" />
          </ReactFlow>
        </div>
      )}
    </div>
  );
}


