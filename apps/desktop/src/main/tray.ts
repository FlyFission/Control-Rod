// Desktop menu bar / system tray, machined fuel-rod template icon, Quick View popover,
// and control-room summary poller.
import { app, BrowserWindow, nativeImage, screen, Tray } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, crc32 } from "node:zlib";
import {
  evaluateQuotaAlerts,
  formatProviderName,
  type ControlRoomProviderSummary,
  type ControlRoomSummary,
  type DesktopNotifier,
} from "./notifications.js";

const mainDir = dirname(fileURLToPath(import.meta.url));
const desktopPkgDir = resolve(mainDir, "..", "..");

export interface TrayIconOptions {
  /** Lowest reserve percentage (0..100), or null when unreported/offline. */
  fillPercent: number | null;
  /** True when SCRAM (real or drill) is active — rods drop into inserted position. */
  scramActive: boolean;
  /** True when waiting_on_you > 0 — draws a warm indicator dot in the corner. */
  hasWaiting: boolean;
  /** True when the control plane is offline or unreachable. */
  offline: boolean;
  /** Icon pixel size (18 or 22; defaults to 22 for crisp Retina/tray rendering). */
  size?: 18 | 22;
}

export interface TrayProviderView {
  id: string;
  name: string;
  leftPercent: number | null;
  resetsIn: string | null;
  tone: "ok" | "needs" | "stuck";
  paused: boolean;
}

export interface TrayLocalInferenceView {
  engine: string;
  status: string;
  online: boolean;
  modelId: string | null;
  tgTps: number | null;
  kvCachePct: number | null;
}

export interface TrayState {
  online: boolean;
  statusText: string;
  statusTone: "ok" | "needs" | "stuck" | "offline";
  title: string;
  tooltip: string;
  scramActive: boolean;
  scramDrill: boolean;
  waitingOnYou: number;
  activeRuns: number;
  heldCards: number;
  lowestReservePercent: number | null;
  lowestReserveProvider: string | null;
  lowestReserveResetsIn: string | null;
  aheadOfPace: boolean;
  providers: TrayProviderView[];
  localInference: TrayLocalInferenceView | null;
  icon: TrayIconOptions;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function formatShortCountdown(iso: string | undefined, nowMs: number = Date.now()): string | null {
  if (!iso) return null;
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return null;
  const diffMs = Math.max(0, target - nowMs);
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 1) return "<1m";
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

function isLocalInferenceOnline(summary: ControlRoomSummary["local_inference"]): boolean {
  if (!summary) return false;
  const status = summary.status.trim().toLowerCase();
  return status === "online" || status === "ready" || status === "ok" || status === "running";
}

function formatProviderSummary(p: ControlRoomProviderSummary, nowMs: number): TrayProviderView {
  return {
    id: p.id,
    name: formatProviderName(p.id),
    leftPercent: p.left_percent === null || !Number.isFinite(p.left_percent) ? null : clamp(Math.round(p.left_percent), 0, 100),
    resetsIn: formatShortCountdown(p.resets_at, nowMs),
    tone: p.tone,
    paused: p.paused,
  };
}

/**
 * Pure helper mapping a `ControlRoomSummary` (or `null` when offline) into the menu bar label,
 * tooltip, popover payload, and machined fuel-rod icon parameters.
 */
export function buildTrayState(summary: ControlRoomSummary | null, nowMs: number = Date.now()): TrayState {
  if (!summary) {
    return {
      online: false,
      statusText: "Offline",
      statusTone: "offline",
      title: "CR —",
      tooltip: "Control Rod — Offline",
      scramActive: false,
      scramDrill: false,
      waitingOnYou: 0,
      activeRuns: 0,
      heldCards: 0,
      lowestReservePercent: null,
      lowestReserveProvider: null,
      lowestReserveResetsIn: null,
      aheadOfPace: false,
      providers: [],
      localInference: null,
      icon: {
        fillPercent: null,
        scramActive: false,
        hasWaiting: false,
        offline: true,
      },
    };
  }

  const scramActive = Boolean(summary.scram?.active);
  const scramDrill = Boolean(summary.scram?.drill);
  const waitingOnYou = Math.max(0, Math.round(summary.waiting_on_you ?? 0));
  const activeRuns = Math.max(0, Math.round(summary.active_runs ?? 0));
  const heldCards = Math.max(0, Math.round(summary.held_cards ?? 0));
  const low = summary.lowest_reserve;
  const lowPct = low && Number.isFinite(low.left_percent) ? clamp(Math.round(low.left_percent), 0, 100) : null;
  const lowProvider = low ? formatProviderName(low.provider_id) : null;
  const lowResetsIn = low ? formatShortCountdown(low.resets_at, nowMs) : null;
  const aheadOfPace = Boolean(low?.ahead_of_pace);

  const providers = (summary.providers ?? []).map((p) => formatProviderSummary(p, nowMs));

  const localOnline = isLocalInferenceOnline(summary.local_inference);
  const localInference: TrayLocalInferenceView | null = summary.local_inference
    ? {
        engine: summary.local_inference.engine,
        status: summary.local_inference.status,
        online: localOnline,
        modelId: summary.local_inference.model_id ?? null,
        tgTps:
          typeof summary.local_inference.tg_tps === "number" && Number.isFinite(summary.local_inference.tg_tps)
            ? Math.round(summary.local_inference.tg_tps)
            : null,
        kvCachePct:
          typeof summary.local_inference.kv_cache_hit_ratio === "number" &&
          Number.isFinite(summary.local_inference.kv_cache_hit_ratio)
            ? clamp(Math.round(summary.local_inference.kv_cache_hit_ratio * 100), 0, 100)
            : null,
      }
    : null;

  let statusText = "Nominal";
  let statusTone: TrayState["statusTone"] = "ok";
  if (scramActive) {
    statusText = scramDrill ? "DRILL SCRAM" : "SCRAM";
    statusTone = scramDrill ? "needs" : "stuck";
  } else if (low?.tone === "stuck") {
    statusText = lowPct === 0 ? "All reserves depleted" : "Margin critical";
    statusTone = "stuck";
  } else if (low?.tone === "needs" || waitingOnYou > 0) {
    statusText = waitingOnYou > 0 ? `${waitingOnYou} waiting on you` : "Margin low";
    statusTone = "needs";
  }

  // Compact menu bar text beside the machined icon.
  const parts: string[] = [];
  if (scramActive) {
    parts.push(scramDrill ? "DRILL" : "SCRAM");
  } else if (lowPct !== null) {
    parts.push(`${lowPct}%`);
  }
  if (localOnline && localInference?.tgTps !== null && localInference?.tgTps !== undefined) {
    parts.push(`${localInference.tgTps}t/s`);
  }
  if (waitingOnYou > 0) {
    parts.push(`● ${waitingOnYou}`);
  }
  const title = parts.length > 0 ? ` ${parts.join(" · ")}` : "";

  const tipLines: string[] = [`Control Rod — ${statusText}`];
  if (lowProvider && lowPct !== null) {
    tipLines.push(`Lowest reserve: ${lowProvider} ${lowPct}%${lowResetsIn ? ` (refuels in ${lowResetsIn})` : ""}`);
  }
  if (localInference && localOnline && localInference.tgTps !== null) {
    tipLines.push(`Local (${localInference.engine}): ${localInference.tgTps} tok/s`);
  }
  tipLines.push(`Active: ${activeRuns} · Held: ${heldCards} · Waiting: ${waitingOnYou}`);

  return {
    online: true,
    statusText,
    statusTone,
    title,
    tooltip: tipLines.join("\n"),
    scramActive,
    scramDrill,
    waitingOnYou,
    activeRuns,
    heldCards,
    lowestReservePercent: lowPct,
    lowestReserveProvider: lowProvider,
    lowestReserveResetsIn: lowResetsIn,
    aheadOfPace,
    providers,
    localInference,
    icon: {
      fillPercent: lowPct,
      scramActive,
      hasWaiting: waitingOnYou > 0,
      offline: false,
    },
  };
}

/**
 * Generates a crisp SVG representation of the machined mini fuel-rod tray icon.
 * Uses `currentColor` / monochrome ink so macOS template rendering or SVG inspection stays sharp,
 * with a warm amber dot when `hasWaiting` is true.
 */
export function buildFuelRodTraySvg(opts: TrayIconOptions): string {
  const size = opts.size ?? 22;
  const stroke = opts.offline ? "rgba(18, 20, 24, 0.45)" : "#121418";
  const fill = opts.offline ? "rgba(18, 20, 24, 0.35)" : "#121418";

  // Machined 3-rod control channel geometry inside a 22x22 viewBox.
  // Outer housing frame + 3 vertical rod channels; fill level lowers/raises the fuel columns,
  // while SCRAM drops the central absorber rod to the bottom floor.
  const pct = opts.fillPercent === null ? 0.5 : clamp(opts.fillPercent, 0, 100) / 100;
  const maxH = 11;
  const centerH = opts.scramActive ? 12 : Math.max(2, Math.round(maxH * pct));
  const centerY = opts.scramActive ? 6 : 16 - centerH;
  const sideH = opts.scramActive ? 9 : Math.max(2, Math.round(9 * pct));
  const sideY = opts.scramActive ? 8 : 15 - sideH;

  const waitingDot = opts.hasWaiting
    ? `<circle cx="18.5" cy="4.5" r="2.75" fill="#FFB020" />`
    : "";

  const scramBar = opts.scramActive
    ? `<rect x="3.5" y="17" width="15" height="1.6" rx="0.8" fill="${fill}" />`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 22 22">`,
    `<rect x="2.5" y="2.5" width="17" height="17" rx="4" fill="none" stroke="${stroke}" stroke-width="1.5" />`,
    `<rect x="5.2" y="${sideY}" width="2.6" height="${sideH}" rx="1.3" fill="${fill}" opacity="${opts.offline ? "0.45" : "0.6"}" />`,
    `<rect x="9.7" y="${centerY}" width="2.6" height="${centerH}" rx="1.3" fill="${fill}" />`,
    `<rect x="14.2" y="${sideY}" width="2.6" height="${sideH}" rx="1.3" fill="${fill}" opacity="${opts.offline ? "0.45" : "0.6"}" />`,
    scramBar,
    waitingDot,
    `</svg>`,
  ].join("");
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(crcInput) >>> 0;
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const compressed = deflateSync(raw);
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", Buffer.alloc(0))]);
}

function blendPixel(
  rgba: Uint8Array,
  size: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const srcA = a / 255;
  const dstA = (rgba[idx + 3] ?? 0) / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + (rgba[idx] ?? 0) * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + (rgba[idx + 1] ?? 0) * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + (rgba[idx + 2] ?? 0) * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function fillRect(
  rgba: Uint8Array,
  size: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  for (let y = Math.floor(y0); y < Math.ceil(y0 + h); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x0 + w); x++) {
      blendPixel(rgba, size, x, y, r, g, b, a);
    }
  }
}

function fillCircle(
  rgba: Uint8Array,
  size: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const minX = Math.floor(cx - radius - 1);
  const maxX = Math.ceil(cx + radius + 1);
  const minY = Math.floor(cy - radius - 1);
  const maxY = Math.ceil(cy + radius + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= radius + 0.35) {
        const edge = d <= radius - 0.35 ? 1 : clamp(radius + 0.35 - d, 0, 1);
        blendPixel(rgba, size, x, y, r, g, b, Math.round(a * edge));
      }
    }
  }
}

/**
 * Generates a deterministic PNG buffer (default 22x22) for the machined fuel-rod tray icon.
 * Template-friendly monochrome pixels (plus amber indicator dot when `hasWaiting` is true).
 */
export function buildFuelRodTrayPng(opts: TrayIconOptions): Buffer {
  const size = opts.size ?? 22;
  const rgba = new Uint8Array(size * size * 4);
  const scale = size / 22;
  const ink = opts.offline ? 120 : 255;
  const baseAlpha = opts.offline ? 130 : 240;
  const sideAlpha = opts.offline ? 95 : 165;

  // Machined outer bezel (top/bottom/left/right 1.5px frame with clipped corners).
  const pad = Math.round(2 * scale);
  const span = size - pad * 2;
  const border = Math.max(1, Math.round(1.4 * scale));
  fillRect(rgba, size, pad + 1, pad, span - 2, border, 0, 0, 0, baseAlpha);
  fillRect(rgba, size, pad + 1, pad + span - border, span - 2, border, 0, 0, 0, baseAlpha);
  fillRect(rgba, size, pad, pad + 1, border, span - 2, 0, 0, 0, baseAlpha);
  fillRect(rgba, size, pad + span - border, pad + 1, border, span - 2, 0, 0, 0, baseAlpha);
  // Subtle machined light-edge pixel contrast when non-template (e.g. Linux/Windows).
  if (ink < 255) {
    // Keep alpha-only monochrome for macOS template images; ink stays 0 (black) so macOS inverts cleanly.
  }

  // Fuel rod columns inside bezel.
  const pct = opts.fillPercent === null ? 0.5 : clamp(opts.fillPercent, 0, 100) / 100;
  const centerMaxH = Math.round(11 * scale);
  const centerH = opts.scramActive ? Math.round(12 * scale) : Math.max(Math.round(2 * scale), Math.round(centerMaxH * pct));
  const centerY = opts.scramActive ? Math.round(6 * scale) : Math.round(16 * scale) - centerH;
  const sideMaxH = Math.round(9 * scale);
  const sideH = opts.scramActive ? Math.round(9 * scale) : Math.max(Math.round(2 * scale), Math.round(sideMaxH * pct));
  const sideY = opts.scramActive ? Math.round(8 * scale) : Math.round(15 * scale) - sideH;
  const rodW = Math.max(2, Math.round(2.6 * scale));

  fillRect(rgba, size, Math.round(5.2 * scale), sideY, rodW, sideH, 0, 0, 0, sideAlpha);
  fillRect(rgba, size, Math.round(9.7 * scale), centerY, rodW, centerH, 0, 0, 0, baseAlpha);
  fillRect(rgba, size, Math.round(14.2 * scale), sideY, rodW, sideH, 0, 0, 0, sideAlpha);

  if (opts.scramActive) {
    fillRect(rgba, size, Math.round(3.5 * scale), Math.round(17 * scale), Math.round(15 * scale), Math.max(1, Math.round(1.5 * scale)), 0, 0, 0, baseAlpha);
  }

  if (opts.hasWaiting) {
    fillCircle(rgba, size, 18.2 * scale, 4.2 * scale, 2.7 * scale, 255, 176, 32, 255);
  }

  return encodeRgbaPng(size, size, rgba);
}

export function buildFuelRodNativeImage(opts: TrayIconOptions): Electron.NativeImage {
  const png = buildFuelRodTrayPng({ ...opts, size: opts.size ?? 22 });
  const img = nativeImage.createFromBuffer(png, { scaleFactor: 1 });
  // Only mark as macOS template image when there is no colored waiting-on-you amber dot.
  if (process.platform === "darwin" && !opts.hasWaiting) {
    img.setTemplateImage(true);
  }
  return img;
}

function resolvePopoverHtml(): string {
  return join(desktopPkgDir, "renderer", "tray-popover.html");
}

function resolvePreloadScript(): string {
  return join(mainDir, "..", "preload", "index.cjs");
}

export interface DesktopTrayControllerOptions {
  /** Returns the current control plane origin URL (e.g. `http://localhost:7300`), or null if not ready. */
  getControlPlaneUrl: () => string | null;
  /** Focuses the main Control Rod window and navigates to the given app route. */
  onOpenRoute: (route: string) => void;
  /** Notifier for smart quiet quota / refueling alerts. */
  notifier: DesktopNotifier;
  /** Polling interval in ms (defaults to 30_000). */
  pollIntervalMs?: number;
  /** Fetch timeout in ms (defaults to 2_500). */
  fetchTimeoutMs?: number;
}

export class DesktopTrayController {
  private tray: Tray | null = null;
  private popover: BrowserWindow | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastSummary: ControlRoomSummary | null = null;
  private state: TrayState = buildTrayState(null);
  private disposed = false;

  private readonly getControlPlaneUrl: () => string | null;
  private readonly onOpenRoute: (route: string) => void;
  private readonly notifier: DesktopNotifier;
  private readonly pollIntervalMs: number;
  private readonly fetchTimeoutMs: number;

  constructor(options: DesktopTrayControllerOptions) {
    this.getControlPlaneUrl = options.getControlPlaneUrl;
    this.onOpenRoute = options.onOpenRoute;
    this.notifier = options.notifier;
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? 2_500;
  }

  start(): void {
    if (this.disposed || this.tray) return;

    const initialIcon = buildFuelRodNativeImage(this.state.icon);
    this.tray = new Tray(initialIcon);
    this.tray.setToolTip(this.state.tooltip);
    if (process.platform === "darwin") {
      this.tray.setTitle(this.state.title);
    }

    this.tray.on("click", () => {
      this.togglePopover();
    });

    this.tray.on("right-click", () => {
      this.togglePopover();
    });

    this.startPolling();
  }

  getState(): TrayState {
    return this.state;
  }

  private startPolling(): void {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => {
      void this.refresh();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  async refresh(): Promise<TrayState> {
    if (this.disposed) return this.state;
    const baseUrl = this.getControlPlaneUrl();
    if (!baseUrl) {
      this.applySummary(null);
      return this.state;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
    try {
      const parsed = new URL("/control-room/summary", baseUrl);
      const headers: Record<string, string> = { accept: "application/json" };
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1" || parsed.hostname === "[::1]") {
        const home = process.env.CONTROLROD_HOME || join(homedir(), ".controlrod");
        const tokenPath = join(home, "cli.token");
        if (existsSync(tokenPath)) {
          try {
            const token = readFileSync(tokenPath, "utf8").trim();
            if (token) headers.authorization = `Bearer ${token}`;
          } catch {
            // Unreadable token: proceed unauthenticated and fail closed on 401.
          }
        }
      }
      const res = await fetch(parsed.toString(), {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      if (!res.ok) {
        this.applySummary(null);
        return this.state;
      }
      const data = (await res.json()) as ControlRoomSummary;
      if (!data || typeof data.read_at !== "string" || !data.scram) {
        this.applySummary(null);
        return this.state;
      }
      this.applySummary(data);
      return this.state;
    } catch {
      this.applySummary(null);
      return this.state;
    } finally {
      clearTimeout(timeout);
    }
  }

  private applySummary(nextSummary: ControlRoomSummary | null): void {
    if (this.disposed) return;

    if (nextSummary) {
      const alerts = evaluateQuotaAlerts(this.lastSummary, nextSummary);
      for (const alert of alerts) {
        this.notifier.notify(alert);
      }
      this.lastSummary = nextSummary;
    } else {
      // Keep lastSummary null when offline so returning online re-establishes baseline cleanly
      // without spurious edge alerts after a restart.
      this.lastSummary = null;
    }

    this.state = buildTrayState(nextSummary);
    this.updateTrayChrome();
    this.pushPopoverState();
  }

  private updateTrayChrome(): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    try {
      this.tray.setImage(buildFuelRodNativeImage(this.state.icon));
      this.tray.setToolTip(this.state.tooltip);
      if (process.platform === "darwin") {
        this.tray.setTitle(this.state.title);
      }
    } catch {
      // Ignore tray updates during teardown.
    }
  }

  private ensurePopover(): BrowserWindow | null {
    if (this.disposed) return null;
    if (this.popover && !this.popover.isDestroyed()) return this.popover;

    const htmlPath = resolvePopoverHtml();
    if (!existsSync(htmlPath)) return null;

    const win = new BrowserWindow({
      width: 340,
      height: 440,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#0b111b",
      webPreferences: {
        preload: resolvePreloadScript(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.on("blur", () => {
      if (!win.isDestroyed() && win.isVisible()) {
        win.hide();
      }
    });

    win.on("closed", () => {
      if (this.popover === win) {
        this.popover = null;
      }
    });

    void win.loadFile(htmlPath).then(() => {
      this.pushPopoverState();
    });

    this.popover = win;
    return win;
  }

  private positionPopover(win: BrowserWindow): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const trayBounds = this.tray.getBounds();
    const winBounds = win.getBounds();
    const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
    const area = display.workArea;

    const x = Math.round(
      clamp(
        trayBounds.x + trayBounds.width / 2 - winBounds.width / 2,
        area.x + 8,
        area.x + area.width - winBounds.width - 8,
      ),
    );
    const y =
      trayBounds.y < area.y + area.height / 2
        ? Math.round(trayBounds.y + trayBounds.height + 6)
        : Math.round(trayBounds.y - winBounds.height - 6);

    win.setPosition(x, clamp(y, area.y + 8, area.y + area.height - winBounds.height - 8), false);
  }

  togglePopover(): void {
    const win = this.ensurePopover();
    if (!win) {
      this.onOpenRoute("/control-room");
      return;
    }
    if (win.isVisible()) {
      win.hide();
      return;
    }
    this.positionPopover(win);
    this.pushPopoverState();
    win.show();
    win.focus();
    void this.refresh();
  }

  hidePopover(): void {
    if (this.popover && !this.popover.isDestroyed() && this.popover.isVisible()) {
      this.popover.hide();
    }
  }

  openRouteFromPopover(route: string): void {
    this.hidePopover();
    const safeRoute = route.startsWith("/") ? route : "/control-room";
    this.onOpenRoute(safeRoute);
  }

  private pushPopoverState(): void {
    if (!this.popover || this.popover.isDestroyed()) return;
    try {
      this.popover.webContents.send("cr:tray-state", this.state);
    } catch {
      // Ignore send errors before DOM ready.
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.popover && !this.popover.isDestroyed()) {
      this.popover.close();
      this.popover = null;
    }
    if (this.tray && !this.tray.isDestroyed()) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

export function isAppPackagedOrReady(): boolean {
  return app.isReady();
}
