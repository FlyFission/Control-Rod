import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw/http";
import { api } from "../api/client.js";
import type { LiveGovernanceMatrix, OversightHealth, PackageAibomDocument } from "../api/types.js";
import { renderPage } from "../test/render.js";
import { server } from "../test/server.js";
import { GovernanceMatrixPanel } from "./GovernanceMatrixPanel.js";

const SAMPLE_DISCLAIMER =
  "Control Rod is not a quality assurance program and is not certified, qualified, or compliant with any standard. This ontology makes no compliance claim and offers no guarantee.";

function makeMatrix(over: Partial<LiveGovernanceMatrix> = {}): LiveGovernanceMatrix {
  return {
    ontologyId: "crgo",
    ontologyVersion: "1.0.0",
    asOf: "2026-12-10T14:30:00.000Z",
    complianceDisclaimer: SAMPLE_DISCLAIMER,
    ontologySha256: "a".repeat(64),
    summary: {
      ontologyId: "crgo",
      ontologyVersion: "1.0.0",
      asOf: "2026-12-10",
      totalControls: 5,
      byStatus: {
        "evidenced-runtime": 1,
        partial: 1,
        gap: 1,
        "inherited-provider": 1,
        "yours-organizational": 1,
      },
      byFamily: {
        "CR-INV": {
          id: "CR-INV",
          name: "Inventory & Attribution",
          total: 2,
          byStatus: { "evidenced-runtime": 1, partial: 1, gap: 0, "inherited-provider": 0, "yours-organizational": 0 },
        },
        "CR-OVR": {
          id: "CR-OVR",
          name: "Human Oversight & Assurance",
          total: 1,
          byStatus: { "evidenced-runtime": 0, partial: 0, gap: 1, "inherited-provider": 0, "yours-organizational": 0 },
        },
        "CR-FLW": {
          id: "CR-FLW",
          name: "Data Lanes & Sovereignty",
          total: 1,
          byStatus: { "evidenced-runtime": 0, partial: 0, gap: 0, "inherited-provider": 1, "yours-organizational": 0 },
        },
        "CR-INC": {
          id: "CR-INC",
          name: "Incident, Spillage & Recovery",
          total: 1,
          byStatus: { "evidenced-runtime": 0, partial: 0, gap: 0, "inherited-provider": 0, "yours-organizational": 1 },
        },
      },
      byRuntimeMode: {
        "build-fast-sync": 1,
        "build-fast-async": 2,
        "audit-slow": 2,
        "stakes-based": 0,
        "on-demand": 0,
      },
      complianceDisclaimer: SAMPLE_DISCLAIMER,
      observedControlCount: 2,
      degradedControlCount: 1,
    },
    families: [
      { id: "CR-INV", name: "Inventory & Attribution", summary: "Track active AI use cases and pinned revisions." },
      { id: "CR-OVR", name: "Human Oversight & Assurance", summary: "Bind human sign-offs and monitor review quality." },
      { id: "CR-FLW", name: "Data Lanes & Sovereignty", summary: "Enforce data-lane boundaries and retention." },
      { id: "CR-INC", name: "Incident, Spillage & Recovery", summary: "Emergency stop and corrective actions." },
    ],
    controls: [
      {
        id: "CR-INV-02",
        family: "CR-INV",
        title: "Immutable Revision Pinning",
        objective: "Pin package revisions immutably before review.",
        runtime_mode: "build-fast-sync",
        evidence_artifact: "Package revision digest",
        status: "evidenced-runtime",
        status_note: "Revision pinning is enforced in the kernel.",
        lineage: ["kernel/packages"],
        orientation: { sp800_53: ["CM-3"], nqa_1: ["Req. 3"] },
        baselineStatus: "evidenced-runtime",
        freshness: "evidenced",
        observedCount: 14,
        lastEvidencedAt: "2026-12-10T14:20:00.000Z",
        degraded: false,
        liveEvidenceNote: "Observed 14 revision-pinned package(s) in custody.",
      },
      {
        id: "CR-INV-01",
        family: "CR-INV",
        title: "Live AI Use-Case & Agent Registry",
        objective: "Maintain a live catalog of active projects and agent roles.",
        runtime_mode: "build-fast-async",
        evidence_artifact: "Project roster export",
        status: "partial",
        status_note: "Registry export with risk tiers is not built yet.",
        lineage: ["services/api"],
        orientation: { sp800_53: ["CM-8"], ai_rmf: ["MAP 1.1"] },
        baselineStatus: "partial",
        freshness: "partial-observed",
        observedCount: 6,
        lastEvidencedAt: "2026-12-10T14:15:00.000Z",
        degraded: false,
        liveEvidenceNote: "Observed 6 tracked packages and runs; organization-wide registry export remains partial.",
      },
      {
        id: "CR-OVR-02",
        family: "CR-OVR",
        title: "Rubber-Stamp & Dwell-Time Safeguard",
        objective: "Detect and prevent rapid unreviewed approvals.",
        runtime_mode: "build-fast-async",
        evidence_artifact: "Oversight telemetry",
        status: "gap",
        status_note: "Persistent dwell-time enforcement is not built yet.",
        lineage: ["services/api/src/governance.ts"],
        orientation: { ai_rmf: ["MEASURE 2.8"], iso_42001: ["A.9.3"] },
        baselineStatus: "gap",
        freshness: "degraded",
        observedCount: 7,
        lastEvidencedAt: "2026-12-10T14:25:00.000Z",
        degraded: true,
        liveEvidenceNote: "Rubber-stamp alert active across 7 observed decision(s).",
      },
      {
        id: "CR-FLW-05",
        family: "CR-FLW",
        title: "Provider Zero-Retention Commitment",
        objective: "Rely on upstream model provider zero-retention terms.",
        runtime_mode: "audit-slow",
        evidence_artifact: "Provider contract addendum",
        status: "inherited-provider",
        status_note: "Depends on upstream provider contractual controls.",
        lineage: [],
        orientation: { soc2: ["CC6.1"] },
        baselineStatus: "inherited-provider",
        freshness: "not-applicable",
        observedCount: null,
        lastEvidencedAt: null,
        degraded: false,
        liveEvidenceNote: "Depends on upstream provider contractual controls.",
      },
      {
        id: "CR-INC-04",
        family: "CR-INC",
        title: "Corrective Action Program",
        objective: "Close root-cause corrective actions in organizational QA.",
        runtime_mode: "audit-slow",
        evidence_artifact: "CAPA register",
        status: "yours-organizational",
        status_note: "Owned by your organization's QA and governance program.",
        lineage: [],
        orientation: { nqa_1: ["Req. 16"] },
        baselineStatus: "yours-organizational",
        freshness: "not-applicable",
        observedCount: null,
        lastEvidencedAt: null,
        degraded: false,
        liveEvidenceNote: "Owned by your organization's QA and governance program.",
      },
    ],
    signals: {
      packages: { count: 14, lastAt: "2026-12-10T14:20:00.000Z" },
    },
    ...over,
  };
}

function makeOversight(over: Partial<OversightHealth> = {}): OversightHealth {
  return {
    totalDecisions: 12,
    humanOverrideCount: 3,
    humanOverrideRate: 0.25,
    blindCheckTotal: 10,
    blindCheckCaughtCount: 4,
    blindCheckCatchRate: 0.4,
    meanDwellSeconds: 42.5,
    dwellSampleCount: 12,
    rubberStampAlert: false,
    rubberStampReason: null,
    breakdown: {
      returned: 2,
      rejected: 0,
      acceptedWithFindings: 1,
      overridden: 0,
    },
    asOf: "2026-12-10T14:30:00.000Z",
    ...over,
  };
}

async function expectAccessible(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
  });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe("GovernanceMatrixPanel", () => {
  it("renders honest oversight metrics, disclaimer, and 5-state CRGO matrix with shape glyphs", async () => {
    server.use(
      http.get("*/governance/matrix", () => HttpResponse.json(makeMatrix())),
      http.get("*/governance/oversight", () => HttpResponse.json(makeOversight())),
    );

    const { container } = await renderPage(<GovernanceMatrixPanel />);

    // Honesty banner
    expect(await screen.findByText(/Not a compliance claim or certification:/)).toBeTruthy();
    expect(screen.getByText(/makes no compliance claim and offers no guarantee/i)).toBeTruthy();

    // Oversight health instrument (healthy => normal tone, no alert banner)
    const oversightRegion = screen.getByRole("region", { name: "Oversight health" });
    expect(await within(oversightRegion).findByText("12")).toBeTruthy();
    expect(oversightRegion.getAttribute("data-tone")).toBe("normal");
    expect(within(oversightRegion).getByText("25%")).toBeTruthy();
    expect(within(oversightRegion).getByText("40%")).toBeTruthy();
    expect(within(oversightRegion).getByText("42.5s")).toBeTruthy();
    expect(within(oversightRegion).getByText(/as of /)).toBeTruthy();
    expect(within(oversightRegion).queryByRole("alert")).toBeNull();

    // 5-state summary tiles
    const statusStrip = await screen.findByRole("group", { name: "Control counts by status" });
    for (const label of [
      "Evidenced (Runtime)",
      "Partial",
      "Gap",
      "Inherited (Provider)",
      "Yours (Organizational)",
    ]) {
      expect(within(statusStrip).getByRole("button", { name: new RegExp(label.replace(/[()]/g, "\\$&")) })).toBeTruthy();
    }

    // Distinct shape glyphs for all 5 statuses
    for (const status of [
      "evidenced-runtime",
      "partial",
      "gap",
      "inherited-provider",
      "yours-organizational",
    ]) {
      expect(container.querySelector(`svg[data-glyph="${status}"]`)).toBeTruthy();
    }

    // Runtime control shows live observed count and orientation IDs
    const invRow = screen.getByRole("row", { name: /CR-INV-02/ });
    expect(invRow.textContent).toContain("Immutable Revision Pinning");
    expect(invRow.textContent).toContain("Build-fast sync");
    expect(invRow.textContent).toContain("14 observed");
    expect(invRow.textContent).toContain("SP 800-53: CM-3");
    expect(invRow.textContent).toContain("NQA-1: Req. 3");

    // Degraded technical control carries explicit Degraded badge
    const ovrRow = screen.getByRole("row", { name: /CR-OVR-02/ });
    expect(ovrRow.textContent).toContain("Degraded");

    // Provider-inherited and organizational controls are explicitly outside runtime scope
    const inheritedRow = screen.getByRole("row", { name: /CR-FLW-05/ });
    expect(inheritedRow.textContent).toContain("Inherited (Provider)");
    expect(inheritedRow.textContent).toContain("Outside runtime scope");
    expect(inheritedRow.textContent).not.toContain("observed");

    const yoursRow = screen.getByRole("row", { name: /CR-INC-04/ });
    expect(yoursRow.textContent).toContain("Yours (Organizational)");
    expect(yoursRow.textContent).toContain("Outside runtime scope");
    expect(yoursRow.textContent).not.toContain("observed");

    await expectAccessible(container);
  });

  it("displays 'Not enough data yet' when rates or dwell time are null and never fakes 0%", async () => {
    server.use(
      http.get("*/governance/matrix", () => HttpResponse.json(makeMatrix())),
      http.get("*/governance/oversight", () =>
        HttpResponse.json(
          makeOversight({
            totalDecisions: 0,
            humanOverrideCount: 0,
            humanOverrideRate: null,
            blindCheckTotal: 0,
            blindCheckCaughtCount: 0,
            blindCheckCatchRate: null,
            meanDwellSeconds: null,
            dwellSampleCount: 0,
            rubberStampAlert: false,
            rubberStampReason: null,
            breakdown: { returned: 0, rejected: 0, acceptedWithFindings: 0, overridden: 0 },
          }),
        ),
      ),
    );

    await renderPage(<GovernanceMatrixPanel />);
    const oversightRegion = await screen.findByRole("region", { name: "Oversight health" });

    // All three unknown rates/timings say "Not enough data yet"
    const unknowns = await within(oversightRegion).findAllByText("Not enough data yet");
    expect(unknowns).toHaveLength(3);
    expect(oversightRegion.textContent).not.toContain("0%");
    expect(within(oversightRegion).queryByRole("alert")).toBeNull();
  });

  it("shows the warm-amber rubber-stamp warning banner ONLY when rubberStampAlert is true", async () => {
    server.use(
      http.get("*/governance/matrix", () => HttpResponse.json(makeMatrix())),
      http.get("*/governance/oversight", () =>
        HttpResponse.json(
          makeOversight({
            totalDecisions: 6,
            humanOverrideCount: 0,
            humanOverrideRate: 0,
            meanDwellSeconds: 1.8,
            dwellSampleCount: 6,
            rubberStampAlert: true,
            rubberStampReason: "6 recorded decisions with 0% override/return rate and mean review dwell of 1.80s (< 5s threshold).",
          }),
        ),
      ),
    );

    const { container } = await renderPage(<GovernanceMatrixPanel />);
    const oversightRegion = await screen.findByRole("region", { name: "Oversight health" });
    const alert = await within(oversightRegion).findByRole("alert");

    expect(oversightRegion.getAttribute("data-tone")).toBe("needs");
    expect(alert.textContent).toContain("Rubber-stamp warning");
    expect(alert.textContent).toContain("6 recorded decisions with 0% override/return rate");

    await expectAccessible(container);
  });

  it("filters controls by family and status via dropdowns and summary tiles", async () => {
    server.use(
      http.get("*/governance/matrix", () => HttpResponse.json(makeMatrix())),
      http.get("*/governance/oversight", () => HttpResponse.json(makeOversight())),
    );
    const user = userEvent.setup();
    await renderPage(<GovernanceMatrixPanel />);

    expect(await screen.findByText("Showing 5 of 5 controls")).toBeTruthy();

    // Filter by family CR-INV
    const familySelect = screen.getByLabelText("Filter by control family");
    await user.selectOptions(familySelect, "CR-INV");
    expect(screen.getByText("Showing 2 of 5 controls")).toBeTruthy();
    expect(screen.getByText("CR-INV-01")).toBeTruthy();
    expect(screen.getByText("CR-INV-02")).toBeTruthy();
    expect(screen.queryByText("CR-OVR-02")).toBeNull();

    // Narrow further by clicking Partial summary tile
    const partialTile = within(screen.getByRole("group", { name: "Control counts by status" })).getByRole("button", {
      name: /Partial/,
    });
    await user.click(partialTile);
    expect(partialTile.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Showing 1 of 5 controls")).toBeTruthy();
    expect(screen.getByText("CR-INV-01")).toBeTruthy();
    expect(screen.queryByText("CR-INV-02")).toBeNull();

    // Reset via Show all
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Showing 5 of 5 controls")).toBeTruthy();
    expect(screen.getByText("CR-INC-04")).toBeTruthy();
  });

  it("renders honest Status unavailable states when governance endpoints fail and recovers on retry", async () => {
    let fail = true;
    server.use(
      http.get("*/governance/matrix", () =>
        fail
          ? HttpResponse.json({ code: "unavailable", message: "db down" }, { status: 503 })
          : HttpResponse.json(makeMatrix()),
      ),
      http.get("*/governance/oversight", () =>
        fail
          ? HttpResponse.json({ code: "unavailable", message: "db down" }, { status: 503 })
          : HttpResponse.json(makeOversight()),
      ),
    );
    const user = userEvent.setup();
    await renderPage(<GovernanceMatrixPanel />);

    const retryButtons = await screen.findAllByRole("button", { name: "Try again" });
    expect(retryButtons).toHaveLength(2);
    expect(screen.getAllByText("Status unavailable")).toHaveLength(2);
    expect(screen.queryByText("0%")).toBeNull();
    expect(screen.queryByText("Showing 0 of 0 controls")).toBeNull();

    // Recover on retry
    fail = false;
    for (const btn of retryButtons) {
      await user.click(btn);
    }

    expect(await screen.findByText("Showing 5 of 5 controls")).toBeTruthy();
    expect(await screen.findByText("25%")).toBeTruthy();
  });

  it("fetches deterministic package AIBOM via api.packageAibom", async () => {
    const sampleAibom: PackageAibomDocument = {
      schema: "controlrod.aibom.v1",
      compliance_disclaimer: SAMPLE_DISCLAIMER,
      package: {
        id: "WP-0001",
        revision: 2,
        status: "accepted",
        title: "Pump curve verification",
        grade: "safety",
        data_lane: "internal",
        discipline: "mechanical",
        workflow_pack: "default",
        context_profile: "standard",
        brief_digest: "b".repeat(64),
        subject_digest: "c".repeat(64),
        created_at: "2026-12-10T10:00:00.000Z",
        updated_at: "2026-12-10T12:00:00.000Z",
      },
      policy: {
        policy_set_id: "pol-1",
        policy_set_version: 1,
        policy_digest: "d".repeat(64),
        sandbox_policy_id: "not-recorded",
        sandbox_policy_version: "not-recorded",
        sandbox_policy_digest: "not-recorded",
        signing_policy_mode: "balanced",
        egress_filter: "enabled",
        data_lane: "internal",
      },
      models: [
        {
          provider: "claude",
          model: "claude-sonnet-4-5",
          roles: ["author"],
          runtime_binary_sha256: "e".repeat(64),
        },
      ],
      runs: [],
      outputs: [{ path: "calc/pump.py", sha256: "f".repeat(64) }],
      standing_instruction_check: {
        controlId: "CR-MEM-01",
        checkedCount: 1,
        held: false,
        holdings: [],
        allowedPaths: ["calc/pump.py"],
      },
      digest: {
        algorithm: "sha256",
        value: "1".repeat(64),
      },
    };

    server.use(http.get("*/packages/WP-0001/aibom", () => HttpResponse.json(sampleAibom)));

    const doc = await api.packageAibom("WP-0001");
    expect(doc.schema).toBe("controlrod.aibom.v1");
    expect(doc.package.id).toBe("WP-0001");
    expect(doc.digest.algorithm).toBe("sha256");
  });
});
