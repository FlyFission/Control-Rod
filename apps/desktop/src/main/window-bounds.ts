// Persisted window-bounds helpers with offscreen-display rehoming.
// Pure and dependency-injectable so Vitest can test every edge case without Electron.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_WINDOW_WIDTH = 1440;
export const DEFAULT_WINDOW_HEIGHT = 920;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 640;
export const BOUNDS_SAVE_DEBOUNCE_MS = 300;
export const WINDOW_BOUNDS_FILENAME = "window-bounds.json";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  workArea: Rect;
}

export interface BoundsTrackableWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  getBounds(): Rect;
  on(event: "resize", listener: () => void): unknown;
  on(event: "move", listener: () => void): unknown;
  on(event: "close", listener: () => void): unknown;
  removeListener?(event: "resize", listener: () => void): unknown;
  removeListener?(event: "move", listener: () => void): unknown;
  removeListener?(event: "close", listener: () => void): unknown;
}

export interface WindowBoundsPersistenceOptions {
  filePath: string;
  debounceMs?: number;
  writeFile?: (filePath: string, data: string) => void;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Compute centered default bounds (`1440x920`, clamped to the primary work area
 * if the display is smaller) on the primary display.
 */
export function defaultCenteredBounds(primaryDisplay?: DisplayLike | null): WindowBounds {
  if (!primaryDisplay) {
    return { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
  }
  const { workArea } = primaryDisplay;
  const width = workArea.width > 0 ? Math.min(DEFAULT_WINDOW_WIDTH, workArea.width) : DEFAULT_WINDOW_WIDTH;
  const height = workArea.height > 0 ? Math.min(DEFAULT_WINDOW_HEIGHT, workArea.height) : DEFAULT_WINDOW_HEIGHT;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + (workArea.height - height) / 2);
  return { x, y, width, height };
}

/**
 * Returns true if `bounds` has meaningful visible overlap with at least one
 * connected display's workArea (preventing windows stranded on unplugged monitors).
 */
export function isBoundsVisibleOnDisplays(
  bounds: Rect,
  displays: readonly DisplayLike[],
  minVisiblePx = 100,
): boolean {
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  const reqX = Math.min(minVisiblePx, bounds.width);
  const reqY = Math.min(minVisiblePx, bounds.height);

  for (const display of displays) {
    const area = display.workArea;
    const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    if (overlapX >= reqX && overlapY >= reqY) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a parsed JSON value as window bounds and rehome to centered defaults
 * on the primary display if missing, malformed, too small, or offscreen.
 */
export function parseAndValidateWindowBounds(
  raw: unknown,
  displays: readonly DisplayLike[],
  primaryDisplay?: DisplayLike | null,
): WindowBounds {
  const fallbackDisplay = primaryDisplay ?? displays[0] ?? null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaultCenteredBounds(fallbackDisplay);
  }

  const candidate = raw as Record<string, unknown>;
  const { x, y, width, height } = candidate;

  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height) ||
    width < MIN_WINDOW_WIDTH ||
    height < MIN_WINDOW_HEIGHT
  ) {
    return defaultCenteredBounds(fallbackDisplay);
  }

  const normalized: Rect = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };

  if (displays.length > 0 && !isBoundsVisibleOnDisplays(normalized, displays)) {
    return defaultCenteredBounds(fallbackDisplay);
  }

  return normalized;
}

/**
 * Load and validate persisted window bounds from `filePath`, falling back to
 * centered defaults if the file is missing, unreadable, corrupt, or offscreen.
 */
export function loadWindowBounds(
  filePath: string,
  displays: readonly DisplayLike[],
  primaryDisplay?: DisplayLike | null,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): WindowBounds {
  const fallbackDisplay = primaryDisplay ?? displays[0] ?? null;
  try {
    const text = readFile(filePath);
    const parsed: unknown = JSON.parse(text);
    return parseAndValidateWindowBounds(parsed, displays, fallbackDisplay);
  } catch {
    return defaultCenteredBounds(fallbackDisplay);
  }
}

/**
 * Persist valid window bounds to `filePath`. Ignores invalid/tiny bounds and
 * swallows filesystem write errors so persistence never crashes the shell.
 */
export function saveWindowBounds(
  filePath: string,
  bounds: Rect,
  writeFile?: (path: string, data: string) => void,
): boolean {
  if (
    !isFiniteNumber(bounds.x) ||
    !isFiniteNumber(bounds.y) ||
    !isFiniteNumber(bounds.width) ||
    !isFiniteNumber(bounds.height) ||
    bounds.width < MIN_WINDOW_WIDTH ||
    bounds.height < MIN_WINDOW_HEIGHT
  ) {
    return false;
  }

  const payload = JSON.stringify({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  });

  try {
    if (writeFile) {
      writeFile(filePath, payload);
    } else {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, payload, "utf8");
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Attach debounced `resize` / `move` / `close` persistence listeners to a
 * BrowserWindow-like handle. Ignores transient minimized, maximized, and
 * fullscreen bounds so closing while minimized never overwrites saved geometry.
 */
export function attachWindowBoundsPersistence(
  win: BoundsTrackableWindow,
  options: WindowBoundsPersistenceOptions,
): () => void {
  const debounceMs = options.debounceMs ?? BOUNDS_SAVE_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastNormalBounds: Rect | null = null;

  const isNormalState = (): boolean =>
    !win.isDestroyed() && !win.isMinimized() && !win.isMaximized() && !win.isFullScreen();

  const captureNormalBounds = (): Rect | null => {
    if (!isNormalState()) return null;
    const bounds = win.getBounds();
    lastNormalBounds = { ...bounds };
    return lastNormalBounds;
  };

  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const toSave = captureNormalBounds() ?? lastNormalBounds;
    if (toSave) {
      saveWindowBounds(options.filePath, toSave, options.writeFile);
    }
  };

  const scheduleSave = (): void => {
    if (!captureNormalBounds()) return;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      const toSave = captureNormalBounds() ?? lastNormalBounds;
      if (toSave) {
        saveWindowBounds(options.filePath, toSave, options.writeFile);
      }
    }, debounceMs);
  };

  const onClose = (): void => {
    flush();
  };

  win.on("resize", scheduleSave);
  win.on("move", scheduleSave);
  win.on("close", onClose);

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    win.removeListener?.("resize", scheduleSave);
    win.removeListener?.("move", scheduleSave);
    win.removeListener?.("close", onClose);
  };
}
