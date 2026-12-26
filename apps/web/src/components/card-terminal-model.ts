// The card terminal's own logic, kept apart from the view so it can be tested: what the person last
// typed (the pinned line at the top), and the status bar's segments (the same for every agent).
import type { UsageProvider } from "../api/types.js";
import { compactCount } from "./run-usage.js";

/** Escape sequences in typed input: arrows, function keys, bracketed-paste markers, focus reports. */
const ESCAPES = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[@-~]|[@-Z\\-_a-z])/g;

/**
 * Follows what the person types into the terminal and returns each line they send with Enter,
 * whether to a shell or to an agent's own screen. A line recalled from history (arrow keys) is not
 * visible in the typed keys, so the caller passes the line on screen to fall back on. The caller
 * keeps a sent line only once it shows on screen (shownOn), so a password typed at a prompt that
 * does not echo is never kept.
 */
export class InputTracker {
  private line = "";
  private recalled = false;

  /** True when nothing of the next line has been typed yet. */
  get empty(): boolean {
    return this.line === "" && !this.recalled;
  }

  /** Feeds typed data; returns the lines sent with Enter in it. */
  feed(data: string, screenLine: () => string = () => ""): string[] {
    const hadEscape = data.includes("\x1b");
    const plain = data.replace(ESCAPES, "");
    if (hadEscape && plain === "" && /\x1b[[O][AB]/.test(data)) {
      // Up or down: the shell shows a line from history that the typed keys do not hold.
      this.line = "";
      this.recalled = true;
      return [];
    }
    const sent: string[] = [];
    for (const ch of plain) {
      if (ch === "\r" || ch === "\n") {
        const text = (this.recalled ? screenLine() : this.line).trim();
        if (text) sent.push(text);
        this.line = "";
        this.recalled = false;
      } else if (ch === "\x7f" || ch === "\b") {
        this.line = this.line.slice(0, -1);
      } else if (ch === "\x15" || ch === "\x03") {
        // Ctrl-U clears the line; Ctrl-C abandons it.
        this.line = "";
        this.recalled = false;
      } else if (ch === "\t") {
        // Completion changes the line in ways the keys do not show: take it off the screen.
        this.recalled = true;
      } else if (ch >= " ") {
        this.line += ch;
      }
    }
    return sent;
  }
}

/** Whether a sent line shows on the screen line it was typed on: only echoed input is kept. */
export function shownOn(screenLine: string, text: string): boolean {
  const squash = (x: string) => x.replace(/\s+/g, " ").trim();
  const tail = squash(text.split("\n").pop() ?? "").slice(-30);
  return tail.length > 0 && squash(screenLine).includes(tail);
}

/**
 * Whether to keep a sent line: the screen shows it now, and did not already before it was typed
 * (at "[sudo] password for alice:" a password "alice" is on the line without being echoed).
 */
export function echoed(before: string, after: string, text: string): boolean {
  return shownOn(after, text) && !shownOn(before, text);
}

/** A shell prompt in front of a recalled line ("~/app $ ", "user@host:~% ", "❯ "), removed. */
export function withoutPrompt(line: string): string {
  const m = /^.*?(?:[$%#>❯➜»]|\])\s+(.*)$/.exec(line);
  return (m ? m[1]! : line).trim();
}

/** How long ago, briefly: "now", "4m", "2h". */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

export const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity",
  grok: "Grok",
  opencode: "opencode",
  omp: "Oh My Pi",
};

/** The usage providers' ids for an agent runtime. */
const USAGE_IDS: Record<string, string[]> = {
  claude: ["claude", "anthropic"],
  codex: ["codex", "openai"],
  agy: ["agy", "antigravity", "gemini"],
  grok: ["grok", "xai"],
  opencode: ["opencode"],
};

/** The fullest usage window of the agent's subscription, as "5h 42%" with its reset, or null. */
export function usageFor(runtime: string | undefined, providers: readonly UsageProvider[] | undefined): { text: string; resets: string | null; level: "ok" | "warn" | "full" } | null {
  if (!runtime || !providers) return null;
  const ids = USAGE_IDS[runtime] ?? [runtime];
  const p = providers.find((x) => ids.includes(String(x.id)));
  const w = p?.windows.slice().sort((a, b) => b.used_percent - a.used_percent)[0];
  if (!w) return null;
  const name = w.window_minutes ? windowName(w.window_minutes) : w.id.replace(/_/g, " ");
  const used = Math.round(w.used_percent);
  return {
    text: `${name} ${used}%`,
    resets: w.resets_at ? new Date(w.resets_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null,
    level: w.status === "rejected" || used >= 100 ? "full" : w.status === "warning" || used >= 80 ? "warn" : "ok",
  };
}

function windowName(minutes: number): string {
  if (minutes % 10080 === 0) return `${minutes / 10080}w`;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/** The run's state in a few words. */
export function runWords(role: string, status: string, short = false): string {
  const who = role === "pre-check" ? "check" : role === "intake" ? "planning" : "author";
  const how: Record<string, string> = { queued: "waiting", running: "running", succeeded: "done", failed: "failed", stopped: "stopped", lost: "lost" };
  return short ? (how[status] ?? status) : `${who} ${how[status] ?? status}`;
}

/** Tokens briefly: 84k, 1.2M. */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** The context segment: "ctx 22% of 272k" when the window is known, else "ctx 84k". */
export function contextWords(used: number | null, limit: number | null): { text: string; level: "ok" | "warn" | "full" } | null {
  if (!used) return null;
  if (!limit) return { text: `ctx ${tokens(used)}`, level: "ok" };
  const pct = Math.round((used / limit) * 100);
  return { text: `ctx ${pct}% of ${tokens(limit)}`, level: pct >= 90 ? "full" : pct >= 70 ? "warn" : "ok" };
}

/** The agent's own usage windows (Codex reports them), as the status bar shows the fullest. */
export function liveUsage(limits: readonly { name: string; used_percent: number; resets_at: string | null }[] | undefined): { text: string; resets: string | null; level: "ok" | "warn" | "full" } | null {
  const w = limits?.slice().sort((a, b) => b.used_percent - a.used_percent)[0];
  if (!w) return null;
  const used = Math.round(w.used_percent);
  return {
    text: `${w.name} ${used}%`,
    resets: w.resets_at ? new Date(w.resets_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null,
    level: used >= 100 ? "full" : used >= 80 ? "warn" : "ok",
  };
}

/** The model to show for the card's agent: what it reported or was asked for, never the word "default". */
export function modelName(model: string | null | undefined): string | null {
  const m = model?.trim();
  return m && !/^(any|default)$/i.test(m) ? m : null;
}

/** The card run's tokens for the status bar ("15.5k tok", with the split on hover), or null when none were reported. */
export function runTokenWords(t: { input: number | null; output: number | null; cached: number | null } | null | undefined): { text: string; title: string } | null {
  if (!t || (t.input === null && t.output === null)) return null;
  const total = (t.input ?? 0) + (t.output ?? 0);
  const parts = [t.input !== null && `${compactCount(t.input)} in`, t.output !== null && `${compactCount(t.output)} out`, t.cached !== null && t.cached > 0 && `${compactCount(t.cached)} cached`].filter(Boolean);
  return { text: `${compactCount(total)} tok`, title: `Tokens the agent reported for this run: ${parts.join(", ")}` };
}

/**
 * What the status bar gives up when it is short of room. Pieces leave in a fixed order, one more at each
 * step, until the rest fits: the size first, then the folder, then the reset time beside the usage window
 * (the window itself stays a little longer), then the usage window, then the run's token count, then its model, and last the word for its role ("running" for "author running"). The state, the branch and the agent's name and run state are never on this list:
 * they stay, and shrink with an ellipsis before anything else leaves.
 */
export const BAR_STEPS = ["size", "folder", "resets", "usage", "tokens", "model", "role"] as const;
export type BarPiece = (typeof BAR_STEPS)[number];

/** Which pieces are shown once `dropped` of them (from the front of BAR_STEPS) have given way. */
export function barPieces(dropped: number): Record<BarPiece, boolean> {
  const shown = (p: BarPiece) => BAR_STEPS.indexOf(p) >= dropped;
  return { size: shown("size"), folder: shown("folder"), resets: shown("resets"), usage: shown("usage"), tokens: shown("tokens"), model: shown("model"), role: shown("role") };
}
