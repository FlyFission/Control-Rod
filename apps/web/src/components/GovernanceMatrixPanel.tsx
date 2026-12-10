import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type {
  ControlFreshness,
  GovernanceFamilyId,
  GovernanceRuntimeMode,
  GovernanceStatus,
  LiveGovernanceControl,
  OversightHealth,
} from "../api/types.js";
import { InstrumentFrame } from "../design/instruments/InstrumentFrame.js";
import { time } from "../lib/format.js";
import "./governance-matrix.css";

const FALLBACK_DISCLAIMER =
  "Control Rod is not a quality assurance program and is not certified, qualified, or compliant with any standard. This matrix makes no compliance claim and offers no guarantee.";

const GOVERNANCE_STATUS_ORDER: readonly GovernanceStatus[] = [
  "evidenced-runtime",
  "partial",
  "gap",
  "inherited-provider",
  "yours-organizational",
];

const STATUS_LABEL: Record<GovernanceStatus, string> = {
  "evidenced-runtime": "Evidenced (Runtime)",
  partial: "Partial",
  gap: "Gap",
  "inherited-provider": "Inherited (Provider)",
  "yours-organizational": "Yours (Organizational)",
};

const RUNTIME_MODE_LABEL: Record<GovernanceRuntimeMode, string> = {
  "build-fast-sync": "Build-fast sync",
  "build-fast-async": "Build-fast async",
  "audit-slow": "Audit-slow",
  "stakes-based": "Stakes-based",
  "on-demand": "On-demand",
};

const FRESHNESS_LABEL: Record<ControlFreshness, string> = {
  evidenced: "Evidenced",
  "partial-observed": "Partial observed",
  "not-yet-observed": "Not yet observed",
  degraded: "Degraded",
  "not-applicable": "Outside runtime scope",
};

const FRAMEWORK_LABEL: Record<string, string> = {
  sp800_53: "SP 800-53",
  sp800_171r3: "SP 800-171",
  ai_rmf: "AI RMF",
  owasp_agentic_2026: "OWASP",
  mitre_atlas: "ATLAS",
  iso_42001: "ISO 42001",
  soc2: "SOC 2",
  nqa_1: "NQA-1",
};

const OUTSIDE_RUNTIME_STATUSES: ReadonlySet<GovernanceStatus> = new Set([
  "inherited-provider",
  "yours-organizational",
]);

function formatPercent(rate: number): string {
  const pct = rate * 100;
  const rounded = Math.round(pct * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

function formatDwell(seconds: number): string {
  if (seconds < 60) {
    const rounded = Math.round(seconds * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

function formatOrientationChips(orientation: Record<string, string[]>): string[] {
  const chips: string[] = [];
  for (const [fwKey, ids] of Object.entries(orientation)) {
    if (!Array.isArray(ids) || ids.length === 0) continue;
    const prefix = FRAMEWORK_LABEL[fwKey] ?? fwKey;
    for (const id of ids) {
      chips.push(`${prefix}: ${id}`);
    }
  }
  return chips;
}

/** Distinct geometric glyph per CRGO status so colour is never the only signal. */
function StatusGlyph({ status }: { status: GovernanceStatus }) {
  return (
    <svg
      className="gov-badge-glyph"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
      focusable="false"
      data-glyph={status}
    >
      {status === "evidenced-runtime" && <circle cx="6" cy="6" r="4.5" fill="currentColor" />}
      {status === "partial" && (
        <>
          <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 1.5 A4.5 4.5 0 0 0 6 10.5 Z" fill="currentColor" />
        </>
      )}
      {status === "gap" && (
        <>
          <rect x="2" y="2" width="8" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <line x1="2.5" y1="9.5" x2="9.5" y2="2.5" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
      {status === "inherited-provider" && (
        <polygon points="6,1.2 10.8,6 6,10.8 1.2,6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
      {status === "yours-organizational" && (
        <polygon
          points="6,1.2 10.2,3.6 10.2,8.4 6,10.8 1.8,8.4 1.8,3.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

function WarningTriangleGlyph({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M7 1.5 L12.8 12 H1.2 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <line x1="7" y1="5.2" x2="7" y2="8.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="7" cy="10.4" r="0.8" fill="currentColor" />
    </svg>
  );
}

function StatusBadge({ status, degraded }: { status: GovernanceStatus; degraded: boolean }) {
  return (
    <div className="gov-status-cell">
      <span className="gov-badge" data-status={status}>
        <StatusGlyph status={status} />
        <span>{STATUS_LABEL[status]}</span>
      </span>
      {degraded && (
        <span className="gov-badge-degraded">
          <WarningTriangleGlyph />
          <span>Degraded</span>
        </span>
      )}
    </div>
  );
}

function UnavailableBox({
  detail,
  onRetry,
}: {
  detail: string;
  onRetry?: () => void;
}) {
  return (
    <div className="gov-unavailable" role="status">
      <div className="gov-unavailable-copy">
        <span className="gov-unavailable-title">Status unavailable</span>
        <span>{detail}</span>
      </div>
      {onRetry && (
        <button type="button" className="btn small" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

function OversightInstrument({
  data,
  isLoading,
  isError,
  onRetry,
}: {
  data: OversightHealth | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const tone = data?.rubberStampAlert ? "needs" : "normal";
  return (
    <InstrumentFrame label="Oversight health" tone={tone}>
      <div className="gov-oversight-body">
        <div className="gov-oversight-head">
          <h3 className="gov-oversight-title">Human oversight telemetry</h3>
          {data && <span className="gov-freshness">as of {time(data.asOf)}</span>}
        </div>

        {isLoading && <UnavailableBox detail="Reading oversight telemetry from the control plane." />}

        {!isLoading && (isError || !data) && (
          <UnavailableBox
            detail="Oversight telemetry could not be loaded. Rates are withheld rather than assumed."
            onRetry={onRetry}
          />
        )}

        {!isLoading && !isError && data && (
          <>
            {data.rubberStampAlert && (
              <div className="gov-alert" role="alert">
                <WarningTriangleGlyph className="gov-alert-glyph" />
                <div className="gov-alert-body">
                  <span className="gov-alert-title">Rubber-stamp warning</span>
                  <span>
                    {data.rubberStampReason ??
                      "Recorded human decisions show rapid approvals with zero overrides or returns."}
                  </span>
                </div>
              </div>
            )}

            <div className="gov-metrics-grid">
              <div className="gov-metric">
                <span className="gov-metric-label">Total decisions</span>
                <span className="gov-metric-value">{data.totalDecisions}</span>
                <span className="gov-metric-sub">
                  {data.totalDecisions === 0
                    ? "No signed decisions recorded yet"
                    : `${data.breakdown.returned} returned · ${data.breakdown.rejected} rejected · ${data.breakdown.acceptedWithFindings} findings · ${data.breakdown.overridden} overrides`}
                </span>
              </div>

              <div className="gov-metric">
                <span className="gov-metric-label">Human override rate</span>
                <span className={`gov-metric-value${data.humanOverrideRate === null ? " is-unknown" : ""}`}>
                  {data.humanOverrideRate === null ? "Not enough data yet" : formatPercent(data.humanOverrideRate)}
                </span>
                <span className="gov-metric-sub">
                  {data.humanOverrideRate === null
                    ? "Requires at least 1 recorded decision"
                    : `${data.humanOverrideCount} of ${data.totalDecisions} decisions`}
                </span>
              </div>

              <div className="gov-metric">
                <span className="gov-metric-label">Blind-check catch rate</span>
                <span className={`gov-metric-value${data.blindCheckCatchRate === null ? " is-unknown" : ""}`}>
                  {data.blindCheckCatchRate === null ? "Not enough data yet" : formatPercent(data.blindCheckCatchRate)}
                </span>
                <span className="gov-metric-sub">
                  {data.blindCheckCatchRate === null
                    ? "No blind pre-check verdicts recorded yet"
                    : `${data.blindCheckCaughtCount} caught of ${data.blindCheckTotal} checks`}
                </span>
              </div>

              <div className="gov-metric">
                <span className="gov-metric-label">Mean review dwell</span>
                <span className={`gov-metric-value${data.meanDwellSeconds === null ? " is-unknown" : ""}`}>
                  {data.meanDwellSeconds === null ? "Not enough data yet" : formatDwell(data.meanDwellSeconds)}
                </span>
                <span className="gov-metric-sub">
                  {data.meanDwellSeconds === null
                    ? "No review dwell timings recorded yet"
                    : `${data.dwellSampleCount} ${data.dwellSampleCount === 1 ? "sample" : "samples"}`}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    </InstrumentFrame>
  );
}

function ControlEvidenceCell({ control }: { control: LiveGovernanceControl }) {
  if (OUTSIDE_RUNTIME_STATUSES.has(control.status)) {
    return (
      <div className="gov-evidence-cell">
        <span className="gov-outside-scope">Outside runtime scope</span>
        <span className="muted">
          {control.status === "inherited-provider"
            ? "Provider-inherited — not evidenced by runtime signals"
            : "Organizational — owned by your governance process"}
        </span>
      </div>
    );
  }

  const count = control.observedCount ?? 0;
  return (
    <div className="gov-evidence-cell">
      <span>{FRESHNESS_LABEL[control.freshness]}</span>
      <span className="mono">{count > 0 ? `${count} observed` : "0 observed"}</span>
      {control.lastEvidencedAt && <span className="gov-freshness">as of {time(control.lastEvidencedAt)}</span>}
    </div>
  );
}

export function GovernanceMatrixPanel() {
  const [familyFilter, setFamilyFilter] = useState<GovernanceFamilyId | "all">("all");
  const [statusFilter, setStatusFilter] = useState<GovernanceStatus | "all">("all");

  const oversightQuery = useQuery({
    queryKey: ["governance-oversight"],
    queryFn: api.governanceOversight,
  });

  const matrixQuery = useQuery({
    queryKey: ["governance-matrix"],
    queryFn: api.governanceMatrix,
  });

  const matrix = matrixQuery.data;
  const disclaimer = matrix?.complianceDisclaimer ?? FALLBACK_DISCLAIMER;

  const filteredControls = useMemo(() => {
    if (!matrix) return [];
    return matrix.controls.filter((control) => {
      if (familyFilter !== "all" && control.family !== familyFilter) return false;
      if (statusFilter !== "all" && control.status !== statusFilter) return false;
      return true;
    });
  }, [matrix, familyFilter, statusFilter]);

  const hasFilters = familyFilter !== "all" || statusFilter !== "all";

  return (
    <section className="panel gov-panel" aria-labelledby="gov-panel-title">
      <div className="gov-panel-head">
        <h2 id="gov-panel-title">Governance &amp; oversight</h2>
        {matrix && (
          <div className="gov-panel-meta mono">
            <span>
              {matrix.ontologyId.toUpperCase()} v{matrix.ontologyVersion}
            </span>
            <span>{matrix.summary.totalControls} controls</span>
            <span>{matrix.summary.observedControlCount} observed</span>
            {matrix.summary.degradedControlCount > 0 && (
              <span className="gov-degraded-count">{matrix.summary.degradedControlCount} degraded</span>
            )}
            <span className="gov-freshness">as of {time(matrix.asOf)}</span>
          </div>
        )}
      </div>

      <p className="gov-disclaimer">
        <strong>Not a compliance claim or certification:</strong> {disclaimer}
      </p>

      <OversightInstrument
        data={oversightQuery.data}
        isLoading={oversightQuery.isLoading}
        isError={oversightQuery.isError}
        onRetry={() => void oversightQuery.refetch()}
      />

      <div>
        <div className="gov-oversight-head">
          <h3 className="gov-oversight-title">Living CRGO 5-state control matrix</h3>
        </div>
      </div>

      {matrixQuery.isLoading && <UnavailableBox detail="Reading live CRGO control matrix from the control plane." />}

      {!matrixQuery.isLoading && (matrixQuery.isError || !matrix) && (
        <UnavailableBox
          detail="Governance control matrix could not be loaded. Control counts are withheld rather than assumed."
          onRetry={() => void matrixQuery.refetch()}
        />
      )}

      {!matrixQuery.isLoading && !matrixQuery.isError && matrix && (
        <>
          <div className="gov-status-strip" role="group" aria-label="Control counts by status">
            {GOVERNANCE_STATUS_ORDER.map((status) => {
              const count = matrix.summary.byStatus[status] ?? 0;
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  className="gov-status-tile"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(active ? "all" : status)}
                >
                  <span className="gov-status-tile-head">
                    <StatusGlyph status={status} />
                    <span>{STATUS_LABEL[status]}</span>
                  </span>
                  <span className="gov-status-tile-count">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="gov-filters" role="group" aria-label="Filter controls">
            <label className="gov-filter-field">
              <span>Control family</span>
              <select
                aria-label="Filter by control family"
                value={familyFilter}
                onChange={(e) => setFamilyFilter(e.target.value as GovernanceFamilyId | "all")}
              >
                <option value="all">All families ({matrix.controls.length})</option>
                {matrix.families.map((fam) => {
                  const famCount = matrix.summary.byFamily[fam.id]?.total ?? 0;
                  return (
                    <option key={fam.id} value={fam.id}>
                      {fam.id} — {fam.name} ({famCount})
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="gov-filter-field">
              <span>Status</span>
              <select
                aria-label="Filter by control status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as GovernanceStatus | "all")}
              >
                <option value="all">All statuses ({matrix.controls.length})</option>
                {GOVERNANCE_STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABEL[status]} ({matrix.summary.byStatus[status] ?? 0})
                  </option>
                ))}
              </select>
            </label>

            <div className="gov-filter-meta">
              <span>
                Showing {filteredControls.length} of {matrix.controls.length} controls
              </span>
              {hasFilters && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setFamilyFilter("all");
                    setStatusFilter("all");
                  }}
                >
                  Show all
                </button>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table className="records">
              <thead>
                <tr>
                  <th scope="col">Control</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Status</th>
                  <th scope="col">Runtime evidence</th>
                  <th scope="col">Orientation</th>
                </tr>
              </thead>
              <tbody>
                {filteredControls.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      No controls match the selected family and status filters.
                    </td>
                  </tr>
                ) : (
                  filteredControls.map((control) => {
                    const orientationChips = formatOrientationChips(control.orientation);
                    return (
                      <tr key={control.id}>
                        <td>
                          <span className="gov-control-id">{control.id}</span>
                          <span className="gov-control-title">{control.title}</span>
                          <p className="gov-control-note">{control.liveEvidenceNote || control.status_note}</p>
                        </td>
                        <td>
                          <span className="gov-mode">{RUNTIME_MODE_LABEL[control.runtime_mode]}</span>
                        </td>
                        <td>
                          <StatusBadge status={control.status} degraded={control.degraded} />
                        </td>
                        <td>
                          <ControlEvidenceCell control={control} />
                        </td>
                        <td>
                          {orientationChips.length > 0 ? (
                            <ul className="gov-orientation-list" aria-label={`Orientation IDs for ${control.id}`}>
                              {orientationChips.map((chip) => (
                                <li key={chip} className="gov-orientation-chip">
                                  {chip}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="muted small">None listed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
