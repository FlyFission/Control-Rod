import { useEffect, useState, useSyncExternalStore } from "react";
import { daemonSeenAt, liveFallback, subscribeDaemonSeen } from "./live.js";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { RuntimeStatus } from "../api/types.js";
import { isPracticeRuntime } from "./practice.js";

/**
 * Whether a run daemon is answering, from what the control plane already records: the daemon reports
 * its runtimes with every claim (`GET /runtimes` `reported_at`), and it claims every few seconds while
 * it has a free slot. Found by the live break and persona passes: with no daemon, or one that died,
 * the board gave no sign that nothing could run.
 */
export type DaemonPresence =
  | { state: "ok" }
  | { state: "unknown" }
  | { state: "never" }
  | { state: "silent"; since: string }
  | { state: "practice-only" }
  | { state: "no-agent"; reasons: string[] };

/** A daemon with a free slot claims every 2 s (daemon PollInterval); this long without a report means it is gone. */
export const SILENT_AFTER_MS = 20_000;
/** `pnpm cr start` runs three at once; while that many run, a healthy daemon stops claiming. */
const DEFAULT_PARALLEL = 3;

export function daemonPresence(
  report: { reported_at?: string; runtimes: RuntimeStatus[]; agent_update_request?: { state: string } | undefined } | undefined,
  running: number,
  now: number,
): DaemonPresence {
  if (report === undefined) return { state: "unknown" };
  if (!report.reported_at) return { state: "never" };
  const age = now - Date.parse(report.reported_at);
  // A daemon running an agent update claims nothing until it is done; the Agent updates panel says
  // so, and the control plane gives the update up if the daemon never answers.
  const updating = report.agent_update_request?.state === "running";
  if (age > SILENT_AFTER_MS && running < DEFAULT_PARALLEL && !updating) return { state: "silent", since: report.reported_at };
  // The practice agents are built in and always ready; they run only the practice project, never real work.
  const real = report.runtimes.filter((r) => !isPracticeRuntime(r.runtime));
  if (real.some((r) => r.ready)) return { state: "ok" };
  if (report.runtimes.some((r) => r.ready)) return { state: "practice-only" };
  const agents = real.filter((r) => r.runtime !== "fake");
  return { state: "no-agent", reasons: agents.map((r) => `${r.runtime}: ${r.reason ?? "not ready"}`) };
}

/**
 * The report with the daemon's last claim time as fresh as the stream knows it: GET /runtimes'
 * reported_at is the time of the daemon's last claim, and the stream's heartbeat carries the same
 * time between reads (services/api/src/live-frames.ts), so the report is not read again only to
 * learn that the daemon is still there.
 */
export function withDaemonSeen<T extends { reported_at?: string }>(report: T | undefined, seenAt: string | undefined): T | undefined {
  if (!report || !seenAt || !report.reported_at || Date.parse(seenAt) <= Date.parse(report.reported_at)) return report;
  return { ...report, reported_at: seenAt };
}

/**
 * Says whether work can run, from `/runtimes`: read again when the stream says the daemon's report
 * changed, with the daemon's last claim time from the stream's heartbeat (every 5 s when the stream
 * is not live). `running` is how many runs are running now.
 */
export function useDaemonPresence(running: number): DaemonPresence {
  const q = useQuery({ queryKey: ["runtimes"], queryFn: () => api.runtimes(), refetchInterval: () => liveFallback(5_000) });
  const seen = useSyncExternalStore(subscribeDaemonSeen, daemonSeenAt, daemonSeenAt);
  // A report that stops changing is the signal, and an unchanged answer does not re-render, so tick.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  return daemonPresence(withDaemonSeen(q.data, seen), running, now);
}
