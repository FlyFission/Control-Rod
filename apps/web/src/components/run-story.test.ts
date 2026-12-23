import { describe, expect, it } from "vitest";
import type { NormalizedEvent } from "../api/types.js";
import {
  SKIPPED_NOTICE_AT,
  buildRunStory,
  closingUsageText,
  commandName,
  durationText,
  groupSummary,
  mergeRepeats,
  onlySkipped,
  skippedText,
  statusOf,
  storyTotals,
  tickText,
} from "./run-story.js";
import { sampleRun } from "./run-story-fixture.js";

const events = (opts?: Parameters<typeof sampleRun>[0]) => sampleRun(opts) as unknown as { seq: number; event: NormalizedEvent }[];
const ev = (seq: number, e: Record<string, unknown>) => ({ seq, event: { at: "2026-12-08T14:00:00Z", ...e } as unknown as NormalizedEvent });

describe("commandName", () => {
  it.each([
    ["Run: node", "node"],
    ["Run: cat", "cat"],
    ["Run: ./gradlew", "./gradlew"],
    ["Run: mod", "mod"],
    ["Run: null", null],
    ["Run: ", null],
    ["Run: .", null],
    ["Run: ..", null],
    ["Run: FOO=bar", null],
    ["Run: GOTELEMETRYoff", null],
    ["Run: GOFLAGS", null],
    ["Run: -rf", null],
    ["Run:", null],
  ])("%s reads as %s", (label, want) => {
    expect(commandName(label)).toBe(want);
  });

  it("says a shell command where the word is junk", () => {
    expect(tickText({ label: "Run: null" })).toBe("Run a shell command");
    expect(tickText({ label: "Run: node" })).toBe("Run: node");
    expect(tickText({ label: "Edit: run.mjs" })).toBe("Edit: run.mjs");
  });
});

describe("permission wording", () => {
  it("is one plain sentence with no jargon", () => {
    expect(skippedText({ label: "Run: cat" })).toBe("Skipped: cat. It needed your permission, and an agent running on its own cannot ask.");
    expect(skippedText({ label: "Run: GOTELEMETRYoff" })).toBe("Skipped: a shell command. It needed your permission, and an agent running on its own cannot ask.");
    expect(skippedText({ label: "Edit: a.go" })).toMatch(/^Skipped: Edit: a\.go\. It needed your permission/);
    expect(skippedText({ label: "Run: cat" })).not.toMatch(/print mode/i);
  });
});

describe("buildRunStory", () => {
  it("makes each sentence the head of a group, with steps before the first in their own", () => {
    const s = buildRunStory(events());
    expect(s.groups[0]!.said).toBeUndefined();
    expect(s.groups[0]!.ticks.map((t) => t.label)).toEqual(["Search files", "Read: adapter_test.go"]);
    expect(s.groups[1]!.said?.text).toMatch(/^Writing a reproducer/);
    expect(s.groups.filter((g) => g.said).length).toBe(5);
    expect(s.latest).toMatch(/^Web: 1604 of 1604/);
  });

  it("keeps no usage line between steps, and one closing total only from the run's own count", () => {
    const running = buildRunStory(events());
    expect(running.usage).toBeUndefined();
    const done = buildRunStory(events({ finished: true }));
    expect(done.usage).toEqual({ total: 412 + 61_300 + 1_140_000, cached: 1_140_000 });
    expect(closingUsageText(done.usage!)).toBe("Used 1.2M tokens in all, most of them cached.");
    expect(done.ended).toBe("The run ended.");
    // Input counts the cached part already: it is not added a second time.
    const whole = buildRunStory([ev(1, { kind: "usage", input_tokens: 1_000, output_tokens: 50, cached_tokens: 900, cumulative: true })]);
    expect(whole.usage).toEqual({ total: 1_050, cached: 900 });
    const all = JSON.stringify(done.groups);
    expect(all).not.toMatch(/Used \d+ input/);
    expect(all).not.toMatch(/output tokens/);
  });

  it("folds a refusal into the failed step with the same label, never as a second line", () => {
    const s = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: cat", call_id: "a" }),
      ev(2, { kind: "tool_end", tool: "Bash", call_id: "a", ok: false }),
      ev(3, { kind: "permission_request", tool: "Bash", summary: "Run: cat" }),
    ]);
    const ticks = s.groups[0]!.ticks;
    expect(ticks).toHaveLength(1);
    expect(statusOf(ticks[0]!)).toBe("skipped");
    expect(storyTotals(s)).toEqual({ steps: 1, failed: 0, skipped: 1 });
  });

  it("folds a refusal that arrives before the failure, and gives it up if the step then succeeds", () => {
    const early = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: cat", call_id: "a" }),
      ev(2, { kind: "permission_request", tool: "Bash", summary: "Run: cat" }),
      ev(3, { kind: "tool_end", tool: "Bash", call_id: "a", ok: false }),
    ]);
    expect(storyTotals(early)).toEqual({ steps: 1, failed: 0, skipped: 1 });
    const granted = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: cat", call_id: "a" }),
      ev(2, { kind: "permission_request", tool: "Bash", summary: "Run: cat" }),
      ev(3, { kind: "tool_end", tool: "Bash", call_id: "a", ok: true }),
    ]);
    expect(storyTotals(granted)).toEqual({ steps: 1, failed: 0, skipped: 0 });
  });

  it("does not spend one tool step on two refusals", () => {
    const s = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: null", call_id: "a" }),
      ev(2, { kind: "tool_end", tool: "Bash", call_id: "a", ok: false }),
      ev(3, { kind: "permission_request", tool: "Bash", summary: "Run: null" }),
      ev(4, { kind: "permission_request", tool: "Bash", summary: "Run: null" }),
    ]);
    expect(storyTotals(s)).toEqual({ steps: 2, failed: 0, skipped: 2 });
  });

  it("carries the error text a failed step reports, clipped", () => {
    const s = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: go", call_id: "a" }),
      ev(2, { kind: "tool_end", tool: "Bash", call_id: "a", ok: false, text: "x".repeat(500) }),
    ]);
    const t = s.groups[0]!.ticks[0]!;
    expect(statusOf(t)).toBe("failed");
    expect(t.error!.length).toBeLessThan(260);
    expect(t.error!.endsWith("…")).toBe(true);
  });

  it("is total: nothing, only usage, and a result with no call all give a story", () => {
    expect(buildRunStory([]).groups).toEqual([]);
    expect(buildRunStory([ev(1, { kind: "usage", input_tokens: 1 })]).groups).toEqual([]);
    const s = buildRunStory([ev(1, { kind: "tool_end", tool: "Bash", ok: true })]);
    expect(s.groups[0]!.ticks[0]!.label).toBe("Bash finished");
  });

  it("keeps errors, notices and dropped counts as notes on the group they came in", () => {
    const s = buildRunStory([ev(1, { kind: "message", text: "Trying." }), ev(2, { kind: "error", text: "It broke" }), ev(3, { kind: "dropped", dropped: 4 })]);
    expect(s.groups[0]!.notes.map((n) => n.text)).toEqual(["It broke", "4 events were not kept. The raw log has everything."]);
    expect(s.dropped).toBe(4);
  });
});

describe("mergeRepeats", () => {
  it("shows consecutive identical ticks once, with a count, and keeps failures apart", () => {
    const s = buildRunStory(events({ rounds: 1 }));
    const g = s.groups.find((x) => x.said?.text.startsWith("Two of the five"))!;
    const rows = mergeRepeats(g.ticks);
    expect(rows[0]).toMatchObject({ text: "Read: adapter_0.go", count: 1 });
    expect(rows.find((r) => r.text === "Run: node")).toMatchObject({ count: 8, status: "ok" });
    expect(rows.find((r) => r.text === "Run: mod")).toMatchObject({ status: "failed", error: "go: updates to go.mod needed" });
  });

  it("merges five searches in a row and shows a running step as running, or unreported once the run is over", () => {
    const s = buildRunStory(events({ rounds: 1 }));
    const g = s.groups.find((x) => x.said?.text.startsWith("Writing a reproducer"))!;
    expect(mergeRepeats(g.ticks).filter((r) => r.text === "Search files")).toHaveLength(1);
    const open = buildRunStory([ev(1, { kind: "tool_start", tool: "Bash", summary: "Run: node", call_id: "a" })]).groups[0]!;
    expect(mergeRepeats(open.ticks)[0]!.status).toBe("running");
    expect(mergeRepeats(open.ticks, true)[0]!.status).toBe("unknown");
  });

  it("merges refusals with the same wording into one counted row", () => {
    const refusals = Array.from({ length: 3 }, (_, i) => [
      ev(i * 3 + 1, { kind: "tool_start", tool: "Bash", summary: "Run: null", call_id: `c${i}` }),
      ev(i * 3 + 2, { kind: "tool_end", tool: "Bash", call_id: `c${i}`, ok: false }),
      ev(i * 3 + 3, { kind: "permission_request", tool: "Bash", summary: "Run: null" }),
    ]).flat();
    const rows = mergeRepeats(buildRunStory(refusals).groups[0]!.ticks);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ count: 3, status: "skipped" });
  });
});

describe("groupSummary", () => {
  it("says what was done, how much failed and how much was skipped", () => {
    const s = buildRunStory(events());
    const first = s.groups[1]!;
    expect(groupSummary(first.ticks)).toBe("7 steps: searched once, ran mkdir · 4 skipped (needed permission)".replace("7 steps", `${first.ticks.length} steps`));
    const fix = s.groups.find((g) => g.said?.text.startsWith("Shell env-var"))!;
    expect(groupSummary(fix.ticks)).toBe("2 steps: edited run.mjs, ran node");
    const repro = s.groups.find((g) => g.said?.text.startsWith("Clean tree"))!;
    expect(groupSummary(repro.ticks)).toBe("10 steps: searched 5 times, edited zz_opencode_repro_test.go, ran node ×2, ran go · 2 failed");
  });

  it("reads like the brief's example", () => {
    const s = buildRunStory([
      ...["a.go", "b.go"].flatMap((f, i) => [ev(i * 2 + 1, { kind: "tool_start", tool: "Read", summary: `Read: ${f}`, call_id: `r${i}` }), ev(i * 2 + 2, { kind: "tool_end", call_id: `r${i}`, ok: true })]),
    ]);
    expect(groupSummary(s.groups[0]!.ticks)).toBe("2 steps: read 2 files");
  });

  it("names a lone read, counts a live group so far, and handles a lone shell command", () => {
    const s = buildRunStory([
      ev(1, { kind: "tool_start", tool: "Read", summary: "Read: a.go", call_id: "r" }),
      ev(2, { kind: "tool_start", tool: "Bash", summary: "Run: null", call_id: "b" }),
    ]);
    expect(groupSummary(s.groups[0]!.ticks, { live: true })).toBe("2 steps so far: read a.go, ran a shell command");
    expect(groupSummary(s.groups[0]!.ticks, { runEnded: true })).toBe("2 steps: read a.go, ran a shell command · 2 had no result");
    expect(groupSummary([])).toBe("No steps");
  });
});

describe("run totals and the permission filter", () => {
  it("counts steps, failures and skips across the run, with skips apart from failures", () => {
    const s = buildRunStory(events({ rounds: 1 }));
    const t = storyTotals(s);
    expect(t.skipped).toBe(5);
    expect(t.skipped).toBeGreaterThan(SKIPPED_NOTICE_AT);
    expect(t.failed).toBe(3);
    expect(t.steps).toBeGreaterThan(30);
  });

  it("keeps only the skipped steps, and only the groups that have some", () => {
    const only = onlySkipped(buildRunStory(events({ rounds: 1 })));
    expect(only.groups.length).toBe(2);
    for (const g of only.groups) for (const t of g.ticks) expect(statusOf(t)).toBe("skipped");
  });
});

describe("durationText", () => {
  it.each([
    [10_000, "under a minute"],
    [14 * 60_000 + 5000, "14 min"],
    [26 * 60_000, "26 min"],
    [65 * 60_000, "1 h 5 min"],
    [120 * 60_000, "2 h"],
    [-5, "under a minute"],
  ])("%d ms is %s", (ms, text) => {
    expect(durationText(ms)).toBe(text);
  });
});

describe("a few hundred events", () => {
  it("groups quickly and into far fewer lines than events", () => {
    const evs = events({ rounds: 120, finished: true });
    expect(evs.length).toBeGreaterThan(2000);
    const t0 = performance.now();
    const s = buildRunStory(evs);
    const rows = s.groups.reduce((n, g) => n + mergeRepeats(g.ticks).length, 0);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(s.groups.length).toBe(events({ rounds: 120, finished: true }).filter((e) => e.event["kind"] === "message").length + 1);
    expect(rows).toBeLessThan(evs.length / 3);
  });
});
