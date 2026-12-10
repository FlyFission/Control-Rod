import { type PlaceId, ROOMS } from "./geometry.js";

/**
 * The stage pipeline (plan 6.2). Only occupancy is known, so a segment is a steady lit stripe, never
 * a pulse, and never a traversal: work bays to verification, verification to review, review and
 * verification to the control room, any room to the hold yard. A segment is lit while the room it
 * leads into holds a working figure and the room it leaves holds any figure; the segments into the
 * control room are amber, and only while something waits on the viewer. Nothing flows in a SCRAM.
 */
export interface Occupancy {
  count: number;
  working: number;
}
export type OccupancyMap = ReadonlyMap<string, Occupancy>;

export interface Segment {
  id: string;
  from: PlaceId;
  to: PlaceId;
  tone: "screen" | "needs-you";
}

const BAYS: PlaceId[] = ["process", "mechanical", "electrical", "civil", "assurance", "project-controls"];
const PIPES: ReadonlyArray<readonly [PlaceId, PlaceId]> = [
  ...BAYS.map((b) => [b, "verification"] as const),
  ["verification", "review"],
  ["review", "your-office"],
  ["verification", "your-office"],
  ...(["process", "mechanical", "electrical", "civil", "assurance", "project-controls", "review", "interface", "verification", "your-office", "document-control", "bench"] as PlaceId[]).map(
    (r) => [r, "quarantine"] as const,
  ),
];

export function flowSegments(occ: OccupancyMap, waiting: boolean, scram: boolean): Segment[] {
  if (scram) return [];
  const out: Segment[] = [];
  for (const [from, to] of PIPES) {
    // A pipe only runs between rooms the geometry has, so a geometry without one simply has no pipe.
    if (!(from in ROOMS) || !(to in ROOMS)) continue;
    const leaves = (occ.get(from)?.count ?? 0) > 0;
    if (!leaves) continue;
    if (to === "your-office") {
      if (waiting) out.push({ id: `${from}>${to}`, from, to, tone: "needs-you" });
    } else if ((occ.get(to)?.working ?? 0) > 0) {
      out.push({ id: `${from}>${to}`, from, to, tone: "screen" });
    }
  }
  return out;
}

/** The site ring the pipe runs follow, in canvas units (measured on base-dark: the middle of its double ring). */
const RING = { cx: 1200, cy: 860, rx: 1040, ry: 597 };

const angleOf = (p: PlaceId) => {
  const [x0, y0, x1, y1] = ROOMS[p].bbox;
  return Math.atan2(((y0 + y1) / 2 - RING.cy) / RING.ry, ((x0 + x1) / 2 - RING.cx) / RING.rx);
};

/** Points along the ring from one room's angle to the other's, the short way round. */
export function ringPoints(from: PlaceId, to: PlaceId, steps = 28): Array<{ x: number; y: number }> {
  const a = angleOf(from);
  let d = angleOf(to) - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const t = a + (d * i) / steps;
    pts.push({
      x: Number((RING.cx + RING.rx * Math.cos(t)).toFixed(1)),
      y: Number((RING.cy + RING.ry * Math.sin(t)).toFixed(1)),
    });
  }
  return pts;
}

/** Points along the ring from one room's angle to the other's, the short way round. */
export function ringPath(from: PlaceId, to: PlaceId, steps = 28): string {
  return ringPoints(from, to, steps)
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}

/** SVG path `d` string along the ring road for animated agent transit along the track. */
export function ringPathD(from: PlaceId, to: PlaceId, steps = 28): string {
  const pts = ringPoints(from, to, steps);
  if (pts.length === 0) return "";
  return pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

/** The next nominal stage along the facility ring for a given bay. */
export function nextStageOf(place: PlaceId): PlaceId | undefined {
  if (BAYS.includes(place)) return "verification";
  if (place === "verification") return "review";
  if (place === "review") return "your-office";
  return undefined;
}

/**
 * Projected next-stage routes for occupied bays whose downstream station is not yet active,
 * so the pipeline direction stays legible even when only one bay is running.
 */
export function projectedRoutes(occ: OccupancyMap, existing: readonly Segment[], scram: boolean): Segment[] {
  if (scram) return [];
  const seen = new Set(existing.map((s) => s.id));
  const out: Segment[] = [];
  for (const [room, info] of occ) {
    if (info.count <= 0) continue;
    const from = room as PlaceId;
    if (!(from in ROOMS)) continue;
    const to = nextStageOf(from);
    if (!to || !(to in ROOMS)) continue;
    const id = `${from}>${to}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, from, to, tone: to === "your-office" ? "needs-you" : "screen" });
  }
  return out;
}
