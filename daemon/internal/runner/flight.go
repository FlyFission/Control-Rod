package runner

import (
	"encoding/base64"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/governance"
)

// FlightLogPath is where the daemon keeps its flight recorder: inside the daemon home, which every
// agent sandbox denies, so no agent can write or rewrite it.
func FlightLogPath(home string) string {
	return filepath.Join(home, "flight-recorder", "flight.jsonl")
}

// flightLog is the daemon's flight recorder, opened on first use. Recording never fails a run: a
// recorder that cannot open or append is logged once per run and the run carries on.
type flightLog struct {
	once sync.Once
	fr   *governance.FlightRecorder
	err  error
}

func (d *Daemon) flight() (*governance.FlightRecorder, error) {
	d.flightLog.once.Do(func() {
		d.flightLog.fr, d.flightLog.err = governance.OpenFlightRecorder(governance.FlightRecorderConfig{
			Path:           FlightLogPath(d.cfg.Home),
			PrivacyMode:    governance.PrivacyMetadataOnly,
			WorkspaceRoots: []string{filepath.Join(d.cfg.Home, "work")},
		})
	})
	return d.flightLog.fr, d.flightLog.err
}

// recordFlight appends one event for job. The recorder keeps metadata only: names, paths, digests
// and counts, never prompts, diffs or output bodies.
func (d *Daemon) recordFlight(job *Job, kind governance.EventKind, controls []string, detail map[string]any) {
	fr, err := d.flight()
	if err != nil {
		d.log.Warn("flight recorder unavailable; the run continues unrecorded", "run", job.Run.ID, "err", err)
		return
	}
	ev := governance.FlightEvent{
		SessionID:    job.Run.ID,
		Actor:        "controlrod-daemon",
		Runtime:      RuntimeFor(job.Run.Runtime.Provider),
		Model:        resolvedModel(job.Run, job.RuntimePin),
		DataLane:     "default",
		Kind:         kind,
		CRGOControls: controls,
		Detail:       detail,
	}
	if ev.Runtime == "" {
		ev.Runtime = job.Run.Runtime.Provider
	}
	if c := job.Run.Checkout; c != nil {
		ev.Repo, ev.Branch = c.Repo, c.Branch
	}
	if _, err := fr.Append(ev); err != nil {
		d.log.Warn("flight recorder append failed; the run continues", "run", job.Run.ID, "err", err)
	}
}

func (d *Daemon) recordRunStart(job *Job) {
	d.recordFlight(job, governance.EventSessionStart, []string{"CR-LOG-01"}, map[string]any{
		"role":             job.Run.Role,
		"package_id":       job.Run.PackageID,
		"package_revision": job.Run.PackageRevision,
		"round":            job.Run.Round,
		"generation":       job.Run.Generation,
	})
}

// recordRunEnd records what the run produced: its status, the executable digest, the files its
// patch touched and an instruction firewall hold when the patch edits agent instructions.
func (d *Daemon) recordRunEnd(job *Job, comp Completion, started time.Time) {
	patch := authorPatch(comp)
	paths := governance.ExtractDiffPaths(string(patch))
	if len(paths) > 0 {
		d.recordFlight(job, governance.EventFileTouch, []string{"CR-LOG-01"}, map[string]any{
			"paths": paths,
			"count": len(paths),
		})
	}
	if fw := governance.CheckInstructionFirewall(paths); fw.Held {
		held := make([]string, 0, len(fw.Findings))
		for _, f := range fw.Findings {
			held = append(held, f.NormalizedPath)
		}
		d.recordFlight(job, governance.EventFirewallHold, fw.CRGOControls, map[string]any{
			"paths":            held,
			"highest_severity": fw.HighestSeverity,
		})
	}
	detail := map[string]any{
		"status":       comp.Status,
		"failure_kind": comp.FailureKind,
		"containment":  comp.Containment,
		"duration_ms":  time.Since(started).Milliseconds(),
	}
	if t := comp.Trace; t != nil {
		if t.Tool.Digest != nil {
			detail["runtime_sha256"] = t.Tool.Digest.Value
		}
		detail["tool_version"] = t.Tool.Version
		detail["reported_model"] = t.ReportedModel
		detail["sandbox"] = t.Sandbox
		outs := make([]string, 0, len(t.Outputs))
		for _, a := range t.Outputs {
			outs = append(outs, a.Path+"@sha256:"+a.Digest.Value)
		}
		detail["outputs"] = outs
		if t.CheckoutFinal != nil {
			detail["head"] = t.CheckoutFinal.Head
		}
	}
	if scan := governance.ScanPatch(string(patch)); !scan.Empty() {
		if len(scan.NewPackages) > 0 {
			names := make([]string, 0, len(scan.NewPackages))
			for _, p := range scan.NewPackages {
				names = append(names, p.Ecosystem+":"+p.Name)
			}
			detail["new_packages"] = names
		}
		if len(scan.HiddenCharacters) > 0 {
			detail["hidden_characters"] = len(scan.HiddenCharacters)
		}
	}
	d.recordFlight(job, governance.EventSessionEnd, []string{"CR-LOG-01"}, detail)
}

// authorPatch reads an author's changes.patch from the run's outputs, or nil.
func authorPatch(comp Completion) []byte {
	for _, f := range comp.Outputs {
		if f.Name != AuthorPatchName {
			continue
		}
		b, err := base64.StdEncoding.DecodeString(f.ContentBase64)
		if err != nil {
			return nil
		}
		return b
	}
	return nil
}

// firewallNotice is the run-log line for a patch that edits agent instructions, hooks or CI. The
// run still finishes; the card shows why a person should read those files before merge.
func firewallNotice(patch []byte, now time.Time) (Event, bool) {
	fw := governance.CheckDiffPaths(string(patch))
	if !fw.Held {
		return Event{}, false
	}
	seen := map[string]bool{}
	var names []string
	for _, f := range fw.Findings {
		if !seen[f.NormalizedPath] {
			seen[f.NormalizedPath] = true
			names = append(names, f.NormalizedPath)
		}
	}
	return policyEvent(now, "this change edits files agents follow ("+strings.Join(names, ", ")+"). Read them before merge."), true
}

// patchScanNotice is the run-log line for a patch that adds packages or hides characters in added
// text. Like the firewall line, it informs and never holds the run.
func patchScanNotice(patch []byte, now time.Time) (Event, bool) {
	note := governance.ScanPatch(string(patch)).Notice()
	if note == "" {
		return Event{}, false
	}
	return policyEvent(now, note+"."), true
}
