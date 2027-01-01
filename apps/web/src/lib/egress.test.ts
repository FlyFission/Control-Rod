import { describe, expect, it } from "vitest";
import type { Run, RunEgressEvent } from "../api/types.js";
import { type EgressRead, EGRESS_EARLIER_RUNS_READ, EGRESS_COVERAGE, earlierClause, selectEgressRuns, EGRESS_FILTER_OFF, EGRESS_HOSTS_SHOWN, EGRESS_NONE, egressSentences, receiptEgressLines, summarizeEgress } from "./egress.js";

const conn = (host: string, decision: "allowed" | "refused" = "allowed") => ({
  host, port: 443, decision, bytes_sent: 0, bytes_received: 0, started_at: "2026-12-07T10:00:00Z", end: decision === "refused" ? "refused" : "completed",
}) as RunEgressEvent["connections"][number];
const rec = (connections: RunEgressEvent["connections"], extra: Partial<RunEgressEvent> = {}): RunEgressEvent =>
  ({ package: "WP-1", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", connections, not_itemised: 0, ...extra }) as RunEgressEvent;

describe("egress summary", () => {
  it("says a missing record quietly", () => {
    expect(egressSentences(summarizeEgress(null))).toEqual([EGRESS_NONE]);
  });

  it("says the filter was off and lists nothing", () => {
    expect(egressSentences(summarizeEgress(rec([], { coverage: "filter-off" })))).toEqual([EGRESS_FILTER_OFF]);
    expect(EGRESS_FILTER_OFF).toMatch(/^Not recorded: the filter was off/);
    expect(EGRESS_FILTER_OFF).toMatch(/does not mean nothing left the machine/);
  });

  it("sorts hosts, counts connections per host, counts refusals, and states the coverage limit", () => {
    const s = egressSentences(summarizeEgress(rec([conn("b.example.com"), conn("a.example.com"), conn("b.example.com"), conn("x.example.net", "refused"), conn("x.example.net", "refused")])));
    expect(s).toEqual([
      "Connected to: a.example.com (1 connection), b.example.com (2 connections).",
      "Refused: 2 connections.",
      EGRESS_COVERAGE,
    ]);
    expect(EGRESS_COVERAGE).toMatch(/only programs that honour the proxy settings/);
    expect(EGRESS_COVERAGE).toMatch(/not everything that left the machine/);
  });

  it("does not call an allowed connection that could not be reached a connection", () => {
    const unreached = { ...conn("down.example.com"), end: "upstream_failed" } as RunEgressEvent["connections"][number];
    const only = summarizeEgress(rec([unreached, unreached]));
    expect(egressSentences(only)).toEqual(["Connected to: no host.", "Allowed but not reached: 2 connections.", "Refused: 0 connections.", EGRESS_COVERAGE]);
    const mixed = summarizeEgress(rec([conn("up.example.com"), unreached]));
    expect(egressSentences(mixed)[0]).toBe("Connected to: up.example.com (1 connection).");
    expect(egressSentences(mixed)[1]).toBe("Allowed but not reached: 1 connection.");
    // An earlier run that only tried an unreachable host did not connect out.
    expect(earlierClause([only], 0, "author")).toBe("");
  });

  it("still calls an allowed connection that broke or was cut after it was made a connection, with no reply bytes", () => {
    for (const end of ["error", "filter_stopped", "idle_timeout"]) {
      const cut = summarizeEgress(rec([{ ...conn("api.example.com"), end } as RunEgressEvent["connections"][number]]));
      expect(egressSentences(cut)).toEqual(["Connected to: api.example.com (1 connection).", "Refused: 0 connections.", EGRESS_COVERAGE]);
      expect(earlierClause([cut], 0, "author")).toMatch(/also connected out/);
    }
  });

  it("caps the host list with and N more, and the full list adds refused hosts under the same cap", () => {
    const hosts = Array.from({ length: EGRESS_HOSTS_SHOWN + 3 }, (_, i) => `h${String(i).padStart(2, "0")}.example.com`);
    const sum = summarizeEgress(rec([...hosts.map((h) => conn(h)), ...hosts.map((h) => conn(h, "refused"))], { not_itemised: 4 }));
    const short = egressSentences(sum);
    expect(short[0]).toContain("and 3 more hosts.");
    expect(short[0]).not.toContain(hosts[EGRESS_HOSTS_SHOWN]!);
    expect(short.join(" ")).not.toContain("Refused hosts");
    expect(short).toContain("And 4 connections not itemised.");
    const full = egressSentences(sum, true);
    expect(full.find((x) => x.startsWith("Refused hosts"))).toContain("and 3 more hosts.");
  });

  it("says no host when nothing was allowed, and shows both lanes only when they differ", () => {
    expect(egressSentences(summarizeEgress(rec([conn("x.example.net", "refused")])))[0]).toBe("Connected to: no host.");
    const differ = summarizeEgress(rec([], { package_lane: "restricted" }));
    expect(egressSentences(differ).join(" ")).not.toContain("Data lane");
    expect(egressSentences(differ, true).join(" ")).toContain("daemon said internal; the package held restricted");
    expect(egressSentences(summarizeEgress(rec([], { package_lane: "internal" })), true).join(" ")).not.toContain("Data lane");
  });
});

const author = (id: string, queued: string, role = "author") => ({ id, role, queued_at: queued }) as Run;

describe("package drawer line", () => {
  it("picks the latest run of the role it is asked for", () => {
    const mixed = [author("a", "2026-12-01T00:00:00Z"), author("c", "2026-12-03T00:00:00Z", "pre-check"), author("i", "2026-12-04T00:00:00Z", "intake"), author("b", "2026-12-02T00:00:00Z")];
    const sel = selectEgressRuns(mixed, "author");
    expect(selectEgressRuns(mixed, "pre-check")).toMatchObject({ latest: { id: "c" }, earlier: [], unread: 0 });
    expect(sel.latest?.id).toBe("b");
    expect(sel.earlier.map((r) => r.id)).toEqual(["a"]);
    expect(sel.unread).toBe(0);
    expect(selectEgressRuns([author("a", "2026-12-01T00:00:00Z")], "author")).toMatchObject({ earlier: [], unread: 0 });
    expect(selectEgressRuns([], "author").latest).toBeUndefined();
  });

  it("reads at most the cap of earlier runs and counts the rest", () => {
    const runs = Array.from({ length: EGRESS_EARLIER_RUNS_READ + 3 }, (_, i) => author(`r${i}`, `2026-12-0${i + 1}T00:00:00Z`));
    const sel = selectEgressRuns(runs, "author");
    expect(sel.earlier).toHaveLength(EGRESS_EARLIER_RUNS_READ);
    expect(sel.unread).toBe(2);
    expect(earlierClause([], sel.unread, "author")).toBe("2 older author runs were not read. The case page lists every run.");
    expect(earlierClause([], 1, "pre-check")).toBe("1 older check was not read. The case page lists every run.");
  });

  it("adds a clause only when an earlier run connected out, has no record, ran unfiltered, or could not be read", () => {
    expect(earlierClause([], 0, "author")).toBe("");
    expect(earlierClause([summarizeEgress(rec([conn("x.example.net", "refused")])), summarizeEgress(rec([]))], 0, "author")).toBe("");
    expect(earlierClause([summarizeEgress(null)], 0, "author")).toBe("An earlier author run has no record. The case page lists every run.");
    expect(earlierClause([summarizeEgress(rec([conn("a.example.com")]))], 0, "author")).toBe("An earlier author run also connected out. The case page lists every run.");
    expect(earlierClause([summarizeEgress(rec([], { coverage: "filter-off" }))], 0, "author")).toBe("An earlier author run ran with the filter off. The case page lists every run.");
    expect(earlierClause(["failed"], 1, "author")).toBe("An earlier author run's record could not be read. 1 older author run was not read. The case page lists every run.");
  });

  it("never says no host when connections past the itemised ones were only counted", () => {
    const capped = summarizeEgress(rec(Array.from({ length: 1000 }, () => conn("x.example.net", "refused")), { not_itemised: 5 }));
    const said = egressSentences(capped);
    expect(said.join(" ")).not.toContain("no host");
    expect(said[0]).toBe("Connected to: not known, because 5 connections were counted but not itemised.");
    expect(said[1]).toBe("Refused: 1000 connections.");
    expect(earlierClause([capped], 0, "author")).toBe("An earlier author run may also have connected out. The case page lists every run.");
    const receipt = receiptEgressLines([{ id: "a", role: "author", status: "succeeded" } as Run], new Map([["a", rec([conn("x.example.net", "refused")], { not_itemised: 5 })]]));
    expect(receipt[0]).toContain("Connected to: not known, because 5 connections were counted but not itemised.");
    expect(receipt.join(" ")).not.toContain("no host");
  });

  it("shows hosts that are cut or carry an IPv6 zone as plain text", () => {
    const s = egressSentences(summarizeEgress(rec([conn("fe80::1%en0"), conn("averyveryverylonghost.example.com...[truncated]")])));
    expect(s[0]).toContain("fe80::1%en0 (1 connection)");
    expect(s[0]).toContain("...[truncated] (1 connection)");
  });
});

describe("what left the machine, for the receipt", () => {
  const ran = (id: string, role = "author", over: Partial<Run> = {}) => ({ id, role, status: "succeeded", started_at: "2026-12-07T10:00:00Z", ...over }) as Run;
  const neverStarted = (id: string, status: string) => ({ id, role: "author", status }) as Run;
  const lines = (runs: Run[], reads: [string, EgressRead][]) => receiptEgressLines(runs, new Map(reads));
  const NOT_NOTHING = "This does not mean nothing left the machine.";

  it("adds up every recorded run on a lane, names the hosts, and lists what was refused", () => {
    expect(lines([ran("a"), ran("c", "pre-check")], [
      ["a", rec([conn("api.example.com"), conn("x.example.net", "refused")])],
      ["c", rec([conn("api.example.com")], { role: "pre-check", not_itemised: 2 })],
    ])).toEqual([
      "Data lane internal, 2 runs recorded. Connected to: api.example.com (2 connections). Refused: 1 connection. Refused hosts: x.example.net (1 connection). And 2 connections not itemised.",
      EGRESS_COVERAGE,
    ]);
  });

  it("keeps the lanes apart, by the lane the package held", () => {
    const out = lines([ran("a"), ran("b")], [["a", rec([conn("a.example.com")], { package_lane: "internal" })], ["b", rec([conn("b.example.com", "refused")], { package_lane: "restricted" })]]);
    expect(out[0]).toMatch(/^Data lane internal, 1 run recorded\. Connected to: a\.example\.com/);
    expect(out[1]).toMatch(/^Data lane restricted, 1 run recorded\. Connected to: no host\. Refused: 1 connection/);
    expect(out[1]).toContain("the daemon said internal; the package held restricted");
  });

  it("says not recorded, never that nothing left, for a run with the filter off, with no record, or with a record it could not read", () => {
    const off = rec([], { coverage: "filter-off" });
    expect(lines([ran("a")], [["a", off]])).toEqual([`Not recorded for 1 of 1 run: the filter was off for 1. ${NOT_NOTHING}`]);
    expect(lines([ran("a")], [["a", null]])).toEqual([`Not recorded for 1 of 1 run: 1 has no record. ${NOT_NOTHING}`]);
    expect(lines([ran("a")], [])).toEqual([`Not recorded for 1 of 1 run: 1 has no record. ${NOT_NOTHING}`]);
    const all = lines([ran("a"), ran("b"), ran("c"), ran("d")], [["a", rec([])], ["b", off], ["c", null], ["d", "failed"]]);
    expect(all.at(-1)).toBe(`Not recorded for 3 of 4 runs: the filter was off for 1; 1 has no record; the record of 1 could not be read when this receipt was made. ${NOT_NOTHING}`);
    for (const l of [...lines([ran("a")], [["a", off]]), ...lines([ran("a")], [["a", null]])]) expect(l).not.toMatch(/no host|0 connections/);
  });

  it("counts a failed run that started and leaves out one that never did", () => {
    expect(lines([ran("a", "author", { status: "failed" }), neverStarted("b", "stopped")], [["a", null], ["b", null]])[0]).toContain("for 1 of 1 run:");
    expect(lines([neverStarted("b", "queued")], [])).toEqual(["Not recorded. No Control Rod run that started is on record for this revision."]);
  });

  it("gives the same lines whatever order the runs come in", () => {
    const reads: [string, EgressRead][] = [["a", rec([conn("b.example.com")])], ["b", rec([conn("a.example.com")], { lane: "public" })], ["c", rec([conn("a.example.com")])]];
    expect(lines([ran("c"), ran("b"), ran("a")], reads)).toEqual(lines([ran("a"), ran("b"), ran("c")], reads));
  });
});
