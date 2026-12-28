package tui

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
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
	Cause           string // why it waits, in the API's words ("" when not reported)
	NotStarted      bool   // its author run is still queued: nobody has written anything yet
	Summary         string
	CRGOControls    []string
	// GateStage is the nearest gate ("release", "accept", "in-work"...), and Revision the
	// package revision a decision binds; RevisionKnown is false when no reading gave it.
	GateStage     string
	Revision      int
	RevisionKnown bool
	// ReadBack is a draft's three-way communication: the request in the agent's words, its plan
	// and the choices to confirm. Shown on the decision card while the draft waits to be released.
	ReadBack ReadBack
}

// ReadBack is what the agent heard and plans, from the draft's objective, criteria and assumptions.
type ReadBack struct {
	Heard   string
	Plan    []string
	Confirm []string
}

// Empty is true when the draft gave nothing to read back.
func (r ReadBack) Empty() bool {
	return strings.TrimSpace(r.Heard) == "" && len(r.Plan) == 0 && len(r.Confirm) == 0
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

// AuditCheck is the last check of the flight record on this machine (v on the audit level).
type AuditCheck struct {
	Running  bool
	Done     bool
	At       time.Time
	NoLog    bool // no flight record on this machine yet
	Valid    bool
	Anchored bool
	Events   int
	Problem  string
}

// AuditExport is the last audit bundle written (e on the audit level).
type AuditExport struct {
	Note    string // said beside a bundle that was written, e.g. what it leaves out
	Running bool
	Done    bool
	Dir     string
	Err     string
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
	MatrixKnown          bool // the live control matrix was read; otherwise the rows are the catalog only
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
	KeyLeft
	KeyRight
	KeyHome
	KeyEnd
	KeyDelete
	KeyPageUp
	KeyPageDown
	KeyBackTab
	KeyF1
	KeyF2
	KeyCtrl  // Ctrl with the letter in Rune (Ctrl+A is Rune 'a')
	KeyPaste // a bracketed paste, its text in Text
	KeyAlt   // Alt/Option with the key in Rune (0x7f for Alt+Backspace)
)

// KeyEvent is a normalized terminal key press.
type KeyEvent struct {
	Kind KeyKind
	Rune rune
	Text string // KeyPaste only
	Raw  []byte // the bytes it came from (for passing on at a hand-off)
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
	// ActionOpenApp opens the Control Rod app in the browser, at Action.Path when set.
	ActionOpenApp
	// ActionOpenSetup opens the app in the browser signed in, where an unconfirmed setup shows first.
	ActionOpenSetup
	// ActionCode starts the person's coding agent (Claude Code, Codex, ...) in this terminal, in the
	// repository the session started in: the single-agent "build fast" session, inside the control
	// room. The control room comes back when the agent exits.
	ActionCode
	// ActionResumeSession goes back to the shell or agent still running in the room's frame.
	ActionResumeSession
	// ActionCardShell opens the selected card's own shell (the one the app's card drawer shows)
	// inside the room's frame; PackageID names the card, PromptText its title.
	ActionCardShell
	// ActionSignDecision takes the picked work's decision: signed with the person's security key in the
	// frame, or for a return, with a press where the app takes one.
	ActionSignDecision
	ActionChatSend
	ActionChatStop
	ActionChatThreads
	ActionChatRestore
	ActionChatProposal
	ActionChatPair
	ActionChatExport
)

// Action is returned by Update when a key triggers an external side-effect.
type Action struct {
	deviceGrant string
	Path        string // ActionOpenApp: the app page to open, such as /records
	Kind        ActionKind
	PackageID   string
	RepoPath    string
	PromptText  string
	Reason      string
	// ActionSignDecision: the decision ("release", "accept", "return") and the revision it binds.
	Decision string
	Revision int
}

// AppState holds the complete, deterministic UI state for the Control Room TUI.
type AppState struct {
	chatExportHome string
	Destination    Destination
	Chat           ChatState
	CommandLine    string // Ctrl+P switches destinations without touching either draft
	ScramPending   string
	Snapshot       PlantSnapshot
	Level          ViewLevel
	SelectedID     string   // the work the cursor is on, by package ID (never a row number)
	Order          []string // the order rows were first shown in; newcomers are appended
	Review         PinnedReview
	L4FamilyIndex  int
	L1Focus        int    // 0 none, else 1+ the focused tile (WAITING ON YOU, STUCK, INPUT CHANGED, SCRAM)
	L3Pane         string // the decision card's open detail: "", "diff", "evidence" or "trace"
	L3Scroll       int    // first line shown in that detail
	l4Measure      bool   // render the audit level without the family's controls, to measure it
	l3Measure      bool   // render the decision card without its detail body, to measure it
	SessionLabel   string // a shell or agent still running behind the room ("shell in app"); set by the runner
	SessionKeeps   bool   // that session is a card's shell, which keeps running in the app after the room closes
	L4Controls     bool   // the audit level's controls section is open (Tab)
	L4Family       bool   // Enter: the selected family's controls and their evidence
	L4Scroll       int    // first line shown of that family
	L4Export       int    // 0 closed, else 1+ the chosen export (e)
	Audit          AuditCheck
	Export         AuditExport
	ShowAllHealthy bool
	ReturnNote     ReturnNote // the note being typed to send work back; open while its ID is set
	PromptMode     bool
	PromptBuffer   string
	PromptCursor   int // rune position of the cursor in PromptBuffer
	PromptRepo     string
	PromptRepoName string // name of the repository PromptRepo is in (what `c` opens)
	NoRepo         string // set when there is no repository to send a task to: why, and what to do (repo.go)
	SetupHold      bool   // setup is not confirmed in the app: the setup box holds the room (setup.go)
	SetupSkipped   bool   // the person chose to go on without confirming setup, for this session
	QuitLabel      string
	ScramConfirm   bool
	Unsent         []string // tasks that failed to send while another draft was in the prompt
	ScramChoice    int      // 0 = Cancel (where the confirmation starts), 1 = SCRAM
	QuitConfirm    bool
	Help           bool
	Filter         string // work-list filter (navigate focus, /)
	FilterMode     bool   // typing the filter
	Receipt        Receipt
	History        []string // tasks sent, oldest first
	Hist           HistoryView
	StatusToast    string
	Width          int
	Height         int
	Palette        Palette
	Now            time.Time
	ReviewOpenedAt time.Time

	rowBudget int // set by Render to fit the window: how many work rows fit (0 = all)
}

// NewAppState builds a default AppState centered on L2 Quiet Fleet.
func NewAppState(snap PlantSnapshot, pal Palette) AppState {
	now := snap.AsOf
	if now.IsZero() {
		now = time.Now().UTC()
	}
	state := AppState{
		Destination: Code,
		Level:       Level2Fleet,
		PromptMode:  true, // compose is the first focus: type a task and press Enter
		Width:       120,
		Height:      0, // no limit until the runner knows the window
		Palette:     pal,
		Now:         now,
	}
	return ApplySnapshot(state, snap)
}

// PinnedReview is the L3 review as it was when opened: refreshes never swap its content.
// Condition says why deciding on it is held: "changed" (a new revision or evidence),
// "gone" (the work left the list) or "not live" (readings stopped being fresh).
type PinnedReview struct {
	Item      FleetItem
	OpenedAt  time.Time
	Condition string
}

// Pinned reports whether a review is open.
func (r PinnedReview) Pinned() bool { return r.Item.ID != "" }

// Blocked reports whether deciding is held until the review is reloaded from a live reading.
func (r PinnedReview) Blocked() bool { return r.Condition != "" }

// ApplySnapshot takes a new reading without moving the person: rows keep their order,
// the cursor stays on the same work, and an open review stays pinned (marked if the work
// changed, left, or the reading is no longer live).
func ApplySnapshot(state AppState, snap PlantSnapshot) AppState {
	oldRows := state.Rows()
	oldPos := -1
	for i, it := range oldRows {
		if it.ID == state.SelectedID {
			oldPos = i
		}
	}
	state.Snapshot = snap
	if snap.ScramActive && !snap.Stale && !snap.Unavailable {
		state.ScramPending = ""
	}

	present := make(map[string]bool, len(snap.Fleet))
	for _, it := range snap.Fleet {
		present[it.ID] = true
	}
	order := make([]string, 0, len(snap.Fleet))
	seen := make(map[string]bool, len(snap.Fleet))
	for _, id := range state.Order {
		if present[id] && !seen[id] {
			order = append(order, id)
			seen[id] = true
		}
	}
	// New work goes at the bottom; on the first reading that is attention-first order.
	for _, it := range SortedFleet(snap.Fleet) {
		if !seen[it.ID] {
			order = append(order, it.ID)
			seen[it.ID] = true
		}
	}
	state.Order = order

	if state.SelectedID != "" && !present[state.SelectedID] && !snap.Unavailable {
		rows := state.Rows()
		state.SelectedID = ""
		if len(rows) > 0 {
			state.SelectedID = rows[clampIndex(oldPos, len(rows))].ID
		}
		if oldPos >= 0 {
			state.StatusToast = "The work you were on left the list"
		}
	}
	if state.SelectedID == "" && len(order) > 0 {
		state.SelectedID = order[0]
	}

	if snap.SignedOut && state.Review.Pinned() {
		// Losing the sign-in drops the reviewed evidence too.
		state.Review = PinnedReview{}
		if state.Level == Level3Decision {
			state.Level = Level2Fleet
		}
		state.StatusToast = "Signed out: the review was closed"
	}
	if state.Review.Pinned() {
		live, ok := findItem(snap.Fleet, state.Review.Item.ID)
		switch {
		case state.Review.Blocked():
			// Stays held until the person reloads it from a live reading.
		case snap.Unavailable || snap.Stale:
			state.Review.Condition = "not live"
		case !ok:
			state.Review.Condition = "gone"
		case changedBinding(state.Review.Item.RevisionDigest, live.RevisionDigest) ||
			changedBinding(state.Review.Item.EvidenceDigest, live.EvidenceDigest):
			state.Review.Condition = "changed"
		default:
			state.Review.Condition = ""
		}
	}
	return noteListed(state)
}

// changedBinding: a digest that was known and now reads differently (unknown stays unknown).
func changedBinding(pinned, live string) bool {
	return pinned != "" && live != pinned
}

func findItem(items []FleetItem, id string) (FleetItem, bool) {
	for _, it := range items {
		if it.ID == id {
			return it, true
		}
	}
	return FleetItem{}, false
}

// Rows is the work list in its stable order.
func (s AppState) Rows() []FleetItem {
	byID := make(map[string]FleetItem, len(s.Snapshot.Fleet))
	for _, it := range s.Snapshot.Fleet {
		byID[it.ID] = it
	}
	out := make([]FleetItem, 0, len(byID))
	for _, id := range s.Order {
		if it, ok := byID[id]; ok {
			if matchesFilter(it, s.Filter) {
				out = append(out, it)
			}
			delete(byID, id)
		}
	}
	for _, it := range SortedFleet(s.Snapshot.Fleet) {
		if _, ok := byID[it.ID]; ok && matchesFilter(it, s.Filter) {
			out = append(out, it)
		}
	}
	return out
}

// VisibleRows is what L1/L2 draw and what the cursor moves over: above the exception
// threshold healthy running rows fold away (Law 3), but never the selected one.
func (s AppState) VisibleRows() (rows []FleetItem, folded int) {
	all := s.Rows()
	folding := len(all) > ExceptThreshold && !s.ShowAllHealthy
	for _, it := range all {
		if folding && it.IsHealthyWorking() && it.ID != s.SelectedID {
			folded++
			continue
		}
		rows = append(rows, it)
	}
	return rows, folded
}

// openReview pins the selected work for L3.
func openReview(state AppState) (AppState, bool) {
	item, ok := state.SelectedFleetItem()
	if !ok {
		return state, false
	}
	state.Review = PinnedReview{Item: item, OpenedAt: state.Now}
	if state.Snapshot.Stale || state.Snapshot.Unavailable {
		// Opened from a reading that is not live: held until reloaded from a live one.
		state.Review.Condition = "not live"
	}
	state.ReviewOpenedAt = state.Now
	state.Level = Level3Decision
	state.L3Pane, state.L3Scroll = "", 0
	return state, true
}

// moveSelection moves the cursor by delta over the visible rows.
func moveSelection(state AppState, delta int) AppState {
	rows, _ := state.VisibleRows()
	if len(rows) == 0 {
		return state
	}
	pos := 0
	for i, it := range rows {
		if it.ID == state.SelectedID {
			pos = i
		}
	}
	state.SelectedID = rows[clampIndex(pos+delta, len(rows))].ID
	return state
}

// jumpNeedsYou moves to the next (dir=1) or previous (dir=-1) work needing the person.
func jumpNeedsYou(state AppState, dir int) AppState {
	rows, _ := state.VisibleRows()
	pos := -1
	for i, it := range rows {
		if it.ID == state.SelectedID {
			pos = i
		}
	}
	for step := 1; step <= len(rows); step++ {
		i := pos + dir*step
		if i < 0 || i >= len(rows) {
			break
		}
		if rows[i].NeedsYou {
			state.SelectedID = rows[i].ID
			return state
		}
	}
	if dir > 0 {
		state.StatusToast = "Nothing below needs you"
	} else {
		state.StatusToast = "Nothing above needs you"
	}
	return state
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

// SelectedFleetItem returns the work the cursor is on (the first row when none is chosen).
func (s AppState) SelectedFleetItem() (FleetItem, bool) {
	rows := s.Rows()
	if len(rows) == 0 {
		return FleetItem{}, false
	}
	for _, it := range rows {
		if it.ID == s.SelectedID {
			return it, true
		}
	}
	return rows[0], true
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
//
// Focus (spec §3.8): compose (the task prompt, where the room opens), navigate (the work
// list or a level), or an overlay (SCRAM or quit confirmation, help, task history).
func Update(state AppState, key KeyEvent) (AppState, Action) {
	none := Action{Kind: ActionNone}
	if key.Kind == KeyNone {
		return state, none
	}
	// A window too small to draw the room takes no keys but q, so nothing acts unseen.
	if tooSmall(state) {
		switch {
		case state.QuitConfirm && key.Kind == KeyEnter:
			state.QuitConfirm = false
			return state, Action{Kind: ActionQuit}
		case key.Kind == KeyEsc || key.Kind == KeyCtrlC:
			// Closes whichever box is open; SCRAM's choice waits for a window that shows it.
			state.QuitConfirm, state.ScramConfirm = false, false
		case key.Kind == KeyF2:
			state.QuitConfirm = false
			state = openScramConfirm(state)
		case key.Kind == KeyRune && (key.Rune == 'q' || key.Rune == 'Q'):
			state.ScramConfirm = false
			state.QuitConfirm = true
		}
		return state, none
	}
	// F2 reaches SCRAM from every room screen, over any other box (spec §3.8).
	if key.Kind == KeyF2 && !state.ScramConfirm {
		if state.Hist.Open {
			state.PromptBuffer = state.Hist.Draft
			state.PromptCursor = len([]rune(state.PromptBuffer))
			state.Hist = HistoryView{}
		}
		state.QuitConfirm, state.Help = false, false
		return openScramConfirm(state), none
	}
	// Ctrl+] goes back to a session still running behind the room, from any screen without a box.
	if key.Kind == KeyCtrl && key.Rune == ']' && state.CommandLine == "" && !state.chatDialogVisible() && state.SessionLabel != "" &&
		!state.ScramConfirm && !state.QuitConfirm && !state.Help && !state.Hist.Open && state.ReturnNote.ID == "" {
		return state, Action{Kind: ActionResumeSession}
	}
	// Overlays take every key until they close, so nothing behind them acts by accident.
	switch {
	case state.ScramConfirm:
		return updateScramConfirm(state, key)
	case state.QuitConfirm:
		switch {
		case key.Kind == KeyEnter:
			state.QuitConfirm = false
			return state, Action{Kind: ActionQuit}
		case key.Kind == KeyEsc || key.Kind == KeyCtrlC || (key.Kind == KeyRune && (key.Rune == 'n' || key.Rune == 'N')):
			state.QuitConfirm = false
			state.StatusToast = "Still here"
		}
		return state, none
	case state.SetupHold && state.Destination == Code && state.CommandLine == "":
		if state.Chat.Enabled && key.Kind == KeyRune && key.Rune == '/' {
			state.CommandLine = "/"
			return state, none
		}
		return updateSetupHold(state, key)
	case state.Help:
		if key.Kind == KeyEsc || key.Kind == KeyF1 || key.Kind == KeyEnter || key.Kind == KeyCtrlC ||
			(key.Kind == KeyRune && (key.Rune == 'q' || key.Rune == '?')) {
			state.Help = false
		}
		return state, none
	case state.Hist.Open:
		return updateHistory(state, key)
	case state.ReturnNote.ID != "":
		return updateReturnNote(state, key)
	}

	switch key.Kind {
	case KeyF1:
		state.Help = true
		return state, none
	}

	if state.CommandLine != "" {
		return updateCommandLine(state, key)
	}
	if state.chatDialogVisible() {
		return updateChatDialog(state, key)
	}
	if state.Chat.Enabled && key.Kind == KeyCtrl && key.Rune == 'p' {
		state.CommandLine = "/"
		return state, none
	}
	if state.Chat.Busy && key.Kind == KeyCtrlC {
		return stopChat(state)
	}
	if state.Destination == Chat {
		return updateChat(state, key)
	}
	if state.PromptMode {
		return updatePrompt(state, key)
	}
	if state.FilterMode {
		return updateFilter(state, key)
	}

	// Ctrl+C never quits on its own (spec §3.8).
	if key.Kind == KeyCtrlC {
		state.StatusToast = "Ctrl+C doesn't quit here: press q to quit"
		return state, none
	}

	// Navigate: level and emergency keys across all four levels.
	if key.Kind == KeyRune {
		switch key.Rune {
		case 'q':
			return askQuit(state)
		case '?':
			state.Help = true
			return state, none
		case '1':
			state.Level = Level1Overview
			state.L3Pane, state.L3Scroll = "", 0
			return state, none
		case '2':
			state.Level = Level2Fleet
			state.L3Pane, state.L3Scroll = "", 0
			return state, none
		case '3':
			if st, ok := openReview(state); ok {
				state = st
			} else {
				state.StatusToast = "No work selected to review"
			}
			return state, none
		case '4':
			state.Level = Level4Governance
			state.L3Pane, state.L3Scroll = "", 0
			return state, none
		case 'S':
			return openScramConfirm(state), none
		case '!':
			// Focus only: no single key ever requests a trip.
			state.Level = Level1Overview
			state.L1Focus = QuietScram + 1
			return state, none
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
		return state, none
	}
}

// compose puts the cursor back in the task prompt on the work list.
func compose(state AppState) AppState {
	state.PromptMode = true
	state.FilterMode = false
	state.Level = Level2Fleet
	state.PromptCursor = len([]rune(state.PromptBuffer))
	return state
}

func openScramConfirm(state AppState) AppState {
	state.ScramConfirm = true
	state.ScramChoice = 0 // starts on Cancel
	return state
}

// askQuit opens the quit summary; opened from a coding session, q just goes back to it.
func askQuit(state AppState) (AppState, Action) {
	if state.QuitLabel != "" {
		return state, Action{Kind: ActionQuit}
	}
	state.QuitConfirm = true
	return state, Action{Kind: ActionNone}
}

// updateScramConfirm: the confirmation starts on Cancel; tripping takes moving to SCRAM
// and pressing Enter.
func updateScramConfirm(state AppState, key KeyEvent) (AppState, Action) {
	switch {
	case key.Kind == KeyEsc || key.Kind == KeyCtrlC || (key.Kind == KeyRune && (key.Rune == 'n' || key.Rune == 'N')):
		state.ScramConfirm = false
		state.StatusToast = "SCRAM canceled — no rods dropped"
	case key.Kind == KeyLeft || key.Kind == KeyUp || key.Kind == KeyBackTab:
		state.ScramChoice = 0
	case key.Kind == KeyRight || key.Kind == KeyDown || key.Kind == KeyTab:
		state.ScramChoice = 1
	case key.Kind == KeyEnter:
		state.ScramConfirm = false
		if state.ScramChoice != 1 {
			state.StatusToast = "SCRAM canceled — no rods dropped"
			return state, Action{Kind: ActionNone}
		}
		state.ScramChoice = 0
		state.StatusToast = "Opening SCRAM in the app, where you choose its scope…"
		return state, Action{Kind: ActionTriggerScram, Reason: "operator-tui-scram"}
	}
	return state, Action{Kind: ActionNone}
}

// updateHistory is the Ctrl+R list: typing narrows it, Enter puts the task in the prompt
// (never sends), Esc puts your draft back.
func updateHistory(state AppState, key KeyEvent) (AppState, Action) {
	matches := state.HistoryMatches()
	switch key.Kind {
	case KeyEsc, KeyCtrlC:
		state.PromptBuffer = state.Hist.Draft
		state.PromptCursor = len([]rune(state.PromptBuffer))
		state.Hist = HistoryView{}
	// The list shows newest at the top: Down (and Ctrl+R, Ctrl+N) moves to older tasks,
	// Up (and Ctrl+P) back to newer ones, as drawn.
	case KeyDown:
		state.Hist.Index = min(state.Hist.Index+1, max(0, len(matches)-1))
	case KeyUp:
		state.Hist.Index = max(0, state.Hist.Index-1)
	case KeyCtrl:
		switch key.Rune {
		case 'r', 'n':
			state.Hist.Index = min(state.Hist.Index+1, max(0, len(matches)-1))
		case 'p':
			state.Hist.Index = max(0, state.Hist.Index-1)
		}
	case KeyEnter:
		if len(matches) > 0 {
			state.PromptBuffer = DraftOf(matches[clampIndex(state.Hist.Index, len(matches))])
			state.PromptCursor = len([]rune(state.PromptBuffer))
		} else {
			state.PromptBuffer = state.Hist.Draft
		}
		state.Hist = HistoryView{}
		state.PromptMode = true
	case KeyBackspace:
		if r := []rune(state.Hist.Query); len(r) > 0 {
			state.Hist.Query = string(r[:len(r)-1])
			state.Hist.Index = 0
		}
	case KeyRune:
		state.Hist.Query += string(key.Rune)
		state.Hist.Index = 0
	case KeyPaste:
		state.Hist.Query += cleanPaste(key.Text)
		state.Hist.Index = 0
	}
	return state, Action{Kind: ActionNone}
}

// updateL1Focus: on L1, w s i ! focus WAITING ON YOU, STUCK, INPUT CHANGED and SCRAM;
// Enter goes to the first of that work in the list; Esc clears the focus.
func updateL1Focus(state AppState, key KeyEvent) (AppState, Action, bool) {
	none := Action{Kind: ActionNone}
	if key.Kind == KeyRune {
		if i := strings.IndexRune("wsi!", key.Rune); i >= 0 {
			state.L1Focus = i + 1
			return state, none, true
		}
	}
	if state.L1Focus == 0 {
		return state, none, false
	}
	switch key.Kind {
	case KeyEsc:
		state.L1Focus = 0
		return state, none, true
	case KeyEnter:
		tile := state.L1Focus - 1
		if tile == QuietScram {
			state.StatusToast = "S opens the SCRAM confirmation"
			return state, none, true
		}
		for _, it := range state.Rows() {
			if tileMatches(it, tile) {
				state.SelectedID = it.ID
				state.Level = Level2Fleet
				state.L1Focus = 0
				return state, none, true
			}
		}
		state.StatusToast = "Nothing under that tile"
		return state, none, true
	}
	return state, none, false
}

// updateFilter types the work-list filter: Enter keeps it, Esc clears it.
func updateFilter(state AppState, key KeyEvent) (AppState, Action) {
	switch key.Kind {
	case KeyEnter:
		state.FilterMode = false
	case KeyEsc, KeyCtrlC:
		state.FilterMode = false
		state.Filter = ""
	case KeyBackspace:
		if r := []rune(state.Filter); len(r) > 0 {
			state.Filter = string(r[:len(r)-1])
		}
	case KeyRune:
		state.Filter += string(key.Rune)
	case KeyPaste:
		state.Filter += cleanPaste(key.Text)
	case KeyUp, KeyDown:
		state.FilterMode = false
		return updateFleetLevel(state, key)
	}
	if rows := state.Rows(); len(rows) > 0 {
		if _, ok := findItem(rows, state.SelectedID); !ok {
			state.SelectedID = rows[0].ID
		}
	}
	return state, Action{Kind: ActionNone}
}

func updateFleetLevel(state AppState, key KeyEvent) (AppState, Action) {
	if state.Level == Level1Overview {
		if st, act, ok := updateL1Focus(state, key); ok {
			return st, act
		}
	}
	switch {
	case key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j'):
		state = moveSelection(state, 1)
	case key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k'):
		state = moveSelection(state, -1)
	case key.Kind == KeyRune && key.Rune == ']':
		state = jumpNeedsYou(state, 1)
	case key.Kind == KeyRune && key.Rune == '[':
		state = jumpNeedsYou(state, -1)
	case key.Kind == KeyEnter:
		if st, ok := openReview(state); ok {
			state = st
		} else {
			state.StatusToast = "No work in the list yet"
		}
	case key.Kind == KeyEsc:
		if state.Filter != "" {
			state.Filter = ""
			state.StatusToast = "Filter cleared"
			break
		}
		state = compose(state)
	case key.Kind == KeyTab:
		state = compose(state)
	case key.Kind == KeyRune && key.Rune == '/':
		state.Level = Level2Fleet
		state.FilterMode = true
	case key.Kind == KeyRune && key.Rune == 'o':
		state.StatusToast = "Opening the app in your browser…"
		return state, Action{Kind: ActionOpenApp}
	case key.Kind == KeyRune && key.Rune == 't':
		if item, ok := state.SelectedFleetItem(); ok {
			state.StatusToast = "Opening the shell of " + cardTitle(item) + "…"
			return state, Action{Kind: ActionCardShell, PackageID: item.ID, PromptText: cardTitle(item)}
		}
		state.StatusToast = "Pick a card first, then t opens its shell"
	case key.Kind == KeyRune && key.Rune == 'f':
		state.ShowAllHealthy = !state.ShowAllHealthy
		if state.ShowAllHealthy {
			state.StatusToast = "Showing every running row"
		} else {
			state.StatusToast = "Folding healthy running rows (over 40)"
		}
	case key.Kind == KeyRune && key.Rune == 'w':
		// Jump to the first work needing the person.
		for _, item := range state.Rows() {
			if item.NeedsYou {
				state.SelectedID = item.ID
				state.Level = Level2Fleet
				break
			}
		}
	}
	return state, Action{Kind: ActionNone}
}

func updateDecisionLevel(state AppState, key KeyEvent) (AppState, Action) {
	if !state.Review.Pinned() {
		if st, ok := openReview(state); ok {
			state = st
		}
	}
	item, ok := state.Review.Item, state.Review.Pinned()
	if key.Kind == KeyRune && (key.Rune == 'a' || key.Rune == 'r') && state.Review.Blocked() {
		why := map[string]string{
			"changed":  "This work changed since you opened it",
			"gone":     "This work left the list since you opened it",
			"not live": "The readings stopped being live while you reviewed",
		}[state.Review.Condition]
		state.StatusToast = why + ". Press u to reload the review before deciding"
		return state, Action{Kind: ActionNone}
	}
	switch {
	case key.Kind == KeyEsc:
		if state.L3Pane != "" {
			state.L3Pane, state.L3Scroll = "", 0
			return state, Action{Kind: ActionNone}
		}
		state.Level = Level2Fleet
		state.Review = PinnedReview{}
		return state, Action{Kind: ActionNone}
	case key.Kind == KeyRune && key.Rune == 'u':
		if state.Snapshot.Unavailable || state.Snapshot.Stale {
			state.StatusToast = "The readings are not live yet; reload once they are"
			return state, Action{Kind: ActionNone}
		}
		live, found := findItem(state.Snapshot.Fleet, state.Review.Item.ID)
		if !found {
			state.StatusToast = "This work is no longer in the list; press Esc to go back"
			return state, Action{Kind: ActionNone}
		}
		state.Review = PinnedReview{Item: live, OpenedAt: state.Now}
		state.ReviewOpenedAt = state.Now
		state.StatusToast = "Review reloaded"
		return state, Action{Kind: ActionNone}
	case key.Kind == KeyRune && (key.Rune == 'd' || key.Rune == 'e' || key.Rune == 't' || key.Rune == 'l'):
		pane := map[rune]string{'d': "diff", 'e': "evidence", 't': "trace", 'l': "trace"}[key.Rune]
		if state.L3Pane == pane {
			state.L3Pane = ""
		} else {
			state.L3Pane = pane
		}
		state.L3Scroll = 0
		if pane == "trace" && ok && state.L3Pane == "trace" {
			return state, Action{Kind: ActionShowTrace, PackageID: item.ID}
		}
		return state, Action{Kind: ActionNone}
	case key.Kind == KeyTab || key.Kind == KeyBackTab:
		order := []string{"", "diff", "evidence", "trace"}
		i := 0
		for j, o := range order {
			if o == state.L3Pane {
				i = j
			}
		}
		step := 1
		if key.Kind == KeyBackTab {
			step = len(order) - 1
		}
		state.L3Pane, state.L3Scroll = order[(i+step)%len(order)], 0
		return state, Action{Kind: ActionNone}
	case state.L3Pane != "" && (key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j')):
		state.L3Scroll = min(state.L3Scroll+1, l3MaxScroll(state, item))
	case state.L3Pane != "" && (key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k')):
		// After a resize the stored offset can sit past the end: start from what is shown.
		state.L3Scroll = max(0, min(state.L3Scroll, l3MaxScroll(state, item))-1)
	case state.L3Pane != "" && key.Kind == KeyPageDown:
		state.L3Scroll = min(state.L3Scroll+10, l3MaxScroll(state, item))
	case state.L3Pane != "" && key.Kind == KeyPageUp:
		state.L3Scroll = max(0, min(state.L3Scroll, l3MaxScroll(state, item))-10)
	case key.Kind == KeyRune && (key.Rune == 'a' || key.Rune == 'r'):
		if !ok {
			break
		}
		return decideKey(state, item, key.Rune == 'r')
	}
	return state, Action{Kind: ActionNone}
}

// versionNote asks you to check the app shows the version you reviewed here.
func versionNote(item FleetItem) string {
	if item.RevisionDigest == "" {
		return ": check it is the version you reviewed"
	}
	return ": check it shows version " + TruncatePlain(item.RevisionDigest, 14)
}

func updateGovernanceLevel(state AppState, key KeyEvent) (AppState, Action) {
	n := len(state.Snapshot.GovernanceRows)
	// e: export choices, starting on the first; Enter does the chosen one, Esc closes.
	if state.L4Export > 0 {
		switch key.Kind {
		case KeyEsc, KeyCtrlC:
			state.L4Export = 0
		case KeyUp, KeyLeft, KeyBackTab:
			state.L4Export = 1
		case KeyDown, KeyRight, KeyTab:
			state.L4Export = 2
		case KeyEnter:
			choice := state.L4Export
			state.L4Export = 0
			if choice == 2 {
				state.StatusToast = "Opening the app's record, where you export a signed window bundle…"
				return state, Action{Kind: ActionOpenApp, Path: "/records"}
			}
			if state.Export.Running {
				state.StatusToast = "Still writing the audit bundle…"
				break
			}
			state.Export = AuditExport{Running: true}
			state.StatusToast = "Writing an audit bundle…"
			return state, Action{Kind: ActionExportAuditBundle}
		}
		return state, Action{Kind: ActionNone}
	}
	switch {
	case key.Kind == KeyEsc:
		switch {
		case state.L4Family:
			state.L4Family, state.L4Scroll = false, 0
		case state.L4Controls:
			state.L4Controls = false
		default:
			state.Level = Level2Fleet
		}
	case key.Kind == KeyTab || key.Kind == KeyBackTab || (key.Kind == KeyRune && key.Rune == 'c'):
		state.L4Controls, state.L4Family, state.L4Scroll = !state.L4Controls, false, 0
	case key.Kind == KeyEnter:
		if !state.L4Controls {
			state.L4Controls = true
		} else if n > 0 {
			state.L4Family, state.L4Scroll = true, 0
		}
	case state.L4Family && (key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j')):
		state.L4Scroll = min(state.L4Scroll+1, l4MaxScroll(state))
	case state.L4Family && (key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k')):
		state.L4Scroll = max(0, min(state.L4Scroll, l4MaxScroll(state))-1)
	case state.L4Family && key.Kind == KeyPageDown:
		state.L4Scroll = min(state.L4Scroll+10, l4MaxScroll(state))
	case state.L4Family && key.Kind == KeyPageUp:
		state.L4Scroll = max(0, min(state.L4Scroll, l4MaxScroll(state))-10)
	case state.L4Controls && (key.Kind == KeyDown || (key.Kind == KeyRune && key.Rune == 'j')):
		if n > 0 {
			state.L4FamilyIndex = clampIndex(state.L4FamilyIndex+1, n)
		}
	case state.L4Controls && (key.Kind == KeyUp || (key.Kind == KeyRune && key.Rune == 'k')):
		if n > 0 {
			state.L4FamilyIndex = clampIndex(state.L4FamilyIndex-1, n)
		}
	case key.Kind == KeyRune && key.Rune == 'e':
		state.L4Export = 1
	case key.Kind == KeyRune && key.Rune == 'v':
		if state.Audit.Running {
			state.StatusToast = "Still checking the flight record…"
			break
		}
		state.Audit = AuditCheck{Running: true}
		state.StatusToast = "Checking the flight record on this machine…"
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

// updatePrompt edits the one-line task prompt: cursor keys, word and line deletes, safe
// paste (never sends), Esc keeps the draft, Ctrl+C clears it.
func updatePrompt(state AppState, key KeyEvent) (AppState, Action) {
	runes := []rune(state.PromptBuffer)
	cur := clampCursor(state.PromptCursor, len(runes))
	set := func(r []rune, c int) {
		state.PromptBuffer = string(r)
		state.PromptCursor = clampCursor(c, len(r))
	}
	insert := func(text string) {
		ins := []rune(text)
		r := append(append(append([]rune{}, runes[:cur]...), ins...), runes[cur:]...)
		set(r, cur+len(ins))
	}
	wordLeft := func() int {
		i := cur
		for i > 0 && runes[i-1] == ' ' {
			i--
		}
		for i > 0 && runes[i-1] != ' ' {
			i--
		}
		return i
	}
	wordRight := func() int {
		i := cur
		for i < len(runes) && runes[i] == ' ' {
			i++
		}
		for i < len(runes) && runes[i] != ' ' {
			i++
		}
		return i
	}
	switch key.Kind {
	case KeyAlt:
		switch key.Rune {
		case 'b':
			set(runes, wordLeft())
		case 'f':
			set(runes, wordRight())
		case 'd':
			set(append(append([]rune{}, runes[:cur]...), runes[wordRight():]...), cur)
		case 0x7f:
			i := wordLeft()
			set(append(append([]rune{}, runes[:i]...), runes[cur:]...), i)
		}
	case KeyEsc, KeyTab:
		state.PromptMode = false
		if strings.TrimSpace(state.PromptBuffer) != "" {
			state.StatusToast = "Draft kept: Tab goes back to it"
		}
	case KeyUp, KeyDown:
		if len(runes) == 0 {
			state.PromptMode = false // into the work list
		}
	case KeyCtrlC:
		if len(runes) == 0 {
			state.StatusToast = "Ctrl+C doesn't quit here: type /quit"
			break
		}
		set(nil, 0)
		state.StatusToast = "Draft cleared"
	case KeyEnter:
		text := strings.TrimSpace(state.PromptBuffer)
		if text == "" {
			return state, Action{Kind: ActionNone}
		}
		if IsCommandDraft(text) {
			return runCommand(state, text)
		}
		text = strings.TrimPrefix(text, "/") // "//" types a task starting with a slash
		// A key or two typed into the task box by mistake (q, a, y meant for the room) is never
		// sent as a new card, nor kept to land in front of the next task: it is cleared, and the
		// way out is said.
		if utf8.RuneCountInString(text) < 3 {
			set(nil, 0)
			state.StatusToast = "“" + text + "” was too short for a task: cleared. To quit: Esc, then q (or /quit)"
			return state, Action{Kind: ActionNone}
		}
		// Nowhere to send it: the words stay in the prompt and the room says what to do.
		if state.NoRepo != "" {
			state.StatusToast = state.NoRepo
			return state, Action{Kind: ActionNone}
		}
		set(nil, 0)
		if len(state.Unsent) > 0 {
			// A task that failed to send earlier comes back now that the prompt is free.
			next := DraftOf(state.Unsent[0])
			state.Unsent = state.Unsent[1:]
			set([]rune(next), len([]rune(next)))
		}
		state.Receipt = Receipt{Text: text, Stage: "sending"}
		repo := state.PromptRepo
		if repo == "" {
			if item, ok := state.SelectedFleetItem(); ok {
				repo = item.Repo
			}
		}
		return state, Action{Kind: ActionDispatchPrompt, RepoPath: repo, PromptText: text}
	case KeyBackspace:
		if cur > 0 {
			set(append(append([]rune{}, runes[:cur-1]...), runes[cur:]...), cur-1)
		}
	case KeyDelete:
		if cur < len(runes) {
			set(append(append([]rune{}, runes[:cur]...), runes[cur+1:]...), cur)
		}
	case KeyLeft:
		set(runes, cur-1)
	case KeyRight:
		set(runes, cur+1)
	case KeyHome:
		set(runes, 0)
	case KeyEnd:
		set(runes, len(runes))
	case KeyCtrl:
		switch key.Rune {
		case 'r':
			state.Hist = HistoryView{Open: true, Draft: state.PromptBuffer}
			if len(state.History) == 0 {
				state.StatusToast = "No tasks sent yet"
			}
		case 'a':
			set(runes, 0)
		case 'e':
			set(runes, len(runes))
		case 'b':
			set(runes, cur-1)
		case 'f':
			set(runes, cur+1)
		case 'u': // delete to the start
			set(append([]rune{}, runes[cur:]...), 0)
		case 'k': // delete to the end
			set(append([]rune{}, runes[:cur]...), cur)
		case 'w': // delete the word before the cursor
			i := wordLeft()
			set(append(append([]rune{}, runes[:i]...), runes[cur:]...), i)
		case 'd':
			if cur < len(runes) {
				set(append(append([]rune{}, runes[:cur]...), runes[cur+1:]...), cur)
			}
		}
	case KeyPaste:
		insert(PlainText(cleanPaste(key.Text)))
		if IsCommandDraft(strings.TrimSpace(state.PromptBuffer)) {
			state.PromptBuffer = DraftOf(strings.TrimSpace(state.PromptBuffer))
			state.PromptCursor = len([]rune(state.PromptBuffer))
		}
	case KeyRune:
		if key.Rune >= 32 {
			insert(string(key.Rune))
		}
	}
	return state, Action{Kind: ActionNone}
}

func clampCursor(c, n int) int {
	if c < 0 {
		return 0
	}
	if c > n {
		return n
	}
	return c
}

// cardTitle is how the room names a card: its title, else its id.
func cardTitle(item FleetItem) string {
	if t := strings.TrimSpace(PlainText(item.Summary)); t != "" {
		return TruncatePlain(t, 40)
	}
	return item.ID
}

// decideKey is a (the gate's decision: release or accept) and r (return) on the decision card.
// With the gate and revision known, a signs it with the person's security key, and r on work at
// its accept gate asks for the note that says what to change, then sends the work back.
// Otherwise the card opens in the app, as before.
func decideKey(state AppState, item FleetItem, back bool) (AppState, Action) {
	if state.Review.Condition != "" {
		state.StatusToast = "Deciding is held: " + map[string]string{
			"changed": "press u to reload the review first", "gone": "this work left the list", "not live": "press u to reload the review first",
		}[state.Review.Condition]
		return state, Action{Kind: ActionNone}
	}
	if back && returnsHere(item) {
		state.ReturnNote = ReturnNote{ID: item.ID, Revision: item.Revision, Title: cardTitle(item)}
		return state, Action{Kind: ActionNone}
	}
	// Without the gate and revision readings, the app decides, as before.
	if back || item.GateStage == "" || !item.RevisionKnown {
		if back {
			state.StatusToast = "Opening " + item.ID + " in the app to return it there" + versionNote(item)
			return state, Action{Kind: ActionDecisionReturn, PackageID: item.ID}
		}
		state.StatusToast = "Opening " + item.ID + " in the app to accept it there" + versionNote(item)
		return state, Action{Kind: ActionDecisionApprove, PackageID: item.ID}
	}
	kind := ""
	switch {
	case item.GateStage == "release" || item.GateStage == "accept":
		kind = item.GateStage
	default:
		state.StatusToast = "Nothing to sign on this work yet: it is " + fallbackText(item.GateStage, "in work")
		return state, Action{Kind: ActionNone}
	}
	return state, Action{Kind: ActionSignDecision, PackageID: item.ID, PromptText: cardTitle(item), Decision: kind, Revision: item.Revision}
}

// ReturnNote is the note typed on the decision card to send work back for another revision. It is
// bound to the revision on screen when r was pressed.
type ReturnNote struct {
	ID       string
	Title    string
	Revision int
	Text     string
}

// maxReturnNote bounds a note, in characters, so a stray paste cannot flood the box.
const maxReturnNote = 2000

// updateReturnNote types the note. Enter sends the return with it (signed only where the app asks); Esc or Ctrl+C sends nothing.
func updateReturnNote(state AppState, key KeyEvent) (AppState, Action) {
	none := Action{Kind: ActionNone}
	add := func(text string) {
		r := append([]rune(state.ReturnNote.Text), []rune(text)...)
		if len(r) > maxReturnNote {
			r = r[:maxReturnNote]
			state.StatusToast = "The note is full: " + strconv.Itoa(maxReturnNote) + " characters at most"
		}
		state.ReturnNote.Text = string(r)
	}
	switch key.Kind {
	case KeyEsc, KeyCtrlC:
		state.ReturnNote = ReturnNote{}
		state.StatusToast = "Nothing was sent back"
	case KeyBackspace:
		if r := []rune(state.ReturnNote.Text); len(r) > 0 {
			state.ReturnNote.Text = string(r[:len(r)-1])
		}
	case KeyCtrl:
		if key.Rune == 'u' {
			state.ReturnNote.Text = ""
		}
	case KeyPaste:
		add(cleanPaste(key.Text))
	case KeyRune:
		if key.Rune >= 32 {
			add(string(key.Rune))
		}
	case KeyEnter:
		note := state.ReturnNote
		reason := strings.TrimSpace(note.Text)
		if reason == "" {
			state.StatusToast = "Say what to change first, or Esc to leave it"
			return state, none
		}
		// The work can move on while the note is typed: the note is kept, and nothing is signed.
		item := state.Review.Item
		if state.Review.Condition != "" || item.ID != note.ID || item.Revision != note.Revision {
			state.StatusToast = "This work changed while you typed: Esc, then u reloads the review"
			return state, none
		}
		state.ReturnNote = ReturnNote{}
		return state, Action{Kind: ActionSignDecision, PackageID: note.ID, PromptText: note.Title, Decision: "return", Revision: note.Revision, Reason: reason}
	}
	return state, none
}

// returnsHere is true when the room can sign a return itself: work at its accept gate, with its
// revision known. A draft has nothing to send back, and other work goes back in the app.
func returnsHere(item FleetItem) bool {
	return item.RevisionKnown && item.GateStage == "accept"
}

// keepReturnNote puts a note back in its box when its return was not signed or was refused, while
// the person is still on that work's decision card and has not started another note.
func keepReturnNote(state AppState, p DecisionPrompt) AppState {
	if p.Kind != "return" || p.Reason == "" || state.ReturnNote.ID != "" || state.Level != Level3Decision || state.Review.Item.ID != p.PackageID {
		return state
	}
	state.ReturnNote = ReturnNote{ID: p.PackageID, Title: p.Title, Revision: p.Revision, Text: p.Reason}
	return state
}
