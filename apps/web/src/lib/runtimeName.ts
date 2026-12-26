/**
 * A run's runtime as one short name: the same names the status bar uses (services/api/src/terminal-status.ts
 * runtimeName). Providers go by several names (anthropic, claude-code); readers, marks and the usage
 * gauge are keyed by this one. A name no one has mapped stays as it was written, lower-cased.
 */
export function runtimeName(provider: unknown): string {
  const p = String(provider ?? "").toLowerCase();
  if (p === "anthropic" || p === "claude" || p === "claude-code") return "claude";
  if (p === "openai" || p === "codex") return "codex";
  if (p === "agy" || p === "antigravity" || p === "gemini-cli") return "agy";
  if (p === "grok" || p === "xai" || p === "grok-cli") return "grok";
  return p;
}
