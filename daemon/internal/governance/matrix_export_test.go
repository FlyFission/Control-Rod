package governance

import (
	"encoding/csv"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestMatrixEvidenceCSVJoinsBySP80053ControlID(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	ont, err := LoadOntology(filepath.Join(filepath.Dir(file), "..", "..", "..", "governance", "ontology.json"))
	if err != nil {
		t.Fatal(err)
	}
	rollup, err := EvaluateAuditRollup(AuditRollupInput{Ontology: ont, GeneratedAt: time.Unix(0, 0).UTC()})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if _, err := ExportAuditBundle(rollup, dir); err != nil {
		t.Fatal(err)
	}
	path, err := WriteMatrixEvidence(ont, rollup, dir)
	if err != nil {
		t.Fatal(err)
	}
	f, _ := os.Open(path)
	defer f.Close()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(rows[0], ",") != "control_id,crgo_controls,crgo_status,live_badge,evidence" {
		t.Fatalf("header = %v", rows[0])
	}
	want := map[string]bool{}
	for _, c := range ont.Controls {
		for _, id := range c.Orientation.SP800_53 {
			want[id] = true
		}
	}
	if len(rows)-1 != len(want) {
		t.Fatalf("rows = %d, want one per SP 800-53 ID (%d)", len(rows)-1, len(want))
	}
	for _, r := range rows[1:] {
		if r[0] == "AU-9" && !strings.Contains(r[1], "CR-LOG-01") {
			t.Fatalf("AU-9 row lost CR-LOG-01: %v", r)
		}
		if !strings.HasPrefix(r[4], "audit-rollup.json sha256:") || strings.Contains(r[4], "sha256:sha256:") {
			t.Fatalf("evidence = %q", r[4])
		}
	}
	again, _ := MatrixEvidenceCSV(ont, rollup)
	first, _ := os.ReadFile(path)
	if string(again) != string(first) {
		t.Fatal("matrix export is not deterministic")
	}
}
