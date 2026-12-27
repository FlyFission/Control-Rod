import { describe, expect, it } from "vitest";
import { daemonPresence, SILENT_AFTER_MS, withDaemonSeen } from "./daemon.js";
import { daemonNoticeText } from "../components/DaemonNotice.js";

const now = Date.parse("2026-11-21T12:00:00Z");
const at = (ms: number) => new Date(now - ms).toISOString();
const ready = [{ runtime: "claude", ready: true, login_checked: true }];

describe("daemonPresence", () => {
  it("is unknown until /runtimes is read", () => expect(daemonPresence(undefined, 0, now).state).toBe("unknown"));
  it("says no daemon has ever connected", () => {
    const p = daemonPresence({ runtimes: [] }, 0, now);
    expect(p.state).toBe("never");
    expect(daemonNoticeText(p)?.title).toMatch(/No run daemon has connected/);
  });
  it("is fine while the daemon reports", () => expect(daemonPresence({ reported_at: at(2000), runtimes: ready }, 1, now).state).toBe("ok"));
  it("says the daemon went silent when it stops reporting with a free slot", () => {
    expect(daemonPresence({ reported_at: at(SILENT_AFTER_MS + 1000), runtimes: ready }, 1, now).state).toBe("silent");
  });
  it("does not call a daemon silent while it runs an agent update", () => {
    const report = { reported_at: at(SILENT_AFTER_MS + 60_000), runtimes: ready, agent_update_request: { state: "running" } };
    expect(daemonPresence(report, 0, now).state).toBe("ok");
    expect(daemonPresence({ ...report, agent_update_request: { state: "done" } }, 0, now).state).toBe("silent");
  });
  it("does not cry wolf while every slot is busy", () => {
    expect(daemonPresence({ reported_at: at(SILENT_AFTER_MS + 1000), runtimes: ready }, 3, now).state).toBe("ok");
  });
  it("says when no agent is ready, with the daemon's reasons", () => {
    const p = daemonPresence({ reported_at: at(1000), runtimes: [{ runtime: "claude", ready: false, reason: "not signed in", login_checked: true }] }, 0, now);
    expect(p).toEqual({ state: "no-agent", reasons: ["claude: not signed in"] });
    expect(daemonNoticeText(p)?.detail).toMatch(/Claude Code or Codex/);
  });
  it("says only the practice agents are ready, not that no agent can run (#443)", () => {
    const practice = [{ runtime: "practice", ready: true, login_checked: true }, { runtime: "practice-check", ready: true, login_checked: true }];
    const claude = { runtime: "claude", ready: false, reason: "not signed in", login_checked: true };
    const p = daemonPresence({ reported_at: at(1000), runtimes: [claude, ...practice] }, 0, now);
    expect(p).toEqual({ state: "practice-only" });
    const text = daemonNoticeText(p);
    expect(text?.title).toBe("Only the practice agents are ready.");
    expect(text?.detail).toMatch(/open Setup/);
    // A real agent that is ready wins: no notice at all.
    expect(daemonPresence({ reported_at: at(1000), runtimes: [...ready, ...practice] }, 0, now).state).toBe("ok");
  });
  it("points native Windows at Ubuntu on WSL instead of asking for a sign-in", () => {
    const reason = "the agent sandbox is qualified on WSL2, native Linux and macOS, not on windows; run the qualification here (spikes/runtime-confinement) before it is offered";
    const text = daemonNoticeText({ state: "no-agent", reasons: [`claude: ${reason}`] });
    expect(text?.title).toBe("On Windows, agents run inside Ubuntu (WSL).");
    expect(text?.guide).toMatch(/install-windows/);
  });
});

describe("withDaemonSeen", () => {
  const report = { reported_at: "2026-12-13T10:00:00.000Z", runtimes: [{ runtime: "claude", ready: true }] };
  it("keeps the daemon present on the stream's claim time, without reading the report again", () => {
    const now = Date.parse("2026-12-13T10:01:00.000Z");
    expect(daemonPresence(report as never, 0, now).state).toBe("silent");
    const fresh = withDaemonSeen(report, "2026-12-13T10:00:58.000Z");
    expect(fresh?.reported_at).toBe("2026-12-13T10:00:58.000Z");
    expect(daemonPresence(fresh as never, 0, now).state).toBe("ok");
  });
  it("never makes a report older, and leaves a daemon that never reported alone", () => {
    expect(withDaemonSeen(report, "2026-12-13T09:00:00.000Z")).toBe(report);
    const never: { reported_at?: string; runtimes: unknown[] } = { runtimes: [] };
    expect(withDaemonSeen(never, "2026-12-13T10:00:00.000Z")).toBe(never);
  });
});
