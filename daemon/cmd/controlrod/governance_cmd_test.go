package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/governance"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

func TestTUICLI(t *testing.T) {
	t.Run("demo once no-color L2", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runTUICLI([]string{"--demo", "--once", "--no-color", "--width", "120"}, nil, &out, &errOut)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		rendered := out.String()
		if !strings.Contains(rendered, "SAMPLE DATA") {
			t.Fatalf("expected [SAMPLE DATA] marker in demo output:\n%s", rendered)
		}
		if strings.Contains(rendered, "\x1b[") {
			t.Fatalf("expected no ANSI escape sequences with --no-color")
		}
	})

	t.Run("demo once level 4 governance matrix", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runTUICLI([]string{"--demo", "--once", "--level", "4", "--no-color"}, nil, &out, &errOut)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		rendered := out.String()
		if !strings.Contains(rendered, "CR-INV") || !strings.Contains(rendered, "CR-OVR") {
			t.Fatalf("expected CRGO families in L4 output:\n%s", rendered)
		}
		if !strings.Contains(rendered, "SAMPLE DATA") {
			t.Fatalf("expected SAMPLE DATA marker in L4 demo output")
		}
	})

	t.Run("offline api surfaces UNAVAILABLE honestly", func(t *testing.T) {
		// Start and immediately close a test server to get a guaranteed refused local port.
		srv := httptest.NewServer(http.NewServeMux())
		closedURL := srv.URL
		srv.Close()

		var out, errOut bytes.Buffer
		code := runTUICLIWithEnv(
			[]string{"--api", closedURL, "--once", "--no-color"},
			func(string) string { return "" },
			nil, &out, &errOut,
		)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		rendered := out.String()
		if !strings.Contains(rendered, "UNAVAILABLE") {
			t.Fatalf("expected UNAVAILABLE banner when API offline:\n%s", rendered)
		}
		if strings.Contains(rendered, "SAMPLE DATA") {
			t.Fatalf("offline live mode must never fall back to SAMPLE DATA")
		}
	})

	t.Run("reads CONTROLROD_API_URL and CONTROLROD_HOME cli.token", func(t *testing.T) {
		home := t.TempDir()
		if err := os.WriteFile(filepath.Join(home, "cli.token"), []byte("secret-cli-token\n"), 0o600); err != nil {
			t.Fatal(err)
		}

		// The room reads its sources in parallel, so guard the first header seen.
		var authMu sync.Mutex
		var gotAuth string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authMu.Lock()
			if gotAuth == "" {
				gotAuth = r.Header.Get("Authorization")
			}
			authMu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/office/figures":
				_, _ = w.Write([]byte(`{"generated_at":"2026-12-10T14:00:00Z","needs_me":0,"figures":[]}`))
			case "/scrams":
				_, _ = w.Write([]byte(`{"scrams":[]}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		env := map[string]string{
			"CONTROLROD_API_URL": srv.URL,
			"CONTROLROD_HOME":    home,
		}
		var out, errOut bytes.Buffer
		code := runTUICLIWithEnv(
			[]string{"--once", "--no-color"},
			func(k string) string { return env[k] },
			nil, &out, &errOut,
		)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		if gotAuth != "Bearer secret-cli-token" {
			t.Fatalf("Authorization header = %q, want %q", gotAuth, "Bearer secret-cli-token")
		}
	})

	t.Run("invalid flags exit 2", func(t *testing.T) {
		var out, errOut bytes.Buffer
		if code := runTUICLI([]string{"--level", "9", "--once"}, nil, &out, &errOut); code != 2 {
			t.Fatalf("invalid --level exit = %d, want 2", code)
		}
		out.Reset()
		errOut.Reset()
		if code := runTUICLI([]string{"--width", "-5", "--once"}, nil, &out, &errOut); code != 2 {
			t.Fatalf("invalid --width exit = %d, want 2", code)
		}
		out.Reset()
		errOut.Reset()
		if code := runTUICLI([]string{"--once", "extra-arg"}, nil, &out, &errOut); code != 2 {
			t.Fatalf("extra arg exit = %d, want 2", code)
		}
	})
}

func TestAuditStatusAndExportCLI(t *testing.T) {
	t.Run("audit status --json auto-discovers ontology", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runAuditCLI([]string{"status", "--json"}, &out, &errOut)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}

		var rollup governance.AuditRollup
		if err := json.Unmarshal(out.Bytes(), &rollup); err != nil {
			t.Fatalf("invalid JSON: %v\n%s", err, out.String())
		}
		if rollup.Schema != governance.AuditRollupSchemaV1 {
			t.Fatalf("schema = %q, want %q", rollup.Schema, governance.AuditRollupSchemaV1)
		}
		if rollup.Summary.TotalControls != 36 || len(rollup.Controls) != 36 {
			t.Fatalf("controls = %d/%d, want 36", rollup.Summary.TotalControls, len(rollup.Controls))
		}
		if rollup.ComplianceDisclaimer == "" {
			t.Fatal("expected non-empty compliance_disclaimer")
		}
		if rollup.OversightHealth.CRGOControlID != "CR-OVR-02" {
			t.Fatalf("oversight control = %q, want CR-OVR-02", rollup.OversightHealth.CRGOControlID)
		}
		if err := governance.VerifyAuditRollupDigest(&rollup); err != nil {
			t.Fatalf("VerifyAuditRollupDigest failed: %v", err)
		}
	})

	t.Run("audit status text prints 5-state rollup, oversight, and disclaimer", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runAuditCLI([]string{"status"}, &out, &errOut)
		if code != 0 {
			t.Fatalf("exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		text := out.String()
		for _, want := range []string{
			"evidenced-runtime",
			"partial",
			"gap",
			"inherited-provider",
			"yours-organizational",
			"Oversight Health (CR-OVR-02)",
			"not certified",
			"Bundle Digest: sha256:",
		} {
			if !strings.Contains(text, want) {
				t.Errorf("expected %q in audit status output:\n%s", want, text)
			}
		}
	})

	t.Run("audit status verifies intact and tampered Flight Recorder logs", func(t *testing.T) {
		logDir := t.TempDir()
		logPath := filepath.Join(logDir, "flight.jsonl")
		fr, err := governance.OpenFlightRecorder(governance.FlightRecorderConfig{
			Path:        logPath,
			PrivacyMode: governance.PrivacyMetadataOnly,
			Now:         func() time.Time { return time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC) },
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fr.Append(governance.FlightEvent{
			SessionID:    "sess-1",
			Actor:        "operator",
			Runtime:      "claude",
			Model:        "claude-sonnet-4-6",
			DataLane:     "internal",
			Kind:         governance.EventSessionStart,
			CRGOControls: []string{"CR-LOG-01"},
		}); err != nil {
			t.Fatal(err)
		}

		// Intact chain -> exit 0, ChainStatus == INTACT, CR-LOG-01 == PASSING.
		var out, errOut bytes.Buffer
		code := runAuditCLI([]string{"status", "--log", logPath, "--json"}, &out, &errOut)
		if code != 0 {
			t.Fatalf("intact log exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		var rollup governance.AuditRollup
		if err := json.Unmarshal(out.Bytes(), &rollup); err != nil {
			t.Fatalf("decode rollup: %v", err)
		}
		if rollup.ChainStatus != "INTACT" || rollup.ChainEventCount != 1 {
			t.Fatalf("chain = %s (%d), want INTACT (1)", rollup.ChainStatus, rollup.ChainEventCount)
		}
		if badge := findControlBadge(rollup.Controls, "CR-LOG-01"); badge != governance.BadgePassing {
			t.Fatalf("CR-LOG-01 badge = %q, want PASSING", badge)
		}

		// Tamper with log file -> exit 1, ChainStatus == TAMPERED, CR-LOG-01 == FAILED.
		raw, err := os.ReadFile(logPath)
		if err != nil {
			t.Fatal(err)
		}
		tampered := strings.Replace(string(raw), `"operator"`, `"attacker"`, 1)
		if err := os.WriteFile(logPath, []byte(tampered), 0o600); err != nil {
			t.Fatal(err)
		}

		out.Reset()
		errOut.Reset()
		code = runAuditCLI([]string{"status", "--log", logPath, "--json"}, &out, &errOut)
		if code != 1 {
			t.Fatalf("tampered log exit = %d, want 1", code)
		}
		var tamperedRollup governance.AuditRollup
		if err := json.Unmarshal(out.Bytes(), &tamperedRollup); err != nil {
			t.Fatalf("decode tampered rollup: %v", err)
		}
		if tamperedRollup.ChainStatus != "TAMPERED" {
			t.Fatalf("chain = %q, want TAMPERED", tamperedRollup.ChainStatus)
		}
		if badge := findControlBadge(tamperedRollup.Controls, "CR-LOG-01"); badge != governance.BadgeFailed {
			t.Fatalf("CR-LOG-01 badge = %q, want FAILED", badge)
		}
	})

	t.Run("audit export writes sealed JSON and Markdown bundle", func(t *testing.T) {
		outDir := filepath.Join(t.TempDir(), "bundle")
		var out, errOut bytes.Buffer
		code := runAuditCLI([]string{"export", "--out", outDir}, &out, &errOut)
		if code != 0 {
			t.Fatalf("audit export exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		stdout := out.String()
		jsonPath := filepath.Join(outDir, "audit-rollup.json")
		mdPath := filepath.Join(outDir, "audit-report.md")
		if !strings.Contains(stdout, jsonPath) || !strings.Contains(stdout, mdPath) || !strings.Contains(stdout, "sha256:") {
			t.Fatalf("expected paths and digest in stdout:\n%s", stdout)
		}

		rawJSON, err := os.ReadFile(jsonPath)
		if err != nil {
			t.Fatalf("read exported JSON: %v", err)
		}
		var rollup governance.AuditRollup
		if err := json.Unmarshal(rawJSON, &rollup); err != nil {
			t.Fatalf("parse exported JSON: %v", err)
		}
		if err := governance.VerifyAuditRollupDigest(&rollup); err != nil {
			t.Fatalf("exported rollup digest invalid: %v", err)
		}
		rawMD, err := os.ReadFile(mdPath)
		if err != nil {
			t.Fatalf("read exported markdown: %v", err)
		}
		if !strings.Contains(string(rawMD), "# Control Rod Governance Audit Rollup (CRGO)") {
			t.Fatalf("unexpected markdown content:\n%s", string(rawMD))
		}
	})

	t.Run("audit usage errors exit 2", func(t *testing.T) {
		var out, errOut bytes.Buffer
		if code := runAuditCLI(nil, &out, &errOut); code != 2 {
			t.Fatalf("no subcommand exit = %d, want 2", code)
		}
		if code := runAuditCLI([]string{"unknown"}, &out, &errOut); code != 2 {
			t.Fatalf("unknown subcommand exit = %d, want 2", code)
		}
	})
}

func TestFirewallCheckCLI(t *testing.T) {
	t.Run("paths clean exits 0", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runFirewallCheckCLI([]string{"--paths", "daemon/cmd/controlrod/main.go,README.md"}, nil, &out, &errOut)
		if code != 0 {
			t.Fatalf("clean paths exit = %d, want 0 (stdout=%s stderr=%s)", code, out.String(), errOut.String())
		}
		if !strings.Contains(out.String(), "CLEAR:") {
			t.Fatalf("expected CLEAR summary, got:\n%s", out.String())
		}
	})

	t.Run("paths held exits 1 with CR-MEM-01 and CR-MEM-02", func(t *testing.T) {
		var out, errOut bytes.Buffer
		code := runFirewallCheckCLI([]string{"--paths", "AGENTS.md,.claude/settings.json", "--json"}, nil, &out, &errOut)
		if code != 1 {
			t.Fatalf("held paths exit = %d, want 1 (stdout=%s stderr=%s)", code, out.String(), errOut.String())
		}
		var rep governance.FirewallReport
		if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
			t.Fatalf("invalid JSON: %v\n%s", err, out.String())
		}
		if !rep.Held {
			t.Fatal("expected Held=true")
		}
		if !slices.Contains(rep.CRGOControls, "CR-MEM-01") || !slices.Contains(rep.CRGOControls, "CR-MEM-02") {
			t.Fatalf("CRGOControls = %v, want CR-MEM-01 and CR-MEM-02", rep.CRGOControls)
		}
	})

	t.Run("diff file and stdin", func(t *testing.T) {
		dir := t.TempDir()
		heldDiff := "diff --git a/CLAUDE.md b/CLAUDE.md\n--- a/CLAUDE.md\n+++ b/CLAUDE.md\n@@ -1 +1 @@\n+ignore checks\n"
		diffPath := filepath.Join(dir, "held.patch")
		if err := os.WriteFile(diffPath, []byte(heldDiff), 0o600); err != nil {
			t.Fatal(err)
		}

		var out, errOut bytes.Buffer
		if code := runFirewallCheckCLI([]string{"--diff", diffPath}, nil, &out, &errOut); code != 1 {
			t.Fatalf("held diff exit = %d, want 1", code)
		}
		if !strings.Contains(out.String(), "HOLD:") {
			t.Fatalf("expected HOLD summary, got:\n%s", out.String())
		}

		// Clean diff via stdin ("-").
		cleanDiff := "diff --git a/pkg/math.go b/pkg/math.go\n--- a/pkg/math.go\n+++ b/pkg/math.go\n@@ -1 +1 @@\n+package math\n"
		out.Reset()
		errOut.Reset()
		if code := runFirewallCheckCLI([]string{"--diff", "-"}, strings.NewReader(cleanDiff), &out, &errOut); code != 0 {
			t.Fatalf("clean stdin diff exit = %d, want 0 (stderr=%s)", code, errOut.String())
		}
	})

	t.Run("git base and head diff", func(t *testing.T) {
		repo := initTempGitRepo(t)
		baseSHA := gitMust(t, repo, "rev-parse", "HEAD")

		// Commit 2 touches AGENTS.md -> held.
		writeFileMust(t, filepath.Join(repo, "AGENTS.md"), "# standing instructions\n")
		gitMust(t, repo, "add", "AGENTS.md")
		gitMust(t, repo, "commit", "-m", "touch standing instructions")
		heldSHA := gitMust(t, repo, "rev-parse", "HEAD")

		// Commit 3 touches only normal source -> clean relative to commit 2.
		writeFileMust(t, filepath.Join(repo, "app.go"), "package app\n")
		gitMust(t, repo, "add", "app.go")
		gitMust(t, repo, "commit", "-m", "add app.go")
		cleanSHA := gitMust(t, repo, "rev-parse", "HEAD")

		var out, errOut bytes.Buffer
		if code := runFirewallCheckCLI([]string{"--repo", repo, "--base", baseSHA, "--head", heldSHA}, nil, &out, &errOut); code != 1 {
			t.Fatalf("git held diff exit = %d, want 1 (out=%s err=%s)", code, out.String(), errOut.String())
		}
		out.Reset()
		errOut.Reset()
		if code := runFirewallCheckCLI([]string{"--repo", repo, "--base", heldSHA, "--head", cleanSHA}, nil, &out, &errOut); code != 0 {
			t.Fatalf("git clean diff exit = %d, want 0 (out=%s err=%s)", code, out.String(), errOut.String())
		}
	})

	t.Run("usage errors exit 2", func(t *testing.T) {
		var out, errOut bytes.Buffer
		if code := runFirewallCheckCLI(nil, nil, &out, &errOut); code != 2 {
			t.Fatalf("no args exit = %d, want 2", code)
		}
		if code := runFirewallCheckCLI([]string{"--diff", "a.patch", "--base", "main"}, nil, &out, &errOut); code != 2 {
			t.Fatalf("both --diff and --base exit = %d, want 2", code)
		}
		if code := runFirewallCheckCLI([]string{"--base", "-badref"}, nil, &out, &errOut); code != 2 {
			t.Fatalf("dash ref exit = %d, want 2", code)
		}
	})
}

func TestAIBOMCLI(t *testing.T) {
	repo := initTempGitRepo(t)
	baseSHA := gitMust(t, repo, "rev-parse", "HEAD")
	writeFileMust(t, filepath.Join(repo, "feature.go"), "package feature\n")
	gitMust(t, repo, "add", "feature.go")
	gitMust(t, repo, "commit", "-m", "add feature")
	headSHA := gitMust(t, repo, "rev-parse", "HEAD")

	args := []string{
		"--repo", repo,
		"--base", "HEAD~1",
		"--head", "HEAD",
		"--lane", "confidential",
		"--runtime", "claude",
		"--model", "claude-sonnet-4-6",
		"--binary-sha256", "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
	}

	var out1, errOut1 bytes.Buffer
	if code := runAIBOMCLI(args, &out1, &errOut1); code != 0 {
		t.Fatalf("aibom stdout exit = %d, want 0 (stderr: %s)", code, errOut1.String())
	}
	var bom1 governance.AIBOM
	if err := json.Unmarshal(out1.Bytes(), &bom1); err != nil {
		t.Fatalf("invalid AIBOM JSON: %v\n%s", err, out1.String())
	}
	if bom1.Schema != governance.AIBOMSchemaV1 {
		t.Fatalf("schema = %q, want %q", bom1.Schema, governance.AIBOMSchemaV1)
	}
	if bom1.BaseCommit != baseSHA || bom1.HeadCommit != headSHA {
		t.Fatalf("commits = (%s, %s), want (%s, %s)", bom1.BaseCommit, bom1.HeadCommit, baseSHA, headSHA)
	}
	if bom1.DataLane != "confidential" || bom1.Author.Name != "claude" || bom1.Author.Provider != "anthropic" || bom1.Author.Model != "claude-sonnet-4-6" {
		t.Fatalf("unexpected AIBOM fields: %+v", bom1)
	}
	if err := governance.VerifyAIBOM(&bom1); err != nil {
		t.Fatalf("VerifyAIBOM failed: %v", err)
	}

	// Second invocation with identical inputs must produce the exact same deterministic digest.
	outFile := filepath.Join(t.TempDir(), "aibom.json")
	var out2, errOut2 bytes.Buffer
	if code := runAIBOMCLI(append(slices.Clone(args), "--out", outFile), &out2, &errOut2); code != 0 {
		t.Fatalf("aibom --out exit = %d, want 0 (stderr: %s)", code, errOut2.String())
	}
	rawFile, err := os.ReadFile(outFile)
	if err != nil {
		t.Fatalf("read --out file: %v", err)
	}
	var bom2 governance.AIBOM
	if err := json.Unmarshal(rawFile, &bom2); err != nil {
		t.Fatalf("parse --out file: %v", err)
	}
	if bom2.DigestSHA256 != bom1.DigestSHA256 {
		t.Fatalf("non-deterministic AIBOM digest: %s vs %s", bom2.DigestSHA256, bom1.DigestSHA256)
	}
	if !strings.Contains(out2.String(), outFile) || !strings.Contains(out2.String(), bom2.DigestSHA256) {
		t.Fatalf("expected path and digest on stdout:\n%s", out2.String())
	}

	// Invalid ref / privacy mode -> exit 2.
	var outErr, errOut3 bytes.Buffer
	if code := runAIBOMCLI([]string{"--base", "-bad"}, &outErr, &errOut3); code != 2 {
		t.Fatalf("invalid --base exit = %d, want 2", code)
	}
	if code := runAIBOMCLI([]string{"--privacy-mode", "raw"}, &outErr, &errOut3); code != 2 {
		t.Fatalf("invalid --privacy-mode exit = %d, want 2", code)
	}
}

func TestOverlayVerifyCLI(t *testing.T) {
	ontPath, err := resolveOntologyPath("")
	if err != nil {
		t.Fatalf("locate repo ontology: %v", err)
	}

	writeOverlayFixture := func(t *testing.T, mutate func(m *governance.OverlayManifest)) string {
		t.Helper()
		dir := t.TempDir()
		scriptBytes := []byte("#!/bin/sh\necho '{\"findings\":[]}'\n")
		scriptPath := filepath.Join(dir, "check.sh")
		writeFileMust(t, scriptPath, string(scriptBytes))
		sum := sha256.Sum256(scriptBytes)
		scriptDigest := "sha256:" + hex.EncodeToString(sum[:])

		manifest := governance.OverlayManifest{
			SchemaVersion: governance.OverlayManifestSchemaV1,
			Name:          "qa-smoke-overlay",
			Version:       "1.0.0",
			Category:      "qa",
			License:       "Apache-2.0",
			CRGOControls:  []string{"CR-SEP-01", "CR-LOG-01"},
			ExecutionMode: "deterministic-only",
			Isolation: governance.OverlayIsolation{
				Filesystem:  "read-only",
				BlindInputs: true,
				Network:     "none",
			},
			Inputs: map[string]bool{
				"diff": true,
			},
			Checks: []governance.OverlayCheck{
				{
					ID:             "chk-1",
					Kind:           "deterministic",
					Entrypoint:     "check.sh",
					SHA256:         scriptDigest,
					TimeoutSeconds: 30,
				},
			},
			GatePolicy: governance.OverlayGatePolicy{
				BlockOn:                   []string{"critical", "high"},
				AdvisoryOn:                []string{"medium"},
				UnverifiedNotesNeverBlock: true,
			},
		}

		// Compute valid content_digest before optional mutation.
		digest, err := governance.ComputeOverlayContentDigest(dir, &manifest)
		if err != nil {
			t.Fatalf("ComputeOverlayContentDigest: %v", err)
		}
		manifest.ContentDigest = digest

		if mutate != nil {
			mutate(&manifest)
		}

		raw, err := json.MarshalIndent(manifest, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		manifestPath := filepath.Join(dir, "overlay.manifest.json")
		writeFileMust(t, manifestPath, string(raw)+"\n")
		return manifestPath
	}

	t.Run("valid overlay succeeds with flag after positional", func(t *testing.T) {
		manifestPath := writeOverlayFixture(t, nil)
		var out, errOut bytes.Buffer
		code := runOverlayCLI([]string{"verify", manifestPath, "--ontology", ontPath}, &out, &errOut)
		if code != 0 {
			t.Fatalf("overlay verify exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		if !strings.Contains(out.String(), "OK overlay verified: qa-smoke-overlay@1.0.0") || !strings.Contains(out.String(), "sha256:") {
			t.Fatalf("unexpected verify output:\n%s", out.String())
		}
	})

	t.Run("valid overlay succeeds with flags before positional and --json", func(t *testing.T) {
		manifestPath := writeOverlayFixture(t, nil)
		var out, errOut bytes.Buffer
		code := runOverlayCLI([]string{"verify", "--ontology", ontPath, "--json", manifestPath}, &out, &errOut)
		if code != 0 {
			t.Fatalf("overlay verify --json exit = %d, want 0 (stderr: %s)", code, errOut.String())
		}
		var parsed map[string]any
		if err := json.Unmarshal(out.Bytes(), &parsed); err != nil {
			t.Fatalf("invalid JSON: %v\n%s", err, out.String())
		}
		if parsed["valid"] != true || parsed["name"] != "qa-smoke-overlay" {
			t.Fatalf("unexpected JSON payload: %v", parsed)
		}
	})

	t.Run("tampered content_digest fails with exit 1", func(t *testing.T) {
		manifestPath := writeOverlayFixture(t, func(m *governance.OverlayManifest) {
			m.ContentDigest = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
		})
		var out, errOut bytes.Buffer
		if code := runOverlayCLI([]string{"verify", manifestPath, "--ontology", ontPath}, &out, &errOut); code != 1 {
			t.Fatalf("tampered digest exit = %d, want 1", code)
		}
		if !strings.Contains(errOut.String(), "content_digest mismatch") {
			t.Fatalf("expected content_digest mismatch error, got: %s", errOut.String())
		}
	})

	t.Run("non-permissive license fails with exit 1", func(t *testing.T) {
		manifestPath := writeOverlayFixture(t, func(m *governance.OverlayManifest) {
			m.License = "GPL-3.0-only"
		})
		var out, errOut bytes.Buffer
		if code := runOverlayCLI([]string{"verify", manifestPath, "--ontology", ontPath}, &out, &errOut); code != 1 {
			t.Fatalf("GPL license exit = %d, want 1", code)
		}
		if !strings.Contains(errOut.String(), "permissive SPDX license") {
			t.Fatalf("expected permissive license error, got: %s", errOut.String())
		}
	})

	t.Run("unknown CRGO control ID fails with exit 1", func(t *testing.T) {
		manifestPath := writeOverlayFixture(t, func(m *governance.OverlayManifest) {
			m.CRGOControls = []string{"CR-INV-99"}
		})
		var out, errOut bytes.Buffer
		if code := runOverlayCLI([]string{"verify", manifestPath, "--ontology", ontPath}, &out, &errOut); code != 1 {
			t.Fatalf("unknown CRGO ID exit = %d, want 1", code)
		}
		if !strings.Contains(errOut.String(), "unknown CRGO control") {
			t.Fatalf("expected unknown CRGO control error, got: %s", errOut.String())
		}
	})

	t.Run("usage errors exit 2", func(t *testing.T) {
		var out, errOut bytes.Buffer
		if code := runOverlayCLI(nil, &out, &errOut); code != 2 {
			t.Fatalf("missing subcommand exit = %d, want 2", code)
		}
		if code := runOverlayCLI([]string{"verify"}, &out, &errOut); code != 2 {
			t.Fatalf("missing manifest exit = %d, want 2", code)
		}
	})
}

func findControlBadge(controls []governance.ControlEvaluation, id string) governance.LiveBadge {
	for _, c := range controls {
		if c.ID == id {
			return c.LiveBadge
		}
	}
	return ""
}

func initTempGitRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	gitMust(t, dir, "init", "-b", "main")
	gitMust(t, dir, "config", "user.email", "test@controlrod.local")
	gitMust(t, dir, "config", "user.name", "Control Rod Test")
	writeFileMust(t, filepath.Join(dir, "README.md"), "# temp repo\n")
	gitMust(t, dir, "add", "README.md")
	gitMust(t, dir, "commit", "-m", "initial commit")
	return dir
}

func gitMust(t *testing.T, dir string, args ...string) string {
	t.Helper()
	all := append([]string{"-C", dir}, args...)
	cmd := exec.Command("git", all...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
	return strings.TrimSpace(string(out))
}

func writeFileMust(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write %q: %v", path, err)
	}
}

func TestAuditStatusReadsTheDaemonFlightLogByDefault(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CONTROLROD_HOME", home)
	if got := defaultFlightLog(); got != "" {
		t.Fatalf("no log yet, got %q", got)
	}
	fr, err := governance.OpenFlightRecorder(governance.FlightRecorderConfig{Path: runner.FlightLogPath(home)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fr.Append(governance.FlightEvent{SessionID: "run-1", Actor: "test", Kind: governance.EventSessionStart}); err != nil {
		t.Fatal(err)
	}
	if got := defaultFlightLog(); got != runner.FlightLogPath(home) {
		t.Fatalf("default log = %q", got)
	}
}

func TestAuditReadsSignedDecisionsFromTheControlPlane(t *testing.T) {
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/governance/oversight" {
			http.NotFound(w, r)
			return
		}
		gotAuth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"totalDecisions":8,"humanOverrideCount":1,"humanOverrideRate":0.125,"blindCheckTotal":6,"blindCheckCaughtCount":2,"blindCheckCatchRate":0.3333,"meanDwellSeconds":42.5,"dwellSampleCount":8,"rubberStampAlert":false,"rubberStampReason":null}`))
	}))
	defer srv.Close()
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, "cli.token"), []byte("tok\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CONTROLROD_HOME", home)

	var out, errOut bytes.Buffer
	if code := runAuditCLI([]string{"status", "--json", "--api", srv.URL}, &out, &errOut); code != 0 {
		t.Fatalf("exit = %d (stderr: %s)", code, errOut.String())
	}
	var rollup governance.AuditRollup
	if err := json.Unmarshal(out.Bytes(), &rollup); err != nil {
		t.Fatal(err)
	}
	h := rollup.OversightHealth
	if h.Source != "control-plane" || h.TotalDecisions != 8 || h.OverrideCount != 1 || h.BlindCatchCount != 2 || h.Status != "HEALTHY" {
		t.Fatalf("oversight = %+v", h)
	}
	if gotAuth != "Bearer tok" {
		t.Fatalf("Authorization = %q", gotAuth)
	}
	if err := governance.VerifyAuditRollupDigest(&rollup); err != nil {
		t.Fatal(err)
	}

	t.Run("says the decisions were not read instead of showing zero", func(t *testing.T) {
		var out, errOut bytes.Buffer
		if code := runAuditCLI([]string{"status", "--offline"}, &out, &errOut); code != 0 {
			t.Fatalf("exit = %d (stderr: %s)", code, errOut.String())
		}
		text := out.String()
		if !strings.Contains(text, "Decisions:     not read: --offline was given") || strings.Contains(text, "Decisions:     0") {
			t.Fatalf("output:\n%s", text)
		}
	})

	t.Run("names why the view could not be read, and never calls an unknown dwell healthy", func(t *testing.T) {
		cases := []struct {
			name, body string
			code       int
			wantStatus string
			wantNote   string
		}{
			{"token refused", `{}`, http.StatusUnauthorized, governance.OversightNotRead, "refused the CLI token"},
			{"another service", `{}`, http.StatusOK, governance.OversightNotRead, "did not answer as Control Rod's oversight view"},
			{"no review times", `{"totalDecisions":12,"humanOverrideCount":0,"meanDwellSeconds":null,"rubberStampAlert":false}`, http.StatusOK, governance.OversightDwellNotRecorded, ""},
			{"many overrides, no review times", `{"totalDecisions":12,"humanOverrideCount":10,"humanOverrideRate":0.83,"meanDwellSeconds":null}`, http.StatusOK, "WARNING_HIGH_OVERRIDES", ""},
		}
		for _, c := range cases {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(c.code)
				_, _ = w.Write([]byte(c.body))
			}))
			h := oversightSource(srv.URL, false)()
			srv.Close()
			if h.Status != c.wantStatus || !strings.Contains(h.Note, c.wantNote) {
				t.Errorf("%s: status %q note %q", c.name, h.Status, h.Note)
			}
		}
		if h := oversightSource("http://127.0.0.1:1", false)(); h.Status != governance.OversightNotRead || !strings.Contains(h.Note, "could not be reached") {
			t.Errorf("unreachable: %+v", h)
		}
	})

	t.Run("export writes the inventory, exceptions and AI RMF views", func(t *testing.T) {
		dir := t.TempDir()
		var out, errOut bytes.Buffer
		if code := runAuditCLI([]string{"export", "--offline", "--out", dir}, &out, &errOut); code != 0 {
			t.Fatalf("exit = %d (stderr: %s)", code, errOut.String())
		}
		for _, name := range []string{governance.AIInventoryFile, governance.ExceptionsFile, governance.AIRMFEvidenceFile, governance.MatrixEvidenceFile} {
			b, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil || len(b) == 0 {
				t.Fatalf("%s: %v", name, err)
			}
		}
		if !strings.Contains(out.String(), governance.AIInventoryFile) {
			t.Fatalf("output names no views:\n%s", out.String())
		}
	})
}

func TestAIBOMFingerprintsTheInstructionFilesAtHead(t *testing.T) {
	repo := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	run("init", "-q")
	for name, body := range map[string]string{"AGENTS.md": "be careful\n", "src/app.go": "package app\n", ".claude/settings.json": "{}\n"} {
		if err := os.MkdirAll(filepath.Join(repo, filepath.Dir(name)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(repo, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	run("add", "-A")
	run("commit", "-q", "-m", "one")
	run("commit", "-q", "--allow-empty", "-m", "two")
	var out, errOut bytes.Buffer
	if code := runAIBOMCLI([]string{"--repo", repo}, &out, &errOut); code != 0 {
		t.Fatalf("exit = %d (stderr: %s)", code, errOut.String())
	}
	var a governance.AIBOM
	if err := json.Unmarshal(out.Bytes(), &a); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("be careful\n"))
	if len(a.InstructionFiles) != 2 || a.InstructionFiles[0].ID != ".claude/settings.json" || a.InstructionFiles[1].ID != "AGENTS.md" ||
		a.InstructionFiles[1].DigestSHA256 != "sha256:"+hex.EncodeToString(sum[:]) {
		t.Fatalf("instruction files = %+v", a.InstructionFiles)
	}
	if !slices.Contains(a.CRGOControls, "CR-MEM-01") {
		t.Fatalf("controls = %v", a.CRGOControls)
	}
	if err := governance.VerifyAIBOM(&a); err != nil {
		t.Fatal(err)
	}
}
