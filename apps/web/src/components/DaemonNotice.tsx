import { Link } from "@tanstack/react-router";
import { type DaemonPresence, useDaemonPresence } from "../lib/daemon.js";

/** The three-step Windows guide on the website. */
export const WINDOWS_GUIDE = "https://flyfission.github.io/Control-Rod/docs/install-windows/";

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The words for a presence that stops work; null when work can run (or it is not known yet). */
export function daemonNoticeText(p: DaemonPresence): { title: string; detail: string; guide?: string } | null {
  switch (p.state) {
    case "never":
      return {
        title: "No run daemon has connected yet, so no agent can start.",
        detail: "Start Control Rod with pnpm cr start on this machine; it starts the daemon too. Cards wait in Ready until then.",
      };
    case "silent":
      return {
        title: `The run daemon has not answered since ${clock(p.since)}.`,
        detail: "Runs cannot start or report until it is back. Restart Control Rod with pnpm cr start; a run that was going is marked lost and can be run again.",
      };
    case "practice-only":
      return {
        title: "Only the practice agents are ready.",
        detail: "They run the practice project. For your own work, open Setup to install or sign in to Claude Code or Codex.",
      };
    case "no-agent":
      // Native Windows opens the workspace; agents run inside Ubuntu on WSL (QualifiedPlatform in the daemon).
      if (p.reasons.some((r) => /not on windows/i.test(r)))
        return {
          title: "On Windows, agents run inside Ubuntu (WSL).",
          detail: "This window is for browsing and planning. To run cards, install Control Rod inside Ubuntu.",
          guide: WINDOWS_GUIDE,
        };
      return {
        title: "No agent is ready, so cards can't run.",
        detail: `Open Setup to install or sign in to Claude Code or Codex.${p.reasons.length ? ` (${p.reasons.join("; ")})` : ""}`,
      };
    default:
      return null;
  }
}

export function DaemonNotice({ running }: { running: number }) {
  const text = daemonNoticeText(useDaemonPresence(running));
  if (text === null) return null;
  return (
    <div className="daemon-notice" role="status">
      <strong>{text.title}</strong> <span>{text.detail}</span>{" "}
      {text.guide ? (
        <a href={text.guide} target="_blank" rel="noreferrer">
          Windows guide
        </a>
      ) : (
        <Link to="/setup">Open Setup</Link>
      )}
    </div>
  );
}
