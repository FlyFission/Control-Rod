package governance

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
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
	return orientationEvidenceCSV(ont, rollup, "control_id", func(c Control) []string { return c.Orientation.SP800_53 })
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
