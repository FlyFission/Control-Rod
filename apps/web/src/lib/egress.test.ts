import { describe, expect, it } from "vitest";
import type { Run, RunEgressEvent } from "../api/types.js";
import { EGRESS_EARLIER_RUNS_READ, EGRESS_COVERAGE, earlierClause, selectEgressRuns, EGRESS_FILTER_OFF, EGRESS_HOSTS_SHOWN, EGRESS_NONE, egressSentences, summarizeEgress } from "./egress.js";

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

  it("adds a clause only when an earlier run connected out, ran unfiltered, or could not be read", () => {
    expect(earlierClause([], 0, "author")).toBe("");
    expect(earlierClause([summarizeEgress(null), summarizeEgress(rec([conn("x.example.net", "refused")])), summarizeEgress(rec([]))], 0, "author")).toBe("");
    expect(earlierClause([summarizeEgress(rec([conn("a.example.com")]))], 0, "author")).toBe("An earlier author run also connected out. The case page lists every run.");
    expect(earlierClause([summarizeEgress(rec([], { coverage: "filter-off" }))], 0, "author")).toBe("An earlier author run ran with the filter off. The case page lists every run.");
    expect(earlierClause(["failed"], 1, "author")).toBe("An earlier author run's record could not be read. 1 older author run was not read. The case page lists every run.");
  });

  it("shows hosts that are cut or carry an IPv6 zone as plain text", () => {
    const s = egressSentences(summarizeEgress(rec([conn("fe80::1%en0"), conn("averyveryverylonghost.example.com...[truncated]")])));
    expect(s[0]).toContain("fe80::1%en0 (1 connection)");
    expect(s[0]).toContain("...[truncated] (1 connection)");
  });
});
