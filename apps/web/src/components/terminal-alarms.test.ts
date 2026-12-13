import { afterEach, describe, expect, it } from "vitest";
import type { PackageView, Run } from "../api/types.js";
import { ALARM_KINDS, SHELVE_MS, ackKey, activeAlarms, annunciate, readShelved, writeShelved } from "./terminal-alarms.js";

describe("the alarm list", () => {
  it("is short, and every entry names a level, one action and why it deserves attention", () => {
    const kinds = Object.entries(ALARM_KINDS);
    // A list that grows past this is no longer a list a person can hold in their head.
    expect(kinds.length).toBeLessThanOrEqual(6);
    for (const [id, k] of kinds) {
      expect(["alarm", "alert"], id).toContain(k.level);
      expect(k.action.label.length, id).toBeGreaterThan(0);
      expect(k.action.label.split(" ").length, id).toBeLessThanOrEqual(3);
      expect(k.reason.length, id).toBeGreaterThan(30);
    }
  });

  it("raises an alarm only for work that has stopped until the person acts", () => {
    for (const [id, k] of Object.entries(ALARM_KINDS)) {
      if (k.level === "alarm") expect(k.reason, id).toMatch(/until|nothing moves|goes nowhere|does no more/);
    }
  });
});

const run = (over: Partial<Run>): Run =>
  ({ id: "r1", role: "author", status: "succeeded", queued_at: "2026-12-11T00:00:00Z", ...over }) as Run;

const view = (over: Partial<PackageView> = {}): PackageView =>
  ({ package: { id: "WP-1", status: "drafting" }, runs: [], ...over }) as unknown as PackageView;

const question = {
  package_id: "WP-1",
  revision: 1,
  round: 1,
  run_id: "r1",
  asked_at: "2026-12-11T00:05:00Z",
  question: "Pin PostgreSQL 16 or 17?",
  options: [{ label: "16" }, { label: "17" }],
};

describe("activeAlarms", () => {
  it("is quiet when all is normal", () => {
    expect(activeAlarms({ view: view({ runs: [run({ status: "running" })] }), shell: "live", agentName: "Claude Code", usage: { text: "5h 40%", level: "ok", resets: null } })).toEqual([]);
  });

  it("raises the agent's question, not while a run is still going", () => {
    const asked = activeAlarms({ view: view({ question } as Partial<PackageView>), shell: "live", agentName: "Claude Code" });
    expect(asked).toMatchObject([{ id: "question", level: "alert", text: "Claude Code is asking: Pin PostgreSQL 16 or 17?", since: Date.parse(question.asked_at) }]);
    const busy = activeAlarms({ view: view({ question, runs: [run({ status: "queued" })] } as Partial<PackageView>), shell: "live", agentName: "Claude Code" });
    expect(busy).toEqual([]);
  });

  it("raises a run that ended without a result, a lost shell, a failed check and usage running out", () => {
    const v = view({
      runs: [run({ id: "a", status: "failed", finished_at: "2026-12-11T00:10:00Z" }), run({ id: "c", role: "pre-check", status: "succeeded", queued_at: "2026-11-01T00:00:00Z", finished_at: "2026-12-11T00:08:00Z" })],
      pre_check: { outcome: "fail", findings: [{}, {}, {}] },
    } as unknown as Partial<PackageView>);
    const got = activeAlarms({ view: v, shell: "failed", shellLostAt: 5, agentName: "Codex", usage: { text: "5h 91%", level: "warn", resets: "4:10 PM" }, usageSince: 7 });
    expect(got.map((a) => [a.id, a.level, a.text])).toEqual([
      ["run-stalled", "alarm", "Codex could not finish"],
      ["shell-lost", "alert", "This terminal lost its shell"],
      ["check-failed", "alert", "The check found 3 problems"],
      ["usage", "alert", "Usage nearly used up: 5h 91%"],
    ]);
    // Each condition keeps the same start time from one look to the next, so acknowledging it holds.
    expect(got.find((a) => a.id === "check-failed")!.since).toBe(Date.parse("2026-12-11T00:08:00Z"));
    expect(activeAlarms({ view: v, shell: "failed", shellLostAt: 5, agentName: "Codex" }).map(ackKey)).toEqual(
      activeAlarms({ view: v, shell: "failed", shellLostAt: 5, agentName: "Codex" }).map(ackKey),
    );
  });

  it("raises nothing for a shell that never opened (a card with no folder): that is information, not an alarm", () => {
    expect(activeAlarms({ view: view(), shell: "refused", agentName: "Codex" })).toEqual([]);
  });

  it("takes its levels from the one severity rule: red only for stuck work, amber when a person must act", () => {
    expect(ALARM_KINDS["run-stalled"].level).toBe("alarm");
    for (const id of ["question", "shell-lost", "check-failed", "usage"] as const) expect(ALARM_KINDS[id].level, id).toBe("alert");
  });

  it("leaves a finished card's failed check alone", () => {
    const v = view({ package: { id: "WP-1", status: "accepted" }, pre_check: { outcome: "fail", findings: [] } } as unknown as Partial<PackageView>);
    expect(activeAlarms({ view: v, shell: "live", agentName: "Codex" })).toEqual([]);
  });
});

describe("annunciate", () => {
  const raised = [
    { id: "usage" as const, level: "alert" as const, text: "u", since: 1, action: ALARM_KINDS.usage.action },
    { id: "shell-lost" as const, level: "alarm" as const, text: "s", since: 30, action: ALARM_KINDS["shell-lost"].action },
    { id: "question" as const, level: "alarm" as const, text: "q", since: 20, action: ALARM_KINDS.question.action },
  ];

  it("puts alarms before alerts, oldest first, and marks the first alarm of several", () => {
    const shown = annunciate(raised, new Set(), {}, 100);
    expect(shown.map((a) => [a.id, a.firstOut])).toEqual([
      ["question", true],
      ["shell-lost", false],
      ["usage", false],
    ]);
    expect(annunciate(raised.slice(0, 2), new Set(), {}, 100).every((a) => !a.firstOut)).toBe(true);
  });

  it("keeps an acknowledged one, steady, until its condition clears; a new occurrence flashes again", () => {
    const acked = new Set([ackKey(raised[2]!)]);
    expect(annunciate(raised, acked, {}, 100).find((a) => a.id === "question")!.acknowledged).toBe(true);
    expect(annunciate([{ ...raised[2]!, since: 99 }], acked, {}, 100)[0]!.acknowledged).toBe(false);
  });

  it("shelves alerts for a while, never alarms", () => {
    const shelved = { usage: 100 + SHELVE_MS, question: 100 + SHELVE_MS };
    expect(annunciate(raised, new Set(), shelved, 100).map((a) => a.id)).toEqual(["question", "shell-lost"]);
    expect(annunciate(raised, new Set(), shelved, 101 + SHELVE_MS).map((a) => a.id)).toContain("usage");
  });
});

describe("a blocking question", () => {
  it("stays amber and can never be shelved: the run waits on it", () => {
    expect(ALARM_KINDS.question.level).toBe("alert");
    expect(ALARM_KINDS.question.shelvable).toBe(false);
    const view = { question: { question: "Which?", asked_at: "2026-12-13T10:00:00Z" }, runs: [], package: { revision: 1, status: "draft" } };
    const raised = activeAlarms({ view: view as never, shell: "live", agentName: "Claude Code" });
    expect(raised[0]).toMatchObject({ id: "question", level: "alert", shelvable: false });
    expect(annunciate(raised, new Set(), { question: Date.now() + SHELVE_MS }).map((a) => a.id)).toEqual(["question"]);
  });
});

describe("shelving storage", () => {
  afterEach(() => localStorage.clear());
  it("keeps only shelves that have not run out", () => {
    writeShelved({ usage: 500, "check-failed": 50 });
    expect(readShelved(100)).toEqual({ usage: 500 });
    localStorage.setItem("controlrod.terminal.shelved", "not json");
    expect(readShelved(100)).toEqual({});
  });
});
