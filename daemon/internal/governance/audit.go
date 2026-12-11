package governance

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// AuditRollupSchemaV1 is the canonical schema version for exported CRGO audit rollups.
const AuditRollupSchemaV1 = "controlrod.audit.rollup.v1"

// LiveBadge represents the deterministic runtime evaluation state of a CRGO control.
type LiveBadge string

const (
	BadgePassing  LiveBadge = "PASSING"
	BadgeDegraded LiveBadge = "DEGRADED"
	BadgeFailed   LiveBadge = "FAILED"
	BadgeStale    LiveBadge = "STALE"
	BadgeUnknown  LiveBadge = "UNKNOWN"
	BadgeProvider LiveBadge = "PROVIDER"
	BadgeYours    LiveBadge = "YOURS"
)

// DecisionRecord captures one human governance decision for Oversight Health metrics (CR-OVR-02).
type DecisionRecord struct {
	DecisionID         string    `json:"decision_id"`
	PackageID          string    `json:"package_id,omitempty"`
	Actor              string    `json:"actor"`
	Action             string    `json:"action"`
	IsOverride         bool      `json:"is_override,omitempty"`
	ReviewOpenedAt     time.Time `json:"review_opened_at,omitempty"`
	SignedAt           time.Time `json:"signed_at,omitempty"`
	DwellSeconds       float64   `json:"dwell_seconds,omitempty"`
	BlindCheckerRan    bool      `json:"blind_checker_ran,omitempty"`
	BlindCheckerCaught bool      `json:"blind_checker_caught,omitempty"`
}

// OversightConfig configures anti-rubber-stamp thresholds for CR-OVR-02.
type OversightConfig struct {
	// MinDecisionsForWarning is the minimum sample size before flagging rubber-stamping (default: 5).
	MinDecisionsForWarning int
	// RubberStampDwellFloorSeconds flags mean dwell strictly below this floor when override rate is 0% (default: 5.0).
	RubberStampDwellFloorSeconds float64
	// HighOverrideRateThreshold optionally warns when override rate exceeds this fraction (default: 0.30).
	HighOverrideRateThreshold float64
}

// DefaultOversightConfig returns the canonical CR-OVR-02 oversight thresholds.
func DefaultOversightConfig() OversightConfig {
	return OversightConfig{
		MinDecisionsForWarning:       5,
		RubberStampDwellFloorSeconds: 5.0,
		HighOverrideRateThreshold:    0.30,
	}
}

// OversightHealth measures human review integrity without fabricated scores (CR-OVR-02).
type OversightHealth struct {
	CRGOControlID  string  `json:"crgo_control_id"`
	Status         string  `json:"status"`
	TotalDecisions int     `json:"total_decisions"`
	OverrideCount  int     `json:"override_count"`
	OverrideRate   float64 `json:"override_rate"`
	// MeanDwellSeconds and MedianDwellSeconds are 0 and meaningless when Status is DWELL_NOT_RECORDED.
	MeanDwellSeconds    float64 `json:"mean_dwell_seconds"`
	MedianDwellSeconds  float64 `json:"median_dwell_seconds"`
	BlindCheckedCount   int     `json:"blind_checked_count"`
	BlindCatchCount     int     `json:"blind_catch_count"`
	BlindCatchRate      float64 `json:"blind_catch_rate"`
	InsufficientData    bool    `json:"insufficient_data"`
	RubberStampWarning  bool    `json:"rubber_stamp_warning"`
	RubberStampReason   string  `json:"rubber_stamp_reason,omitempty"`
	HighOverrideWarning bool    `json:"high_override_warning"`
	// Source says where the decisions were read: empty when computed from Decisions here,
	// "control-plane" when read from its oversight view, "not-read" when it could not be reached.
	Source string `json:"source,omitempty"`
	// Note says why the decisions were not read, when they were not.
	Note string `json:"note,omitempty"`
}

// OversightNotRead is the status when no decisions could be read, so no rate is shown as zero.
const OversightNotRead = "NOT_READ"

// OversightDwellNotRecorded is the status when decisions were counted but carry no review time,
// so the rubber-stamp check cannot run.
const OversightDwellNotRecorded = "DWELL_NOT_RECORDED"

// ComputeOversightHealth calculates override rate, dwell time, blind-checker catch rate,
// and anti-rubber-stamp warnings (CR-OVR-02).
func ComputeOversightHealth(decisions []DecisionRecord, cfg OversightConfig) OversightHealth {
	defaults := DefaultOversightConfig()
	if cfg.MinDecisionsForWarning <= 0 {
		cfg.MinDecisionsForWarning = defaults.MinDecisionsForWarning
	}
	if cfg.RubberStampDwellFloorSeconds <= 0 {
		cfg.RubberStampDwellFloorSeconds = defaults.RubberStampDwellFloorSeconds
	}
	if cfg.HighOverrideRateThreshold <= 0 {
		cfg.HighOverrideRateThreshold = defaults.HighOverrideRateThreshold
	}

	h := OversightHealth{
		CRGOControlID:  "CR-OVR-02",
		TotalDecisions: len(decisions),
	}

	if len(decisions) == 0 {
		h.InsufficientData = true
		h.Status = "INSUFFICIENT_DATA"
		return h
	}

	dwells := make([]float64, 0, len(decisions))
	var dwellSum float64
	for _, d := range decisions {
		actionLower := strings.ToLower(strings.TrimSpace(d.Action))
		isOverride := d.IsOverride || actionLower == "override" || actionLower == "accept_with_findings"
		if isOverride {
			h.OverrideCount++
		}

		dwell := d.DwellSeconds
		if !d.ReviewOpenedAt.IsZero() && !d.SignedAt.IsZero() {
			diff := d.SignedAt.Sub(d.ReviewOpenedAt).Seconds()
			if diff < 0 {
				diff = 0
			}
			dwell = diff
		}
		if dwell < 0 {
			dwell = 0
		}
		dwells = append(dwells, dwell)
		dwellSum += dwell

		if d.BlindCheckerRan || d.BlindCheckerCaught {
			h.BlindCheckedCount++
			if d.BlindCheckerCaught {
				h.BlindCatchCount++
			}
		}
	}

	h.OverrideRate = round4(float64(h.OverrideCount) / float64(h.TotalDecisions))
	h.MeanDwellSeconds = round4(dwellSum / float64(len(dwells)))
	h.MedianDwellSeconds = round4(medianFloat64(dwells))
	if h.BlindCheckedCount > 0 {
		h.BlindCatchRate = round4(float64(h.BlindCatchCount) / float64(h.BlindCheckedCount))
	}

	if h.TotalDecisions < cfg.MinDecisionsForWarning {
		h.InsufficientData = true
		h.Status = "INSUFFICIENT_DATA"
		return h
	}

	// CR-OVR-02 anti-rubber-stamp rule: >= MinDecisions (default 5) with 0% override rate and mean dwell < floor (default 5s).
	if h.OverrideCount == 0 && h.MeanDwellSeconds < cfg.RubberStampDwellFloorSeconds {
		h.RubberStampWarning = true
		h.Status = "WARNING_RUBBER_STAMP"
		h.RubberStampReason = fmt.Sprintf(
			"Anti-rubber-stamp alert (CR-OVR-02): %d decisions with 0%% override rate and mean dwell %.2fs (< %.2fs floor).",
			h.TotalDecisions, h.MeanDwellSeconds, cfg.RubberStampDwellFloorSeconds,
		)
		return h
	}

	if h.OverrideRate > cfg.HighOverrideRateThreshold {
		h.HighOverrideWarning = true
		h.Status = "WARNING_HIGH_OVERRIDES"
		return h
	}

	h.Status = "HEALTHY"
	return h
}

// OverlayReceipt summarizes an overlay execution result used during CRGO rollup evaluation.
type OverlayReceipt struct {
	ReceiptID         string                 `json:"receipt_id"`
	OverlayName       string                 `json:"overlay_name"`
	OverlayVersion    string                 `json:"overlay_version"`
	ContentDigest     string                 `json:"content_digest"`
	CRGOControls      []string               `json:"crgo_controls"`
	RevisionDigest    string                 `json:"revision_digest"`
	Status            OverlayExecutionStatus `json:"status"`
	FinishedAt        time.Time              `json:"finished_at"`
	DeterministicRan  bool                   `json:"deterministic_ran"`
	BlockOnSeverities []string               `json:"block_on_severities,omitempty"`
}

// AuditRollupInput aggregates all observed local evidence for CRGO live matrix evaluation.
type AuditRollupInput struct {
	Ontology          *Ontology
	GeneratedAt       time.Time
	TargetRevision    string
	FreshnessTTL      time.Duration
	ChainVerification *ChainVerification
	FlightEvents      []FlightEvent
	AIBOM             *AIBOM
	FirewallReport    *FirewallReport
	OverlayReceipts   []OverlayReceipt
	Findings          []OverlayFinding
	CanonicalFindings []CanonicalFinding
	Decisions         []DecisionRecord
	OversightConfig   OversightConfig
	// Oversight, when set, is oversight health already computed elsewhere (the control plane's
	// oversight view) and is used instead of computing it from Decisions.
	Oversight *OversightHealth
}

// ControlEvaluation records the honest 5-state ontology classification paired with live runtime evidence.
type ControlEvaluation struct {
	ID               string      `json:"id"`
	Family           FamilyID    `json:"family"`
	Title            string      `json:"title"`
	RuntimeMode      RuntimeMode `json:"runtime_mode"`
	OntologyStatus   StatusCode  `json:"ontology_status"`
	LiveBadge        LiveBadge   `json:"live_badge"`
	EvidenceCount    int         `json:"evidence_count"`
	EvidenceNotes    []string    `json:"evidence_notes,omitempty"`
	ActiveFindingIDs []string    `json:"active_finding_ids,omitempty"`
	StatusNote       string      `json:"status_note"`
}

// RollupSummary counts controls by canonical 5-state ontology status and live evaluation badge.
type RollupSummary struct {
	TotalControls    int                `json:"total_controls"`
	ByOntologyStatus map[StatusCode]int `json:"by_ontology_status"`
	ByLiveBadge      map[LiveBadge]int  `json:"by_live_badge"`
}

// AuditRollup is the sealed, offline-verifiable CRGO live audit report.
type AuditRollup struct {
	Schema               string              `json:"schema"`
	GeneratedAt          string              `json:"generated_at"`
	OntologyVersion      string              `json:"ontology_version"`
	OntologyDigest       string              `json:"ontology_digest"`
	ComplianceDisclaimer string              `json:"compliance_disclaimer"`
	TargetRevision       string              `json:"target_revision,omitempty"`
	ChainStatus          string              `json:"chain_status"`
	ChainHeadHash        string              `json:"chain_head_hash,omitempty"`
	ChainEventCount      int                 `json:"chain_event_count"`
	AIBOMDigest          string              `json:"aibom_digest,omitempty"`
	FirewallChecked      bool                `json:"firewall_checked"`
	FirewallHeld         bool                `json:"firewall_held"`
	OversightHealth      OversightHealth     `json:"oversight_health"`
	Controls             []ControlEvaluation `json:"controls"`
	Summary              RollupSummary       `json:"summary"`
	BundleDigestSHA256   string              `json:"bundle_digest_sha256"`
}

// ExportedAuditBundle holds the written paths and sealed digest of an offline audit export.
type ExportedAuditBundle struct {
	JSONPath           string `json:"json_path"`
	MarkdownPath       string `json:"markdown_path"`
	BundleDigestSHA256 string `json:"bundle_digest_sha256"`
}

// EvaluateAuditRollup evaluates the live CRGO 5-state matrix from ontology.json and observed
// Flight Recorder, AIBOM, Firewall, Overlay, and Oversight evidence.
func EvaluateAuditRollup(input AuditRollupInput) (*AuditRollup, error) {
	if input.Ontology == nil {
		return nil, errors.New("governance: audit rollup requires a loaded Ontology")
	}

	now := input.GeneratedAt
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	ttl := input.FreshnessTTL
	if ttl <= 0 {
		ttl = 24 * time.Hour
	}

	// Merge findings into canonical deduplicated form.
	canonicalFindings := make([]CanonicalFinding, 0, len(input.CanonicalFindings)+len(input.Findings))
	canonicalFindings = append(canonicalFindings, input.CanonicalFindings...)
	if len(input.Findings) > 0 {
		canonicalFindings = append(canonicalFindings, DeduplicateFindings(input.Findings)...)
	}

	// Collect events from ChainVerification if caller did not pass FlightEvents separately.
	events := input.FlightEvents
	if len(events) == 0 && input.ChainVerification != nil {
		events = input.ChainVerification.Events
	}

	// Build per-control signal accumulators.
	type controlSignals struct {
		failed   bool
		stale    bool
		degraded bool
		unknown  bool
		passing  bool
		notes    []string
		findings []string
	}
	signals := make(map[string]*controlSignals, len(input.Ontology.Controls))
	getSig := func(id string) *controlSignals {
		s, ok := signals[id]
		if !ok {
			s = &controlSignals{}
			signals[id] = s
		}
		return s
	}

	// 1. Flight Recorder chain evidence.
	chainStatus := "UNAVAILABLE"
	chainHead := ""
	chainCount := 0
	if input.ChainVerification != nil {
		chainCount = input.ChainVerification.EventCount
		chainHead = input.ChainVerification.HeadHash
		if input.ChainVerification.Valid {
			chainStatus = "INTACT"
			s := getSig("CR-LOG-01")
			s.passing = true
			s.notes = append(s.notes, fmt.Sprintf("Flight Recorder chain intact (%d events, head %s)", chainCount, shortDigest(chainHead)))
		} else {
			chainStatus = "TAMPERED"
			s := getSig("CR-LOG-01")
			s.failed = true
			s.notes = append(s.notes, fmt.Sprintf("Flight Recorder chain verification failed: %s", input.ChainVerification.FailureReason))
		}
	}

	// Scan recorded events for runtime evidence.
	var hasPrivacyMetadata, hasSCRAM, hasSpillagePurge, hasEgressBlocked, hasDriftTrip bool
	for _, ev := range events {
		if ev.PrivacyMode.Valid() {
			hasPrivacyMetadata = true
		}
		switch ev.Kind {
		case EventSCRAM:
			hasSCRAM = true
		case EventSpillagePurge:
			hasSpillagePurge = true
		case EventEgressBlocked:
			hasEgressBlocked = true
		case EventDriftTrip:
			hasDriftTrip = true
		}
		for _, cid := range ev.CRGOControls {
			if input.Ontology.HasControl(cid) {
				s := getSig(cid)
				if ev.Kind == EventDriftTrip || ev.Kind == EventFirewallHold {
					s.degraded = true
				} else {
					s.passing = true
				}
			}
		}
	}
	if hasPrivacyMetadata {
		s := getSig("CR-FLW-02")
		s.passing = true
		s.notes = append(s.notes, "Flight Recorder privacy minimization mode recorded on events")
	}
	if hasSCRAM {
		s := getSig("CR-INC-01")
		s.passing = true
		s.notes = append(s.notes, "SCRAM event recorded in hash-chained Flight Recorder")
	}
	if hasSpillagePurge {
		s := getSig("CR-INC-02")
		s.passing = true
		s.notes = append(s.notes, "PURGED_SPILLAGE cryptographic tombstone recorded in intact chain")
	}
	if hasEgressBlocked {
		s := getSig("CR-CON-03")
		s.passing = true
		s.notes = append(s.notes, "Outbound egress block event observed in Flight Recorder")
	}
	if hasDriftTrip {
		s := getSig("CR-CON-04")
		s.degraded = true
		s.notes = append(s.notes, "Live drift tripwire event observed in Flight Recorder")
	}

	// 2. AIBOM evidence.
	aibomDigest := ""
	if input.AIBOM != nil {
		if err := VerifyAIBOM(input.AIBOM); err != nil {
			s := getSig("CR-SUP-01")
			s.failed = true
			s.notes = append(s.notes, fmt.Sprintf("AIBOM verification failed: %v", err))
		} else {
			aibomDigest = input.AIBOM.DigestSHA256
			s := getSig("CR-SUP-01")
			s.passing = true
			s.notes = append(s.notes, fmt.Sprintf("Verified canonical AIBOM (%s) covering %d overlay(s)", shortDigest(aibomDigest), len(input.AIBOM.Overlays)))
			sLog := getSig("CR-LOG-03")
			sLog.passing = true
			sLog.notes = append(sLog.notes, fmt.Sprintf("Runtime binary digest pinned in AIBOM (%s)", shortDigest(input.AIBOM.Author.BinarySHA256)))
			if input.AIBOM.CrossProviderCheck {
				sSep := getSig("CR-SEP-01")
				sSep.passing = true
				sSep.notes = append(sSep.notes, "Cross-provider author/checker separation attested in AIBOM")
			}
		}
	}

	// 3. Standing Instruction & Memory Firewall evidence.
	firewallChecked := false
	firewallHeld := false
	if input.FirewallReport != nil {
		firewallChecked = true
		firewallHeld = input.FirewallReport.Held
		if input.FirewallReport.Held {
			controls := input.FirewallReport.CRGOControls
			if len(controls) == 0 {
				controls = []string{"CR-MEM-01"}
			}
			for _, cid := range controls {
				s := getSig(cid)
				s.failed = true
				s.notes = append(s.notes, input.FirewallReport.Summary)
			}
		} else {
			for _, cid := range []string{"CR-MEM-01", "CR-MEM-02"} {
				s := getSig(cid)
				s.passing = true
				s.notes = append(s.notes, input.FirewallReport.Summary)
			}
		}
	}

	// 4. Oversight Health evidence (CR-OVR-02).
	var oversight OversightHealth
	if input.Oversight != nil {
		oversight = *input.Oversight
		oversight.CRGOControlID = "CR-OVR-02"
	} else {
		oversight = ComputeOversightHealth(input.Decisions, input.OversightConfig)
	}
	{
		s := getSig("CR-OVR-02")
		switch oversight.Status {
		case "WARNING_RUBBER_STAMP":
			s.degraded = true
			s.notes = append(s.notes, oversight.RubberStampReason)
		case "WARNING_HIGH_OVERRIDES":
			s.degraded = true
			s.notes = append(s.notes, fmt.Sprintf("High override rate observed: %d/%d (%.1f%%)",
				oversight.OverrideCount, oversight.TotalDecisions, oversight.OverrideRate*100))
		case "HEALTHY":
			s.passing = true
			s.notes = append(s.notes, fmt.Sprintf("Oversight healthy (%d decisions, override %d/%d, mean dwell %.1fs)",
				oversight.TotalDecisions, oversight.OverrideCount, oversight.TotalDecisions, oversight.MeanDwellSeconds))
		case OversightNotRead:
			s.unknown = true
			s.notes = append(s.notes, "Oversight not read, so no decisions were counted: "+oversight.Note)
		case OversightDwellNotRecorded:
			s.unknown = true
			s.notes = append(s.notes, fmt.Sprintf("%d decisions counted (override %d); they carry no review time, so the rubber-stamp check cannot run.", oversight.TotalDecisions, oversight.OverrideCount))
		default:
			s.notes = append(s.notes, fmt.Sprintf("Oversight telemetry: INSUFFICIENT_DATA (n=%d)", oversight.TotalDecisions))
		}
	}

	// 5. Overlay Receipts (docs/governance/overlay-contract.md §5.3).
	blockSevByControl := make(map[string]map[string]bool)
	for _, rcpt := range input.OverlayReceipts {
		blockSet := make(map[string]bool)
		if len(rcpt.BlockOnSeverities) == 0 {
			blockSet["critical"] = true
			blockSet["high"] = true
		} else {
			for _, sev := range rcpt.BlockOnSeverities {
				blockSet[strings.ToLower(strings.TrimSpace(sev))] = true
			}
		}
		for _, cid := range rcpt.CRGOControls {
			if !input.Ontology.HasControl(cid) {
				continue
			}
			if _, ok := blockSevByControl[cid]; !ok {
				blockSevByControl[cid] = make(map[string]bool)
			}
			for sev := range blockSet {
				blockSevByControl[cid][sev] = true
			}

			s := getSig(cid)
			switch rcpt.Status {
			case OverlayStatusDigestMismatch, OverlayStatusExecutionError, OverlayStatusTimeout:
				s.failed = true
				s.notes = append(s.notes, fmt.Sprintf("Overlay %s failed with status %s", rcpt.OverlayName, rcpt.Status))
			case OverlayStatusPartialSkippedDataLane:
				if rcpt.DeterministicRan {
					s.degraded = true
					s.notes = append(s.notes, fmt.Sprintf("Overlay %s skipped external model for data lane; deterministic checks ran", rcpt.OverlayName))
				} else {
					s.unknown = true
					s.notes = append(s.notes, fmt.Sprintf("Overlay %s skipped for data lane with no deterministic check", rcpt.OverlayName))
				}
			case OverlayStatusCompleted:
				staleRev := input.TargetRevision != "" && rcpt.RevisionDigest != "" && rcpt.RevisionDigest != input.TargetRevision
				staleAge := !rcpt.FinishedAt.IsZero() && now.Sub(rcpt.FinishedAt) > ttl
				if staleRev || staleAge {
					s.stale = true
					s.notes = append(s.notes, fmt.Sprintf("Overlay %s receipt is stale (rev=%s)", rcpt.OverlayName, shortDigest(rcpt.RevisionDigest)))
				} else {
					s.passing = true
					s.notes = append(s.notes, fmt.Sprintf("Overlay %s (%s) completed against current revision", rcpt.OverlayName, shortDigest(rcpt.ContentDigest)))
				}
			}
		}
	}

	// 6. Deduplicated Canonical Findings (unverified_note NEVER flips a control to FAILED or PASSING).
	for _, cf := range canonicalFindings {
		if cf.Tier == StageUnverifiedNote {
			continue
		}
		sevLower := strings.ToLower(strings.TrimSpace(cf.Severity))
		disp := strings.ToLower(strings.TrimSpace(cf.Disposition))
		if disp == "" {
			disp = "open"
		}
		for _, cid := range cf.CRGOControlIDs {
			if !input.Ontology.HasControl(cid) {
				continue
			}
			s := getSig(cid)
			isBlockingSev := sevLower == "critical" || sevLower == "high"
			if m, ok := blockSevByControl[cid]; ok && len(m) > 0 {
				isBlockingSev = m[sevLower]
			}
			switch disp {
			case "open":
				s.findings = append(s.findings, cf.Fingerprint)
				if cf.BlockingEligible && isBlockingSev {
					s.failed = true
					s.notes = append(s.notes, fmt.Sprintf("Open blocking %s finding %s (%s)", cf.Tier, cf.RuleID, cf.Severity))
				} else if severityRank(sevLower) >= severityRank("medium") {
					s.degraded = true
					s.notes = append(s.notes, fmt.Sprintf("Open advisory finding %s (%s)", cf.RuleID, cf.Severity))
				}
			case "accepted_with_reason", "false_positive_attested":
				if isBlockingSev {
					s.degraded = true
					s.notes = append(s.notes, fmt.Sprintf("Blocking finding %s dispositioned via %s", cf.RuleID, disp))
				}
			}
		}
	}

	// Assemble deterministic 36-control matrix preserving canonical 5-state boundaries.
	summary := RollupSummary{
		TotalControls:    len(input.Ontology.Controls),
		ByOntologyStatus: make(map[StatusCode]int, 5),
		ByLiveBadge:      make(map[LiveBadge]int, 7),
	}
	for _, sc := range AllStatusCodes() {
		summary.ByOntologyStatus[sc] = 0
	}
	for _, b := range []LiveBadge{BadgePassing, BadgeDegraded, BadgeFailed, BadgeStale, BadgeUnknown, BadgeProvider, BadgeYours} {
		summary.ByLiveBadge[b] = 0
	}

	evaluations := make([]ControlEvaluation, 0, len(input.Ontology.Controls))
	for _, ctrl := range input.Ontology.Controls {
		var badge LiveBadge
		var notes []string
		var activeFindings []string

		switch ctrl.Status {
		case StatusInheritedProvider:
			badge = BadgeProvider
			notes = []string{"Inherited from upstream provider; Control Rod never asserts automated PASSING."}
		case StatusYoursOrganizational:
			badge = BadgeYours
			notes = []string{"Owned by your organization's QA, security, or legal program; Control Rod never asserts automated PASSING."}
		default:
			sig := signals[ctrl.ID]
			if sig != nil {
				notes = sortedUniqueStrings(sig.notes)
				activeFindings = sortedUniqueStrings(sig.findings)
			}
			switch {
			case sig != nil && sig.failed:
				badge = BadgeFailed
			case sig != nil && sig.stale:
				badge = BadgeStale
			case sig != nil && sig.unknown && !sig.passing:
				badge = BadgeUnknown
			case sig != nil && sig.degraded:
				badge = BadgeDegraded
			case sig != nil && sig.passing:
				badge = BadgePassing
			default:
				badge = BadgeUnknown
				if ctrl.Status == StatusGap && len(notes) == 0 {
					notes = []string{"Gap control with no observed runtime evidence."}
				}
			}
		}

		ev := ControlEvaluation{
			ID:               ctrl.ID,
			Family:           ctrl.Family,
			Title:            ctrl.Title,
			RuntimeMode:      ctrl.RuntimeMode,
			OntologyStatus:   ctrl.Status,
			LiveBadge:        badge,
			EvidenceCount:    len(notes),
			EvidenceNotes:    notes,
			ActiveFindingIDs: activeFindings,
			StatusNote:       ctrl.StatusNote,
		}
		evaluations = append(evaluations, ev)
		summary.ByOntologyStatus[ctrl.Status]++
		summary.ByLiveBadge[badge]++
	}

	rollup := &AuditRollup{
		Schema:               AuditRollupSchemaV1,
		GeneratedAt:          now.Format(time.RFC3339),
		OntologyVersion:      input.Ontology.Version,
		OntologyDigest:       input.Ontology.DigestSHA256,
		ComplianceDisclaimer: input.Ontology.ComplianceDisclaimer,
		TargetRevision:       strings.TrimSpace(input.TargetRevision),
		ChainStatus:          chainStatus,
		ChainHeadHash:        chainHead,
		ChainEventCount:      chainCount,
		AIBOMDigest:          aibomDigest,
		FirewallChecked:      firewallChecked,
		FirewallHeld:         firewallHeld,
		OversightHealth:      oversight,
		Controls:             evaluations,
		Summary:              summary,
	}

	digestStr, err := computeAuditRollupDigest(rollup)
	if err != nil {
		return nil, fmt.Errorf("governance: compute audit rollup digest: %w", err)
	}
	rollup.BundleDigestSHA256 = digestStr
	return rollup, nil
}

// VerifyAuditRollupDigest recomputes the canonical SHA-256 digest of rollup.
func VerifyAuditRollupDigest(rollup *AuditRollup) error {
	if rollup == nil {
		return errors.New("governance: nil audit rollup")
	}
	if rollup.Schema != AuditRollupSchemaV1 {
		return fmt.Errorf("governance: unexpected audit rollup schema %q", rollup.Schema)
	}
	if strings.TrimSpace(rollup.BundleDigestSHA256) == "" {
		return errors.New("governance: audit rollup bundle_digest_sha256 is empty")
	}
	computed, err := computeAuditRollupDigest(rollup)
	if err != nil {
		return fmt.Errorf("governance: recompute audit rollup digest: %w", err)
	}
	if rollup.BundleDigestSHA256 != computed {
		return fmt.Errorf("governance: audit rollup digest mismatch: got %q, computed %q", rollup.BundleDigestSHA256, computed)
	}
	return nil
}

// ExportAuditBundle writes a sealed JSON rollup and a clean Markdown audit report into outDir.
func ExportAuditBundle(rollup *AuditRollup, outDir string) (*ExportedAuditBundle, error) {
	if rollup == nil {
		return nil, errors.New("governance: cannot export nil audit rollup")
	}
	if strings.TrimSpace(outDir) == "" {
		return nil, errors.New("governance: export outDir is required")
	}

	if strings.TrimSpace(rollup.BundleDigestSHA256) == "" {
		digestStr, err := computeAuditRollupDigest(rollup)
		if err != nil {
			return nil, fmt.Errorf("governance: seal audit rollup: %w", err)
		}
		rollup.BundleDigestSHA256 = digestStr
	}

	if err := os.MkdirAll(outDir, 0o700); err != nil {
		return nil, fmt.Errorf("governance: create export dir %q: %w", outDir, err)
	}

	jsonPath := filepath.Join(outDir, "audit-rollup.json")
	mdPath := filepath.Join(outDir, "audit-report.md")

	prettyJSON, err := json.MarshalIndent(rollup, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("governance: marshal audit rollup JSON: %w", err)
	}
	prettyJSON = append(prettyJSON, '\n')
	if err := os.WriteFile(jsonPath, prettyJSON, 0o600); err != nil {
		return nil, fmt.Errorf("governance: write %q: %w", jsonPath, err)
	}

	md := RenderAuditMarkdown(rollup)
	if err := os.WriteFile(mdPath, []byte(md), 0o600); err != nil {
		return nil, fmt.Errorf("governance: write %q: %w", mdPath, err)
	}

	return &ExportedAuditBundle{
		JSONPath:           jsonPath,
		MarkdownPath:       mdPath,
		BundleDigestSHA256: rollup.BundleDigestSHA256,
	}, nil
}

// RenderAuditMarkdown renders a human-readable, honest Markdown CRGO audit report.
func RenderAuditMarkdown(r *AuditRollup) string {
	var b strings.Builder
	b.WriteString("# Control Rod Governance Audit Rollup (CRGO)\n\n")
	fmt.Fprintf(&b, "> **Boundary & Non-Compliance Notice:** %s\n\n", r.ComplianceDisclaimer)

	b.WriteString("## Bundle Provenance\n\n")
	fmt.Fprintf(&b, "- **Schema:** `%s`\n", r.Schema)
	fmt.Fprintf(&b, "- **Generated At:** `%s`\n", r.GeneratedAt)
	fmt.Fprintf(&b, "- **Ontology:** CRGO v%s (`%s`)\n", r.OntologyVersion, r.OntologyDigest)
	fmt.Fprintf(&b, "- **Sealed Bundle Digest:** `%s`\n", r.BundleDigestSHA256)
	if r.TargetRevision != "" {
		fmt.Fprintf(&b, "- **Target Revision:** `%s`\n", r.TargetRevision)
	}
	fmt.Fprintf(&b, "- **Flight Recorder Chain:** `%s` (%d events", r.ChainStatus, r.ChainEventCount)
	if r.ChainHeadHash != "" {
		fmt.Fprintf(&b, ", head `%s`", shortDigest(r.ChainHeadHash))
	}
	b.WriteString(")\n")
	if r.AIBOMDigest != "" {
		fmt.Fprintf(&b, "- **AIBOM Digest:** `%s`\n", r.AIBOMDigest)
	}
	if r.FirewallChecked {
		fwState := "CLEAR"
		if r.FirewallHeld {
			fwState = "HELD"
		}
		fmt.Fprintf(&b, "- **Instruction & Memory Firewall:** `%s`\n", fwState)
	}

	b.WriteString("\n## Oversight Health (`CR-OVR-02`)\n\n")
	fmt.Fprintf(&b, "| Metric | Value |\n| --- | --- |\n")
	fmt.Fprintf(&b, "| Status | `%s` |\n", r.OversightHealth.Status)
	fmt.Fprintf(&b, "| Decisions | %d |\n", r.OversightHealth.TotalDecisions)
	fmt.Fprintf(&b, "| Overrides | %d (%.1f%%) |\n", r.OversightHealth.OverrideCount, r.OversightHealth.OverrideRate*100)
	fmt.Fprintf(&b, "| Mean / Median Dwell | %.2fs / %.2fs |\n", r.OversightHealth.MeanDwellSeconds, r.OversightHealth.MedianDwellSeconds)
	fmt.Fprintf(&b, "| Blind-Checker Catches | %d / %d (%.1f%%) |\n",
		r.OversightHealth.BlindCatchCount, r.OversightHealth.BlindCheckedCount, r.OversightHealth.BlindCatchRate*100)
	if r.OversightHealth.RubberStampWarning {
		fmt.Fprintf(&b, "\n> **WARNING:** %s\n", r.OversightHealth.RubberStampReason)
	}

	b.WriteString("\n## CRGO 5-State Control Matrix\n\n")
	b.WriteString("| Control ID | Family | Title | Ontology Status | Live Badge | Evidence Notes |\n")
	b.WriteString("| --- | --- | --- | --- | --- | --- |\n")
	for _, c := range r.Controls {
		noteText := "—"
		if len(c.EvidenceNotes) > 0 {
			noteText = strings.Join(c.EvidenceNotes, "; ")
		}
		fmt.Fprintf(&b, "| `%s` | `%s` | %s | `%s` | `%s` | %s |\n",
			c.ID, c.Family, escapeMarkdownCell(c.Title), c.OntologyStatus, c.LiveBadge, escapeMarkdownCell(noteText))
	}

	return b.String()
}

func computeAuditRollupDigest(r *AuditRollup) (string, error) {
	clone := *r
	clone.BundleDigestSHA256 = ""
	canon, err := canonicalJSONBytes(clone)
	if err != nil {
		return "", err
	}
	return sha256Prefixed(canon), nil
}

func medianFloat64(vals []float64) float64 {
	if len(vals) == 0 {
		return 0
	}
	cp := append([]float64(nil), vals...)
	sort.Float64s(cp)
	mid := len(cp) / 2
	if len(cp)%2 == 1 {
		return cp[mid]
	}
	return (cp[mid-1] + cp[mid]) / 2.0
}

func round4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func shortDigest(d string) string {
	d = strings.TrimSpace(d)
	if len(d) <= 19 {
		return d
	}
	return d[:19]
}

func escapeMarkdownCell(s string) string {
	s = strings.ReplaceAll(s, "\n", " ")
	return strings.ReplaceAll(s, "|", `\|`)
}
