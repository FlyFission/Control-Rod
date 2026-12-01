/** The control room's arrangement: module order, collapsed, hidden, widths, preset, and high contrast. Kept in this browser only. */
export const LAYOUT_KEY = "controlrod.controlRoom.layout.v1";

export type ModuleWidth = 6 | 12;
export type ShiftPreset = "operator" | "quota" | "local" | "audit" | "custom";

export interface Layout {
  order: string[];
  collapsed: string[];
  hidden: string[];
  widths: Record<string, ModuleWidth>;
  preset: ShiftPreset;
  highContrast: boolean;
}

export interface PresetConfig {
  id: Exclude<ShiftPreset, "custom">;
  label: string;
  order: string[];
  hidden: string[];
  widths: Record<string, ModuleWidth>;
}

export const SHIFT_PRESETS: readonly PresetConfig[] = [
  {
    id: "operator",
    label: "Operator",
    order: ["annunciator", "usage-limits", "refuel-timeline", "local-inference", "hold-queue", "live-runs", "earning-its-place"],
    hidden: [],
    widths: {
      annunciator: 12,
      "usage-limits": 12,
      "refuel-timeline": 12,
      "local-inference": 6,
      "hold-queue": 6,
      "live-runs": 6,
      "earning-its-place": 6,
    },
  },
  {
    id: "quota",
    label: "Quota Watch",
    order: ["annunciator", "usage-limits", "refuel-timeline", "hold-queue", "local-inference", "live-runs", "earning-its-place"],
    hidden: ["earning-its-place", "live-runs"],
    widths: {
      annunciator: 12,
      "usage-limits": 12,
      "refuel-timeline": 12,
      "hold-queue": 6,
      "local-inference": 6,
    },
  },
  {
    id: "local",
    label: "Local & Throughput",
    order: ["annunciator", "local-inference", "live-runs", "usage-limits", "refuel-timeline", "hold-queue", "earning-its-place"],
    hidden: ["earning-its-place"],
    widths: {
      annunciator: 12,
      "local-inference": 12,
      "live-runs": 6,
      "usage-limits": 6,
      "refuel-timeline": 6,
      "hold-queue": 6,
    },
  },
  {
    id: "audit",
    label: "Cost & Audit",
    order: ["annunciator", "earning-its-place", "usage-limits", "hold-queue", "refuel-timeline", "local-inference", "live-runs"],
    hidden: ["local-inference", "live-runs"],
    widths: {
      annunciator: 12,
      "earning-its-place": 12,
      "usage-limits": 12,
      "hold-queue": 6,
      "refuel-timeline": 6,
    },
  },
];

const VALID_PRESETS: readonly ShiftPreset[] = ["operator", "quota", "local", "audit", "custom"];

/** Apply a named shift preset while keeping highContrast and any unknown future modules appended. */
export function applyPreset(known: string[], presetId: Exclude<ShiftPreset, "custom">, highContrast = false): Layout {
  const def = SHIFT_PRESETS.find((p) => p.id === presetId) ?? SHIFT_PRESETS[0]!;
  const order: string[] = [];
  for (const id of def.order) if (known.includes(id) && !order.includes(id)) order.push(id);
  for (const id of known) if (!order.includes(id)) order.push(id);
  const hidden = def.hidden.filter((id) => known.includes(id));
  const widths: Record<string, ModuleWidth> = {};
  for (const id of known) {
    if (def.widths[id] === 6 || def.widths[id] === 12) widths[id] = def.widths[id];
  }
  return {
    order,
    collapsed: [],
    hidden,
    widths,
    preset: def.id,
    highContrast,
  };
}

/** Stored ids that still exist, once each, then any module the stored layout has not met, in registry order. */
export function resolveLayout(known: string[], stored: unknown): Layout {
  const s = (stored && typeof stored === "object" ? stored : {}) as {
    order?: unknown;
    collapsed?: unknown;
    hidden?: unknown;
    widths?: unknown;
    preset?: unknown;
    highContrast?: unknown;
  };
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const order: string[] = [];
  for (const id of strings(s.order)) if (known.includes(id) && !order.includes(id)) order.push(id);
  for (const id of known) if (!order.includes(id)) order.push(id);

  const collapsed = strings(s.collapsed).filter((id, i, a) => known.includes(id) && a.indexOf(id) === i);
  const hidden = strings(s.hidden).filter((id, i, a) => known.includes(id) && a.indexOf(id) === i);

  const widths: Record<string, ModuleWidth> = {};
  if (s.widths && typeof s.widths === "object" && !Array.isArray(s.widths)) {
    for (const [id, val] of Object.entries(s.widths as Record<string, unknown>)) {
      if (known.includes(id) && (val === 6 || val === 12)) widths[id] = val;
    }
  }

  const preset: ShiftPreset =
    typeof s.preset === "string" && (VALID_PRESETS as readonly string[]).includes(s.preset)
      ? (s.preset as ShiftPreset)
      : "operator";

  return {
    order,
    collapsed,
    hidden,
    widths,
    preset,
    highContrast: s.highContrast === true,
  };
}

export function loadLayout(known: string[]): Layout {
  try {
    const raw = window.localStorage.getItem(LAYOUT_KEY);
    return resolveLayout(known, raw ? JSON.parse(raw) : null);
  } catch {
    return resolveLayout(known, null);
  }
}

export function saveLayout(layout: Layout): void {
  try {
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    /* storage blocked or full: the arrangement lasts until reload */
  }
}

/** Moves `id` to `index` (clamped); returns the same array when nothing changes. */
export function moveTo(order: string[], id: string, index: number): string[] {
  const from = order.indexOf(id);
  const to = Math.min(order.length - 1, Math.max(0, index));
  if (from < 0 || from === to) return order;
  const next = order.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
