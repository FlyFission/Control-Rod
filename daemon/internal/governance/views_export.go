package governance

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Export views read only records the flight recorder and the ontology already hold. They add no
// step to a run: an auditor gets them from `controlrod audit export`.
const (
	// AIInventoryFile lists every agent runtime and model that ran, per role and repository (CR-INV-01).
	AIInventoryFile = "ai-inventory.csv"
	// ExceptionsFile lists every run that did not succeed and every instruction firewall note, plus
	// SCRAM, egress, drift and spillage events once the daemon records them (CR-INC-04).
	ExceptionsFile = "exceptions.csv"
	// AIRMFEvidenceFile joins CRGO evidence to the NIST AI RMF subcategories it points to.
	AIRMFEvidenceFile = "ai-rmf-evidence.csv"
)

func detailString(d map[string]any, key string) string {
	if d == nil {
		return ""
	}
	switch v := d[key].(type) {
	case nil:
		return ""
	case string:
		return v
	default:
		return fmt.Sprint(v)
	}
}

func cell(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	// A spreadsheet must not read a cell as a formula.
	if s != "" && strings.ContainsRune("=+-@", rune(s[0])) {
		s = "'" + s
	}
	return s
}

// AIInventoryCSV writes one row per runtime, model, executable digest, role and repository seen in
// the flight log, with run counts, first and last use, and whether the runtime's digest or model
// differed from the one used just before it in the same role.
func AIInventoryCSV(events []FlightEvent) ([]byte, error) {
	type key struct{ runtime, model, digest, role, repo string }
	type row struct {
		runs        int
		first, last string
		changed     bool
	}
	// The executable digest is written at session end; the role at session start.
	roles := map[string]string{}
	for _, ev := range events {
		if ev.Kind == EventSessionStart {
			roles[ev.SessionID] = detailString(ev.Detail, "role")
		}
	}
	rows := map[key]*row{}
	order := []key{}
	lastByRole := map[string]key{}
	for _, ev := range events {
		if ev.Kind != EventSessionEnd {
			continue
		}
		digest := ev.RuntimeSHA256
		if digest == "" {
			digest = detailString(ev.Detail, "runtime_sha256")
		}
		model := ev.Model
		if reported := detailString(ev.Detail, "reported_model"); reported != "" {
			model = reported
		}
		k := key{ev.Runtime, model, digest, roles[ev.SessionID], ev.Repo}
		r, ok := rows[k]
		if !ok {
			r = &row{first: ev.Timestamp}
			rows[k] = r
			order = append(order, k)
		}
		r.runs++
		r.last = ev.Timestamp
		// A run that ended before its runtime reported a digest says nothing about a change.
		if digest == "" {
			continue
		}
		slot := k.runtime + "\x00" + k.role
		if prev, seen := lastByRole[slot]; seen && prev != k && (prev.digest != k.digest || prev.model != k.model) {
			r.changed = true
		}
		lastByRole[slot] = k
	}
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"runtime", "model", "runtime_sha256", "role", "repo", "runs", "first_seen", "last_seen", "changed_from_previous"})
	for _, k := range order {
		r := rows[k]
		_ = w.Write([]string{cell(k.runtime), cell(k.model), cell(k.digest), cell(k.role), cell(k.repo), strconv.Itoa(r.runs), r.first, r.last, strconv.FormatBool(r.changed)})
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}

// ExceptionsCSV writes one row per event an auditor samples first: a run that ended without
// succeeding (failed, stopped or lost), a run whose patch hides characters in added text, and an
// instruction firewall note. SCRAM, egress, drift and
// spillage events get a row too once the daemon writes them to the flight log.
func ExceptionsCSV(events []FlightEvent) ([]byte, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"seq", "timestamp", "kind", "session_id", "runtime", "model", "repo", "crgo_controls", "what"})
	for _, ev := range events {
		var what string
		switch ev.Kind {
		case EventSessionEnd:
			var parts []string
			if status := detailString(ev.Detail, "status"); status != "" && status != "succeeded" {
				p := "run " + status
				if fk := detailString(ev.Detail, "failure_kind"); fk != "" {
					p += ": " + fk
				}
				parts = append(parts, p)
			}
			if n := detailString(ev.Detail, "hidden_characters"); n != "" && n != "0" {
				parts = append(parts, n+" added lines hold characters a reviewer cannot see")
			}
			if len(parts) == 0 {
				continue
			}
			what = strings.Join(parts, "; ")
		case EventSCRAM, EventEgressBlocked, EventDriftTrip, EventSpillagePurge:
			what = firstNonEmpty(detailString(ev.Detail, "reason"), detailString(ev.Detail, "summary"), string(ev.Kind))
		case EventFirewallHold:
			what = "patch edits agent instructions"
			if paths, ok := ev.Detail["paths"].([]any); ok && len(paths) > 0 {
				names := make([]string, 0, len(paths))
				for _, p := range paths {
					names = append(names, fmt.Sprint(p))
				}
				what += ": " + strings.Join(names, ", ")
			}
		default:
			continue
		}
		controls := append([]string(nil), ev.CRGOControls...)
		sort.Strings(controls)
		_ = w.Write([]string{strconv.FormatUint(ev.Seq, 10), ev.Timestamp, string(ev.Kind), cell(ev.SessionID), cell(ev.Runtime), cell(ev.Model), cell(ev.Repo), strings.Join(controls, "; "), cell(what)})
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// AIRMFEvidenceCSV writes one row per AI RMF subcategory that any CRGO control points to, in the
// same shape as matrix-evidence.csv. It states evidence, never a compliance status.
func AIRMFEvidenceCSV(ont *Ontology, rollup *AuditRollup) ([]byte, error) {
	if ont == nil || rollup == nil {
		return nil, errors.New("governance: AI RMF export needs the ontology and the rollup")
	}
	return orientationEvidenceCSV(ont, rollup, "subcategory_id", func(c Control) []string { return c.Orientation.AIRMF })
}

func orientationEvidenceCSV(ont *Ontology, rollup *AuditRollup, idHeader string, ids func(Control) []string) ([]byte, error) {
	evals := make(map[string]ControlEvaluation, len(rollup.Controls))
	for _, c := range rollup.Controls {
		evals[c.ID] = c
	}
	rows := map[string][]string{}
	for _, c := range ont.Controls {
		for _, id := range ids(c) {
			rows[id] = append(rows[id], c.ID)
		}
	}
	keys := make([]string, 0, len(rows))
	for id := range rows {
		keys = append(keys, id)
	}
	sort.Strings(keys)
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{idHeader, "crgo_controls", "crgo_status", "live_badge", "evidence"})
	evidence := fmt.Sprintf("audit-rollup.json sha256:%s", strings.TrimPrefix(rollup.BundleDigestSHA256, "sha256:"))
	for _, id := range keys {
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

// WriteExportViews writes the inventory, exceptions and AI RMF views into outDir and returns their paths.
func WriteExportViews(ont *Ontology, rollup *AuditRollup, events []FlightEvent, outDir string) ([]string, error) {
	inventory, err := AIInventoryCSV(events)
	if err != nil {
		return nil, err
	}
	exceptions, err := ExceptionsCSV(events)
	if err != nil {
		return nil, err
	}
	airmf, err := AIRMFEvidenceCSV(ont, rollup)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, f := range []struct {
		name string
		data []byte
	}{{AIInventoryFile, inventory}, {ExceptionsFile, exceptions}, {AIRMFEvidenceFile, airmf}} {
		path := filepath.Join(outDir, f.name)
		if err := os.WriteFile(path, f.data, 0o600); err != nil {
			return nil, fmt.Errorf("governance: write %q: %w", path, err)
		}
		paths = append(paths, path)
	}
	return paths, nil
}
