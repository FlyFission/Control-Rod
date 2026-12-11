package governance

import (
	"bytes"
	"encoding/csv"
	"strings"
	"testing"
)

func readCSV(t *testing.T, b []byte) [][]string {
	t.Helper()
	rows, err := csv.NewReader(bytes.NewReader(b)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func viewEvents() []FlightEvent {
	start := func(seq uint64, sess, role string) FlightEvent {
		return FlightEvent{Seq: seq, SessionID: sess, Kind: EventSessionStart, Runtime: "claude-code", Model: "sonnet", Repo: "acme/app", DataLane: "internal", Detail: map[string]any{"role": role}}
	}
	end := func(seq uint64, sess, ts, digest, status string) FlightEvent {
		return FlightEvent{Seq: seq, Timestamp: ts, SessionID: sess, Kind: EventSessionEnd, Runtime: "claude-code", Model: "sonnet", RuntimeSHA256: digest, Repo: "acme/app", DataLane: "internal", Detail: map[string]any{"status": status}}
	}
	return []FlightEvent{
		start(1, "r1", "author"), end(2, "r1", "2026-12-11T01:00:00Z", "sha256:aaa", "succeeded"),
		start(3, "r2", "author"), end(4, "r2", "2026-12-11T02:00:00Z", "sha256:aaa", "succeeded"),
		start(5, "r3", "author"),
		{Seq: 6, SessionID: "r3", Kind: EventFirewallHold, CRGOControls: []string{"CR-MEM-01"}, Detail: map[string]any{"paths": []any{"AGENTS.md"}}},
		end(7, "r3", "2026-12-11T03:00:00Z", "sha256:bbb", "failed"),
		{Seq: 9, SessionID: "r4", Kind: EventSessionEnd, Detail: map[string]any{"status": "succeeded", "hidden_characters": float64(2)}},
		{Seq: 8, SessionID: "r3", Kind: EventSCRAM, Detail: map[string]any{"reason": "=HYPERLINK(\"x\")"}},
	}
}

func TestAIInventoryGroupsRunsAndFlagsARuntimeChange(t *testing.T) {
	b, err := AIInventoryCSV(viewEvents())
	if err != nil {
		t.Fatal(err)
	}
	rows := readCSV(t, b)
	if len(rows) != 4 {
		t.Fatalf("rows = %d, want header + 3:\n%s", len(rows), b)
	}
	if got := strings.Join(rows[1], ","); got != "claude-code,sonnet,sha256:aaa,author,acme/app,2,2026-12-11T01:00:00Z,2026-12-11T02:00:00Z,false" {
		t.Fatalf("first row = %s", got)
	}
	if rows[2][2] != "sha256:bbb" || rows[2][8] != "true" {
		t.Fatalf("a new executable digest in the same role must be flagged: %v", rows[2])
	}
}

func TestAIInventoryIgnoresRunsWithoutADigestAndFlagsAReturnToAnEarlierRuntime(t *testing.T) {
	end := func(sess, digest string) FlightEvent {
		return FlightEvent{SessionID: sess, Kind: EventSessionEnd, Runtime: "codex", Model: "gpt-5", RuntimeSHA256: digest, Detail: map[string]any{"status": "succeeded"}}
	}
	events := []FlightEvent{end("a", "sha256:1"), end("b", ""), end("c", "sha256:1"), end("d", "sha256:2"), end("e", "sha256:1")}
	b, err := AIInventoryCSV(events)
	if err != nil {
		t.Fatal(err)
	}
	rows := readCSV(t, b)
	flags := map[string]string{}
	for _, r := range rows[1:] {
		flags[r[2]] = r[8]
	}
	if flags["sha256:1"] != "true" || flags["sha256:2"] != "true" || flags[""] != "false" {
		t.Fatalf("flags = %v (a run with no digest is no change; going back to sha256:1 is one)", flags)
	}
}

func TestExceptionsListFailuresStopsAndFirewallNotesOnly(t *testing.T) {
	b, err := ExceptionsCSV(viewEvents())
	if err != nil {
		t.Fatal(err)
	}
	rows := readCSV(t, b)
	if len(rows) != 5 {
		t.Fatalf("rows = %d, want header + 4:\n%s", len(rows), b)
	}
	if rows[3][8] != "2 added lines hold characters a reviewer cannot see" {
		t.Fatalf("hidden row = %v", rows[3])
	}
	kinds := []string{rows[1][2], rows[2][2], rows[3][2], rows[4][2]}
	if strings.Join(kinds, ",") != "firewall_hold,session_end,session_end,scram" {
		t.Fatalf("kinds = %v", kinds)
	}
	if rows[1][8] != "patch edits agent instructions: AGENTS.md" || rows[2][8] != "run failed" {
		t.Fatalf("what = %q / %q", rows[1][8], rows[2][8])
	}
	if !strings.HasPrefix(rows[4][8], "'=") {
		t.Fatalf("a cell starting with = must not be read as a formula: %q", rows[4][8])
	}
}

func TestAIRMFEvidenceHasOneRowPerSubcategory(t *testing.T) {
	ont := &Ontology{Controls: []Control{
		{ID: "CR-A-01", Orientation: Orientation{AIRMF: []string{"MAP 4.1", "GOVERN 6.1"}}},
		{ID: "CR-B-01", Orientation: Orientation{AIRMF: []string{"MAP 4.1"}}},
	}}
	rollup := &AuditRollup{BundleDigestSHA256: "sha256:abc", Controls: []ControlEvaluation{{ID: "CR-A-01", OntologyStatus: StatusPartial, LiveBadge: BadgePassing}}}
	b, err := AIRMFEvidenceCSV(ont, rollup)
	if err != nil {
		t.Fatal(err)
	}
	rows := readCSV(t, b)
	if len(rows) != 3 || rows[0][0] != "subcategory_id" || rows[2][0] != "MAP 4.1" || rows[2][1] != "CR-A-01; CR-B-01" {
		t.Fatalf("rows = %v", rows)
	}
	if rows[2][4] != "audit-rollup.json sha256:abc" {
		t.Fatalf("evidence = %q", rows[2][4])
	}
}
