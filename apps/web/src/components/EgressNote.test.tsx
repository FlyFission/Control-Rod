import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Run } from "../api/types.js";
import { server } from "../test/server.js";
import { EgressNote } from "./EgressNote.js";

const run = (role: string): Run => ({ id: "R-1", package_id: "WP-1", role, status: "succeeded", round: 1, queued_at: "2026-12-07T10:00:00Z" }) as Run;
const show = (r: Run) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EgressNote packageId="WP-1" run={r} /></QueryClientProvider>);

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

  it("asks nothing and shows nothing for a run that is not an author run", () => {
    const { container } = show(run("pre-check"));
    expect(container.textContent).toBe("");
  });
});
