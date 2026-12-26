import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Run } from "../api/types.js";
import { server } from "../test/server.js";
import { EgressNote, EGRESS_UNREADABLE, PackageEgressLine } from "./EgressNote.js";

const run = (role: string): Run => ({ id: "R-1", package_id: "WP-1", role, status: "succeeded", round: 1, queued_at: "2026-12-07T10:00:00Z" }) as Run;
const wrap = (ui: React.ReactElement) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
let qc: QueryClient;
beforeEach(() => { qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
const show = (r: Run) => render(wrap(<EgressNote packageId="WP-1" run={r} />));
const event = (host: string, extra = {}) => ({ recorded: true, egress: { package: "WP-1", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", not_itemised: 0,
  connections: [{ host, port: 443, decision: "allowed", bytes_sent: 1, bytes_received: 1, started_at: "2026-12-07T10:00:00Z", end: "completed" }], ...extra } });

describe("EgressNote", () => {
  it("shows hosts as text, never as markup", async () => {
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => HttpResponse.json({ recorded: true, egress: {
      package: "WP-1", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", not_itemised: 0,
      connections: [{ host: "<b>evil</b>.example.com", port: 443, decision: "allowed", bytes_sent: 1, bytes_received: 1, started_at: "2026-12-07T10:00:00Z", end: "completed" }] } })));
    const { container } = show(run("author"));
    expect(await screen.findByText(/Connected to: <b>evil<\/b>\.example\.com \(1 connection\)/)).toBeTruthy();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("only programs that honour the proxy settings");
  });

  it("says plainly when there is no record", async () => {
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => HttpResponse.json({ recorded: false })));
    show(run("author"));
    expect(await screen.findByText("Not recorded for this run.")).toBeTruthy();
  });

  it("shows a checker run's record like an author run's", async () => {
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => HttpResponse.json(event("api.example.com", { role: "pre-check" }))));
    show(run("pre-check"));
    expect(await screen.findByText(/Connected to: api\.example\.com \(1 connection\)\. Refused: 0 connections\. This list covers only programs/)).toBeTruthy();
  });

  it("asks nothing and shows nothing for a run that is neither an author nor a checker run", () => {
    const { container } = show(run("intake"));
    expect(container.textContent).toBe("");
  });

  it("says it could not read the record when the request fails, and is quiet while loading", async () => {
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => HttpResponse.json({ code: "boom" }, { status: 500 })));
    const { container } = show(run("author"));
    expect(container.textContent).toBe("");
    expect(await screen.findByText(EGRESS_UNREADABLE)).toBeTruthy();
    expect(screen.queryByText("Not recorded for this run.")).toBeNull();
  });

  it("reads the record again when the run's status changes to a finished one", async () => {
    let calls = 0;
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => { calls++; return HttpResponse.json(calls === 1 ? { recorded: false } : event("late.example.com")); }));
    const view = (status: string) => wrap(<EgressNote packageId="WP-1" run={{ ...run("author"), status } as Run} />);
    const { rerender } = render(view("running"));
    expect(await screen.findByText("Recorded when the run ends.")).toBeTruthy();
    expect(screen.queryByText("Not recorded for this run.")).toBeNull();
    rerender(view("succeeded"));
    expect(await screen.findByText(/Connected to: late\.example\.com/)).toBeTruthy();
    expect(calls).toBe(2);
  });

  it("renders a truncated host and an IPv6 host with a zone as text", async () => {
    server.use(http.get("*/packages/WP-1/runs/R-1/egress", () => HttpResponse.json({ recorded: true, egress: { ...event("fe80::1%en0").egress,
      connections: [event("fe80::1%en0").egress.connections[0], event("aaaa...[truncated]").egress.connections[0]] } })));
    show(run("author"));
    expect(await screen.findByText(/aaaa\.\.\.\[truncated\] \(1 connection\), fe80::1%en0 \(1 connection\)/)).toBeTruthy();
  });

  it("labels the latest author run and says an earlier run connected out", async () => {
    server.use(
      http.get("*/packages/WP-1/runs/R-new/egress", () => HttpResponse.json({ recorded: false })),
      http.get("*/packages/WP-1/runs/R-old/egress", () => HttpResponse.json(event("old.example.com"))),
    );
    const runs = [{ ...run("author"), id: "R-old", queued_at: "2026-12-01T00:00:00Z" }, { ...run("author"), id: "R-new", round: 2, queued_at: "2026-12-05T00:00:00Z" }] as Run[];
    const { container } = render(wrap(<PackageEgressLine packageId="WP-1" runs={runs} />));
    expect(await screen.findByText("An earlier author run also connected out. The case page lists every run.")).toBeTruthy();
    expect(container.textContent).toContain("Latest author run, round 2:");
    expect(container.textContent).toContain("Not recorded for this run.");
    expect(container.textContent).not.toContain("Latest check");
  });

  it("shows the latest check under its own label, apart from the author run", async () => {
    server.use(
      http.get("*/packages/WP-1/runs/R-a/egress", () => HttpResponse.json(event("author.example.com"))),
      http.get("*/packages/WP-1/runs/R-c/egress", () => HttpResponse.json(event("checker.example.com", { role: "pre-check" }))),
    );
    const runs = [{ ...run("author"), id: "R-a" }, { ...run("pre-check"), id: "R-c" }] as Run[];
    const { container } = render(wrap(<PackageEgressLine packageId="WP-1" runs={runs} />));
    await screen.findByText(/Connected to: author\.example\.com/);
    await screen.findByText(/Connected to: checker\.example\.com/);
    expect(container.textContent).toMatch(/Latest author run, round 1:Connected to: author\.example\.com.*Latest check, round 1:Connected to: checker\.example\.com/);
  });
});
