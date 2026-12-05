import type { AgentId } from "./agents.js";

/**
 * Each built-in agent's own mark, so a person recognises who sits in a seat at a glance.
 *
 * The vectors are Lobe Icons (@lobehub/icons-static-svg 1.106.0, MIT, Copyright (c) LobeHub), copied
 * unchanged apart from the fixed 1em size and inline layout style attributes. The names and logos belong to their owners;
 * Control Rod uses them only to say which product sits in a seat and is not affiliated with or
 * endorsed by any of them (public/agent-marks/README.md). Colour marks are drawn in the vendor's own
 * colours; the single-colour marks are drawn in the text colour, as their owners ship them in black or
 * white. To swap or remove a mark, change this map; nothing else names the files.
 */
export interface AgentMark {
  src: string;
  /** Drawn as a single-colour mask in the current text colour, not as an image in its own colours. */
  mono: boolean;
  /**
   * The vendor's own main colour, used to tint what belongs to that agent (a card terminal's frame).
   * Taken from the mark itself where it has one; xAI and opencode ship black-and-white marks, so theirs
   * is a light and a mid neutral that stay apart on the dark theme.
   */
  color: string;
}

export const AGENT_MARKS: Readonly<Record<AgentId, AgentMark>> = {
  claude: { src: "/agent-marks/claude.svg", mono: false, color: "#D97757" },
  codex: { src: "/agent-marks/codex.svg", mono: false, color: "#7A9DFF" },
  agy: { src: "/agent-marks/agy.svg", mono: false, color: "#3186FF" },
  grok: { src: "/agent-marks/grok.svg", mono: true, color: "#E8EAED" },
  opencode: { src: "/agent-marks/opencode.svg", mono: true, color: "#9AA1AB" },
};

export function markOf(id: string): AgentMark | undefined {
  return (AGENT_MARKS as Record<string, AgentMark>)[id];
}
