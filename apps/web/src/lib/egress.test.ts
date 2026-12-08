import { describe, expect, it } from "vitest";
import type { RunEgressEvent } from "../api/types.js";
import { EGRESS_COVERAGE, EGRESS_FILTER_OFF, EGRESS_HOSTS_SHOWN, EGRESS_NONE, egressSentences, summarizeEgress } from "./egress.js";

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
