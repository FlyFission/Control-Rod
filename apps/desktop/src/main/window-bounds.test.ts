import { describe, expect, it, vi } from "vitest";
import {
  attachWindowBoundsPersistence,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  defaultCenteredBounds,
  isBoundsVisibleOnDisplays,
  loadWindowBounds,
  parseAndValidateWindowBounds,
  saveWindowBounds,
  type BoundsTrackableWindow,
  type DisplayLike,
  type Rect,
} from "./window-bounds.js";

const primaryDisplay: DisplayLike = {
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
};

const secondaryDisplay: DisplayLike = {
  workArea: { x: 1920, y: 0, width: 2560, height: 1440 },
};

describe("window-bounds validation and offscreen rehoming", () => {
  it("computes centered default 1440x920 bounds on the primary display", () => {
    expect(defaultCenteredBounds(primaryDisplay)).toEqual({
      x: 240,
      y: 80,
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
    });
  });

  it("restores valid persisted bounds that intersect a connected display", () => {
    const saved = { x: 2000, y: 100, width: 1200, height: 800 };
    const result = parseAndValidateWindowBounds(saved, [primaryDisplay, secondaryDisplay], primaryDisplay);
    expect(result).toEqual(saved);
  });

  it("rehomes offscreen bounds (e.g. unplugged external monitor) to centered default on primary", () => {
    const stranded = { x: 2400, y: 120, width: 1200, height: 800 };
    expect(isBoundsVisibleOnDisplays(stranded, [primaryDisplay])).toBe(false);
    expect(parseAndValidateWindowBounds(stranded, [primaryDisplay], primaryDisplay)).toEqual(
      defaultCenteredBounds(primaryDisplay),
    );
  });

  it("falls back cleanly on missing file, corrupt JSON, or negative/tiny dimensions", () => {
    const missing = loadWindowBounds("/nonexistent/window-bounds.json", [primaryDisplay], primaryDisplay, () => {
      throw new Error("ENOENT");
    });
    expect(missing).toEqual(defaultCenteredBounds(primaryDisplay));

    const corrupt = loadWindowBounds("/tmp/bounds.json", [primaryDisplay], primaryDisplay, () => "{not-json");
    expect(corrupt).toEqual(defaultCenteredBounds(primaryDisplay));

    const negative = parseAndValidateWindowBounds(
      { x: 100, y: 100, width: -400, height: 800 },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(negative).toEqual(defaultCenteredBounds(primaryDisplay));

    const tooSmall = parseAndValidateWindowBounds(
      { x: 100, y: 100, width: 200, height: 150 },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(tooSmall).toEqual(defaultCenteredBounds(primaryDisplay));
  });

  it("refuses to write invalid/tiny bounds", () => {
    const writeFile = vi.fn();
    expect(saveWindowBounds("/tmp/bounds.json", { x: 0, y: 0, width: 100, height: 100 }, writeFile)).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();

    expect(saveWindowBounds("/tmp/bounds.json", { x: 50, y: 60, width: 1200, height: 800 }, writeFile)).toBe(true);
    expect(writeFile).toHaveBeenCalledWith(
      "/tmp/bounds.json",
      JSON.stringify({ x: 50, y: 60, width: 1200, height: 800 }),
    );
  });
});

describe("attachWindowBoundsPersistence", () => {
  function makeFakeWindow(initial: Rect) {
    let bounds = { ...initial };
    let minimized = false;
    let maximized = false;
    let fullScreen = false;
    const listeners = new Map<string, Set<() => void>>();

    const win: BoundsTrackableWindow = {
      isDestroyed: () => false,
      isMinimized: () => minimized,
      isMaximized: () => maximized,
      isFullScreen: () => fullScreen,
      getBounds: () => ({ ...bounds }),
      on: (event, listener) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
      },
      removeListener: (event, listener) => {
        listeners.get(event)?.delete(listener);
      },
    };

    const emit = (event: "resize" | "move" | "close") => {
      for (const fn of listeners.get(event) ?? []) fn();
    };

    return {
      win,
      emit,
      setBounds: (next: Rect) => {
        bounds = { ...next };
      },
      setMinimized: (value: boolean) => {
        minimized = value;
      },
      setMaximized: (value: boolean) => {
        maximized = value;
      },
      setFullScreen: (value: boolean) => {
        fullScreen = value;
      },
    };
  }

  it("debounces resize/move saves and ignores minimized/maximized transient bounds on close", () => {
    vi.useFakeTimers();
    try {
      const writes: string[] = [];
      const fake = makeFakeWindow({ x: 100, y: 100, width: 1280, height: 800 });

      const dispose = attachWindowBoundsPersistence(fake.win, {
        filePath: "/tmp/window-bounds.json",
        debounceMs: 250,
        writeFile: (_p, data) => writes.push(data),
      });

      fake.setBounds({ x: 120, y: 110, width: 1300, height: 820 });
      fake.emit("move");
      fake.setBounds({ x: 140, y: 120, width: 1320, height: 840 });
      fake.emit("resize");

      expect(writes).toHaveLength(0);
      vi.advanceTimersByTime(250);
      expect(writes).toHaveLength(1);
      expect(JSON.parse(writes[0]!)).toEqual({ x: 140, y: 120, width: 1320, height: 840 });

      // Minimizing produces tiny/offscreen OS coordinates and must not overwrite saved bounds.
      fake.setMinimized(true);
      fake.setBounds({ x: -32000, y: -32000, width: 160, height: 28 });
      fake.emit("resize");
      vi.advanceTimersByTime(500);
      expect(writes).toHaveLength(1);

      // Closing while minimized flushes the last normal bounds, never the minimized coordinates.
      fake.emit("close");
      expect(writes).toHaveLength(2);
      expect(JSON.parse(writes[1]!)).toEqual({ x: 140, y: 120, width: 1320, height: 840 });

      // Maximized bounds are also ignored.
      fake.setMinimized(false);
      fake.setMaximized(true);
      fake.setBounds({ x: 0, y: 0, width: 1920, height: 1080 });
      fake.emit("resize");
      vi.advanceTimersByTime(500);
      expect(writes).toHaveLength(2);

      dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
