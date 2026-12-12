package tui

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// ViewLevel identifies one of the four symmetric ISA-101 Control Room HMI levels.
type ViewLevel int

const (
	// Level1Overview focuses the L1 site annunciator, rod gauge, reserves, and oversight strip.
	Level1Overview ViewLevel = 1
	// Level2Fleet is the default working canvas: L1 strip + quiet fleet table + inline prompt bar.
	Level2Fleet ViewLevel = 2
	// Level3Decision is the 30-second Decision Instrument for the selected fleet item.
	Level3Decision ViewLevel = 3
	// Level4Governance is the Forensic Vault & Living CRGO 5-State Control Matrix.
	Level4Governance ViewLevel = 4
)

// String returns the human-readable level name.
func (l ViewLevel) String() string {
	switch l {
	case Level1Overview:
		return "L1 Overview"
	case Level2Fleet:
		return "L2 Fleet"
	case Level3Decision:
		return "L3 Decision"
	case Level4Governance:
		return "L4 Governance"
	default:
		return fmt.Sprintf("L%d", int(l))
	}
}

// ExceptThreshold matches apps/web/src/features/office/exceptions.ts (EXCEPTIONS_AT = 40).
// Above this count, healthy running rows fold into a single quiet summary line while every
// exception remains expanded.
const ExceptThreshold = 40

// DefaultComplianceDisclaimer matches governance/ontology.json compliance_disclaimer.
const DefaultComplianceDisclaimer = "Control Rod is not a quality assurance program and is not certified, qualified, or compliant with any standard. Runtime technical evidence only — no compliance claim is asserted."

// Canonical CRGO 5-state taxonomy (governance/schema.json#/$defs/statusCode).
const (
	CRGOEvidencedRuntime    = "evidenced-runtime"
	CRGOPartial             = "partial"
	CRGOGap                 = "gap"
	CRGOInheritedProvider   = "inherited-provider"
	CRGOYoursOrganizational = "yours-organizational"
)

// TileState classifies one L1 annunciator lamp.
type TileState int

const (
	TileNominal TileState = iota
	TileAttention
	TileTrip
	TileChanged
	TileUnknown
)

// AnnunciatorTile represents one backlit window on the L1 Machined Annunciator.
type AnnunciatorTile struct {
	Label  string
	Count  int
	Known  bool
	State  TileState
	Detail string
}

// Annunciator holds the fixed 4-tile ISA-101 L1 alarm strip.
// Tiles stay dark when nominal and light up only on verified exception.
type Annunciator struct {
	NeedsYou     AnnunciatorTile
	AuditTrip    AnnunciatorTile
	LaneEgress   AnnunciatorTile
	Scram        AnnunciatorTile
	InputChanged int
}

// ReserveMeter tracks one runtime/provider's usage headroom honestly.
// Nil Window5h / Window7d MUST render as "not reported", never 0%.
type ReserveMeter struct {
	Provider string
	Window5h *float64 // 0..100 used percent, nil if not reported
	Window7d *float64 // 0..100 used percent, nil if not reported
	Status   string   // "ok", "near", "paused", "offline", "not reported"
	Detail   string   // e.g., reset time, model id, or tokens/sec
}

// DeterministicCheck records a Stage-1 deterministic verification check.
type DeterministicCheck struct {
	Name   string
	Passed bool
	Known  bool
	Digest string
	Detail string
}

// OverlayFinding records a deduplicated QA, cybersecurity, or governance overlay finding.
type OverlayFinding struct {
	Overlay        string
	Severity       string // "critical", "high", "medium", "low", "note"
	Stage1Verified bool
	Message        string
	Fingerprint    string
}

// FleetItem represents one work package or active agent run in L2 and L3.
type FleetItem struct {
	ID              string
	Repo            string
	Branch          string
	DataLane        string
	Mode            string // "Fast" or "Audited"
	Runtime         string // author runtime (e.g. "claude")
	CheckerRuntime  string // blind cross-vendor checker (e.g. "codex")
	Stage           string // e.g. "CONTROL ROOM", "WORK BAY 1", "VERIFICATION", "STAGING YARD", "QUARANTINE"
	State           string // "working", "needs", "waiting", "stuck", "changed"
	AuditStatus     string // "PASSING", "TRIP", "HOLD", "PENDING", "UNVERIFIED", "STALE"
	FirewallHeld    bool
	FirewallKnown   bool // the API reported the firewall state; otherwise it is unknown, never CLEAR
	FirewallDetail  string
	EgressSummary   string
	PrivacyMode     string // "metadata-only" or "content-masked"
	StakesTier      string // "Tier 0", "Tier 1", "Tier 2"
	AssuranceHint   string // e.g. "SSH-SK / WebAuthn required"
	Checks          []DeterministicCheck
	BlindVerdict    string
	OverlayFindings []OverlayFinding
	DiffPreview     []string
	RevisionDigest  string
	EvidenceDigest  string
	AIBOMDigest     string
	Age             time.Duration
	NeedsYou        bool
	Summary         string
	CRGOControls    []string
}

// IsHealthyWorking reports whether the item is quiet, nominal running work eligible
// for exception folding above ExceptThreshold.
func (f FleetItem) IsHealthyWorking() bool {
	if f.NeedsYou || f.FirewallHeld {
		return false
	}
	if f.State != "working" {
		return false
	}
	upper := strings.ToUpper(f.AuditStatus)
	return upper != "TRIP" && upper != "HOLD" && upper != "FAILED"
}

// OversightHealth tracks Law 4 anti-rubber-stamp and human oversight telemetry.
type OversightHealth struct {
	Known                bool
	TotalDecisions       int
	Overrides            int
	BlindPackagesChecked int
	BlindCatches         int
	MedianDwellSeconds   float64
	DwellKnown           bool    // false when the API sends no dwell reading
	MinSampleThreshold   int     // default 10; below this display INSUFFICIENT DATA
	DwellFloorSeconds    float64 // default 5.0; below this triggers rubber-stamp warning
	RubberStampWarning   bool
	WindowLabel          string
	Status               string // "OK", "DEGRADED", "INSUFFICIENT DATA", "UNAVAILABLE"
}

// EffectiveStatus computes the honest oversight status from recorded counts.
func (o OversightHealth) EffectiveStatus() string {
	if !o.Known {
		return "UNAVAILABLE"
	}
	minN := o.MinSampleThreshold
	if minN <= 0 {
		minN = 10
	}
	if o.TotalDecisions < minN {
		return fmt.Sprintf("INSUFFICIENT DATA (n=%d)", o.TotalDecisions)
	}
	if o.RubberStampWarning {
		return "DEGRADED"
	}
	floor := o.DwellFloorSeconds
	if floor <= 0 {
		floor = 5.0
	}
	if o.DwellKnown && o.MedianDwellSeconds < floor {
		return "DEGRADED"
	}
	if o.Status != "" {
		return o.Status
	}
	if !o.DwellKnown {
		// Without dwell the rubber-stamp check cannot run: not OK, not degraded.
		return "DWELL NOT RECORDED"
	}
	return "OK"
}

// GovernanceControl represents one CRGO control in L4.
type GovernanceControl struct {
	ID         string
	Family     string
	Title      string
	Status     string // CRGO 5-state code
	LiveStatus string // "PASSING", "DEGRADED", "FAILED", "STALE", "NOT ENFORCED", "PROVIDER", "YOURS", "UNAVAILABLE"
	Evidence   string
}

// GovernanceFamilyRow aggregates one of the 9 CRGO families with exact 5-state counts.
type GovernanceFamilyRow struct {
	ID                  string
	Name                string
	EvidencedRuntime    int
	Partial             int
	Gap                 int
	InheritedProvider   int
	YoursOrganizational int
	Controls            []GovernanceControl
}

// Total returns the total number of controls in this CRGO family.
func (g GovernanceFamilyRow) Total() int {
	return g.EvidencedRuntime + g.Partial + g.Gap + g.InheritedProvider + g.YoursOrganizational
}

// PlantSnapshot is the immutable, point-in-time data model rendered by all 4 ISA-101 levels.
type PlantSnapshot struct {
	SiteName             string
	SampleData           bool
	AsOf                 time.Time
	Stale                bool
	Unavailable          bool
	Loading              bool // first reading not back yet: "reading", never "offline"
	SignedOut            bool // running, but nobody is signed in yet: [o] opens the app to sign in
	ErrorDetail          string
	Annunciator          Annunciator
	RodPosition          int // 0..100: 0 = fully withdrawn (normal), 50 = project bank, 100 = fully inserted (SCRAM)
	ScramActive          bool
	ScramScope           string
	Spillage             bool
	Drill                bool
	ChainIntact          bool
	ChainKnown           bool
	SealNumber           int
	FlightRecorderMode   string
	Reserves             []ReserveMeter
	Fleet                []FleetItem
	Oversight            OversightHealth
	GovernanceRows       []GovernanceFamilyRow
	ComplianceDisclaimer string
}

// KeyKind identifies terminal input events handled by the pure reducer.
type KeyKind int

const (
	KeyNone KeyKind = iota
	KeyRune
	KeyUp
	KeyDown
	KeyEnter
	KeyEsc
	KeyTab
	KeyBackspace
	KeyCtrlC
)

// KeyEvent is a normalized terminal key press.
type KeyEvent struct {
	Kind KeyKind
	Rune rune
}

// ActionKind describes a side-effect requested by Update for the runner to execute.
type ActionKind int

const (
	ActionNone ActionKind = iota
	ActionQuit
	ActionRefresh
	ActionDispatchPrompt
	ActionDecisionApprove
	ActionDecisionReturn
	ActionShowTrace
	ActionTriggerScram
	ActionExportAuditBundle
	ActionVerifyChain
	// ActionShell opens the person's own shell in the folder the session started in; the control
	// room comes back when it exits.
	ActionShell
	// ActionOpenApp opens the Control Rod app in the browser.
	ActionOpenApp
	// ActionCode starts the person's coding agent (Claude Code, Codex, ...) in this terminal, in the
	// repository the session started in: the single-agent "build fast" session, inside the control
	// room. The control room comes back when the agent exits.
	ActionCode
)

// Action is returned by Update when a key triggers an external side-effect.
type Action struct {
	Kind       ActionKind
	PackageID  string
	RepoPath   string
	PromptText string
	Reason     string
}

// AppState holds the complete, deterministic UI state for the Control Room TUI.
type AppState struct {
	Snapshot       PlantSnapshot
	Level          ViewLevel
	SelectedIndex  int
	L4FamilyIndex  int
	L3FocusDiff    bool
	ShowAllHealthy bool
	PromptMode     bool
	PromptBuffer   string
	PromptRepo     string
	PromptRepoName string // name of the repository PromptRepo is in (what `c` opens)
	QuitLabel      string
	ScramConfirm   bool
	TraceModal     bool
	StatusToast    string
	Width          int
	Height         int
	Palette        Palette
	Now            time.Time
	ReviewOpenedAt time.Time
}

// NewAppState builds a default AppState centered on L2 Quiet Fleet.
func NewAppState(snap PlantSnapshot, pal Palette) AppState {
	now := snap.AsOf
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return AppState{
		Snapshot: snap,
		Level:    Level2Fleet,
		Width:    120,
		Height:   36,
		Palette:  pal,
		Now:      now,
	}
}

// SortedFleet returns a deterministic copy of items sorted attention-first:
// NeedsYou items always float to the very top, followed by trips/firewall holds/stuck,
// input-changed, active working, and quiet waiting/paused rows.
func SortedFleet(items []FleetItem) []FleetItem {
	out := make([]FleetItem, len(items))
	copy(out, items)
	sort.SliceStable(out, func(i, j int) bool {
		pi := fleetPriority(out[i])
		pj := fleetPriority(out[j])
		if pi != pj {
			return pi < pj
		}
		if out[i].Age != out[j].Age {
			return out[i].Age > out[j].Age
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func fleetPriority(item FleetItem) int {
	if item.NeedsYou {
		return 0
	}
	audit := strings.ToUpper(item.AuditStatus)
	if item.FirewallHeld || audit == "TRIP" || audit == "FAILED" || item.State == "stuck" {
		return 1
	}
	if item.State == "changed" || audit == "HOLD" || audit == "STALE" {
		return 2
	}
	if item.State == "working" {
		return 3
	}
	return 4
}

// SelectedFleetItem returns the currently selected FleetItem in attention-sorted order.
func (s AppState) SelectedFleetItem() (FleetItem, bool) {
	sorted := SortedFleet(s.Snapshot.Fleet)
	if len(sorted) == 0 {
		return FleetItem{}, false
	}
	idx := clampIndex(s.SelectedIndex, len(sorted))
	return sorted[idx], true
}

func clampIndex(idx, n int) int {
	if n <= 0 {
		return 0
	}
	if idx < 0 {
		return 0
	}
	if idx >= n {
		return n - 1
	}
	return idx
}

// Update is the pure, deterministic state reducer for the Control Room TUI.
// It performs no I/O and is 100% unit-testable without a TTY.
func Update(state AppState, key KeyEvent) (AppState, Action) {
	if key.Kind == KeyCtrlC {
		return state, Action{Kind: ActionQuit}
	}

	// SCRAM confirmation modal takes priority so an operator can never accidentally
	// fire a SCRAM or lose focus while confirming.
	if state.ScramConfirm {
		switch {
		case key.Kind == KeyEsc || (key.Kind == KeyRune && (key.Rune == 'n' || key.Rune == 'N')):
			state.ScramConfirm = false
			state.StatusToast = "SCRAM canceled — no rods dropped"
			return state, Action{Kind: ActionNone}
		case key.Kind == KeyEnter || (key.Kind == KeyRune && (key.Rune == 'y' || key.Rune == 'Y')):
			state.ScramConfirm = false
			state.StatusToast = "SCRAM requested — awaiting control-plane confirmation"
			return state, Action{Kind: ActionTriggerScram, Reason: "operator-tui-scram"}
		default:
			return state, Action{Kind: ActionNone}
		}
	}

	// Inline prompt input mode (activated via '/' on L1/L2).
	if state.PromptMode {
		switch key.Kind {
		case KeyEsc:
			state.PromptMode = false
			state.PromptBuffer = ""
			state.StatusToast = "Prompt canceled"
			return state, Action{Kind: ActionNone}
		case KeyBackspace:
			runes := []rune(state.PromptBuffer)
			if len(runes) > 0 {
				state.PromptBuffer = string(runes[:len(runes)-1])
			}
			return state, Action{Kind: ActionNone}
		case KeyEnter:
			text := strings.TrimSpace(state.PromptBuffer)
			state.PromptMode = false
			state.PromptBuffer = ""
			if text == "" {
				state.StatusToast = "Empty prompt ignored"
				return state, Action{Kind: ActionNone}
			}
			repo := state.PromptRepo
			if repo == "" {
				if item, ok := state.SelectedFleetItem(); ok {
					repo = item.Repo
				}
			}
			state.StatusToast = fmt.Sprintf("Dispatching task to %s…", fallbackText(repo, "default repo"))
			return state, Action{
				Kind:       ActionDispatchPrompt,
				RepoPath:   repo,
				PromptText: text,
			}
		case KeyRune:
			if key.Rune >= 32 {
				state.PromptBuffer += string(key.Rune)
			}
			return state, Action{Kind: ActionNone}
		default:
			return state, Action{Kind: ActionNone}
		}
	}

	// Global navigation and emergency keys across all 4 ISA-101 levels.
	if key.Kind == KeyRune {
		switch key.Rune {
		case 'q':
			return state, Action{Kind: ActionQuit}
		case '1':
			state.Level = Level1Overview
			state.TraceModal = false
			return state, Action{Kind: ActionNone}
		case '2':
			state.Level = Level2Fleet
			state.TraceModal = false
			return state, Action{Kind: ActionNone}
		case '3':
			if _, ok := state.SelectedFleetItem(); ok {
				state.Level = Level3Decision
				state.TraceModal = false
				state.ReviewOpenedAt = state.Now
			} else {
				state.StatusToast = "No fleet item selected for L3 Decision Instrument"
			}
			return state, Action{Kind: ActionNone}
		case '4':
			state.Level = Level4Governance
			state.TraceModal = false
			return state, Action{Kind: ActionNone}
		case '!', 'S':
			state.ScramConfirm = true
			state.StatusToast = "Confirm SCRAM: press [y] or [Enter] to drop rods, [n]/[Esc] to cancel"
			return state, Action{Kind: ActionNone}
		case 'R':
			state.StatusToast = "Refreshing telemetry…"
			return state, Action{Kind: ActionRefresh}
		}
	}

	// Level-specific controls.
	switch state.Level {
	case Level1Overview, Level2Fleet:
		return updateFleetLevel(state, key)
	case Level3Decision:
		return updateDecisionLevel(state, key)
	case Level4Governance:
		return updateGovernanceLevel(state, key)
	default:
		return state, Action{Kind: ActionNone}
	}
}

func updateFleetLevel(state AppState, key KeyEvent) (AppState, Action) {
	sorted := SortedFleet(state.Snapshot.Fleet)
	n := len(sorted)
	switch {
	case key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j'):
		if n > 0 {
			state.SelectedIndex = clampIndex(state.SelectedIndex+1, n)
		}
	case key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k'):
		if n > 0 {
			state.SelectedIndex = clampIndex(state.SelectedIndex-1, n)
		}
	case key.Kind == KeyEnter:
		if n > 0 {
			state.SelectedIndex = clampIndex(state.SelectedIndex, n)
			state.Level = Level3Decision
			state.TraceModal = false
			state.ReviewOpenedAt = state.Now
		} else {
			state.StatusToast = "No work packages in fleet"
		}
	case key.Kind == KeyRune && key.Rune == '/':
		state.PromptMode = true
		state.PromptBuffer = ""
		state.Level = Level2Fleet
		state.StatusToast = "Inline quick-dispatch: type task and press Enter (Esc cancels)"
	case key.Kind == KeyRune && key.Rune == 's':
		return state, Action{Kind: ActionShell, RepoPath: state.PromptRepo}
	case key.Kind == KeyRune && key.Rune == 'c':
		return state, Action{Kind: ActionCode, RepoPath: state.PromptRepo}
	case key.Kind == KeyRune && key.Rune == 'o':
		state.StatusToast = "Opening the app in your browser…"
		return state, Action{Kind: ActionOpenApp}
	case key.Kind == KeyRune && key.Rune == 'f':
		state.ShowAllHealthy = !state.ShowAllHealthy
		if state.ShowAllHealthy {
			state.StatusToast = "Expanded all healthy running rows"
		} else {
			state.StatusToast = "Exception folding active (>40 items)"
		}
	case key.Kind == KeyRune && key.Rune == 'w':
		// Jump to first NeedsYou item.
		for i, item := range sorted {
			if item.NeedsYou {
				state.SelectedIndex = i
				state.Level = Level2Fleet
				state.StatusToast = fmt.Sprintf("Focused Needs-You item %s", item.ID)
				break
			}
		}
	}
	return state, Action{Kind: ActionNone}
}

func updateDecisionLevel(state AppState, key KeyEvent) (AppState, Action) {
	item, ok := state.SelectedFleetItem()
	switch {
	case key.Kind == KeyEsc:
		if state.TraceModal {
			state.TraceModal = false
			return state, Action{Kind: ActionNone}
		}
		state.Level = Level2Fleet
		return state, Action{Kind: ActionNone}
	case key.Kind == KeyTab:
		state.L3FocusDiff = !state.L3FocusDiff
		return state, Action{Kind: ActionNone}
	case key.Kind == KeyRune && key.Rune == 'a':
		if ok {
			state.StatusToast = fmt.Sprintf("Approve requested for %s (requires bound signature)", item.ID)
			return state, Action{Kind: ActionDecisionApprove, PackageID: item.ID}
		}
	case key.Kind == KeyRune && key.Rune == 'r':
		if ok {
			state.StatusToast = fmt.Sprintf("Return requested for %s", item.ID)
			return state, Action{Kind: ActionDecisionReturn, PackageID: item.ID}
		}
	case key.Kind == KeyRune && key.Rune == 'l':
		if ok {
			state.TraceModal = !state.TraceModal
			state.StatusToast = fmt.Sprintf("Trace view for %s", item.ID)
			return state, Action{Kind: ActionShowTrace, PackageID: item.ID}
		}
	}
	return state, Action{Kind: ActionNone}
}

func updateGovernanceLevel(state AppState, key KeyEvent) (AppState, Action) {
	n := len(state.Snapshot.GovernanceRows)
	switch {
	case key.Kind == KeyEsc:
		state.Level = Level2Fleet
	case key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j'):
		if n > 0 {
			state.L4FamilyIndex = clampIndex(state.L4FamilyIndex+1, n)
		}
	case key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k'):
		if n > 0 {
			state.L4FamilyIndex = clampIndex(state.L4FamilyIndex-1, n)
		}
	case key.Kind == KeyRune && key.Rune == 'e':
		state.StatusToast = "Export Audit Bundle: GET /records/export -> verify offline via pnpm cr verify"
		return state, Action{Kind: ActionExportAuditBundle}
	case key.Kind == KeyRune && key.Rune == 'v':
		state.StatusToast = "Chain verification requested (GET /records/verify)"
		return state, Action{Kind: ActionVerifyChain}
	}
	return state, Action{Kind: ActionNone}
}

func fallbackText(s, def string) string {
	if strings.TrimSpace(s) == "" {
		return def
	}
	return s
}
