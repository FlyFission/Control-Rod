package tui

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func fixedTime() time.Time {
	return time.Date(2026, 12, 10, 14, 32, 8, 0, time.UTC)
}

func nominalSnapshot() PlantSnapshot {
	fPtr := func(v float64) *float64 { return &v }
	return PlantSnapshot{
		SiteName:           "acme-core",
		AsOf:               fixedTime(),
		Stale:              false,
		Unavailable:        false,
		RodPosition:        0,
		ScramActive:        false,
		Drill:              false,
		ChainIntact:        true,
		ChainKnown:         true,
		SealNumber:         12,
		FlightRecorderMode: "metadata-only",
		Annunciator: Annunciator{
			NeedsYou:   AnnunciatorTile{Label: "NEEDS YOU", Count: 0, Known: true, State: TileNominal},
			AuditTrip:  AnnunciatorTile{Label: "AUDIT TRIP", Count: 0, Known: true, State: TileNominal},
			LaneEgress: AnnunciatorTile{Label: "LANE/EGRESS", Count: 0, Known: true, State: TileNominal},
			Scram:      AnnunciatorTile{Label: "SCRAM", Count: 0, Known: true, State: TileNominal, Detail: "NONE"},
		},
		Reserves: []ReserveMeter{
			{Provider: "claude", Window5h: fPtr(35), Window7d: fPtr(22), Status: "ok", Detail: "nominal"},
			{Provider: "grok", Window5h: nil, Window7d: nil, Status: "not reported", Detail: "unreported"},
		},
		Fleet: []FleetItem{
			{
				ID:          "WP-0101",
				Repo:        "acme/service-a",
				DataLane:    "internal",
				Mode:        "Fast",
				Runtime:     "claude",
				Stage:       "WORK BAY 1",
				State:       "working",
				AuditStatus: "PASSING",
				Age:         5 * time.Minute,
				NeedsYou:    false,
				Summary:     "Implement pagination helper",
			},
			{
				ID:          "WP-0102",
				Repo:        "acme/service-b",
				DataLane:    "public",
				Mode:        "Fast",
				Runtime:     "codex",
				Stage:       "STAGING YARD",
				State:       "waiting",
				AuditStatus: "PENDING",
				Age:         9 * time.Minute,
				NeedsYou:    false,
				Summary:     "Queued behind build step",
			},
		},
		Oversight: OversightHealth{
			Known:                true,
			TotalDecisions:       20,
			Overrides:            0,
			BlindPackagesChecked: 18,
			BlindCatches:         3,
			MedianDwellSeconds:   38,
			MinSampleThreshold:   10,
			DwellFloorSeconds:    5,
			Status:               "OK",
		},
		GovernanceRows:       CanonicalCRGOFamilies(true),
		ComplianceDisclaimer: DefaultComplianceDisclaimer,
	}
}

func TestL1DarkBoardRuleNominalHasNoAmberOrRed(t *testing.T) {
	for _, mode := range []ColorMode{ColorTrue, Color256} {
		state := NewAppState(nominalSnapshot(), NewPalette(mode))
		state.Level = Level2Fleet
		out := Render(state)

		if ContainsWarmOrTripANSI(out) {
			t.Fatalf("mode=%v: nominal dark board emitted amber or trip-red ANSI escape sequences:\n%s", mode, out)
		}
		plain := StripANSI(out)
		if !strings.Contains(plain, GlyphActive) {
			t.Errorf("expected active glyph %q for running work", GlyphActive)
		}
		if !strings.Contains(plain, GlyphPaused) {
			t.Errorf("expected paused glyph %q for normal waiting work", GlyphPaused)
		}
		if !strings.Contains(plain, "grok —") {
			t.Errorf("expected a dash for an unreported reserve meter")
		}
		if !strings.Contains(plain, "live 14:32:08 UTC") {
			t.Errorf("expected explicit freshness timestamp in L1 header:\n%s", plain)
		}
	}
}

func TestL1DrillUsesNeutralStripedPlateNotRed(t *testing.T) {
	snap := nominalSnapshot()
	snap.ScramActive = true
	snap.Drill = true
	snap.RodPosition = 100
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level1Overview

	out := Render(state)
	if ContainsWarmOrTripANSI(out) {
		t.Fatalf("drill mode must never emit warm amber or trip red ANSI codes:\n%s", out)
	}
	plain := StripANSI(out)
	if !strings.Contains(plain, "/// DRILL ///") {
		t.Fatalf("expected striped drill marker in L1 output:\n%s", plain)
	}
}

func TestL1UnavailableNeverFakesHealthyZeros(t *testing.T) {
	snap := unavailableSnapshot(fixedTime(), "connection refused")
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level2Fleet

	out := Render(state)
	plain := StripANSI(out)

	if !strings.Contains(plain, "UNAVAILABLE") {
		t.Fatalf("expected UNAVAILABLE marker when API is offline:\n%s", plain)
	}
	if !strings.Contains(plain, GlyphUnknown) {
		t.Fatalf("expected hatched unknown glyph %q when API is offline:\n%s", GlyphUnknown, plain)
	}
	if strings.Contains(plain, "LIVE ·") {
		t.Fatalf("unavailable snapshot must never claim LIVE:\n%s", plain)
	}
	if strings.Contains(plain, "NEEDS YOU 0") || strings.Contains(plain, "AUDIT TRIP 0") {
		t.Fatalf("unavailable snapshot must never fake zero annunciator counts:\n%s", plain)
	}
}

func TestL1StaleDisplaysAsOfTimestampAndHatchedRods(t *testing.T) {
	snap := nominalSnapshot()
	snap.Stale = true
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level1Overview

	plain := StripANSI(Render(state))
	if !strings.Contains(plain, "NOT LIVE · as of 14:32:08 UTC") {
		t.Fatalf("expected NOT LIVE timestamp in header:\n%s", plain)
	}
	if !strings.Contains(plain, "RODS [░░░░░] UNKNOWN") {
		t.Fatalf("expected hatched UNKNOWN rods when stale:\n%s", plain)
	}
}

func TestL2FleetSortingNeedsYouFloatsToTop(t *testing.T) {
	items := []FleetItem{
		{ID: "WP-001", State: "waiting", Age: 40 * time.Minute},
		{ID: "WP-002", State: "working", Age: 15 * time.Minute},
		{ID: "WP-003", State: "stuck", AuditStatus: "TRIP", Age: 10 * time.Minute},
		{ID: "WP-004", State: "needs", NeedsYou: true, Age: 5 * time.Minute},
		{ID: "WP-005", State: "needs", NeedsYou: true, Age: 25 * time.Minute},
		{ID: "WP-006", State: "changed", Age: 12 * time.Minute},
	}

	sorted := SortedFleet(items)
	wantOrder := []string{"WP-005", "WP-004", "WP-003", "WP-006", "WP-002", "WP-001"}
	for i, want := range wantOrder {
		if sorted[i].ID != want {
			t.Fatalf("position %d: got %s, want %s (full order: %v)", i, sorted[i].ID, want, sorted)
		}
	}
}

func TestL2ExceptionFoldingAboveFortyItems(t *testing.T) {
	snap := nominalSnapshot()
	snap.Fleet = nil
	snap.Fleet = append(snap.Fleet, FleetItem{
		ID: "WP-ATTN", Repo: "acme/auth", State: "needs", NeedsYou: true, AuditStatus: "HOLD", Age: 10 * time.Minute,
	})
	for i := 0; i < 45; i++ {
		snap.Fleet = append(snap.Fleet, FleetItem{
			ID: fmt.Sprintf("WP-%03d", i+1), Repo: "acme/worker", State: "working", AuditStatus: "PENDING", Age: time.Minute,
		})
	}
	state := NewAppState(snap, NewPalette(ColorNone))
	state.Level = Level2Fleet
	state.PromptMode = false

	foldedOut := Render(state)
	if !strings.Contains(foldedOut, "WP-ATTN") {
		t.Fatalf("exception item must stay expanded when folding:\n%s", foldedOut)
	}
	if !strings.Contains(foldedOut, "+45 healthy running folded") {
		t.Fatalf("expected healthy running rows to fold above 40 items:\n%s", foldedOut)
	}

	// Press 'f' to expand all healthy rows.
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: 'f'})
	expandedOut := Render(state)
	if strings.Contains(expandedOut, "healthy running folded") {
		t.Fatalf("pressing 'f' should expand folded healthy rows")
	}
	if !strings.Contains(expandedOut, "WP-045") {
		t.Fatalf("expected all healthy rows rendered after pressing 'f'")
	}
}

func TestUpdateKeyboardNavigationAndModals(t *testing.T) {
	state := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	state.PromptRepo = "/workspace/acme/payments-api"

	// Initial level is L2, selected index 0 (WP-0142, oldest NeedsYou).
	if state.Level != Level2Fleet || selPos(state) != 0 {
		t.Fatalf("unexpected initial state: level=%v idx=%d", state.Level, selPos(state))
	}

	// The room opens ready to type; Esc goes to the work list.
	if !state.PromptMode {
		t.Fatal("the room opens in compose focus")
	}
	state, _ = Update(state, KeyEvent{Kind: KeyEsc})

	// Move down with 'j', up with 'k'.
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: 'j'})
	if selPos(state) != 1 {
		t.Fatalf("after j: got idx=%d, want 1", selPos(state))
	}
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: 'k'})
	if selPos(state) != 0 {
		t.Fatalf("after k: got idx=%d, want 0", selPos(state))
	}

	// Level switching 1-4.
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: '1'})
	if state.Level != Level1Overview {
		t.Fatalf("after 1: got %v, want L1", state.Level)
	}
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: '4'})
	if state.Level != Level4Governance {
		t.Fatalf("after 4: got %v, want L4", state.Level)
	}
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: '2'})
	if state.Level != Level2Fleet {
		t.Fatalf("after 2: got %v, want L2", state.Level)
	}

	// Enter opens L3 Decision Instrument; Esc returns to L2.
	state, _ = Update(state, KeyEvent{Kind: KeyEnter})
	if state.Level != Level3Decision {
		t.Fatalf("after Enter: got %v, want L3", state.Level)
	}
	state, act := Update(state, KeyEvent{Kind: KeyRune, Rune: 'a'})
	if act.Kind != ActionDecisionApprove || act.PackageID != "WP-0142" {
		t.Fatalf("after 'a' in L3: got act=%+v", act)
	}
	state, act = Update(state, KeyEvent{Kind: KeyRune, Rune: 'r'})
	if act.Kind != ActionDecisionReturn || act.PackageID != "WP-0142" {
		t.Fatalf("after 'r' in L3: got act=%+v", act)
	}
	state, act = Update(state, KeyEvent{Kind: KeyRune, Rune: 'l'})
	if act.Kind != ActionShowTrace || state.L3Pane != "trace" {
		t.Fatalf("after 'l' in L3: expected trace modal toggle, got act=%+v pane=%q", act, state.L3Pane)
	}
	// First Esc closes trace modal; second Esc returns to L2.
	state, _ = Update(state, KeyEvent{Kind: KeyEsc})
	if state.Level != Level3Decision || state.L3Pane != "" {
		t.Fatalf("first Esc should close trace modal in L3")
	}
	state, _ = Update(state, KeyEvent{Kind: KeyEsc})
	if state.Level != Level2Fleet {
		t.Fatalf("second Esc should return to L2, got %v", state.Level)
	}

	// Tab goes back to typing; backspace edits; Enter sends and stays ready for the next task.
	state, _ = Update(state, KeyEvent{Kind: KeyTab})
	if !state.PromptMode {
		t.Fatalf("expected PromptMode=true after Tab")
	}
	for _, r := range "fix authx" {
		state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: r})
	}
	state, _ = Update(state, KeyEvent{Kind: KeyBackspace})
	if state.PromptBuffer != "fix auth" {
		t.Fatalf("expected buffer 'fix auth', got %q", state.PromptBuffer)
	}
	state, act = Update(state, KeyEvent{Kind: KeyEnter})
	if !state.PromptMode || state.Receipt.Stage != "sending" {
		t.Fatalf("after Enter the prompt stays ready and a receipt follows: mode=%v receipt=%+v", state.PromptMode, state.Receipt)
	}
	if act.Kind != ActionDispatchPrompt || act.PromptText != "fix auth" || act.RepoPath != "/workspace/acme/payments-api" {
		t.Fatalf("unexpected dispatch action: %+v", act)
	}

	// In the prompt, '!' and 'S' are letters. F2 opens the SCRAM confirmation from anywhere,
	// starting on Cancel: Enter there cancels; tripping takes moving to SCRAM, then Enter.
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: 'S'})
	if state.ScramConfirm || state.PromptBuffer != "S" {
		t.Fatalf("S in the prompt is a letter: %q", state.PromptBuffer)
	}
	state, act = Update(state, KeyEvent{Kind: KeyF2})
	if !state.ScramConfirm || act.Kind != ActionNone || state.ScramChoice != 0 {
		t.Fatalf("F2 opens the confirmation on Cancel")
	}
	state, act = Update(state, KeyEvent{Kind: KeyEnter})
	if state.ScramConfirm || act.Kind != ActionNone {
		t.Fatalf("Enter on Cancel cancels, got %+v", act)
	}
	// In the work list: '!' only focuses (never trips); S opens the confirmation.
	state, _ = Update(state, KeyEvent{Kind: KeyEsc})
	state, act = Update(state, KeyEvent{Kind: KeyRune, Rune: '!'})
	if state.ScramConfirm || act.Kind != ActionNone || state.Level != Level1Overview {
		t.Fatalf("! only focuses the SCRAM tile")
	}
	state, _ = Update(state, KeyEvent{Kind: KeyRune, Rune: 'S'})
	state, act = Update(state, KeyEvent{Kind: KeyRune, Rune: 'y'})
	if !state.ScramConfirm || act.Kind != ActionNone {
		t.Fatalf("y is not a shortcut: the choice is deliberate")
	}
	state, _ = Update(state, KeyEvent{Kind: KeyRight})
	state, act = Update(state, KeyEvent{Kind: KeyEnter})
	if state.ScramConfirm || act.Kind != ActionTriggerScram {
		t.Fatalf("choosing SCRAM then Enter trips, got modal=%v act=%+v", state.ScramConfirm, act)
	}
}

func TestL3DecisionInstrumentRendersCustodyFirewallBlindVerdictAndDiff(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level3Decision
	state.ReviewOpenedAt = fixedTime().Add(-19 * time.Second)
	state.Now = fixedTime()

	// Item 0: WP-0142 (passing blind check, clear firewall, diff preview, CRGO IDs)
	out0 := StripANSI(Render(state))
	for _, want := range []string{
		"DECIDE · Add hardware-backed",
		"0:19 ago",
		"WHY YOU", "It waits on your decision",
		"WHAT CHANGED", "verifySshSkAssertion", "d shows the whole change",
		"WHAT BLOCKS", "nothing blocks it",
		"CHECKED", "claude wrote it · codex checked it blind: PASS",
		"WHERE", "WP-0142",
		"a accept in the app", "r return in the app", "e evidence",
	} {
		if !strings.Contains(out0, want) {
			t.Errorf("L3 WP-0142 missing %q:\n%s", want, out0)
		}
	}
	// Evidence is one key away, with the checks, findings, firewall and controls.
	state.PromptMode = false
	ev, _ := Update(state, KeyEvent{Kind: KeyRune, Rune: 'e'})
	outE := StripANSI(Render(ev))
	for _, want := range []string{"EVIDENCE", "[STAGE-1]", "[UNVERIFIED NOTE]", "Firewall clear", "CR-OVR-01"} {
		if !strings.Contains(outE, want) {
			t.Errorf("L3 evidence missing %q:\n%s", want, outE)
		}
	}

	// Ensure no unqualified compliance claims appear.
	lower0 := strings.ToLower(out0)
	for _, forbidden := range []string{"soc 2 compliant", "nrc certified", "iso 42001 certified", "fully compliant"} {
		if strings.Contains(lower0, forbidden) {
			t.Errorf("L3 emitted forbidden unqualified compliance claim %q", forbidden)
		}
	}

	// Item 1: WP-0148 (FirewallHeld == true, compact 80-col stacked layout)
	state.SelectedID = state.Rows()[1].ID
	state.Review = PinnedReview{}
	state.Width = 80
	out1 := StripANSI(Render(state))
	for _, want := range []string{
		"Rotate webhook",
		"held at the firewall",
		"AGENTS.md",
		"more: e shows the evidence",
	} {
		if !strings.Contains(out1, want) {
			t.Errorf("L3 WP-0148 (80-col) missing %q:\n%s", want, out1)
		}
	}
}

func TestL4GovernanceMatrixAllNineFamilies36ControlsAndOversightGauge(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	// Trigger rubber-stamp warning to verify amber alert rendering.
	snap.Oversight.RubberStampWarning = true
	snap.Oversight.MedianDwellSeconds = 2.4

	state := NewAppState(snap, NewPalette(ColorTrue))
	state.Level = Level4Governance
	state.L4Controls = true // c opens the families and their controls
	raw := Render(state)
	plain := StripANSI(raw)

	families := []string{"CR-INV", "CR-CON", "CR-FLW", "CR-LOG", "CR-MEM", "CR-SEP", "CR-OVR", "CR-SUP", "CR-INC"}
	for _, fam := range families {
		if !strings.Contains(plain, fam) {
			t.Errorf("L4 Governance Matrix missing CRGO family %s:\n%s", fam, plain)
		}
	}

	// Verify exact total 36 controls & 5-state totals matching governance/ontology.json.
	totEvid, totPart, totGap, totProv, totYours := 0, 0, 0, 0, 0
	for _, f := range snap.GovernanceRows {
		totEvid += f.EvidencedRuntime
		totPart += f.Partial
		totGap += f.Gap
		totProv += f.InheritedProvider
		totYours += f.YoursOrganizational
	}
	if totEvid != 13 || totPart != 16 || totGap != 2 || totProv != 2 || totYours != 3 {
		t.Fatalf("CRGO 5-state totals mismatch: evid=%d part=%d gap=%d prov=%d yours=%d",
			totEvid, totPart, totGap, totProv, totYours)
	}
	if totEvid+totPart+totGap+totProv+totYours != 36 {
		t.Fatalf("expected 36 total CRGO controls, got %d", totEvid+totPart+totGap+totProv+totYours)
	}

	state.L4Controls = false // the plain questions come back with Esc
	plain = StripANSI(Render(state))
	for _, want := range []string{
		"reviews look rushed",
		"1 override in 28 decisions",
		"blind checks caught 5 of 24",
		"median review 2s",
		"not a quality assurance program",
		"e export",
		"CAN I CHECK IT?",
	} {
		if !strings.Contains(plain, want) {
			t.Errorf("L4 Governance Matrix missing %q:\n%s", want, plain)
		}
	}

	// Verify insufficient-data honesty when TotalDecisions < MinSampleThreshold.
	snap.Oversight.RubberStampWarning = false
	snap.Oversight.TotalDecisions = 4
	snap.Oversight.MinSampleThreshold = 10
	state.Snapshot = snap
	plainLowN := StripANSI(Render(state))
	if !strings.Contains(plainLowN, "too few decisions to judge") {
		t.Fatalf("expected honest INSUFFICIENT DATA (n=4) when below threshold:\n%s", plainLowN)
	}
}

func TestNoColorModeEmitsZeroANSIAndPreservesAllShapeGlyphs(t *testing.T) {
	if got := DetectColorMode(false, func(k string) string {
		if k == "NO_COLOR" {
			return "1"
		}
		return ""
	}); got != ColorNone {
		t.Fatalf("NO_COLOR=1 must yield ColorNone, got %v", got)
	}
	if got := DetectColorMode(true, func(string) string { return "truecolor" }); got != ColorNone {
		t.Fatalf("--no-color flag must yield ColorNone, got %v", got)
	}

	snap := DemoSnapshot(fixedTime())
	// Add a changed item and an unknown check so all 7 primary shape glyphs appear across levels.
	snap.Fleet = append(snap.Fleet, FleetItem{
		ID: "WP-0199", Repo: "acme/drift", DataLane: "internal", Mode: "Fast",
		State: "changed", AuditStatus: "STALE", Age: 2 * time.Minute, Summary: "Base input changed",
	})
	snap.Annunciator.Scram.Known = false // an unread SCRAM state shows the unknown glyph

	pal := NewPalette(ColorNone)
	var combined strings.Builder
	for _, lvl := range []ViewLevel{Level1Overview, Level2Fleet, Level3Decision, Level4Governance} {
		st := NewAppState(snap, pal)
		st.Level = lvl
		out := Render(st)
		if ContainsANSI(out) {
			t.Fatalf("level %v emitted ANSI escape sequence in NO_COLOR mode:\n%q", lvl, out)
		}
		combined.WriteString(out)
	}

	all := combined.String()
	for name, glyph := range map[string]string{
		"active":        GlyphActive,
		"needs-you":     GlyphNeedsYou,
		"trip":          GlyphTrip,
		"paused":        GlyphPaused,
		"input-changed": GlyphInputChanged,
		"unknown":       GlyphUnknown,
		"evidenced":     GlyphEvidenced,
	} {
		if !strings.Contains(all, glyph) {
			t.Errorf("NO_COLOR output missing %s glyph %q", name, glyph)
		}
	}
}

func TestFetchSnapshotLiveHappyPathAndScram(t *testing.T) {
	var authSeen atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer test-secret-token" {
			authSeen.Add(1)
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/office/figures":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"generated_at": "2026-12-10T14:32:00Z",
				"needs_me":     1,
				"figures": []map[string]any{
					{
						"id":         "run-1",
						"package_id": "WP-9001",
						"title":      "Verify enclave egress proxy",
						"role":       "author",
						"state":      "needs",
						"place":      "your-office",
						"since":      "2026-12-10T14:20:00Z",
						"data_lane":  "export-controlled",
						"project_id": "enclave-core",
						"marks":      map[string]any{"gate": true, "safety": true},
					},
					{
						"id":         "run-2",
						"package_id": "WP-9002",
						"title":      "Build deterministic report",
						"role":       "author",
						"state":      "working",
						"place":      "process",
						"since":      "2026-12-10T14:30:00Z",
						"data_lane":  "internal",
						"project_id": "acme-app",
					},
				},
			})
		case "/packages":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"id":              "WP-9001",
					"repo":            "acme/enclave-core",
					"branch":          "cr/egress-proxy",
					"runtime":         "claude",
					"checker_runtime": "codex",
					"audit_status":    "PASSING",
					"egress_summary":  "enforced (loopback only)",
					"blind_verdict":   "PASS (blind cross-vendor)",
					"crgo_controls":   []string{"CR-CON-03", "CR-FLW-01"},
				},
			})
		case "/usage":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"telemetry": []map[string]any{{"runtime": "grok", "runs": 3, "reported": 0}},
			})
		case "/usage/limits":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"reported": true,
				"providers": []map[string]any{
					{
						"id": "claude",
						"windows": []map[string]any{
							{"id": "five_hour", "used_percent": 44.0, "status": "allowed"},
							{"id": "seven_day", "used_percent": 29.0, "status": "allowed"},
						},
					},
				},
				"local_inference": map[string]any{
					"nodes": []map[string]any{
						{"engine": "openai-compat", "status": "online", "model_id": "qwen2.5-coder:32b", "tg_tps": 52.0},
					},
				},
			})
		case "/governance/oversight":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"total_decisions":        30,
				"overrides":              2,
				"blind_packages_checked": 25,
				"blind_catches":          6,
				"median_dwell_seconds":   36.0,
				"min_sample_threshold":   10,
				"dwell_floor_seconds":    5.0,
				"window_label":           "30d",
				"status":                 "OK",
			})
		case "/governance/matrix":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"chain_known":  true,
				"chain_intact": true,
				"seal_number":  77,
				"families": []map[string]any{
					{
						"id": "CR-CON", "name": "Confinement & Isolation",
						"evidenced_runtime": 1, "partial": 2, "gap": 1,
					},
				},
			})
		case "/scrams":
			_ = json.NewEncoder(w).Encode(map[string]any{"scrams": []any{}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	snap := FetchSnapshotWithClient(context.Background(), srv.Client(), srv.URL, "test-secret-token", fixedTime())

	if snap.Unavailable {
		t.Fatalf("expected live snapshot to be available, got error: %s", snap.ErrorDetail)
	}
	if authSeen.Load() == 0 {
		t.Fatalf("expected Bearer authorization header on API requests")
	}
	if snap.Annunciator.NeedsYou.Count != 1 || !snap.Annunciator.NeedsYou.Known {
		t.Fatalf("unexpected NeedsYou tile: %+v", snap.Annunciator.NeedsYou)
	}
	if len(snap.Fleet) != 2 {
		t.Fatalf("expected 2 fleet items, got %d", len(snap.Fleet))
	}
	if snap.Fleet[0].Repo != "acme/enclave-core" || snap.Fleet[0].CheckerRuntime != "codex" {
		t.Fatalf("expected /packages enrichment on WP-9001, got %+v", snap.Fleet[0])
	}
	if len(snap.Reserves) != 2 || snap.Reserves[0].Provider != "claude" || snap.Reserves[0].Window5h == nil || *snap.Reserves[0].Window5h != 44.0 {
		t.Fatalf("unexpected reserves: %+v", snap.Reserves)
	}
	if !snap.Oversight.Known || snap.Oversight.Overrides != 2 || snap.Oversight.TotalDecisions != 30 {
		t.Fatalf("unexpected oversight: %+v", snap.Oversight)
	}
	if !snap.ChainKnown || !snap.ChainIntact || snap.SealNumber != 77 {
		t.Fatalf("unexpected chain metadata: known=%v intact=%v seal=%d", snap.ChainKnown, snap.ChainIntact, snap.SealNumber)
	}
}

func TestFetchSnapshotOfflineGracefulUnavailable(t *testing.T) {
	// Start and immediately close a server so the address refuses connections cleanly.
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	closedURL := srv.URL
	srv.Close()

	snap := FetchSnapshotWithClient(context.Background(), srv.Client(), closedURL, "", fixedTime())
	if !snap.Unavailable {
		t.Fatalf("expected Unavailable=true when API is offline")
	}
	if snap.Annunciator.NeedsYou.Known || snap.Annunciator.Scram.Known {
		t.Fatalf("expected unknown annunciator tiles when offline: %+v", snap.Annunciator)
	}

	out := StripANSI(Render(NewAppState(snap, NewPalette(ColorNone))))
	if !strings.Contains(out, "UNAVAILABLE") || !strings.Contains(out, GlyphUnknown) {
		t.Fatalf("offline render must show UNAVAILABLE and hatched glyph:\n%s", out)
	}
}

func TestDispatchPromptHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/prompt" {
			http.Error(w, "bad route", http.StatusNotFound)
			return
		}
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if body["repo_path"] != "/repos/control-rod" || body["text"] != "add golden test" {
			http.Error(w, "unexpected payload", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"card_id":           "cap_123",
			"project_id":        "proj_9",
			"expected_to_start": true,
		})
	}))
	defer srv.Close()

	res, err := DispatchPromptWithClient(context.Background(), srv.Client(), srv.URL, "tok", "/repos/control-rod", "add golden test")
	if err != nil {
		t.Fatalf("DispatchPrompt failed: %v", err)
	}
	if res.CardID != "cap_123" || res.ProjectID != "proj_9" || !res.ExpectedToStart {
		t.Fatalf("unexpected DispatchResult: %+v", res)
	}
}

func TestRunnerOnceAndInteractiveLoop(t *testing.T) {
	// 1. --once snapshot mode
	var buf bytes.Buffer
	err := Run(context.Background(), Config{
		Demo:         true,
		Once:         true,
		InitialLevel: Level2Fleet,
		NoColor:      true,
		Width:        100,
		Now:          fixedTime,
	}, nil, &buf)
	if err != nil {
		t.Fatalf("Run --once failed: %v", err)
	}
	if ContainsANSI(buf.String()) {
		t.Fatalf("--once with NoColor emitted ANSI escapes")
	}
	if !strings.Contains(buf.String(), "[SAMPLE DATA]") || !strings.Contains(buf.String(), "WP-0142") {
		t.Fatalf("--once demo output missing expected content:\n%s", buf.String())
	}

	// 2. Interactive key loop with prompt dispatch & quit
	var dispatchedText string
	buf.Reset()
	keys := strings.NewReader("ship tests\r\t4q\r")
	err = Run(context.Background(), Config{
		Demo:            true,
		Once:            false,
		NoColor:         true,
		Width:           100,
		RefreshInterval: time.Hour,
		DefaultRepo:     "/repos/acme",
		Now:             fixedTime,
		Dispatcher: func(_ context.Context, repoPath, text string) (DispatchResult, error) {
			dispatchedText = repoPath + "::" + text
			return DispatchResult{CardID: "cap_test", ProjectID: "proj_test"}, nil
		},
	}, keys, &buf)
	if err != nil {
		t.Fatalf("interactive Run failed: %v", err)
	}
	if dispatchedText != "/repos/acme::ship tests" {
		t.Fatalf("expected inline dispatch '/repos/acme::ship tests', got %q", dispatchedText)
	}
	if !strings.Contains(buf.String(), "CAN I CHECK IT?") {
		t.Fatalf("expected interactive session to render L4 after pressing '4'")
	}
}

func TestParseKeySequence(t *testing.T) {
	cases := []struct {
		in   []byte
		kind KeyKind
		r    rune
		n    int
	}{
		{[]byte("\x1b[A"), KeyUp, 0, 3},
		{[]byte("\x1b[B"), KeyDown, 0, 3},
		{[]byte("\x1b"), KeyEsc, 0, 1},
		{[]byte("\r"), KeyEnter, 0, 1},
		{[]byte("\t"), KeyTab, 0, 1},
		{[]byte{0x7f}, KeyBackspace, 0, 1},
		{[]byte{0x03}, KeyCtrlC, 0, 1},
		{[]byte("j"), KeyRune, 'j', 1},
	}
	for _, tc := range cases {
		ev, n := ParseKeySequence(tc.in)
		if ev.Kind != tc.kind || ev.Rune != tc.r || n != tc.n {
			t.Errorf("ParseKeySequence(%q) = (%+v, %d), want (%v, %q, %d)", tc.in, ev, n, tc.kind, tc.r, tc.n)
		}
	}
}

func TestFetchSnapshotGovernanceCamelCaseAndSpillage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/office/figures":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"generated_at": "2026-12-10T14:32:00Z",
				"needs_me":     0,
				"figures":      []any{},
			})
		case "/scrams":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"scrams": []map[string]any{
					{
						"scram": map[string]any{
							"id":         "scram_1",
							"scope":      "project",
							"project_id": "payments-api",
							"drill":      false,
							"reason":     "Spillage containment triggered",
						},
					},
				},
			})
		case "/governance/oversight":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalDecisions":        12,
				"humanOverrideCount":    0,
				"blindCheckTotal":       10,
				"blindCheckCaughtCount": 2,
				"meanDwellSeconds":      3.2,
				"rubberStampAlert":      true,
			})
		case "/governance/matrix":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"complianceDisclaimer": "Custom non-compliance notice.",
				"families": []map[string]any{
					{"id": "CR-INC", "name": "Incident, Spillage & Recovery"},
				},
				"controls": []map[string]any{
					{"id": "CR-INC-01", "family": "CR-INC", "title": "SCRAM", "status": "evidenced-runtime", "effectiveStatus": "evidenced-runtime", "status_note": "active"},
					{"id": "CR-INC-02", "family": "CR-INC", "title": "Spillage Purge", "status": "gap", "effectiveStatus": "gap", "status_note": "not built"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	snap := FetchSnapshotWithClient(context.Background(), srv.Client(), srv.URL, "", fixedTime())
	if !snap.ScramActive || !snap.Spillage || snap.RodPosition != 50 {
		t.Fatalf("expected active project spillage SCRAM with RodPosition=50, got scram=%v spill=%v rod=%d",
			snap.ScramActive, snap.Spillage, snap.RodPosition)
	}
	if !snap.Oversight.Known || !snap.Oversight.RubberStampWarning || snap.Oversight.TotalDecisions != 12 {
		t.Fatalf("expected camelCase oversight decoded cleanly, got %+v", snap.Oversight)
	}
	if len(snap.GovernanceRows) != 1 || snap.GovernanceRows[0].EvidencedRuntime != 1 || snap.GovernanceRows[0].Gap != 1 {
		t.Fatalf("expected top-level controls rolled up into CR-INC family, got %+v", snap.GovernanceRows)
	}
	if snap.ComplianceDisclaimer != "Custom non-compliance notice." {
		t.Fatalf("expected camelCase complianceDisclaimer, got %q", snap.ComplianceDisclaimer)
	}

	l1 := NewAppState(snap, NewPalette(ColorTrue))
	l1.Level = Level1Overview // rods are one key away from the work list
	out := StripANSI(Render(l1))
	if !strings.Contains(out, "SCRAM IN FORCE · SPILLAGE") || !strings.Contains(out, "PROJ BANK 50%") {
		t.Fatalf("expected spillage SCRAM banner and 50%% project bank rods:\n%s", out)
	}
}

// A new install answers 401 until someone signs in: the session says so, and how, not "offline".
func TestSignedOutSaysHowToSignIn(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"code":"signed-out"}`))
	}))
	defer srv.Close()
	snap := FetchSnapshot(context.Background(), srv.URL, "")
	if !snap.SignedOut {
		t.Fatalf("a 401 from every call should read as signed out, got %+v", snap)
	}
	st := NewAppState(snap, NewPalette(ColorNone))
	out := Render(st)
	if !strings.Contains(out, "Not signed in yet.") || !strings.Contains(out, "Press o to open Control Rod") {
		t.Fatalf("signed-out frame should say how to sign in:\n%s", out)
	}
	if strings.Contains(out, "Control plane offline") {
		t.Fatalf("signed out is not offline:\n%s", out)
	}
}

// With only the card list readable (the terminal's key before it could read the live figures),
// the fleet holds live work only, by title, and nothing unread is shown as known (Law 2).
func TestCardListOnlyIsHonest(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/packages" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`[{"id":"P-LIVE","title":"Fix the login typo","status":"in-work"},{"id":"P-DONE","title":"Old finished work","status":"accepted"},{"id":"P-CLOSED","title":"Closed work","status":"closed"}]`))
	}))
	defer srv.Close()
	snap := FetchSnapshot(context.Background(), srv.URL, "")
	if len(snap.Fleet) != 1 || snap.Fleet[0].ID != "P-LIVE" {
		t.Fatalf("fleet should hold only the live card, got %+v", snap.Fleet)
	}
	st := NewAppState(snap, NewPalette(ColorNone))
	st.Width = 120
	out := Render(st)
	for _, want := range []string{"Fix the login typo", "not reported: ", "scram", "type a task for"} {
		if !strings.Contains(out, want) {
			t.Fatalf("frame should contain %q:\n%s", want, out)
		}
	}
	for _, bad := range []string{"Old finished work", "Closed work", " 0s", "PENDING", "FW: CLEAR", "WITHDRAWN"} {
		if strings.Contains(out, bad) {
			t.Fatalf("frame should not contain %q:\n%s", bad, out)
		}
	}
}

// Figures load but cards carry no audit/egress reading and dwell is null:
// those instruments must read unknown, never a nominal zero or OK (Law 2).
func TestMissingReadingsStayUnknown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/office/figures":
			_, _ = w.Write([]byte(`{"figures":[{"id":"P-1","title":"Fix the login typo","state":"working","since":"2026-12-12T00:00:00Z"}],"needs_me":0}`))
		case "/packages":
			_, _ = w.Write([]byte(`[{"id":"P-1","title":"Fix the login typo","status":"in-work"}]`))
		case "/governance/oversight":
			_, _ = w.Write([]byte(`{"totalDecisions":40,"humanOverrideCount":1,"meanDwellSeconds":null}`))
		default:
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer srv.Close()
	snap := FetchSnapshot(context.Background(), srv.URL, "")
	if snap.Annunciator.AuditTrip.Known || snap.Annunciator.LaneEgress.Known {
		t.Fatalf("audit/egress tiles must be unknown without readings: %+v %+v", snap.Annunciator.AuditTrip, snap.Annunciator.LaneEgress)
	}
	if snap.Oversight.DwellKnown {
		t.Fatalf("null dwell must stay unknown")
	}
	if st := snap.Oversight.EffectiveStatus(); st == "OK" {
		t.Fatalf("oversight without dwell must not read OK")
	}
	st := NewAppState(snap, NewPalette(ColorNone))
	st.Width = 120
	st.Level = Level4Governance
	out := Render(st)
	if strings.Contains(out, "review 0s") || strings.Contains(out, "● OK ·") {
		t.Fatalf("frame shows a measured zero or OK for missing dwell:\n%s", out)
	}
	if !strings.Contains(out, "median review —") {
		t.Fatalf("frame should show the dwell as a dash:\n%s", out)
	}
	st.Level = Level3Decision
	if out := Render(st); strings.Contains(out, "PENDING") {
		t.Fatalf("L3 shows PENDING for a missing verdict:\n%s", out)
	}
}

func TestRepoNameMatchesWorktree(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	root := t.TempDir()
	main := filepath.Join(root, "payments-api")
	run := func(dir string, args ...string) {
		c := exec.Command("git", args...)
		c.Dir = dir
		c.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	if err := os.MkdirAll(filepath.Join(main, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	run(main, "init", "-q")
	run(main, "commit", "-q", "--allow-empty", "-m", "x")
	wt := filepath.Join(root, "pr483")
	run(main, "worktree", "add", "-q", "--detach", wt)
	for _, dir := range []string{main, filepath.Join(main, "sub"), wt} {
		if got := repoName(dir); got != "payments-api" {
			t.Fatalf("repoName(%s) = %q, want payments-api", dir, got)
		}
	}
}

// A slow API never holds up the keyboard: the room draws "reading" at once, and q
// quits while the first read is still out (Law 2: reading, never offline or zero).
func TestRoomDrawsAndQuitsWhileReadIsSlow(t *testing.T) {
	release := make(chan struct{})
	defer close(release)
	keys := make(chan []byte, 1)
	var buf bytes.Buffer
	done := make(chan error, 1)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor:         true,
			Width:           100,
			RefreshInterval: time.Hour,
			Now:             fixedTime,
			Keys:            keys,
			Fetcher: func(ctx context.Context) PlantSnapshot {
				select {
				case <-release:
				case <-ctx.Done():
				}
				return DemoSnapshot(fixedTime())
			},
		}, strings.NewReader(""), &buf)
	}()
	keys <- []byte("\tq\r")
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Run: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("q did not quit while the first read was still out")
	}
	out := buf.String()
	if !strings.Contains(out, "reading…") || !strings.Contains(out, "Reading live work") {
		t.Fatalf("first frame should say it is reading:\n%s", out)
	}
	if strings.Contains(out, "offline") {
		t.Fatalf("a first read still out is not offline:\n%s", out)
	}
}

func TestKeepLastGoodAndMarkStale(t *testing.T) {
	now := fixedTime()
	good := DemoSnapshot(now)
	good.SampleData = false
	good.AsOf = now
	down := unavailableSnapshot(now.Add(time.Minute), "connection refused")

	kept := KeepLastGood(good, down)
	if kept.Unavailable || !kept.Stale || !kept.AsOf.Equal(now) || len(kept.Fleet) != len(good.Fleet) {
		t.Fatalf("a failed read must keep the last good reading, marked not live: %+v", kept)
	}
	st := NewAppState(kept, NewPalette(ColorNone))
	st.Width = 120
	if out := Render(st); !strings.Contains(out, "NOT LIVE · as of") {
		t.Fatalf("kept reading should say NOT LIVE with its time:\n%s", out)
	}
	signedOut := down
	signedOut.SignedOut = true
	if got := KeepLastGood(good, signedOut); !got.SignedOut {
		t.Fatal("signed out must pass through, not hide behind an old reading")
	}
	if got := KeepLastGood(loadingSnapshot(now), down); !got.Unavailable || got.Loading {
		t.Fatal("with no good reading yet, offline shows as offline")
	}
	if MarkStale(good, now.Add(15*time.Second), 10*time.Second).Stale {
		t.Fatal("15 s old with a 10 s refresh is within grace")
	}
	if !MarkStale(good, now.Add(25*time.Second), 10*time.Second).Stale {
		t.Fatal("25 s old with a 10 s refresh is past grace and must read not live")
	}
}

// Each source keeps its own last good reading and time: a later good usage read never
// freshens a failed SCRAM read, and live work stays shown, marked NOT LIVE, past grace.
func TestReadingsArePerSource(t *testing.T) {
	t0 := fixedTime()
	ok := func(at time.Time) Readings {
		var r Readings
		r.Figures = reading[apiFiguresResponse]{At: at, Val: apiFiguresResponse{
			GeneratedAt: at.Format(time.RFC3339),
			Figures:     []apiFigure{{ID: "P-1", Title: "Fix the login typo", State: "working", Since: at.Format(time.RFC3339)}},
		}}
		r.Packages = reading[[]apiPackage]{At: at, Val: []apiPackage{{ID: "P-1", Title: "Fix the login typo", Status: "in-work"}}}
		r.Scrams = reading[apiScramsResponse]{At: at}
		r.Usage = reading[apiUsageResponse]{At: at}
		return r
	}
	down := errors.New("connection refused")
	var kept Readings
	kept.Merge(ok(t0))

	// Only usage comes back later; SCRAM and work fail.
	later := t0.Add(30 * time.Second)
	n := Readings{}
	n.Figures.Err, n.Packages.Err, n.Scrams.Err = down, down, down
	n.Usage = reading[apiUsageResponse]{At: later}
	kept.Merge(n)

	snap := BuildSnapshot("http://127.0.0.1:7300", kept, later, 20*time.Second)
	if snap.Unavailable {
		t.Fatal("kept work must stay on screen")
	}
	if snap.Annunciator.Scram.Known {
		t.Fatal("a SCRAM reading past grace must read unknown, whatever usage did")
	}
	if !snap.Stale || !snap.AsOf.Equal(t0) {
		t.Fatalf("work past grace must be NOT LIVE as of its read time, got stale=%v asOf=%v", snap.Stale, snap.AsOf)
	}
	if len(snap.Fleet) != 1 {
		t.Fatalf("kept work should still list P-1, got %+v", snap.Fleet)
	}

	// Within grace, the SCRAM reading still counts.
	if s := BuildSnapshot("http://127.0.0.1:7300", kept, t0.Add(5*time.Second), 20*time.Second); !s.Annunciator.Scram.Known {
		t.Fatal("a SCRAM reading inside grace is still known")
	}

	// A good empty list replaces the old one.
	empty := ok(later)
	empty.Figures.Val.Figures = nil
	empty.Packages.Val = []apiPackage{}
	kept.Merge(empty)
	if s := BuildSnapshot("http://127.0.0.1:7300", kept, later, 20*time.Second); len(s.Fleet) != 0 {
		t.Fatalf("a good empty read must clear old work, got %+v", s.Fleet)
	}

	// Losing the sign-in drops everything kept.
	gone := Readings{}
	gone.Figures.Err, gone.Packages.Err = errSignedOut, errSignedOut
	kept.Merge(gone)
	if s := BuildSnapshot("http://127.0.0.1:7300", kept, later, 20*time.Second); !s.SignedOut || len(s.Fleet) != 0 {
		t.Fatalf("signed out must show no kept work: %+v", s)
	}
}

// The reader polls on its own clock, not on keys: readings keep coming while nothing is typed
// (as while a shell or agent has the terminal).
func TestReaderPollsOnItsOwnClock(t *testing.T) {
	var calls atomic.Int32
	keys := make(chan []byte, 1)
	done := make(chan error, 1)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor:         true,
			Width:           100,
			RefreshInterval: 10 * time.Millisecond,
			Now:             fixedTime,
			Keys:            keys,
			Fetcher: func(context.Context) PlantSnapshot {
				calls.Add(1)
				return DemoSnapshot(fixedTime())
			},
		}, strings.NewReader(""), io.Discard)
	}()
	time.Sleep(200 * time.Millisecond)
	keys <- []byte("\tq\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if calls.Load() < 5 {
		t.Fatalf("expected the reader to keep polling, got %d reads", calls.Load())
	}
}

func selPos(s AppState) int {
	for i, it := range s.Rows() {
		if it.ID == s.SelectedID {
			return i
		}
	}
	return -1
}

func fleetOf(items ...FleetItem) PlantSnapshot {
	return PlantSnapshot{SiteName: "t", AsOf: fixedTime(), Fleet: items,
		Annunciator: Annunciator{Scram: AnnunciatorTile{Known: true}}}
}

func ids(rows []FleetItem) string {
	var out []string
	for _, r := range rows {
		out = append(out, r.ID)
	}
	return strings.Join(out, ",")
}

// Refreshes never move the person: rows keep their order, newcomers (even ones needing
// the person) go at the bottom, and the cursor stays on the same work.
func TestRowsKeepTheirPlaceAcrossRefreshes(t *testing.T) {
	a := FleetItem{ID: "A", State: "working", Age: time.Minute}
	b := FleetItem{ID: "B", State: "working", Age: 2 * time.Minute}
	c := FleetItem{ID: "C", State: "working", Age: 3 * time.Minute}
	st := NewAppState(fleetOf(a, b, c), NewPalette(ColorNone))
	first := ids(st.Rows())
	st = moveSelection(st, 1)
	sel := st.SelectedID

	// B now needs the person and a new D (also needing them) arrives; the API returns them shuffled.
	b2 := b
	b2.NeedsYou = true
	d := FleetItem{ID: "D", NeedsYou: true, Age: time.Second}
	st = ApplySnapshot(st, fleetOf(d, c, b2, a))
	if got := ids(st.Rows()); got != first+",D" {
		t.Fatalf("rows moved: got %s, want %s,D", got, first)
	}
	if st.SelectedID != sel {
		t.Fatalf("cursor moved from %s to %s", sel, st.SelectedID)
	}

	// The selected work leaves: the cursor lands on the row now in its place, and says so.
	rows := st.Rows()
	var rest []FleetItem
	for _, r := range rows {
		if r.ID != sel {
			rest = append(rest, r)
		}
	}
	st = ApplySnapshot(st, fleetOf(rest...))
	if st.SelectedID == sel || st.SelectedID == "" || !strings.Contains(st.StatusToast, "left the list") {
		t.Fatalf("selection after removal: %q toast %q", st.SelectedID, st.StatusToast)
	}

	// ] jumps to the next work needing the person.
	st.SelectedID = st.Rows()[0].ID
	st = jumpNeedsYou(st, 1)
	if it, _ := st.SelectedFleetItem(); !it.NeedsYou {
		t.Fatalf("] should land on work needing you, got %s", it.ID)
	}
}

// Folding healthy rows above the threshold never hides the selected one.
func TestFoldingNeverHidesTheSelection(t *testing.T) {
	var items []FleetItem
	for i := 0; i < ExceptThreshold+5; i++ {
		items = append(items, FleetItem{ID: fmt.Sprintf("W-%02d", i), State: "working", AuditStatus: "PASSING", Age: time.Minute})
	}
	items = append(items, FleetItem{ID: "N-1", NeedsYou: true})
	st := NewAppState(fleetOf(items...), NewPalette(ColorNone))
	st.SelectedID = "W-07"
	rows, folded := st.VisibleRows()
	if folded == 0 {
		t.Fatal("expected folding above the threshold")
	}
	found := false
	for _, r := range rows {
		found = found || r.ID == "W-07"
	}
	if !found {
		t.Fatal("the selected row was folded away")
	}
	st.Width = 120
	if out := StripANSI(Render(st)); !strings.Contains(out, ">") {
		t.Fatalf("the cursor should be drawn:\n%s", out)
	}
}

// An open review stays as it was opened; if the work changes or leaves, deciding is held
// until the person reloads, and reloading restarts the review time.
func TestReviewStaysPinned(t *testing.T) {
	w := FleetItem{ID: "P", NeedsYou: true, Summary: "Old title", RevisionDigest: "sha256:aaa", EvidenceDigest: "sha256:e1"}
	st := NewAppState(fleetOf(w), NewPalette(ColorNone))
	st.Now = fixedTime()
	st.PromptMode = false
	st, _ = Update(st, KeyEvent{Kind: KeyEnter})
	if st.Level != Level3Decision || !st.Review.Pinned() {
		t.Fatal("Enter should open a pinned review")
	}

	// Same version, new title: the review keeps what was opened.
	w2 := w
	w2.Summary = "New title"
	st = ApplySnapshot(st, fleetOf(w2))
	if st.Review.Item.Summary != "Old title" || st.Review.Condition != "" {
		t.Fatalf("review content swapped: %+v", st.Review)
	}

	// A new revision: deciding is held.
	w3 := w2
	w3.RevisionDigest = "sha256:bbb"
	st = ApplySnapshot(st, fleetOf(w3))
	if st.Review.Condition != "changed" {
		t.Fatalf("want changed, got %q", st.Review.Condition)
	}
	st.Width = 120
	if out := StripANSI(Render(st)); !strings.Contains(out, "changed since you opened it") {
		t.Fatalf("L3 should say the work changed:\n%s", out)
	}
	if _, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'a'}); act.Kind != ActionNone {
		t.Fatal("accept must be held on a changed review")
	}
	// Going back to the same version does not silently un-hold it.
	st = ApplySnapshot(st, fleetOf(w2))
	if !st.Review.Blocked() {
		t.Fatal("a changed review stays held until reloaded")
	}

	// Reload pins the live version and restarts the review time.
	st.Now = fixedTime().Add(time.Minute)
	st = ApplySnapshot(st, fleetOf(w3))
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'u'})
	if st.Review.Blocked() || st.Review.Item.RevisionDigest != "sha256:bbb" || !st.ReviewOpenedAt.Equal(st.Now) {
		t.Fatalf("reload should pin the new version and restart the clock: %+v", st.Review)
	}
	if _, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'a'}); act.Kind != ActionDecisionApprove {
		t.Fatal("after reload, accept hands off as before")
	}

	// The work leaves the list: held, and said so.
	st = ApplySnapshot(st, fleetOf())
	if st.Review.Condition != "gone" {
		t.Fatalf("want gone, got %q", st.Review.Condition)
	}

	// Unknown digests stay unknown: never read as changed.
	u := FleetItem{ID: "U", NeedsYou: true}
	st2 := NewAppState(fleetOf(u), NewPalette(ColorNone))
	st2, _ = Update(st2, KeyEvent{Kind: KeyEnter})
	u.RevisionDigest = "sha256:new"
	st2 = ApplySnapshot(st2, fleetOf(u))
	if st2.Review.Condition == "changed" {
		t.Fatal("a digest that was unknown when opened cannot prove a change")
	}
}

// Codex round 1 on Stage A: evidence and sign-in honesty.
func TestExpiredEvidenceAndLostSignIn(t *testing.T) {
	t0 := fixedTime()
	base := func(at time.Time) Readings {
		var r Readings
		r.Figures = reading[apiFiguresResponse]{At: at, Val: apiFiguresResponse{
			GeneratedAt: at.Format(time.RFC3339),
			Figures:     []apiFigure{{ID: "P-1", Title: "Fix the login typo", State: "working", Since: t0.Add(-time.Minute).Format(time.RFC3339)}},
		}}
		r.Packages = reading[[]apiPackage]{At: at, Val: []apiPackage{{ID: "P-1", Title: "Fix the login typo", Status: "in-work", BlindVerdict: "PASS"}}}
		r.Scrams = reading[apiScramsResponse]{At: at}
		return r
	}
	// Fresh figures never freshen expired card evidence.
	kept := base(t0)
	later := t0.Add(time.Minute)
	kept.Figures = base(later).Figures
	snap := BuildSnapshot("http://127.0.0.1:7300", kept, later, 20*time.Second)
	if len(snap.Fleet) != 1 || snap.Fleet[0].BlindVerdict != "" || snap.Annunciator.AuditTrip.Known {
		t.Fatalf("expired evidence must read unknown, got %+v / %+v", snap.Fleet, snap.Annunciator.AuditTrip)
	}
	// A kept reading's age is the age when it was read, not a clock that keeps running.
	old := BuildSnapshot("http://127.0.0.1:7300", base(t0), t0.Add(5*time.Minute), 0)
	if old.Fleet[0].Age != time.Minute {
		t.Fatalf("age must be measured at the reading, got %v", old.Fleet[0].Age)
	}

	// The card list refusing the token is a lost sign-in even while the figures are slow.
	var r Readings
	r.Merge(base(t0))
	n := Readings{}
	n.Figures.Err, n.Packages.Err = errors.New("timeout"), errSignedOut
	r.Merge(n)
	if s := BuildSnapshot("http://127.0.0.1:7300", r, t0, 20*time.Second); !s.SignedOut || len(s.Fleet) != 0 {
		t.Fatalf("lost sign-in must drop kept readings, got signedOut=%v fleet=%d", s.SignedOut, len(s.Fleet))
	}
	// Figures refused next to a good card list is an older control plane, not a sign-out.
	r = Readings{}
	r.Merge(base(t0))
	n = base(t0)
	n.Figures = reading[apiFiguresResponse]{Err: errSignedOut}
	r.Merge(n)
	if s := BuildSnapshot("http://127.0.0.1:7300", r, t0, 20*time.Second); s.SignedOut {
		t.Fatal("figures refused with a good card list is not a sign-out")
	}
}

// A review whose readings stop being live stays held until it is reloaded from a live reading;
// a sign-out closes it.
func TestReviewHeldWhenNotLiveAndClosedOnSignOut(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	st.PromptMode = false
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: '3'})
	if !st.Review.Pinned() {
		t.Fatal("review should be open")
	}
	stale := st.Snapshot
	stale.Stale = true
	st = ApplySnapshot(st, stale)
	if _, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'a'}); act.Kind != ActionNone {
		t.Fatalf("a not-live review must not decide, got %v", act.Kind)
	}
	fresh := stale
	fresh.Stale = false
	st = ApplySnapshot(st, fresh)
	if st.Review.Condition != "not live" {
		t.Fatalf("recovery must not silently clear the hold, got %q", st.Review.Condition)
	}
	st = ApplySnapshot(st, stale)
	if st2, _ := Update(st, KeyEvent{Kind: KeyRune, Rune: 'u'}); st2.Review.Condition == "" {
		t.Fatal("u must not reload from a reading that is not live")
	}
	st = ApplySnapshot(st, fresh)
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'u'})
	if st.Review.Condition != "" {
		t.Fatalf("u from a live reading reloads, got %q", st.Review.Condition)
	}
	st = ApplySnapshot(st, PlantSnapshot{Unavailable: true, SignedOut: true})
	if st.Review.Pinned() || st.Level == Level3Decision {
		t.Fatal("signing out must close the review and its evidence")
	}
}

// When a reading goes past its time on the room's own clock, every instrument reads unknown
// and counts it cannot know show a dash.
func TestStaleInstrumentsReadUnknown(t *testing.T) {
	snap := DemoSnapshot(fixedTime())
	snap.SampleData = false
	snap.ScramActive = false
	s := MarkStale(snap, fixedTime().Add(5*time.Minute), 10*time.Second)
	if !s.Stale || s.Annunciator.NeedsYou.Known || s.Annunciator.Scram.Known || s.Oversight.Known {
		t.Fatalf("instruments past their time must read unknown: %+v", s.Annunciator)
	}
	for _, m := range s.Reserves {
		if m.Window5h != nil || m.Status != "not reported" {
			t.Fatalf("reserve past its time must read not reported: %+v", m)
		}
	}
	st := NewAppState(s, NewPalette(ColorNone))
	out := Render(st)
	if strings.Contains(out, " 0 NEEDS YOU") || !strings.Contains(out, "NOT LIVE") {
		t.Fatalf("unknown counts must not read 0:\n%s", out)
	}
	// All instruments unknown while the work list is fresh: never plain LIVE.
	s2 := snap
	s2.Annunciator = Annunciator{}
	if tag := formatFreshnessTag(s2, NewPalette(ColorNone)); !strings.Contains(tag, "READINGS NOT REPORTED") {
		t.Fatalf("got %q", tag)
	}
}

// Codex round 2 on Stage A: an expired reading never comes back as known.
func TestExpiredReadingsNeverReturnAsKnown(t *testing.T) {
	t0 := fixedTime()
	var r Readings
	r.Figures = reading[apiFiguresResponse]{At: t0, Val: apiFiguresResponse{
		GeneratedAt: t0.Format(time.RFC3339), NeedsMe: 0,
		Figures: []apiFigure{{ID: "P-1", Title: "Fix the login typo", State: "working"}},
	}}
	// A failed collection past the figures' time rebuilds from kept readings: counts unknown.
	if s := BuildSnapshot("http://x", r, t0.Add(time.Minute), 20*time.Second); s.Annunciator.NeedsYou.Known {
		t.Fatal("needs-you from an expired reading must stay unknown (no ?/0 flicker)")
	}
	// Card-list fallback: expired evidence is not shown.
	var p Readings
	held := true
	p.Packages = reading[[]apiPackage]{At: t0, Val: []apiPackage{{ID: "P-1", Title: "Fix", Status: "in-work", BlindVerdict: "PASS", FirewallHeld: &held, DiffPreview: []string{"+x"}}}}
	s := BuildSnapshot("http://x", p, t0.Add(time.Minute), 20*time.Second)
	if len(s.Fleet) != 1 || s.Fleet[0].BlindVerdict != "" || s.Fleet[0].FirewallKnown || len(s.Fleet[0].DiffPreview) != 0 {
		t.Fatalf("expired card evidence must read unknown: %+v", s.Fleet)
	}
	// Clock expiry drops the record chain and controls too.
	d := DemoSnapshot(t0)
	d.SampleData = false
	e := MarkStale(d, t0.Add(5*time.Minute), 10*time.Second)
	if e.ChainKnown || e.ChainIntact {
		t.Fatal("an expired chain reading must not stay intact")
	}
	// Reopening review from a reading that is not live is held too.
	st := NewAppState(DemoSnapshot(t0), NewPalette(ColorNone))
	st.PromptMode = false
	stale := st.Snapshot
	stale.Stale = true
	st = ApplySnapshot(st, stale)
	st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: '3'})
	if _, act := Update(st, KeyEvent{Kind: KeyRune, Rune: 'a'}); act.Kind != ActionNone || st.Review.Condition != "not live" {
		t.Fatalf("review opened while not live must be held, got %v %q", act.Kind, st.Review.Condition)
	}
}
