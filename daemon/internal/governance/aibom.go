package governance

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

// AIBOMSchemaV1 is the canonical schema identifier for Control Rod AI Bills of Materials.
const AIBOMSchemaV1 = "controlrod.aibom.v1"

// RuntimeComponent identifies an authoring or blind-checking agent runtime binary and model.
type RuntimeComponent struct {
	Name           string `json:"name"`
	Role           string `json:"role,omitempty"`
	Provider       string `json:"provider,omitempty"`
	Model          string `json:"model"`
	BinaryPath     string `json:"binary_path,omitempty"`
	BinarySHA256   string `json:"binary_sha256"`
	Version        string `json:"version,omitempty"`
	PermissionMode string `json:"permission_mode,omitempty"`
}

// PinnedArtifact records a digest-pinned workflow pack, brief, or context bundle.
type PinnedArtifact struct {
	ID           string `json:"id"`
	Version      string `json:"version,omitempty"`
	DigestSHA256 string `json:"digest_sha256"`
	License      string `json:"license,omitempty"`
}

// AIBOMOverlayRef records an active QA, cybersecurity, or governance overlay in the AIBOM.
type AIBOMOverlayRef struct {
	Name          string `json:"name"`
	Version       string `json:"version"`
	Category      string `json:"category"`
	License       string `json:"license"`
	ContentDigest string `json:"content_digest"`
	ExecutionMode string `json:"execution_mode,omitempty"`
}

// MCPServerRef captures an allowlisted MCP server entry.
type MCPServerRef struct {
	Name         string `json:"name"`
	Transport    string `json:"transport,omitempty"`
	Endpoint     string `json:"endpoint,omitempty"`
	ConfigDigest string `json:"config_digest,omitempty"`
}

// AIBOMInput supplies the provenance inputs for building a deterministic AIBOM.
type AIBOMInput struct {
	GeneratedAt  time.Time
	Repository   string
	BaseCommit   string
	HeadCommit   string
	DataLane     string
	PrivacyMode  PrivacyMode
	Author       RuntimeComponent
	Checker      *RuntimeComponent
	WorkflowPack *PinnedArtifact
	Overlays     []AIBOMOverlayRef
	MCPAllowlist []MCPServerRef
	// InstructionFiles are the files at the head commit that agents follow (CLAUDE.md, AGENTS.md,
	// hooks, MCP config, skills, CI workflows), each with the SHA-256 of its content.
	InstructionFiles []PinnedArtifact
	CRGOControls     []string
}

// AIBOM is a deterministic RFC 8785 canonical JSON AI Bill of Materials (CR-SUP-01).
type AIBOM struct {
	Schema             string            `json:"schema"`
	GeneratedAt        string            `json:"generated_at,omitempty"`
	Repository         string            `json:"repository"`
	BaseCommit         string            `json:"base_commit"`
	HeadCommit         string            `json:"head_commit"`
	DataLane           string            `json:"data_lane"`
	PrivacyMode        PrivacyMode       `json:"privacy_mode"`
	Author             RuntimeComponent  `json:"author"`
	Checker            *RuntimeComponent `json:"checker,omitempty"`
	CrossProviderCheck bool              `json:"cross_provider_check"`
	WorkflowPack       *PinnedArtifact   `json:"workflow_pack,omitempty"`
	Overlays           []AIBOMOverlayRef `json:"overlays"`
	MCPAllowlist       []MCPServerRef    `json:"mcp_allowlist"`
	InstructionFiles   []PinnedArtifact  `json:"instruction_files,omitempty"`
	CRGOControls       []string          `json:"crgo_controls"`
	DigestSHA256       string            `json:"digest_sha256"`
}

// BuildAIBOM constructs and seals a deterministic RFC 8785 canonical JSON AIBOM.
func BuildAIBOM(input AIBOMInput) (*AIBOM, error) {
	if strings.TrimSpace(input.Repository) == "" {
		return nil, errors.New("governance: aibom repository is required")
	}
	if strings.TrimSpace(input.BaseCommit) == "" {
		return nil, errors.New("governance: aibom base_commit is required")
	}
	if strings.TrimSpace(input.HeadCommit) == "" {
		return nil, errors.New("governance: aibom head_commit is required")
	}
	if strings.TrimSpace(input.DataLane) == "" {
		return nil, errors.New("governance: aibom data_lane is required")
	}
	if err := validateRuntimeComponent("author", input.Author); err != nil {
		return nil, err
	}

	privacyMode := input.PrivacyMode
	if privacyMode == "" {
		privacyMode = PrivacyMetadataOnly
	}
	if !privacyMode.Valid() {
		return nil, fmt.Errorf("governance: aibom invalid privacy_mode %q", privacyMode)
	}

	author := normalizeRuntimeComponent(input.Author, "author")

	var checker *RuntimeComponent
	crossProvider := false
	if input.Checker != nil {
		if err := validateRuntimeComponent("checker", *input.Checker); err != nil {
			return nil, err
		}
		c := normalizeRuntimeComponent(*input.Checker, "checker")
		checker = &c
		if author.Provider != "" && checker.Provider != "" {
			crossProvider = !strings.EqualFold(author.Provider, checker.Provider)
		} else {
			crossProvider = !strings.EqualFold(author.Name, checker.Name)
		}
	}

	var wfPack *PinnedArtifact
	if input.WorkflowPack != nil {
		if strings.TrimSpace(input.WorkflowPack.ID) == "" || strings.TrimSpace(input.WorkflowPack.DigestSHA256) == "" {
			return nil, errors.New("governance: aibom workflow_pack requires id and digest_sha256")
		}
		cp := *input.WorkflowPack
		cp.ID = strings.TrimSpace(cp.ID)
		cp.Version = strings.TrimSpace(cp.Version)
		cp.DigestSHA256 = normalizeDigest(cp.DigestSHA256)
		cp.License = strings.TrimSpace(cp.License)
		wfPack = &cp
	}

	overlays := make([]AIBOMOverlayRef, 0, len(input.Overlays))
	for _, ov := range input.Overlays {
		if strings.TrimSpace(ov.Name) == "" || strings.TrimSpace(ov.ContentDigest) == "" {
			return nil, errors.New("governance: aibom overlay requires name and content_digest")
		}
		overlays = append(overlays, AIBOMOverlayRef{
			Name:          strings.TrimSpace(ov.Name),
			Version:       strings.TrimSpace(ov.Version),
			Category:      strings.TrimSpace(ov.Category),
			License:       strings.TrimSpace(ov.License),
			ContentDigest: normalizeDigest(ov.ContentDigest),
			ExecutionMode: strings.TrimSpace(ov.ExecutionMode),
		})
	}
	sort.Slice(overlays, func(i, j int) bool {
		if overlays[i].Name != overlays[j].Name {
			return overlays[i].Name < overlays[j].Name
		}
		if overlays[i].Version != overlays[j].Version {
			return overlays[i].Version < overlays[j].Version
		}
		return overlays[i].ContentDigest < overlays[j].ContentDigest
	})

	mcpList := make([]MCPServerRef, 0, len(input.MCPAllowlist))
	for _, m := range input.MCPAllowlist {
		if strings.TrimSpace(m.Name) == "" {
			return nil, errors.New("governance: aibom mcp_allowlist entry requires name")
		}
		mcpList = append(mcpList, MCPServerRef{
			Name:         strings.TrimSpace(m.Name),
			Transport:    strings.TrimSpace(m.Transport),
			Endpoint:     strings.TrimSpace(m.Endpoint),
			ConfigDigest: normalizeDigest(m.ConfigDigest),
		})
	}
	sort.Slice(mcpList, func(i, j int) bool {
		if mcpList[i].Name != mcpList[j].Name {
			return mcpList[i].Name < mcpList[j].Name
		}
		if mcpList[i].Endpoint != mcpList[j].Endpoint {
			return mcpList[i].Endpoint < mcpList[j].Endpoint
		}
		return mcpList[i].ConfigDigest < mcpList[j].ConfigDigest
	})

	var instructions []PinnedArtifact
	for _, f := range input.InstructionFiles {
		id := strings.TrimSpace(f.ID)
		dg := normalizeDigest(f.DigestSHA256)
		if id == "" || dg == "" {
			return nil, fmt.Errorf("governance: aibom instruction file %q needs a path and a digest", f.ID)
		}
		instructions = append(instructions, PinnedArtifact{ID: id, DigestSHA256: dg})
	}
	sort.Slice(instructions, func(i, j int) bool { return instructions[i].ID < instructions[j].ID })

	controls := make([]string, 0, len(input.CRGOControls)+2)
	controls = append(controls, "CR-SUP-01")
	if len(instructions) > 0 {
		controls = append(controls, "CR-MEM-01")
	}
	controls = append(controls, input.CRGOControls...)

	genAt := ""
	if !input.GeneratedAt.IsZero() {
		genAt = input.GeneratedAt.UTC().Format(time.RFC3339)
	}

	aibom := &AIBOM{
		Schema:             AIBOMSchemaV1,
		GeneratedAt:        genAt,
		Repository:         strings.TrimSpace(input.Repository),
		BaseCommit:         strings.TrimSpace(input.BaseCommit),
		HeadCommit:         strings.TrimSpace(input.HeadCommit),
		DataLane:           strings.TrimSpace(input.DataLane),
		PrivacyMode:        privacyMode,
		Author:             author,
		Checker:            checker,
		CrossProviderCheck: crossProvider,
		WorkflowPack:       wfPack,
		Overlays:           overlays,
		MCPAllowlist:       mcpList,
		InstructionFiles:   instructions,
		CRGOControls:       sortedUniqueStrings(controls),
	}

	digestStr, err := computeAIBOMDigest(aibom)
	if err != nil {
		return nil, fmt.Errorf("governance: compute aibom digest: %w", err)
	}
	aibom.DigestSHA256 = digestStr
	return aibom, nil
}

// CanonicalJSON returns the RFC 8785 canonical JSON representation of the AIBOM.
func (a *AIBOM) CanonicalJSON() ([]byte, error) {
	if a == nil {
		return nil, errors.New("governance: nil AIBOM")
	}
	return canonicalJSONBytes(a)
}

// VerifyAIBOM recomputes the canonical SHA-256 digest of a and checks it against a.DigestSHA256.
func VerifyAIBOM(a *AIBOM) error {
	if a == nil {
		return errors.New("governance: nil AIBOM")
	}
	if a.Schema != AIBOMSchemaV1 {
		return fmt.Errorf("governance: unexpected aibom schema %q", a.Schema)
	}
	if strings.TrimSpace(a.DigestSHA256) == "" {
		return errors.New("governance: aibom digest_sha256 is empty")
	}
	computed, err := computeAIBOMDigest(a)
	if err != nil {
		return fmt.Errorf("governance: recompute aibom digest: %w", err)
	}
	if a.DigestSHA256 != computed {
		return fmt.Errorf("governance: aibom digest mismatch: got %q, computed %q", a.DigestSHA256, computed)
	}
	return nil
}

func computeAIBOMDigest(a *AIBOM) (string, error) {
	clone := *a
	clone.DigestSHA256 = ""
	canon, err := canonicalJSONBytes(clone)
	if err != nil {
		return "", err
	}
	return sha256Prefixed(canon), nil
}

func validateRuntimeComponent(label string, c RuntimeComponent) error {
	if strings.TrimSpace(c.Name) == "" {
		return fmt.Errorf("governance: aibom %s.name is required", label)
	}
	if strings.TrimSpace(c.Model) == "" {
		return fmt.Errorf("governance: aibom %s.model is required", label)
	}
	if strings.TrimSpace(c.BinarySHA256) == "" {
		return fmt.Errorf("governance: aibom %s.binary_sha256 is required", label)
	}
	return nil
}

func normalizeRuntimeComponent(c RuntimeComponent, defaultRole string) RuntimeComponent {
	role := strings.TrimSpace(c.Role)
	if role == "" {
		role = defaultRole
	}
	return RuntimeComponent{
		Name:           strings.TrimSpace(c.Name),
		Role:           role,
		Provider:       strings.TrimSpace(c.Provider),
		Model:          strings.TrimSpace(c.Model),
		BinaryPath:     strings.TrimSpace(c.BinaryPath),
		BinarySHA256:   normalizeDigest(c.BinarySHA256),
		Version:        strings.TrimSpace(c.Version),
		PermissionMode: strings.TrimSpace(c.PermissionMode),
	}
}

func normalizeDigest(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	if strings.HasPrefix(s, "sha256:") {
		return "sha256:" + strings.ToLower(strings.TrimPrefix(s, "sha256:"))
	}
	return strings.ToLower(s)
}
