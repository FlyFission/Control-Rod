package governance

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strings"

	"github.com/gowebpki/jcs"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

// StatusCode represents one of the five canonical CRGO ownership and evidence states.
type StatusCode string

const (
	StatusEvidencedRuntime    StatusCode = "evidenced-runtime"
	StatusPartial             StatusCode = "partial"
	StatusGap                 StatusCode = "gap"
	StatusInheritedProvider   StatusCode = "inherited-provider"
	StatusYoursOrganizational StatusCode = "yours-organizational"
)

// AllStatusCodes returns the five canonical CRGO statuses in taxonomy order.
func AllStatusCodes() []StatusCode {
	return []StatusCode{
		StatusEvidencedRuntime,
		StatusPartial,
		StatusGap,
		StatusInheritedProvider,
		StatusYoursOrganizational,
	}
}

// Valid reports whether s is a canonical CRGO status code.
func (s StatusCode) Valid() bool {
	switch s {
	case StatusEvidencedRuntime,
		StatusPartial,
		StatusGap,
		StatusInheritedProvider,
		StatusYoursOrganizational:
		return true
	default:
		return false
	}
}

// RuntimeMode represents how a CRGO control is evaluated operationally.
type RuntimeMode string

const (
	RuntimeModeBuildFastSync  RuntimeMode = "build-fast-sync"
	RuntimeModeBuildFastAsync RuntimeMode = "build-fast-async"
	RuntimeModeAuditSlow      RuntimeMode = "audit-slow"
	RuntimeModeStakesBased    RuntimeMode = "stakes-based"
	RuntimeModeOnDemand       RuntimeMode = "on-demand"
)

// AllRuntimeModes returns all five canonical CRGO runtime modes.
func AllRuntimeModes() []RuntimeMode {
	return []RuntimeMode{
		RuntimeModeBuildFastSync,
		RuntimeModeBuildFastAsync,
		RuntimeModeAuditSlow,
		RuntimeModeStakesBased,
		RuntimeModeOnDemand,
	}
}

// Valid reports whether m is a canonical CRGO runtime mode.
func (m RuntimeMode) Valid() bool {
	switch m {
	case RuntimeModeBuildFastSync,
		RuntimeModeBuildFastAsync,
		RuntimeModeAuditSlow,
		RuntimeModeStakesBased,
		RuntimeModeOnDemand:
		return true
	default:
		return false
	}
}

// FamilyID identifies one of the nine canonical CRGO control families.
type FamilyID string

const (
	FamilyINV FamilyID = "CR-INV"
	FamilyCON FamilyID = "CR-CON"
	FamilyFLW FamilyID = "CR-FLW"
	FamilyLOG FamilyID = "CR-LOG"
	FamilyMEM FamilyID = "CR-MEM"
	FamilySEP FamilyID = "CR-SEP"
	FamilyOVR FamilyID = "CR-OVR"
	FamilySUP FamilyID = "CR-SUP"
	FamilyINC FamilyID = "CR-INC"
)

// AllFamilyIDs returns all nine canonical CRGO family IDs in order.
func AllFamilyIDs() []FamilyID {
	return []FamilyID{
		FamilyINV,
		FamilyCON,
		FamilyFLW,
		FamilyLOG,
		FamilyMEM,
		FamilySEP,
		FamilyOVR,
		FamilySUP,
		FamilyINC,
	}
}

// Valid reports whether f is one of the nine canonical CRGO families.
func (f FamilyID) Valid() bool {
	switch f {
	case FamilyINV, FamilyCON, FamilyFLW, FamilyLOG, FamilyMEM, FamilySEP, FamilyOVR, FamilySUP, FamilyINC:
		return true
	default:
		return false
	}
}

// TaxonomyEntry holds a label and description for a status or runtime mode.
type TaxonomyEntry struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

// OrientationFramework describes an external framework referenced strictly by ID pointers.
type OrientationFramework struct {
	Label   string `json:"label"`
	Tier    string `json:"tier"`
	Edition string `json:"edition"`
	Note    string `json:"note"`
}

// Family defines a CRGO control family.
type Family struct {
	ID      FamilyID `json:"id"`
	Name    string   `json:"name"`
	Summary string   `json:"summary"`
}

// Orientation contains ID-only pointers into external security, privacy, AI, and QA frameworks.
type Orientation struct {
	SP800_53         []string `json:"sp800_53,omitempty"`
	SP800_171R3      []string `json:"sp800_171r3,omitempty"`
	AIRMF            []string `json:"ai_rmf,omitempty"`
	OWASPAgentic2026 []string `json:"owasp_agentic_2026,omitempty"`
	MITREAtlas       []string `json:"mitre_atlas,omitempty"`
	ISO42001         []string `json:"iso_42001,omitempty"`
	SOC2             []string `json:"soc2,omitempty"`
	NQA1             []string `json:"nqa_1,omitempty"`
}

// Control defines a single CRGO engineering governance control.
type Control struct {
	ID               string      `json:"id"`
	Family           FamilyID    `json:"family"`
	Title            string      `json:"title"`
	Objective        string      `json:"objective"`
	RuntimeMode      RuntimeMode `json:"runtime_mode"`
	EvidenceArtifact string      `json:"evidence_artifact"`
	Status           StatusCode  `json:"status"`
	StatusNote       string      `json:"status_note"`
	Lineage          []string    `json:"lineage"`
	Orientation      Orientation `json:"orientation"`
}

// Ontology represents the parsed Control Rod Governance Ontology (governance/ontology.json).
type Ontology struct {
	Schema                string                          `json:"$schema"`
	ID                    string                          `json:"id"`
	Name                  string                          `json:"name"`
	Version               string                          `json:"version"`
	License               string                          `json:"license"`
	AsOf                  string                          `json:"as_of"`
	ComplianceDisclaimer  string                          `json:"compliance_disclaimer"`
	StatusTaxonomy        map[StatusCode]TaxonomyEntry    `json:"status_taxonomy"`
	RuntimeModes          map[RuntimeMode]TaxonomyEntry   `json:"runtime_modes"`
	OrientationFrameworks map[string]OrientationFramework `json:"orientation_frameworks"`
	Families              []Family                        `json:"families"`
	Controls              []Control                       `json:"controls"`

	// DigestSHA256 is the deterministic RFC 8785 canonical SHA-256 digest ("sha256:<hex>").
	DigestSHA256 string `json:"-"`

	controlsByID map[string]Control
	familiesByID map[FamilyID]Family
}

// FamilySummary aggregates control counts for a single CRGO family.
type FamilySummary struct {
	ID       FamilyID           `json:"id"`
	Name     string             `json:"name"`
	Total    int                `json:"total"`
	ByStatus map[StatusCode]int `json:"by_status"`
}

// OntologySummary provides deterministic family and status counts for an Ontology.
type OntologySummary struct {
	OntologyID    string              `json:"ontology_id"`
	Version       string              `json:"version"`
	AsOf          string              `json:"as_of"`
	DigestSHA256  string              `json:"digest_sha256"`
	TotalFamilies int                 `json:"total_families"`
	TotalControls int                 `json:"total_controls"`
	ByStatus      map[StatusCode]int  `json:"by_status"`
	ByRuntimeMode map[RuntimeMode]int `json:"by_runtime_mode"`
	Families      []FamilySummary     `json:"families"`
}

var (
	controlIDPattern = regexp.MustCompile(`^CR-(INV|CON|FLW|LOG|MEM|SEP|OVR|SUP|INC)-(0[1-9]|[1-9][0-9])$`)
	semverPattern    = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
	isoDatePattern   = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`)
)

// LoadOntology loads and validates governance/ontology.json from path.
func LoadOntology(path string) (*Ontology, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("governance: read ontology %q: %w", path, err)
	}
	return LoadOntologyBytes(data)
}

// LoadOntologyBytes parses and validates ontology JSON bytes and computes its canonical SHA-256 digest.
func LoadOntologyBytes(data []byte) (*Ontology, error) {
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, errors.New("governance: ontology payload is empty")
	}

	var ont Ontology
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&ont); err != nil {
		return nil, fmt.Errorf("governance: parse ontology JSON: %w", err)
	}
	if err := validateOntology(&ont); err != nil {
		return nil, err
	}

	digestStr, err := canonicalJSONDigest(data)
	if err != nil {
		return nil, fmt.Errorf("governance: compute ontology digest: %w", err)
	}
	ont.DigestSHA256 = digestStr
	return &ont, nil
}

// ValidateOntologyWithSchema validates raw ontology JSON bytes against governance/schema.json.
func ValidateOntologyWithSchema(ontologyBytes, schemaBytes []byte) error {
	schemaDoc, err := jsonschema.UnmarshalJSON(bytes.NewReader(schemaBytes))
	if err != nil {
		return fmt.Errorf("governance: decode schema JSON: %w", err)
	}
	compiler := jsonschema.NewCompiler()
	if err := compiler.AddResource("crgo-schema.json", schemaDoc); err != nil {
		return fmt.Errorf("governance: add schema resource: %w", err)
	}
	sch, err := compiler.Compile("crgo-schema.json")
	if err != nil {
		return fmt.Errorf("governance: compile schema: %w", err)
	}
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(ontologyBytes))
	if err != nil {
		return fmt.Errorf("governance: decode ontology JSON for schema validation: %w", err)
	}
	if err := sch.Validate(inst); err != nil {
		return fmt.Errorf("governance: ontology schema validation failed: %w", err)
	}
	return nil
}

func validateOntology(ont *Ontology) error {
	if ont.ID != "crgo" {
		return fmt.Errorf("governance: ontology id must be %q, got %q", "crgo", ont.ID)
	}
	if strings.TrimSpace(ont.Name) == "" {
		return errors.New("governance: ontology name is required")
	}
	if !semverPattern.MatchString(ont.Version) {
		return fmt.Errorf("governance: invalid ontology version %q", ont.Version)
	}
	if ont.License != "Apache-2.0" {
		return fmt.Errorf("governance: ontology license must be Apache-2.0, got %q", ont.License)
	}
	if !isoDatePattern.MatchString(ont.AsOf) {
		return fmt.Errorf("governance: invalid ontology as_of date %q", ont.AsOf)
	}
	if len(strings.TrimSpace(ont.ComplianceDisclaimer)) < 40 {
		return errors.New("governance: ontology compliance_disclaimer is missing or too short")
	}

	for _, sc := range AllStatusCodes() {
		entry, ok := ont.StatusTaxonomy[sc]
		if !ok || strings.TrimSpace(entry.Label) == "" || strings.TrimSpace(entry.Description) == "" {
			return fmt.Errorf("governance: missing or incomplete status_taxonomy entry %q", sc)
		}
	}
	for _, rm := range AllRuntimeModes() {
		entry, ok := ont.RuntimeModes[rm]
		if !ok || strings.TrimSpace(entry.Label) == "" || strings.TrimSpace(entry.Description) == "" {
			return fmt.Errorf("governance: missing or incomplete runtime_modes entry %q", rm)
		}
	}

	if len(ont.Families) != 9 {
		return fmt.Errorf("governance: expected 9 families, got %d", len(ont.Families))
	}
	ont.familiesByID = make(map[FamilyID]Family, len(ont.Families))
	for _, fam := range ont.Families {
		if !fam.ID.Valid() {
			return fmt.Errorf("governance: unknown family id %q", fam.ID)
		}
		if _, dup := ont.familiesByID[fam.ID]; dup {
			return fmt.Errorf("governance: duplicate family id %q", fam.ID)
		}
		if strings.TrimSpace(fam.Name) == "" || strings.TrimSpace(fam.Summary) == "" {
			return fmt.Errorf("governance: family %q missing name or summary", fam.ID)
		}
		ont.familiesByID[fam.ID] = fam
	}

	if len(ont.Controls) == 0 {
		return errors.New("governance: ontology must declare at least one control")
	}
	ont.controlsByID = make(map[string]Control, len(ont.Controls))
	for _, ctrl := range ont.Controls {
		if !controlIDPattern.MatchString(ctrl.ID) {
			return fmt.Errorf("governance: invalid control id %q", ctrl.ID)
		}
		if _, dup := ont.controlsByID[ctrl.ID]; dup {
			return fmt.Errorf("governance: duplicate control id %q", ctrl.ID)
		}
		if !ctrl.Family.Valid() {
			return fmt.Errorf("governance: control %q has unknown family %q", ctrl.ID, ctrl.Family)
		}
		if !strings.HasPrefix(ctrl.ID, string(ctrl.Family)+"-") {
			return fmt.Errorf("governance: control %q prefix does not match family %q", ctrl.ID, ctrl.Family)
		}
		if !ctrl.Status.Valid() {
			return fmt.Errorf("governance: control %q has invalid status %q", ctrl.ID, ctrl.Status)
		}
		if !ctrl.RuntimeMode.Valid() {
			return fmt.Errorf("governance: control %q has invalid runtime_mode %q", ctrl.ID, ctrl.RuntimeMode)
		}
		if strings.TrimSpace(ctrl.Title) == "" || strings.TrimSpace(ctrl.Objective) == "" ||
			strings.TrimSpace(ctrl.EvidenceArtifact) == "" || strings.TrimSpace(ctrl.StatusNote) == "" {
			return fmt.Errorf("governance: control %q has empty required text fields", ctrl.ID)
		}
		if len(ctrl.Lineage) == 0 {
			return fmt.Errorf("governance: control %q must declare at least one lineage source", ctrl.ID)
		}
		ont.controlsByID[ctrl.ID] = ctrl
	}

	return nil
}

// ControlByID returns the CRGO control matching id.
func (o *Ontology) ControlByID(id string) (Control, bool) {
	if o == nil {
		return Control{}, false
	}
	c, ok := o.controlsByID[id]
	return c, ok
}

// HasControl reports whether id is a valid control in the loaded ontology.
func (o *Ontology) HasControl(id string) bool {
	if o == nil {
		return false
	}
	_, ok := o.controlsByID[id]
	return ok
}

// FamilyByID returns the CRGO family matching id.
func (o *Ontology) FamilyByID(id FamilyID) (Family, bool) {
	if o == nil {
		return Family{}, false
	}
	f, ok := o.familiesByID[id]
	return f, ok
}

// ControlsInFamily returns all controls belonging to family id in ontology order.
func (o *Ontology) ControlsInFamily(id FamilyID) []Control {
	if o == nil {
		return nil
	}
	var out []Control
	for _, c := range o.Controls {
		if c.Family == id {
			out = append(out, c)
		}
	}
	return out
}

// Summarize computes deterministic family, status, and runtime-mode counts for the ontology.
func (o *Ontology) Summarize() OntologySummary {
	summary := OntologySummary{
		OntologyID:    o.ID,
		Version:       o.Version,
		AsOf:          o.AsOf,
		DigestSHA256:  o.DigestSHA256,
		TotalFamilies: len(o.Families),
		TotalControls: len(o.Controls),
		ByStatus:      make(map[StatusCode]int, 5),
		ByRuntimeMode: make(map[RuntimeMode]int, 5),
		Families:      make([]FamilySummary, 0, len(o.Families)),
	}
	for _, sc := range AllStatusCodes() {
		summary.ByStatus[sc] = 0
	}
	for _, rm := range AllRuntimeModes() {
		summary.ByRuntimeMode[rm] = 0
	}

	famIdx := make(map[FamilyID]int, len(o.Families))
	for i, fam := range o.Families {
		fs := FamilySummary{
			ID:       fam.ID,
			Name:     fam.Name,
			ByStatus: make(map[StatusCode]int, 5),
		}
		for _, sc := range AllStatusCodes() {
			fs.ByStatus[sc] = 0
		}
		summary.Families = append(summary.Families, fs)
		famIdx[fam.ID] = i
	}

	for _, ctrl := range o.Controls {
		summary.ByStatus[ctrl.Status]++
		summary.ByRuntimeMode[ctrl.RuntimeMode]++
		if idx, ok := famIdx[ctrl.Family]; ok {
			summary.Families[idx].Total++
			summary.Families[idx].ByStatus[ctrl.Status]++
		}
	}

	return summary
}

// canonicalJSONBytes marshals v to RFC 8785 canonical JSON bytes.
func canonicalJSONBytes(v any) ([]byte, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return jcs.Transform(raw)
}

// canonicalJSONDigest transforms raw JSON bytes to RFC 8785 canonical form and returns "sha256:<hex>".
func canonicalJSONDigest(raw []byte) (string, error) {
	canon, err := jcs.Transform(raw)
	if err != nil {
		return "", err
	}
	return sha256Prefixed(canon), nil
}

// sha256Prefixed returns "sha256:<64-lowercase-hex>" for data.
func sha256Prefixed(data []byte) string {
	sum := sha256.Sum256(data)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// sortedUniqueStrings returns a sorted deduplicated copy of in with empty entries removed.
func sortedUniqueStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		if _, ok := seen[s]; ok {
			continue
		}
		seen[s] = struct{}{}
		out = append(out, s)
	}
	sort.Strings(out)
	return out
}
