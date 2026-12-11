package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/governance"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

const (
	auditUsage         = "usage: controlrod audit status [--ontology PATH] [--log PATH] [--api URL] [--offline] [--json] | controlrod audit export [--ontology PATH] [--log PATH] [--api URL] [--offline] [--out DIR]"
	firewallCheckUsage = "usage: controlrod firewall-check [--diff FILE | --base REF --head REF] [--paths p1,p2] [--repo DIR] [--json]"
	aibomUsage         = "usage: controlrod aibom [--repo DIR] [--base REF] [--head REF] [--lane LANE] [--runtime RT] [--model MODEL] [--out FILE]"
	overlayUsage       = "usage: controlrod overlay verify <manifest.json> [--ontology PATH] [--json]"
)

// runAuditCLI dispatches `controlrod audit status` and `controlrod audit export`.
func runAuditCLI(args []string, out, errOut io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(errOut, auditUsage)
		return 2
	}
	switch args[0] {
	case "status":
		return runAuditStatusCLI(args[1:], out, errOut)
	case "export":
		return runAuditExportCLI(args[1:], out, errOut)
	default:
		fmt.Fprintf(errOut, "unknown audit subcommand %q\n%s\n", args[0], auditUsage)
		return 2
	}
}

func runAuditStatusCLI(args []string, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("audit status", flag.ContinueOnError)
	fs.SetOutput(errOut)
	ontologyPath := fs.String("ontology", "", "path to governance/ontology.json (auto-discovered from cwd/parent dirs if omitted)")
	logPath := fs.String("log", "", "Flight Recorder JSONL log to verify and include (default: the daemon's own log, when it exists)")
	apiURL := fs.String("api", "", "control plane to read signed decisions from (default CONTROLROD_API_URL or http://127.0.0.1:7300)")
	offline := fs.Bool("offline", false, "do not read decisions from the control plane")
	asJSON := fs.Bool("json", false, "output sealed AuditRollup as JSON")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(errOut, "unexpected arguments: %s\n%s\n", strings.Join(fs.Args(), " "), auditUsage)
		return 2
	}

	ont, rollup, cv, err := evaluateAuditCLI(*ontologyPath, *logPath, oversightSource(*apiURL, *offline))
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	if *asJSON {
		if err := writeIndentedJSON(out, rollup); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
	} else {
		printAuditStatusText(out, ont, rollup, cv)
	}

	if cv != nil && !cv.Valid {
		return 1
	}
	return 0
}

func runAuditExportCLI(args []string, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("audit export", flag.ContinueOnError)
	fs.SetOutput(errOut)
	ontologyPath := fs.String("ontology", "", "path to governance/ontology.json (auto-discovered from cwd/parent dirs if omitted)")
	logPath := fs.String("log", "", "Flight Recorder JSONL log to verify and include (default: the daemon's own log, when it exists)")
	apiURL := fs.String("api", "", "control plane to read signed decisions from (default CONTROLROD_API_URL or http://127.0.0.1:7300)")
	offline := fs.Bool("offline", false, "do not read decisions from the control plane")
	outDir := fs.String("out", "audit-export", "output directory for audit-rollup.json and audit-report.md")
	asJSON := fs.Bool("json", false, "output exported bundle paths and digest as JSON")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(errOut, "unexpected arguments: %s\n%s\n", strings.Join(fs.Args(), " "), auditUsage)
		return 2
	}
	if strings.TrimSpace(*outDir) == "" {
		fmt.Fprintln(errOut, "invalid --out: directory path must not be empty")
		return 2
	}

	ont, rollup, cv, err := evaluateAuditCLI(*ontologyPath, *logPath, oversightSource(*apiURL, *offline))
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	bundle, err := governance.ExportAuditBundle(rollup, *outDir)
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}
	matrixPath, err := governance.WriteMatrixEvidence(ont, rollup, *outDir)
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	var events []governance.FlightEvent
	if cv != nil {
		events = cv.Events
	}
	views, err := governance.WriteExportViews(ont, rollup, events, *outDir)
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	if *asJSON {
		if err := writeIndentedJSON(out, struct {
			*governance.ExportedAuditBundle
			MatrixCSVPath string   `json:"matrix_csv_path"`
			ViewPaths     []string `json:"view_paths"`
		}{bundle, matrixPath, views}); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
	} else {
		fmt.Fprintf(out, "Exported CRGO audit bundle:\n")
		fmt.Fprintf(out, "  JSON:     %s\n", bundle.JSONPath)
		fmt.Fprintf(out, "  Markdown: %s\n", bundle.MarkdownPath)
		fmt.Fprintf(out, "  Matrix:   %s (one row per SP 800-53 control)\n", matrixPath)
		fmt.Fprintf(out, "  Views:    %s\n", strings.Join(views, ", "))
		fmt.Fprintf(out, "  Digest:   %s\n", bundle.BundleDigestSHA256)
	}

	if cv != nil && !cv.Valid {
		return 1
	}
	return 0
}

func evaluateAuditCLI(ontologyPath, logPath string, readOversight func() *governance.OversightHealth) (*governance.Ontology, *governance.AuditRollup, *governance.ChainVerification, error) {
	resolvedOnt, err := resolveOntologyPath(ontologyPath)
	if err != nil {
		return nil, nil, nil, err
	}
	ont, err := governance.LoadOntology(resolvedOnt)
	if err != nil {
		return nil, nil, nil, err
	}

	var cv *governance.ChainVerification
	if strings.TrimSpace(logPath) == "" {
		logPath = defaultFlightLog()
	}
	if trimmedLog := strings.TrimSpace(logPath); trimmedLog != "" {
		if _, statErr := os.Lstat(trimmedLog); statErr != nil {
			return nil, nil, nil, fmt.Errorf("flight recorder log %q: %w", trimmedLog, statErr)
		}
		verified, _ := governance.VerifyChain(trimmedLog)
		cv = verified
	}

	var oversight *governance.OversightHealth
	if readOversight != nil {
		oversight = readOversight()
	}
	rollup, err := governance.EvaluateAuditRollup(governance.AuditRollupInput{
		Ontology:          ont,
		GeneratedAt:       time.Now().UTC(),
		ChainVerification: cv,
		Oversight:         oversight,
	})
	if err != nil {
		return nil, nil, nil, err
	}
	return ont, rollup, cv, nil
}

func printAuditStatusText(w io.Writer, ont *governance.Ontology, r *governance.AuditRollup, cv *governance.ChainVerification) {
	fmt.Fprintf(w, "Control Rod Governance Audit Status (CRGO v%s)\n", r.OntologyVersion)
	fmt.Fprintf(w, "Ontology Digest: %s\n", r.OntologyDigest)
	fmt.Fprintf(w, "Generated At:    %s\n", r.GeneratedAt)
	fmt.Fprintf(w, "Notice:          %s\n\n", r.ComplianceDisclaimer)

	fmt.Fprintf(w, "Flight Recorder Chain: %s (%d events", r.ChainStatus, r.ChainEventCount)
	if r.ChainHeadHash != "" {
		fmt.Fprintf(w, ", head %s", r.ChainHeadHash)
	}
	fmt.Fprintln(w, ")")
	if cv != nil && !cv.Valid && cv.FailureReason != "" {
		fmt.Fprintf(w, "  Verification Failure: %s\n", cv.FailureReason)
	}

	fmt.Fprintf(w, "\nCRGO 5-State Rollup (%d controls across %d families):\n", r.Summary.TotalControls, len(ont.Families))
	for _, sc := range governance.AllStatusCodes() {
		fmt.Fprintf(w, "  %-22s %d\n", string(sc), r.Summary.ByOntologyStatus[sc])
	}

	summary := ont.Summarize()
	fmt.Fprintln(w, "\nFamilies:")
	for _, fam := range summary.Families {
		fmt.Fprintf(w, "  %-8s %-36s total=%-2d ev=%d partial=%d gap=%d provider=%d yours=%d\n",
			fam.ID,
			fam.Name,
			fam.Total,
			fam.ByStatus[governance.StatusEvidencedRuntime],
			fam.ByStatus[governance.StatusPartial],
			fam.ByStatus[governance.StatusGap],
			fam.ByStatus[governance.StatusInheritedProvider],
			fam.ByStatus[governance.StatusYoursOrganizational],
		)
	}

	fmt.Fprintln(w, "\nLive Runtime Badges:")
	badges := []governance.LiveBadge{
		governance.BadgePassing,
		governance.BadgeDegraded,
		governance.BadgeFailed,
		governance.BadgeStale,
		governance.BadgeUnknown,
		governance.BadgeProvider,
		governance.BadgeYours,
	}
	parts := make([]string, 0, len(badges))
	for _, b := range badges {
		parts = append(parts, fmt.Sprintf("%s=%d", b, r.Summary.ByLiveBadge[b]))
	}
	fmt.Fprintf(w, "  %s\n", strings.Join(parts, "  "))

	fmt.Fprintln(w, "\nOversight Health (CR-OVR-02):")
	fmt.Fprintf(w, "  Status:        %s\n", r.OversightHealth.Status)
	if r.OversightHealth.Status == governance.OversightNotRead {
		fmt.Fprintf(w, "  Decisions:     not read: %s\n", r.OversightHealth.Note)
		fmt.Fprintf(w, "\nBundle Digest: %s\n", r.BundleDigestSHA256)
		return
	}
	fmt.Fprintf(w, "  Decisions:     %d\n", r.OversightHealth.TotalDecisions)
	fmt.Fprintf(w, "  Overrides:     %d (%.1f%%)\n", r.OversightHealth.OverrideCount, r.OversightHealth.OverrideRate*100)
	if r.OversightHealth.Status == governance.OversightDwellNotRecorded {
		fmt.Fprintln(w, "  Mean/Median:   not recorded (decisions carry no review time yet)")
	} else {
		fmt.Fprintf(w, "  Mean/Median:   %.2fs / %.2fs\n", r.OversightHealth.MeanDwellSeconds, r.OversightHealth.MedianDwellSeconds)
	}
	fmt.Fprintf(w, "  Blind Catches: %d / %d (%.1f%%)\n",
		r.OversightHealth.BlindCatchCount, r.OversightHealth.BlindCheckedCount, r.OversightHealth.BlindCatchRate*100)
	if r.OversightHealth.RubberStampWarning && r.OversightHealth.RubberStampReason != "" {
		fmt.Fprintf(w, "  WARNING:       %s\n", r.OversightHealth.RubberStampReason)
	}

	fmt.Fprintf(w, "\nBundle Digest: %s\n", r.BundleDigestSHA256)
}

// runFirewallCheckCLI runs `controlrod firewall-check`, returning 0 when clean,
// 1 when held (CR-MEM-01 / CR-MEM-02) or on runtime/IO error, and 2 on usage error.
func runFirewallCheckCLI(args []string, in io.Reader, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("firewall-check", flag.ContinueOnError)
	fs.SetOutput(errOut)
	diffFile := fs.String("diff", "", "path to unified diff/patch file, or - for stdin")
	baseRef := fs.String("base", "", "base git ref for git diff --name-only <base>...<head>")
	headRef := fs.String("head", "HEAD", "head git ref when using --base (default HEAD)")
	repoDir := fs.String("repo", ".", "git repository directory when using --base")
	pathsCSV := fs.String("paths", "", "comma-separated list of file paths to inspect")
	asJSON := fs.Bool("json", false, "output FirewallReport as JSON")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(errOut, "unexpected arguments: %s\n%s\n", strings.Join(fs.Args(), " "), firewallCheckUsage)
		return 2
	}

	diffSpec := strings.TrimSpace(*diffFile)
	baseSpec := strings.TrimSpace(*baseRef)
	headSpec := strings.TrimSpace(*headRef)
	pathsSpec := strings.TrimSpace(*pathsCSV)

	if diffSpec == "" && baseSpec == "" && pathsSpec == "" {
		fmt.Fprintf(errOut, "one of --diff, --base, or --paths is required\n%s\n", firewallCheckUsage)
		return 2
	}
	if diffSpec != "" && baseSpec != "" {
		fmt.Fprintf(errOut, "--diff and --base cannot be used together\n%s\n", firewallCheckUsage)
		return 2
	}
	if baseSpec != "" {
		if err := validateGitRefArg("--base", baseSpec); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 2
		}
		if err := validateGitRefArg("--head", headSpec); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 2
		}
	}

	var report governance.FirewallReport
	switch {
	case diffSpec != "" && pathsSpec == "":
		rawDiff, err := readFileOrStdin(diffSpec, in)
		if err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
		report = governance.CheckDiffPaths(string(rawDiff))

	default:
		var allPaths []string
		if diffSpec != "" {
			rawDiff, err := readFileOrStdin(diffSpec, in)
			if err != nil {
				fmt.Fprintln(errOut, err.Error())
				return 1
			}
			allPaths = append(allPaths, governance.ExtractDiffPaths(string(rawDiff))...)
		}
		if baseSpec != "" {
			gitPaths, err := gitDiffNameOnly(*repoDir, baseSpec, headSpec)
			if err != nil {
				fmt.Fprintln(errOut, err.Error())
				return 1
			}
			allPaths = append(allPaths, gitPaths...)
		}
		if pathsSpec != "" {
			parsedPaths := splitCSVPaths(pathsSpec)
			if len(parsedPaths) == 0 && diffSpec == "" && baseSpec == "" {
				fmt.Fprintf(errOut, "--paths contains no non-empty paths\n%s\n", firewallCheckUsage)
				return 2
			}
			allPaths = append(allPaths, parsedPaths...)
		}
		report = governance.CheckInstructionFirewall(allPaths)
	}

	if *asJSON {
		if err := writeIndentedJSON(out, report); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
	} else {
		fmt.Fprintln(out, report.Summary)
		if len(report.CRGOControls) > 0 {
			fmt.Fprintf(out, "CRGO Controls: %s\n", strings.Join(report.CRGOControls, ", "))
		}
		for _, f := range report.Findings {
			fmt.Fprintf(out, "  [%s] %s (%s) [%s]\n",
				strings.ToUpper(f.Severity), f.Path, f.Rule, strings.Join(f.CRGOControls, ", "))
			fmt.Fprintf(out, "    Reason:      %s\n", f.Reason)
			fmt.Fprintf(out, "    Remediation: %s\n", f.Remediation)
		}
	}

	if report.Held {
		return 1
	}
	return 0
}

// runAIBOMCLI builds a deterministic controlrod.aibom.v1 JSON document and writes it to stdout or --out.
func runAIBOMCLI(args []string, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("aibom", flag.ContinueOnError)
	fs.SetOutput(errOut)
	repoDir := fs.String("repo", ".", "repository directory")
	baseRef := fs.String("base", "", "base git ref or commit SHA (defaults to HEAD~1 in a git repo)")
	headRef := fs.String("head", "HEAD", "head git ref or commit SHA (default HEAD)")
	lane := fs.String("lane", "internal", "data sovereignty lane (e.g. public, internal, confidential, export-controlled)")
	runtimeName := fs.String("runtime", "controlrod", "author agent runtime name")
	modelName := fs.String("model", "unspecified", "author model identifier")
	binarySHA := fs.String("binary-sha256", "", "optional explicit SHA-256 digest of the runtime binary")
	checkerName := fs.String("checker", "", "optional independent blind checker runtime name")
	checkerModel := fs.String("checker-model", "unspecified", "optional blind checker model identifier")
	privacyMode := fs.String("privacy-mode", string(governance.PrivacyMetadataOnly), "Flight Recorder privacy mode: metadata-only or content-masked")
	outFile := fs.String("out", "", "optional output file path (writes to stdout if omitted)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(errOut, "unexpected arguments: %s\n%s\n", strings.Join(fs.Args(), " "), aibomUsage)
		return 2
	}
	if *baseRef != "" {
		if err := validateGitRefArg("--base", *baseRef); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 2
		}
	}
	if err := validateGitRefArg("--head", *headRef); err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 2
	}
	if strings.TrimSpace(*lane) == "" || strings.TrimSpace(*runtimeName) == "" || strings.TrimSpace(*modelName) == "" {
		fmt.Fprintf(errOut, "--lane, --runtime, and --model must be non-empty\n%s\n", aibomUsage)
		return 2
	}
	pm := governance.PrivacyMode(strings.TrimSpace(*privacyMode))
	if !pm.Valid() {
		fmt.Fprintf(errOut, "invalid --privacy-mode %q: must be metadata-only or content-masked\n", *privacyMode)
		return 2
	}

	absRepo, err := filepath.Abs(*repoDir)
	if err != nil {
		fmt.Fprintf(errOut, "resolve --repo %q: %v\n", *repoDir, err)
		return 1
	}

	repoLabel, baseSHA, headSHA := resolveAIBOMGitProvenance(absRepo, strings.TrimSpace(*baseRef), strings.TrimSpace(*headRef))
	authorPath, authorDigest := resolveRuntimeBinary(strings.TrimSpace(*runtimeName), strings.TrimSpace(*binarySHA))

	input := governance.AIBOMInput{
		Repository:  repoLabel,
		BaseCommit:  baseSHA,
		HeadCommit:  headSHA,
		DataLane:    strings.TrimSpace(*lane),
		PrivacyMode: pm,
		Author: governance.RuntimeComponent{
			Name:         strings.TrimSpace(*runtimeName),
			Role:         "author",
			Provider:     inferRuntimeProvider(*runtimeName),
			Model:        strings.TrimSpace(*modelName),
			BinaryPath:   authorPath,
			BinarySHA256: authorDigest,
		},
	}

	instructionFiles, more := instructionFilesAt(absRepo, headSHA)
	input.InstructionFiles = instructionFiles
	if more {
		fmt.Fprintf(os.Stderr, "controlrod aibom: lists the first %d instruction files; this commit has more.\n", maxInstructionFiles)
	}

	if chk := strings.TrimSpace(*checkerName); chk != "" {
		chkPath, chkDigest := resolveRuntimeBinary(chk, "")
		input.Checker = &governance.RuntimeComponent{
			Name:         chk,
			Role:         "checker",
			Provider:     inferRuntimeProvider(chk),
			Model:        strings.TrimSpace(*checkerModel),
			BinaryPath:   chkPath,
			BinarySHA256: chkDigest,
		}
	}

	aibom, err := governance.BuildAIBOM(input)
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}
	if err := governance.VerifyAIBOM(aibom); err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	pretty, err := json.MarshalIndent(aibom, "", "  ")
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}
	pretty = append(pretty, '\n')

	if outPath := strings.TrimSpace(*outFile); outPath != "" {
		if dir := filepath.Dir(outPath); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				fmt.Fprintf(errOut, "create output dir for %q: %v\n", outPath, err)
				return 1
			}
		}
		if err := os.WriteFile(outPath, pretty, 0o600); err != nil {
			fmt.Fprintf(errOut, "write --out %q: %v\n", outPath, err)
			return 1
		}
		fmt.Fprintf(out, "Wrote AIBOM (%s) to %s\nDigest: %s\n", aibom.Schema, outPath, aibom.DigestSHA256)
		return 0
	}

	if _, err := out.Write(pretty); err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}
	return 0
}

// runOverlayCLI dispatches `controlrod overlay verify <manifest.json> [--ontology PATH]`.
func runOverlayCLI(args []string, out, errOut io.Writer) int {
	if len(args) == 0 || args[0] != "verify" {
		fmt.Fprintln(errOut, overlayUsage)
		return 2
	}
	return runOverlayVerifyCLI(args[1:], out, errOut)
}

func runOverlayVerifyCLI(args []string, out, errOut io.Writer) int {
	reordered := reorderFlagsBeforePositional(args, map[string]bool{
		"-ontology":  true,
		"--ontology": true,
	}, map[string]bool{
		"-json":  true,
		"--json": true,
	})

	fs := flag.NewFlagSet("overlay verify", flag.ContinueOnError)
	fs.SetOutput(errOut)
	ontologyPath := fs.String("ontology", "", "path to governance/ontology.json for CRGO control ID validation")
	asJSON := fs.Bool("json", false, "output verified overlay metadata as JSON")
	if err := fs.Parse(reordered); err != nil {
		return 2
	}
	if fs.NArg() != 1 {
		fmt.Fprintln(errOut, overlayUsage)
		return 2
	}
	manifestArg := fs.Arg(0)

	var ont *governance.Ontology
	if explicitOnt := strings.TrimSpace(*ontologyPath); explicitOnt != "" {
		loaded, err := governance.LoadOntology(explicitOnt)
		if err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
		ont = loaded
	} else {
		cwd, _ := os.Getwd()
		manifestDir := filepath.Dir(manifestArg)
		if found, err := resolveOntologyPath("", cwd, manifestDir); err == nil {
			loaded, err := governance.LoadOntology(found)
			if err != nil {
				fmt.Fprintln(errOut, err.Error())
				return 1
			}
			ont = loaded
		}
	}

	manifest, err := governance.LoadOverlayManifest(manifestArg, ont)
	if err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}

	if *asJSON {
		payload := map[string]any{
			"valid":          true,
			"schema_version": manifest.SchemaVersion,
			"name":           manifest.Name,
			"version":        manifest.Version,
			"category":       manifest.Category,
			"license":        manifest.License,
			"execution_mode": manifest.ExecutionMode,
			"crgo_controls":  manifest.CRGOControls,
			"checks":         len(manifest.Checks),
			"content_digest": manifest.ContentDigest,
		}
		if err := writeIndentedJSON(out, payload); err != nil {
			fmt.Fprintln(errOut, err.Error())
			return 1
		}
		return 0
	}

	fmt.Fprintf(out, "OK overlay verified: %s@%s (%s, %s)\n", manifest.Name, manifest.Version, manifest.Category, manifest.License)
	fmt.Fprintf(out, "  schema:         %s\n", manifest.SchemaVersion)
	fmt.Fprintf(out, "  execution_mode: %s\n", manifest.ExecutionMode)
	fmt.Fprintf(out, "  crgo_controls:  %s\n", strings.Join(manifest.CRGOControls, ", "))
	fmt.Fprintf(out, "  checks:         %d verified\n", len(manifest.Checks))
	fmt.Fprintf(out, "  content_digest: %s\n", manifest.ContentDigest)
	return 0
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// resolveOntologyPath returns explicitPath if provided, or searches upward from
// startDirs (defaulting to os.Getwd) for governance/ontology.json.
func resolveOntologyPath(explicitPath string, startDirs ...string) (string, error) {
	if trimmed := strings.TrimSpace(explicitPath); trimmed != "" {
		return trimmed, nil
	}
	// The controlrod launcher names Control Rod's own ontology, so the commands work in any folder.
	if env := strings.TrimSpace(os.Getenv("CONTROLROD_ONTOLOGY")); env != "" {
		return env, nil
	}
	if len(startDirs) == 0 {
		cwd, err := os.Getwd()
		if err != nil {
			return "", fmt.Errorf("locate ontology: getwd: %w", err)
		}
		startDirs = []string{cwd}
	}
	for _, start := range startDirs {
		if strings.TrimSpace(start) == "" {
			continue
		}
		dir, err := filepath.Abs(start)
		if err != nil {
			continue
		}
		for {
			candidate := filepath.Join(dir, "governance", "ontology.json")
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate, nil
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return "", errors.New("could not find governance/ontology.json in current or parent directories; pass --ontology PATH")
}

func writeIndentedJSON(w io.Writer, v any) error {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')
	_, err = w.Write(raw)
	return err
}

func validateGitRefArg(flagName, ref string) error {
	if strings.TrimSpace(ref) == "" {
		return fmt.Errorf("%s must not be empty", flagName)
	}
	if strings.HasPrefix(ref, "-") {
		return fmt.Errorf("invalid %s %q: git ref must not start with '-'", flagName, ref)
	}
	return nil
}

func readFileOrStdin(path string, in io.Reader) ([]byte, error) {
	if path == "-" {
		if in == nil {
			return nil, errors.New("cannot read diff from stdin: input reader is nil")
		}
		return io.ReadAll(in)
	}
	return os.ReadFile(path)
}

func splitCSVPaths(csv string) []string {
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func gitDiffNameOnly(repoDir, baseRef, headRef string) ([]string, error) {
	revRange := baseRef + "..." + headRef
	cmd := exec.Command("git", "-C", repoDir, "diff", "--name-only", revRange, "--")
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("git diff --name-only %s failed: %v (%s)", revRange, err, strings.TrimSpace(string(out)))
	}
	lines := strings.Split(strings.ReplaceAll(string(out), "\r\n", "\n"), "\n")
	paths := make([]string, 0, len(lines))
	for _, line := range lines {
		if t := strings.TrimSpace(line); t != "" {
			paths = append(paths, t)
		}
	}
	return paths, nil
}

func resolveAIBOMGitProvenance(absRepo, baseRef, headRef string) (repoLabel, baseSHA, headSHA string) {
	repoLabel = filepath.Base(absRepo)
	if repoLabel == "" || repoLabel == "." || repoLabel == string(filepath.Separator) {
		repoLabel = "workspace"
	}

	inGit := false
	if out, err := gitOutput(absRepo, "rev-parse", "--is-inside-work-tree"); err == nil && out == "true" {
		inGit = true
	}

	if inGit {
		if origin, err := gitOutput(absRepo, "config", "--get", "remote.origin.url"); err == nil && origin != "" {
			repoLabel = origin
		}
		if resolvedHead, err := gitOutput(absRepo, "rev-parse", "--verify", headRef); err == nil && resolvedHead != "" {
			headSHA = resolvedHead
		} else if headRef != "" && headRef != "HEAD" {
			headSHA = headRef
		} else {
			headSHA = "unknown"
		}

		if baseRef != "" {
			if resolvedBase, err := gitOutput(absRepo, "rev-parse", "--verify", baseRef); err == nil && resolvedBase != "" {
				baseSHA = resolvedBase
			} else {
				baseSHA = baseRef
			}
		} else if prev, err := gitOutput(absRepo, "rev-parse", "--verify", "HEAD~1"); err == nil && prev != "" {
			baseSHA = prev
		} else {
			baseSHA = headSHA
		}
		return repoLabel, baseSHA, headSHA
	}

	if headRef != "" && headRef != "HEAD" {
		headSHA = headRef
	} else {
		headSHA = "unknown"
	}
	if baseRef != "" {
		baseSHA = baseRef
	} else {
		baseSHA = headSHA
	}
	return repoLabel, baseSHA, headSHA
}

func gitOutput(repoDir string, gitArgs ...string) (string, error) {
	allArgs := append([]string{"-C", repoDir}, gitArgs...)
	out, err := exec.Command("git", allArgs...).Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func resolveRuntimeBinary(runtimeName, explicitDigest string) (binPath, digest string) {
	if explicitDigest != "" {
		return "", explicitDigest
	}
	if strings.EqualFold(runtimeName, "controlrod") {
		if exe, err := os.Executable(); err == nil && exe != "" {
			if resolved, err := filepath.EvalSymlinks(exe); err == nil {
				exe = resolved
			}
			if d, err := sha256File(exe); err == nil {
				return exe, d
			}
		}
	}
	if p, err := exec.LookPath(runtimeName); err == nil && p != "" {
		if resolved, err := filepath.EvalSymlinks(p); err == nil {
			p = resolved
		}
		if d, err := sha256File(p); err == nil {
			return p, d
		}
	}
	return "", "unavailable"
}

func sha256File(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil)), nil
}

func inferRuntimeProvider(runtimeName string) string {
	switch strings.ToLower(strings.TrimSpace(runtimeName)) {
	case "claude", "claude-code":
		return "anthropic"
	case "codex", "openai":
		return "openai"
	case "gemini":
		return "google"
	case "grok":
		return "xai"
	case "opencode":
		return "opencode"
	case "ollama", "local":
		return "local"
	default:
		return ""
	}
}

// reorderFlagsBeforePositional moves recognized flags (and their values) ahead of
// positional arguments so standard Go flag.FlagSet accepts both:
//
//	controlrod overlay verify <manifest.json> --ontology PATH
//	controlrod overlay verify --ontology PATH <manifest.json>
func reorderFlagsBeforePositional(args []string, valueFlags, boolFlags map[string]bool) []string {
	var flagsPart, posPart []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			posPart = append(posPart, args[i:]...)
			break
		}
		if eqIdx := strings.IndexByte(arg, '='); eqIdx > 0 {
			name := arg[:eqIdx]
			if valueFlags[name] || boolFlags[name] {
				flagsPart = append(flagsPart, arg)
				continue
			}
		}
		if valueFlags[arg] {
			flagsPart = append(flagsPart, arg)
			if i+1 < len(args) {
				i++
				flagsPart = append(flagsPart, args[i])
			}
			continue
		}
		if boolFlags[arg] {
			flagsPart = append(flagsPart, arg)
			continue
		}
		posPart = append(posPart, arg)
	}
	return append(flagsPart, posPart...)
}

// defaultFlightLog is the daemon's flight recorder log when one exists, so `controlrod audit`
// reports real runs with no flags. An empty string means there is none yet.
func defaultFlightLog() string {
	home, err := runner.Home(os.Getenv)
	if err != nil {
		return ""
	}
	p := runner.FlightLogPath(home)
	if _, err := os.Lstat(p); err != nil {
		return ""
	}
	return p
}

// oversightSource reads oversight health from the control plane's oversight view, so the audit
// counts the signed decisions it holds. Offline, or when the view cannot be read, the status says
// the decisions were not read and why, never a count of zero.
func oversightSource(apiFlag string, offline bool) func() *governance.OversightHealth {
	notRead := func(why string) *governance.OversightHealth {
		return &governance.OversightHealth{Status: governance.OversightNotRead, Source: "not-read", Note: why}
	}
	if offline {
		return func() *governance.OversightHealth { return notRead("--offline was given") }
	}
	return func() *governance.OversightHealth {
		base := strings.TrimRight(resolveTUIAPIURL(apiFlag, os.Getenv), "/")
		h, err := fetchOversight(&http.Client{Timeout: 3 * time.Second}, base, readCLIToken(os.Getenv))
		if err != nil {
			return notRead(err.Error())
		}
		return h
	}
}

// controlPlaneOversight is the control plane's oversight view (services/api/src/governance.ts).
type controlPlaneOversight struct {
	TotalDecisions        *int     `json:"totalDecisions"`
	HumanOverrideCount    int      `json:"humanOverrideCount"`
	HumanOverrideRate     *float64 `json:"humanOverrideRate"`
	BlindCheckTotal       int      `json:"blindCheckTotal"`
	BlindCheckCaughtCount int      `json:"blindCheckCaughtCount"`
	BlindCheckCatchRate   *float64 `json:"blindCheckCatchRate"`
	MeanDwellSeconds      *float64 `json:"meanDwellSeconds"`
	RubberStampAlert      bool     `json:"rubberStampAlert"`
	RubberStampReason     *string  `json:"rubberStampReason"`
}

func fetchOversight(hc *http.Client, base, token string) (*governance.OversightHealth, error) {
	req, err := http.NewRequest(http.MethodGet, base+"/governance/oversight", nil)
	if err != nil {
		return nil, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, fmt.Errorf("the control plane at %s could not be reached (start Control Rod, or pass --api)", base)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return nil, errors.New("the control plane refused the CLI token (sign in again to refresh cli.token)")
	case resp.StatusCode != http.StatusOK:
		return nil, fmt.Errorf("the control plane's oversight view answered HTTP %d", resp.StatusCode)
	}
	var v controlPlaneOversight
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&v); err != nil || v.TotalDecisions == nil {
		return nil, fmt.Errorf("%s did not answer as Control Rod's oversight view", base)
	}
	val := func(p *float64) float64 {
		if p == nil {
			return 0
		}
		return *p
	}
	cfg := governance.DefaultOversightConfig()
	h := &governance.OversightHealth{
		Source:            "control-plane",
		TotalDecisions:    *v.TotalDecisions,
		OverrideCount:     v.HumanOverrideCount,
		OverrideRate:      val(v.HumanOverrideRate),
		MeanDwellSeconds:  val(v.MeanDwellSeconds),
		BlindCheckedCount: v.BlindCheckTotal,
		BlindCatchCount:   v.BlindCheckCaughtCount,
		BlindCatchRate:    val(v.BlindCheckCatchRate),
	}
	switch {
	case v.RubberStampAlert:
		h.RubberStampWarning = true
		h.Status = "WARNING_RUBBER_STAMP"
		if v.RubberStampReason != nil {
			h.RubberStampReason = *v.RubberStampReason
		}
	case *v.TotalDecisions < cfg.MinDecisionsForWarning:
		h.InsufficientData = true
		h.Status = "INSUFFICIENT_DATA"
	case h.OverrideRate > cfg.HighOverrideRateThreshold:
		h.HighOverrideWarning = true
		h.Status = "WARNING_HIGH_OVERRIDES"
	case v.MeanDwellSeconds == nil:
		// Without review times the rubber-stamp check cannot run, so nothing is called healthy.
		h.InsufficientData = true
		h.Status = governance.OversightDwellNotRecorded
	default:
		h.Status = "HEALTHY"
	}
	return h, nil
}

// maxInstructionFiles bounds how many instruction files the AIBOM fingerprints.
const maxInstructionFiles = 200

// instructionFilesAt fingerprints the files agents follow at commit head: each path the
// instruction firewall knows, with the SHA-256 of its content. Outside git, or for an unknown
// head, it returns none.
// It reports more when the commit holds more than maxInstructionFiles of them.
func instructionFilesAt(absRepo, head string) (files []governance.PinnedArtifact, more bool) {
	if head == "" || head == "unknown" {
		return nil, false
	}
	listing, err := gitOutput(absRepo, "ls-tree", "-r", "-z", "--name-only", head)
	if err != nil {
		return nil, false
	}
	for _, p := range strings.Split(listing, "\x00") {
		if p == "" || !governance.CheckInstructionFirewall([]string{p}).Held {
			continue
		}
		if len(files) == maxInstructionFiles {
			return files, true
		}
		content, err := exec.Command("git", "-C", absRepo, "cat-file", "blob", head+":"+p).Output()
		if err != nil {
			continue
		}
		sum := sha256.Sum256(content)
		files = append(files, governance.PinnedArtifact{ID: p, DigestSHA256: "sha256:" + hex.EncodeToString(sum[:])})
	}
	return files, false
}
