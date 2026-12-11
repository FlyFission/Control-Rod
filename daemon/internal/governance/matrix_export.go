package governance

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// MatrixEvidenceFile is the export file that joins CRGO evidence to an SP 800-53 control matrix.
const MatrixEvidenceFile = "matrix-evidence.csv"

// MatrixEvidenceCSV writes one row per SP 800-53 control that any CRGO control points to, with
// the CRGO controls behind it, their ontology status and live badge, and the sealed bundle the
// evidence is in. The control_id column joins to any matrix keyed by SP 800-53 control ID. It
// states evidence, never a compliance status: that column stays for a person to set.
func MatrixEvidenceCSV(ont *Ontology, rollup *AuditRollup) ([]byte, error) {
	if ont == nil || rollup == nil {
		return nil, errors.New("governance: matrix export needs the ontology and the rollup")
	}
	evals := make(map[string]ControlEvaluation, len(rollup.Controls))
	for _, c := range rollup.Controls {
		evals[c.ID] = c
	}
	rows := map[string][]string{}
	for _, c := range ont.Controls {
		for _, id := range c.Orientation.SP800_53 {
			rows[id] = append(rows[id], c.ID)
		}
	}
	ids := make([]string, 0, len(rows))
	for id := range rows {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"control_id", "crgo_controls", "crgo_status", "live_badge", "evidence"})
	evidence := fmt.Sprintf("audit-rollup.json sha256:%s", strings.TrimPrefix(rollup.BundleDigestSHA256, "sha256:"))
	for _, id := range ids {
		crgo := rows[id]
		sort.Strings(crgo)
		var status, badge []string
		for _, cid := range crgo {
			e := evals[cid]
			status = append(status, fmt.Sprintf("%s=%s", cid, e.OntologyStatus))
			badge = append(badge, fmt.Sprintf("%s=%s", cid, e.LiveBadge))
		}
		_ = w.Write([]string{id, strings.Join(crgo, "; "), strings.Join(status, "; "), strings.Join(badge, "; "), evidence})
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}

// WriteMatrixEvidence writes MatrixEvidenceFile into outDir and returns its path.
func WriteMatrixEvidence(ont *Ontology, rollup *AuditRollup, outDir string) (string, error) {
	b, err := MatrixEvidenceCSV(ont, rollup)
	if err != nil {
		return "", err
	}
	path := filepath.Join(outDir, MatrixEvidenceFile)
	if err := os.WriteFile(path, b, 0o600); err != nil {
		return "", fmt.Errorf("governance: write %q: %w", path, err)
	}
	return path, nil
}
