package governance

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// Canonical overlay contract schema versions from docs/governance/overlay-contract.md.
const (
	OverlayManifestSchemaV1 = "controlrod.overlay.v1"
	OverlayFindingsSchemaV1 = "controlrod.overlay.findings.v1"
)

// VerificationStage classifies whether a finding is deterministically grounded or an unverified note.
type VerificationStage string

const (
	Stage1Deterministic      VerificationStage = "stage1_deterministic"
	Stage2BlindModelGrounded VerificationStage = "stage2_blind_model_grounded"
	StageUnverifiedNote      VerificationStage = "unverified_note"
)

// Valid reports whether s is a canonical overlay verification stage.
func (s VerificationStage) Valid() bool {
	return s == Stage1Deterministic || s == Stage2BlindModelGrounded || s == StageUnverifiedNote
}

func stageRank(s VerificationStage) int {
	switch s {
	case Stage1Deterministic:
		return 3
	case Stage2BlindModelGrounded:
		return 2
	case StageUnverifiedNote:
		return 1
	default:
		return 0
	}
}

// OverlayExecutionStatus represents the terminal state of an overlay execution receipt.
type OverlayExecutionStatus string

const (
	OverlayStatusCompleted              OverlayExecutionStatus = "COMPLETED"
	OverlayStatusPartialSkippedDataLane OverlayExecutionStatus = "PARTIAL_SKIPPED_DATA_LANE"
	OverlayStatusDigestMismatch         OverlayExecutionStatus = "DIGEST_MISMATCH"
	OverlayStatusExecutionError         OverlayExecutionStatus = "EXECUTION_ERROR"
	OverlayStatusTimeout                OverlayExecutionStatus = "TIMEOUT"
)

// Valid reports whether st is a canonical overlay execution status.
func (st OverlayExecutionStatus) Valid() bool {
	switch st {
	case OverlayStatusCompleted,
		OverlayStatusPartialSkippedDataLane,
		OverlayStatusDigestMismatch,
		OverlayStatusExecutionError,
		OverlayStatusTimeout:
		return true
	default:
		return false
	}
}

// OverlayIsolation defines the mandatory blind read-only sandbox contract for an overlay.
type OverlayIsolation struct {
	Filesystem  string `json:"filesystem"`
	BlindInputs bool   `json:"blind_inputs"`
	Network     string `json:"network"`
}

// OverlayCheck defines a single deterministic script or blind model prompt inside an overlay.
type OverlayCheck struct {
	ID                    string `json:"id"`
	Kind                  string `json:"kind"`
	Entrypoint            string `json:"entrypoint,omitempty"`
	PromptFile            string `json:"prompt_file,omitempty"`
	SHA256                string `json:"sha256"`
	TimeoutSeconds        int    `json:"timeout_seconds"`
	EmitsSchema           string `json:"emits_schema,omitempty"`
	ExcludeAuthorProvider bool   `json:"exclude_author_provider,omitempty"`
	RequireStage1Anchor   bool   `json:"require_stage1_anchor,omitempty"`
}

// OverlayGatePolicy maps finding severities to blocking vs advisory actions.
type OverlayGatePolicy struct {
	BlockOn                   []string `json:"block_on"`
	AdvisoryOn                []string `json:"advisory_on"`
	UnverifiedNotesNeverBlock bool     `json:"unverified_notes_never_block"`
}

// OverlayManifest matches docs/governance/overlay-contract.md (controlrod.overlay.v1).
type OverlayManifest struct {
	SchemaVersion string            `json:"schema_version"`
	Name          string            `json:"name"`
	Version       string            `json:"version"`
	Category      string            `json:"category"`
	License       string            `json:"license"`
	ContentDigest string            `json:"content_digest"`
	CRGOControls  []string          `json:"crgo_controls"`
	ExecutionMode string            `json:"execution_mode"`
	Isolation     OverlayIsolation  `json:"isolation"`
	Inputs        map[string]bool   `json:"inputs"`
	Checks        []OverlayCheck    `json:"checks"`
	GatePolicy    OverlayGatePolicy `json:"gate_policy"`

	// BaseDir is populated by LoadOverlayManifest with the directory containing overlay.manifest.json.
	BaseDir string `json:"-"`
}

// OverlayFindingLocation pinpoints a finding within a read-only snapshot tree.
type OverlayFindingLocation struct {
	Path         string `json:"path"`
	StartLine    int    `json:"start_line"`
	EndLine      int    `json:"end_line"`
	CommitSHA    string `json:"commit_sha,omitempty"`
	DiffHunkHash string `json:"diff_hunk_hash,omitempty"`
}

// OverlayFindingEvidence captures deterministic provenance for a finding.
type OverlayFindingEvidence struct {
	ToolName     string `json:"tool_name,omitempty"`
	ToolDigest   string `json:"tool_digest,omitempty"`
	InputDigest  string `json:"input_digest,omitempty"`
	OutputDigest string `json:"output_digest,omitempty"`
	ExitCode     int    `json:"exit_code"`
	SnippetHash  string `json:"snippet_hash,omitempty"`
}

// OverlayFinding represents a raw or Stage-1 verified finding emitted by a QA/cybersecurity overlay.
type OverlayFinding struct {
	FindingID        string                  `json:"finding_id"`
	OverlayName      string                  `json:"overlay_name,omitempty"`
	OverlayVersion   string                  `json:"overlay_version,omitempty"`
	OverlayDigest    string                  `json:"overlay_digest,omitempty"`
	Category         string                  `json:"category,omitempty"`
	FingerprintValue string                  `json:"fingerprint"`
	RuleID           string                  `json:"rule_id"`
	DefectClass      string                  `json:"defect_class,omitempty"`
	CRGOControlIDs   []string                `json:"crgo_control_ids"`
	Severity         string                  `json:"severity"`
	Tier             VerificationStage       `json:"verification_stage"`
	SourceKind       string                  `json:"source_kind,omitempty"`
	Location         *OverlayFindingLocation `json:"location,omitempty"`
	Quote            string                  `json:"quote,omitempty"`
	Evidence         OverlayFindingEvidence  `json:"evidence"`
	Summary          string                  `json:"summary"`
	RemediationHint  string                  `json:"remediation_hint,omitempty"`
	Disposition      string                  `json:"disposition"`
	QuarantineReason string                  `json:"quarantine_reason,omitempty"`
	BlockingEligible bool                    `json:"blocking_eligible"`
}

// OverlayCorroboration traces each overlay that independently detected a canonical finding.
type OverlayCorroboration struct {
	OverlayName    string            `json:"overlay_name"`
	OverlayVersion string            `json:"overlay_version,omitempty"`
	OverlayDigest  string            `json:"overlay_digest,omitempty"`
	Tier           VerificationStage `json:"verification_stage"`
	FindingID      string            `json:"finding_id"`
}

// CanonicalFinding is the deduplicated finding produced across multiple overlays/vendors.
type CanonicalFinding struct {
	Fingerprint           string                  `json:"fingerprint"`
	RuleID                string                  `json:"rule_id"`
	Category              string                  `json:"category,omitempty"`
	DefectClass           string                  `json:"defect_class,omitempty"`
	CRGOControlIDs        []string                `json:"crgo_control_ids"`
	Severity              string                  `json:"severity"`
	Tier                  VerificationStage       `json:"verification_stage"`
	Location              *OverlayFindingLocation `json:"location,omitempty"`
	Evidence              OverlayFindingEvidence  `json:"evidence"`
	Summary               string                  `json:"summary"`
	RemediationHint       string                  `json:"remediation_hint,omitempty"`
	Disposition           string                  `json:"disposition"`
	BlockingEligible      bool                    `json:"blocking_eligible"`
	CorroboratingOverlays []OverlayCorroboration  `json:"corroborating_overlays"`
}

var (
	overlaySlugPattern    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,62}$`)
	sha256PrefixedPattern = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)
)

// Permissive SPDX licenses allowed for shipped Control Rod overlays (AGENTS.md Rule 4).
// Explicitly excludes AGPL, GPL, LGPL, SSPL, BSL, Elastic, and source-available licenses.
var permissiveSPDXLicenses = map[string]struct{}{
	"Apache-2.0":    {},
	"MIT":           {},
	"MIT-0":         {},
	"BSD-2-Clause":  {},
	"BSD-3-Clause":  {},
	"ISC":           {},
	"0BSD":          {},
	"Unlicense":     {},
	"CC0-1.0":       {},
	"Zlib":          {},
	"BlueOak-1.0.0": {},
}

// IsPermissiveLicense reports whether spdx is on the permissive-only license allowlist.
func IsPermissiveLicense(spdx string) bool {
	_, ok := permissiveSPDXLicenses[strings.TrimSpace(spdx)]
	return ok
}

// LoadOverlayManifest loads and validates an overlay.manifest.json file (or directory containing one).
// It validates schema version, permissive SPDX license, blind read-only isolation, CRGO control IDs
// against ont (if non-nil, otherwise canonical CRGO ID format), per-check file SHA-256s, and the
// aggregate canonical content_digest.
func LoadOverlayManifest(manifestPath string, ont *Ontology) (*OverlayManifest, error) {
	if strings.TrimSpace(manifestPath) == "" {
		return nil, errors.New("governance: overlay manifest path is required")
	}

	absPath, err := filepath.Abs(manifestPath)
	if err != nil {
		return nil, fmt.Errorf("governance: resolve overlay path: %w", err)
	}
	info, err := os.Stat(absPath)
	if err != nil {
		return nil, fmt.Errorf("governance: stat overlay path %q: %w", absPath, err)
	}
	var baseDir, filePath string
	if info.IsDir() {
		baseDir = absPath
		filePath = filepath.Join(absPath, "overlay.manifest.json")
	} else {
		baseDir = filepath.Dir(absPath)
		filePath = absPath
	}

	raw, err := os.ReadFile(filePath)
	if err != nil {
		return nil, fmt.Errorf("governance: read overlay manifest %q: %w", filePath, err)
	}

	var manifest OverlayManifest
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&manifest); err != nil {
		return nil, fmt.Errorf("governance: parse overlay manifest %q: %w", filePath, err)
	}
	manifest.BaseDir = baseDir

	if err := validateOverlayManifestFields(&manifest, ont); err != nil {
		return nil, err
	}

	// Verify every referenced check file exists safely inside baseDir and matches its pinned SHA-256.
	if err := verifyOverlayCheckFiles(baseDir, manifest.Checks); err != nil {
		return nil, err
	}

	// Verify aggregate content_digest.
	computedDigest, err := ComputeOverlayContentDigest(baseDir, &manifest)
	if err != nil {
		return nil, fmt.Errorf("governance: compute overlay content_digest: %w", err)
	}
	if normalizeDigest(manifest.ContentDigest) != computedDigest {
		return nil, fmt.Errorf("governance: overlay %q content_digest mismatch: manifest has %q, computed %q",
			manifest.Name, manifest.ContentDigest, computedDigest)
	}
	manifest.ContentDigest = computedDigest

	return &manifest, nil
}

// ComputeOverlayContentDigest computes the canonical content_digest specified in
// docs/governance/overlay-contract.md Section 2.1:
// sha256(canonical_json(manifest_without_content_digest) || sorted(relative_path + ":" + file_sha256 + "\n")).
func ComputeOverlayContentDigest(baseDir string, manifest *OverlayManifest) (string, error) {
	if manifest == nil {
		return "", errors.New("governance: nil overlay manifest")
	}
	realBase, err := resolveRealDir(baseDir)
	if err != nil {
		return "", err
	}

	// Build a canonical map representation with content_digest omitted so digest computation is self-consistent.
	raw, err := json.Marshal(manifest)
	if err != nil {
		return "", err
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		return "", err
	}
	delete(obj, "content_digest")

	canonManifest, err := canonicalJSONBytes(obj)
	if err != nil {
		return "", err
	}

	type fileDigest struct {
		rel    string
		digest string
	}
	seenRel := make(map[string]struct{})
	var files []fileDigest

	for _, chk := range manifest.Checks {
		for _, candidate := range []string{chk.Entrypoint, chk.PromptFile} {
			candidate = strings.TrimSpace(candidate)
			if candidate == "" {
				continue
			}
			cleanRel := path.Clean(strings.ReplaceAll(candidate, "\\", "/"))
			if _, ok := seenRel[cleanRel]; ok {
				continue
			}
			fullPath, err := resolveSafeSnapshotFile(realBase, candidate)
			if err != nil {
				return "", fmt.Errorf("overlay check %q file %q: %w", chk.ID, candidate, err)
			}
			data, err := os.ReadFile(fullPath)
			if err != nil {
				return "", fmt.Errorf("read overlay check %q file %q: %w", chk.ID, candidate, err)
			}
			seenRel[cleanRel] = struct{}{}
			files = append(files, fileDigest{
				rel:    cleanRel,
				digest: sha256Prefixed(data),
			})
		}
	}

	sort.Slice(files, func(i, j int) bool {
		return files[i].rel < files[j].rel
	})

	h := sha256.New()
	_, _ = h.Write(canonManifest)
	for _, fd := range files {
		_, _ = fmt.Fprintf(h, "\n%s:%s", fd.rel, fd.digest)
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil)), nil
}

func validateOverlayManifestFields(m *OverlayManifest, ont *Ontology) error {
	if m.SchemaVersion != OverlayManifestSchemaV1 {
		return fmt.Errorf("governance: overlay schema_version must be %q, got %q", OverlayManifestSchemaV1, m.SchemaVersion)
	}
	if !overlaySlugPattern.MatchString(m.Name) {
		return fmt.Errorf("governance: overlay name %q must match %s", m.Name, overlaySlugPattern.String())
	}
	if !semverPattern.MatchString(m.Version) {
		return fmt.Errorf("governance: overlay version %q must be semver", m.Version)
	}
	switch m.Category {
	case "qa", "cybersecurity", "governance":
	default:
		return fmt.Errorf("governance: overlay category %q must be qa, cybersecurity, or governance", m.Category)
	}
	if !IsPermissiveLicense(m.License) {
		return fmt.Errorf("governance: overlay license %q is not an approved permissive SPDX license", m.License)
	}
	if !sha256PrefixedPattern.MatchString(normalizeDigest(m.ContentDigest)) {
		return fmt.Errorf("governance: overlay content_digest %q must be sha256:<64-hex>", m.ContentDigest)
	}

	if len(m.CRGOControls) == 0 {
		return errors.New("governance: overlay must declare at least one crgo_controls ID")
	}
	for _, cid := range m.CRGOControls {
		if ont != nil {
			if !ont.HasControl(cid) {
				return fmt.Errorf("governance: overlay %q references unknown CRGO control %q", m.Name, cid)
			}
		} else if !controlIDPattern.MatchString(cid) {
			return fmt.Errorf("governance: overlay %q has invalid CRGO control ID %q", m.Name, cid)
		}
	}

	switch m.ExecutionMode {
	case "deterministic-only", "hybrid-stage1-grounded":
	default:
		return fmt.Errorf("governance: overlay execution_mode %q must be deterministic-only or hybrid-stage1-grounded", m.ExecutionMode)
	}

	if m.Isolation.Filesystem != "read-only" {
		return fmt.Errorf("governance: overlay isolation.filesystem must be read-only, got %q", m.Isolation.Filesystem)
	}
	if !m.Isolation.BlindInputs {
		return errors.New("governance: overlay isolation.blind_inputs must be true")
	}
	if m.Isolation.Network != "none" && m.Isolation.Network != "declared-verifier-only" {
		return fmt.Errorf("governance: overlay isolation.network must be none or declared-verifier-only, got %q", m.Isolation.Network)
	}

	if len(m.Inputs) == 0 {
		return errors.New("governance: overlay inputs declaration is required")
	}
	for k := range m.Inputs {
		lower := strings.ToLower(strings.TrimSpace(k))
		if lower == "author_chat_transcript" || lower == "author_rationale" {
			return fmt.Errorf("governance: overlay %q must not request forbidden blind-breaking input %q", m.Name, k)
		}
	}

	if len(m.Checks) == 0 {
		return errors.New("governance: overlay must define at least one check")
	}
	seenCheckIDs := make(map[string]struct{}, len(m.Checks))
	for _, chk := range m.Checks {
		if strings.TrimSpace(chk.ID) == "" {
			return errors.New("governance: overlay check id is required")
		}
		if _, dup := seenCheckIDs[chk.ID]; dup {
			return fmt.Errorf("governance: duplicate overlay check id %q", chk.ID)
		}
		seenCheckIDs[chk.ID] = struct{}{}

		if chk.TimeoutSeconds <= 0 {
			return fmt.Errorf("governance: overlay check %q timeout_seconds must be > 0", chk.ID)
		}
		if !sha256PrefixedPattern.MatchString(normalizeDigest(chk.SHA256)) {
			return fmt.Errorf("governance: overlay check %q sha256 must be sha256:<64-hex>", chk.ID)
		}
		switch chk.Kind {
		case "deterministic":
			if strings.TrimSpace(chk.Entrypoint) == "" {
				return fmt.Errorf("governance: deterministic check %q requires entrypoint", chk.ID)
			}
		case "blind_model":
			if m.ExecutionMode == "deterministic-only" {
				return fmt.Errorf("governance: deterministic-only overlay %q cannot include blind_model check %q", m.Name, chk.ID)
			}
			if strings.TrimSpace(chk.PromptFile) == "" {
				return fmt.Errorf("governance: blind_model check %q requires prompt_file", chk.ID)
			}
			if !chk.ExcludeAuthorProvider {
				return fmt.Errorf("governance: blind_model check %q must set exclude_author_provider=true", chk.ID)
			}
			if !chk.RequireStage1Anchor {
				return fmt.Errorf("governance: blind_model check %q must set require_stage1_anchor=true", chk.ID)
			}
		default:
			return fmt.Errorf("governance: overlay check %q has invalid kind %q", chk.ID, chk.Kind)
		}
	}

	if !m.GatePolicy.UnverifiedNotesNeverBlock {
		return errors.New("governance: overlay gate_policy.unverified_notes_never_block must be true")
	}
	for _, sev := range append(append([]string{}, m.GatePolicy.BlockOn...), m.GatePolicy.AdvisoryOn...) {
		if severityRank(sev) == 0 {
			return fmt.Errorf("governance: overlay gate_policy contains invalid severity %q", sev)
		}
	}

	return nil
}

func verifyOverlayCheckFiles(baseDir string, checks []OverlayCheck) error {
	realBase, err := resolveRealDir(baseDir)
	if err != nil {
		return err
	}
	for _, chk := range checks {
		relFile := chk.Entrypoint
		if chk.Kind == "blind_model" {
			relFile = chk.PromptFile
		}
		fullPath, err := resolveSafeSnapshotFile(realBase, relFile)
		if err != nil {
			return fmt.Errorf("governance: overlay check %q file %q rejected: %w", chk.ID, relFile, err)
		}
		data, err := os.ReadFile(fullPath)
		if err != nil {
			return fmt.Errorf("governance: read overlay check %q file %q: %w", chk.ID, relFile, err)
		}
		actual := sha256Prefixed(data)
		expected := normalizeDigest(chk.SHA256)
		if actual != expected {
			return fmt.Errorf("governance: overlay check %q file %q sha256 mismatch: manifest has %q, actual %q",
				chk.ID, relFile, expected, actual)
		}
	}
	return nil
}

// Fingerprint computes the deterministic deduplication digest across overlays and vendors:
// sha256(category + "|" + rule_id + "|" + canonical_path + "|" + anchor_key + "|" + defect_class).
func (f OverlayFinding) Fingerprint() string {
	cat := strings.ToLower(strings.TrimSpace(f.Category))
	rule := strings.ToUpper(strings.TrimSpace(f.RuleID))
	defect := strings.ToLower(strings.TrimSpace(f.DefectClass))
	if defect == "" {
		defect = strings.ToLower(rule)
	}
	canonPath := ""
	anchor := ""
	if f.Location != nil {
		canonPath = canonicalizeRelativePath(f.Location.Path)
		anchor = fmt.Sprintf("%d-%d", f.Location.StartLine, f.Location.EndLine)
	}
	raw := fmt.Sprintf("%s|%s|%s|%s|%s", cat, rule, canonPath, anchor, defect)
	return sha256Prefixed([]byte(raw))
}

// VerifyStage1Findings deterministically verifies each finding's file path, line range, and quote
// (and optional snippet_hash) against actual files inside snapshotRoot, rejecting symlinks and
// path traversal. Findings that fail verification are quarantined as StageUnverifiedNote and
// can never block a gate.
func VerifyStage1Findings(snapshotRoot string, findings []OverlayFinding) ([]OverlayFinding, error) {
	realRoot, err := resolveRealDir(snapshotRoot)
	if err != nil {
		return nil, fmt.Errorf("governance: invalid snapshotRoot %q: %w", snapshotRoot, err)
	}

	verified := make([]OverlayFinding, 0, len(findings))
	for _, f := range findings {
		out := verifyOneFinding(realRoot, f)
		verified = append(verified, out)
	}
	return verified, nil
}

func verifyOneFinding(realRoot string, f OverlayFinding) OverlayFinding {
	out := f
	if strings.TrimSpace(out.Disposition) == "" {
		out.Disposition = "open"
	}
	out.CRGOControlIDs = sortedUniqueStrings(out.CRGOControlIDs)
	out.FingerprintValue = out.Fingerprint()

	quarantine := func(reason string) OverlayFinding {
		out.Tier = StageUnverifiedNote
		out.BlockingEligible = false
		out.QuarantineReason = reason
		return out
	}

	if out.Location == nil || strings.TrimSpace(out.Location.Path) == "" {
		return quarantine("missing file location")
	}
	if out.Location.StartLine < 1 || out.Location.EndLine < out.Location.StartLine {
		return quarantine(fmt.Sprintf("invalid line range %d..%d", out.Location.StartLine, out.Location.EndLine))
	}

	fullPath, err := resolveSafeSnapshotFile(realRoot, out.Location.Path)
	if err != nil {
		return quarantine(fmt.Sprintf("path rejected: %v", err))
	}
	rawBytes, err := os.ReadFile(fullPath)
	if err != nil {
		return quarantine(fmt.Sprintf("file unreadable: %v", err))
	}

	lines := splitLinesNormalized(string(rawBytes))
	if out.Location.EndLine > len(lines) {
		return quarantine(fmt.Sprintf("line range %d..%d exceeds file length (%d lines)",
			out.Location.StartLine, out.Location.EndLine, len(lines)))
	}

	extractedSlice := strings.Join(lines[out.Location.StartLine-1:out.Location.EndLine], "\n")
	actualSnippetHash := sha256Prefixed([]byte(extractedSlice))

	hasQuote := strings.TrimSpace(out.Quote) != ""
	hasSnippetHash := strings.TrimSpace(out.Evidence.SnippetHash) != ""

	isDeterministicSource := strings.EqualFold(out.SourceKind, "deterministic") ||
		(out.SourceKind == "" && out.Tier == Stage1Deterministic)

	if !hasQuote && !hasSnippetHash && !isDeterministicSource {
		return quarantine("blind-model finding lacks both quote and snippet_hash anchor")
	}

	if hasSnippetHash && normalizeDigest(out.Evidence.SnippetHash) != actualSnippetHash {
		return quarantine(fmt.Sprintf("snippet_hash mismatch: claimed %q, actual %q",
			normalizeDigest(out.Evidence.SnippetHash), actualSnippetHash))
	}

	if hasQuote && !quoteMatchesExtracted(out.Quote, extractedSlice) {
		return quarantine("claimed quote does not match actual lines at location")
	}

	if out.Evidence.SnippetHash == "" {
		out.Evidence.SnippetHash = actualSnippetHash
	}

	if isDeterministicSource {
		out.Tier = Stage1Deterministic
	} else {
		out.Tier = Stage2BlindModelGrounded
	}
	out.BlockingEligible = true
	out.QuarantineReason = ""
	return out
}

// DeduplicateFindings collapses findings sharing an identical Fingerprint() into CanonicalFindings,
// preserving all corroborating overlays and preventing unverified_note entries from escalating severity.
func DeduplicateFindings(findings []OverlayFinding) []CanonicalFinding {
	type bucket struct {
		canonical CanonicalFinding
		hasGround bool
	}

	byFP := make(map[string]*bucket)
	for _, f := range findings {
		fp := f.FingerprintValue
		if strings.TrimSpace(fp) == "" {
			fp = f.Fingerprint()
		}
		corr := OverlayCorroboration{
			OverlayName:    f.OverlayName,
			OverlayVersion: f.OverlayVersion,
			OverlayDigest:  f.OverlayDigest,
			Tier:           f.Tier,
			FindingID:      f.FindingID,
		}
		isGrounded := f.Tier == Stage1Deterministic || f.Tier == Stage2BlindModelGrounded

		b, exists := byFP[fp]
		if !exists {
			cf := CanonicalFinding{
				Fingerprint:           fp,
				RuleID:                f.RuleID,
				Category:              f.Category,
				DefectClass:           f.DefectClass,
				CRGOControlIDs:        append([]string{}, f.CRGOControlIDs...),
				Severity:              f.Severity,
				Tier:                  f.Tier,
				Location:              cloneLocation(f.Location),
				Evidence:              f.Evidence,
				Summary:               f.Summary,
				RemediationHint:       f.RemediationHint,
				Disposition:           defaultDisposition(f.Disposition),
				BlockingEligible:      isGrounded && f.BlockingEligible,
				CorroboratingOverlays: []OverlayCorroboration{corr},
			}
			byFP[fp] = &bucket{canonical: cf, hasGround: isGrounded}
			continue
		}

		b.canonical.CRGOControlIDs = sortedUniqueStrings(append(b.canonical.CRGOControlIDs, f.CRGOControlIDs...))
		b.canonical.CorroboratingOverlays = append(b.canonical.CorroboratingOverlays, corr)

		if stageRank(f.Tier) > stageRank(b.canonical.Tier) {
			b.canonical.Tier = f.Tier
			b.canonical.Evidence = f.Evidence
			if f.Summary != "" {
				b.canonical.Summary = f.Summary
			}
		}

		// Only grounded findings may set or escalate severity and blocking eligibility.
		if isGrounded {
			if !b.hasGround || severityRank(f.Severity) > severityRank(b.canonical.Severity) {
				b.canonical.Severity = f.Severity
			}
			b.hasGround = true
			if f.BlockingEligible {
				b.canonical.BlockingEligible = true
			}
		} else if !b.hasGround && severityRank(f.Severity) > severityRank(b.canonical.Severity) {
			b.canonical.Severity = f.Severity
		}

		if b.canonical.RemediationHint == "" && f.RemediationHint != "" {
			b.canonical.RemediationHint = f.RemediationHint
		}
	}

	out := make([]CanonicalFinding, 0, len(byFP))
	for _, b := range byFP {
		b.canonical.CRGOControlIDs = sortedUniqueStrings(b.canonical.CRGOControlIDs)
		sort.Slice(b.canonical.CorroboratingOverlays, func(i, j int) bool {
			ci, cj := b.canonical.CorroboratingOverlays[i], b.canonical.CorroboratingOverlays[j]
			if ci.OverlayName != cj.OverlayName {
				return ci.OverlayName < cj.OverlayName
			}
			return ci.FindingID < cj.FindingID
		})
		out = append(out, b.canonical)
	}

	sort.Slice(out, func(i, j int) bool {
		if si, sj := severityRank(out[i].Severity), severityRank(out[j].Severity); si != sj {
			return si > sj
		}
		if ti, tj := stageRank(out[i].Tier), stageRank(out[j].Tier); ti != tj {
			return ti > tj
		}
		return out[i].Fingerprint < out[j].Fingerprint
	})
	return out
}

func resolveRealDir(dir string) (string, error) {
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	realDir, err := filepath.EvalSymlinks(absDir)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(realDir)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%q is not a directory", realDir)
	}
	return realDir, nil
}

// resolveSafeSnapshotFile rejects absolute paths, path traversal (".."), NUL bytes,
// and any symlink component along the path inside realRoot.
func resolveSafeSnapshotFile(realRoot, relPath string) (string, error) {
	if strings.TrimSpace(relPath) == "" {
		return "", errors.New("empty path")
	}
	if strings.ContainsRune(relPath, 0) {
		return "", errors.New("path contains NUL byte")
	}
	slash := strings.ReplaceAll(relPath, "\\", "/")
	if strings.HasPrefix(slash, "/") || filepath.IsAbs(relPath) {
		return "", fmt.Errorf("absolute path %q is forbidden", relPath)
	}
	// Reject Windows-style drive prefixes like C:...
	if len(slash) >= 2 && slash[1] == ':' {
		return "", fmt.Errorf("drive-prefixed path %q is forbidden", relPath)
	}

	rawParts := strings.Split(slash, "/")
	cleanParts := make([]string, 0, len(rawParts))
	for _, p := range rawParts {
		if p == "" || p == "." {
			continue
		}
		if p == ".." {
			return "", fmt.Errorf("path traversal segment '..' in %q is forbidden", relPath)
		}
		cleanParts = append(cleanParts, p)
	}
	if len(cleanParts) == 0 {
		return "", fmt.Errorf("path %q resolves to snapshot root", relPath)
	}

	cur := realRoot
	for i, part := range cleanParts {
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("symlink component %q is forbidden", part)
		}
		if i < len(cleanParts)-1 && !info.IsDir() {
			return "", fmt.Errorf("non-directory component %q", part)
		}
		if i == len(cleanParts)-1 && info.IsDir() {
			return "", fmt.Errorf("target %q is a directory, not a regular file", relPath)
		}
	}

	relCheck, err := filepath.Rel(realRoot, cur)
	if err != nil || relCheck == "." || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("resolved path %q escapes snapshot root", cur)
	}
	return cur, nil
}

func splitLinesNormalized(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	s = strings.TrimSuffix(s, "\n")
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

func quoteMatchesExtracted(quote, extracted string) bool {
	qLines := trimEachLine(splitLinesNormalized(quote))
	eLines := trimEachLine(splitLinesNormalized(extracted))
	if len(qLines) == 0 || len(eLines) == 0 {
		return false
	}
	if len(qLines) > len(eLines) {
		return false
	}
	// Check exact contiguous line match (ignoring leading/trailing indentation per line),
	// or single-line substring match within an extracted line.
	if len(qLines) == 1 {
		for _, el := range eLines {
			if el == qLines[0] || strings.Contains(el, qLines[0]) {
				return true
			}
		}
		return false
	}
	for start := 0; start <= len(eLines)-len(qLines); start++ {
		matched := true
		for j := 0; j < len(qLines); j++ {
			if eLines[start+j] != qLines[j] {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

func trimEachLine(lines []string) []string {
	out := make([]string, 0, len(lines))
	for _, l := range lines {
		out = append(out, strings.TrimSpace(l))
	}
	return out
}

func canonicalizeRelativePath(p string) string {
	slash := strings.ReplaceAll(strings.TrimSpace(p), "\\", "/")
	clean := path.Clean(slash)
	return strings.TrimPrefix(clean, "./")
}

func cloneLocation(loc *OverlayFindingLocation) *OverlayFindingLocation {
	if loc == nil {
		return nil
	}
	cp := *loc
	return &cp
}

func defaultDisposition(d string) string {
	if strings.TrimSpace(d) == "" {
		return "open"
	}
	return strings.TrimSpace(d)
}
