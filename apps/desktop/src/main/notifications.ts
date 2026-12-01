// Native OS notification bridge for "a card needs you" arrivals.
// Replaces any prior inbox notification so rapid arrivals never flood Notification Center, and
// focuses the Control Rod window on click.

export interface DesktopNotificationPayload {
  title: string;
  body: string;
  route?: string;
  key?: string;
}

export interface NativeNotificationHandle {
  show(): void;
  close(): void;
  on(event: "click", listener: () => void): void;
}

export interface NotificationFactory {
  isSupported(): boolean;
  create(options: { title: string; body: string; silent?: boolean }): NativeNotificationHandle;
}

export interface ControlRoomScramState {
  active: boolean;
  drill: boolean;
}

export interface ControlRoomLowestReserve {
  provider_id: string;
  window_id: string;
  left_percent: number;
  resets_at?: string;
  tone: "ok" | "needs" | "stuck";
  ahead_of_pace: boolean;
}

export interface ControlRoomProviderSummary {
  id: string;
  left_percent: number | null;
  resets_at?: string;
  tone: "ok" | "needs" | "stuck";
  paused: boolean;
}

export interface ControlRoomLocalInference {
  engine: string;
  status: string;
  model_id?: string;
  tg_tps?: number;
  pp_tps?: number;
  ttft_ms?: number;
  kv_cache_hit_ratio?: number;
  memory_mb?: number;
  active_streams?: number;
}

export interface ControlRoomSummary {
  read_at: string;
  scram: ControlRoomScramState;
  waiting_on_you: number;
  active_runs: number;
  held_cards: number;
  lowest_reserve?: ControlRoomLowestReserve;
  providers: ControlRoomProviderSummary[];
  local_inference?: ControlRoomLocalInference;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini CLI",
  agy: "Antigravity",
  cursor: "Cursor",
  copilot: "GitHub Copilot",
  opencode: "opencode",
  "opencode-go": "opencode Go",
  grok: "Grok CLI",
  amp: "Amp",
  kiro: "Kiro",
  factory: "Factory Droid",
  windsurf: "Windsurf",
  kilo: "Kilo Code",
  warp: "Warp",
  mistral: "Mistral Vibe",
  zed: "Zed",
  devin: "Devin",
};

export function formatProviderName(id: string): string {
  return PROVIDER_DISPLAY_NAMES[id] ?? id;
}

/**
 * Evaluates edge-triggered, quiet operator alerts across two successive ControlRoomSummary
 * snapshots. First snapshot (`prev === null`) establishes the baseline and emits nothing.
 */
export function evaluateQuotaAlerts(
  prev: ControlRoomSummary | null,
  next: ControlRoomSummary | null,
): DesktopNotificationPayload[] {
  if (!prev || !next) return [];

  const alerts: DesktopNotificationPayload[] = [];
  const activeShift = next.active_runs > 0 || next.held_cards > 0;

  // 1. Lowest reserve threshold crossings (<= 20% and <= 5%), only when work is active or held.
  const nextLow = next.lowest_reserve;
  const prevLow = prev.lowest_reserve;
  if (activeShift && nextLow) {
    const nextPct = nextLow.left_percent;
    const prevPct = prevLow ? prevLow.left_percent : 100;
    const name = formatProviderName(nextLow.provider_id);
    if (nextPct <= 5 && prevPct > 5) {
      alerts.push({
        title: `${name} margin critical (${Math.round(nextPct)}% left)`,
        body: "Reserve dropped to 5% or below while runs are active or held.",
        route: "/control-room",
      });
    } else if (nextPct <= 20 && prevPct > 20) {
      alerts.push({
        title: `${name} margin low (${Math.round(nextPct)}% left)`,
        body: "Reserve dropped to 20% or below on an active shift.",
        route: "/control-room",
      });
    }
  }

  // 2. Refueling complete: held cards dropped after a reserve reset / recovery.
  const reserveRecovered =
    (prevLow && !nextLow) ||
    (prevLow && nextLow && nextLow.left_percent > prevLow.left_percent) ||
    prev.providers.some((p) => {
      const n = next.providers.find((cand) => cand.id === p.id);
      if (!n) return false;
      const pLeft = p.left_percent ?? 0;
      const nLeft = n.left_percent ?? 0;
      return nLeft > pLeft || (p.resets_at && n.resets_at && p.resets_at !== n.resets_at);
    });
  if (next.held_cards < prev.held_cards && reserveRecovered) {
    const resumed = prev.held_cards - next.held_cards;
    alerts.push({
      title: "Refueling complete — held cards resumed",
      body: `${resumed} held ${resumed === 1 ? "card" : "cards"} resumed after reserve reset.`,
      route: "/control-room",
    });
  }

  // 3. Burn-rate ahead-of-pace edge transition on an active shift.
  if (activeShift && nextLow?.ahead_of_pace && !prevLow?.ahead_of_pace) {
    const name = formatProviderName(nextLow.provider_id);
    alerts.push({
      title: `${name} burn rate ahead of pace`,
      body: `At current pace, reserve (${Math.round(nextLow.left_percent)}% left) may run out before reset.`,
      route: "/control-room",
    });
  }

  return alerts;
}

function safeClose(handle: NativeNotificationHandle): void {
  try {
    handle.close();
  } catch {
    // Ignore OS notification close errors.
  }
}

export class DesktopNotifier {
  private active: NativeNotificationHandle | null = null;
  private readonly keyed = new Map<string, NativeNotificationHandle>();
  private readonly factory: NotificationFactory;
  private readonly onActivate: (route: string) => void;

  constructor(factory: NotificationFactory, onActivate: (route: string) => void) {
    this.factory = factory;
    this.onActivate = onActivate;
  }

  notify(payload: DesktopNotificationPayload): boolean {
    if (!this.factory.isSupported()) return false;
    const title = payload.title.trim();
    const body = payload.body.trim();
    if (!title) return false;

    const route = payload.route && payload.route.startsWith("/") ? payload.route : "/inbox";
    const key = payload.key?.trim() || undefined;

    if (key !== undefined) {
      this.retract(key);
      const handle = this.factory.create({ title, body });
      this.keyed.set(key, handle);
      handle.on("click", () => {
        this.onActivate(route);
        if (this.keyed.get(key) === handle) {
          this.retract(key);
        }
      });
      handle.show();
      return true;
    }

    this.closeUnkeyed();
    const handle = this.factory.create({ title, body });
    this.active = handle;
    handle.on("click", () => {
      this.onActivate(route);
      if (this.active === handle) {
        this.closeUnkeyed();
      }
    });
    handle.show();
    return true;
  }

  retract(key: string): boolean {
    const normalized = key.trim();
    if (!normalized) return false;
    const handle = this.keyed.get(normalized);
    if (!handle) return false;
    this.keyed.delete(normalized);
    safeClose(handle);
    return true;
  }

  close(): void {
    this.closeUnkeyed();
    for (const handle of this.keyed.values()) {
      safeClose(handle);
    }
    this.keyed.clear();
  }

  private closeUnkeyed(): void {
    if (!this.active) return;
    const handle = this.active;
    this.active = null;
    safeClose(handle);
  }
}
