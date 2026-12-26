package assurance

import (
	"errors"
	"fmt"
)

// ActionClass categorizes a governed Control Rod action by its operational impact.
type ActionClass string

const (
	ActionLocalEdit       ActionClass = "local-edit"
	ActionPROpen          ActionClass = "pr-open"
	ActionAcceptWork      ActionClass = "accept-work"
	ActionOverrideChecker ActionClass = "override-checker"
	ActionPolicyChange    ActionClass = "policy-change"
	ActionLaneDowngrade   ActionClass = "lane-downgrade"
	ActionSCRAMRestart    ActionClass = "scram-restart"
	ActionSpillagePurge   ActionClass = "spillage-purge"
)

// Valid reports whether a is a recognized Control Rod action class.
func (a ActionClass) Valid() bool {
	switch a {
	case ActionLocalEdit,
		ActionPROpen,
		ActionAcceptWork,
		ActionOverrideChecker,
		ActionPolicyChange,
		ActionLaneDowngrade,
		ActionSCRAMRestart,
		ActionSpillagePurge:
		return true
	default:
		return false
	}
}

// Reversibility captures whether an action's effects can be undone cleanly.
type Reversibility string

const (
	ReversibilityReversible   Reversibility = "reversible"
	ReversibilityBounded      Reversibility = "bounded"
	ReversibilityIrreversible Reversibility = "irreversible"
)

// Valid reports whether r is a recognized reversibility classification.
func (r Reversibility) Valid() bool {
	switch r {
	case ReversibilityReversible, ReversibilityBounded, ReversibilityIrreversible:
		return true
	default:
		return false
	}
}

// DataLane classifies data sensitivity and handling restrictions.
type DataLane string

const (
	LanePublic             DataLane = "public"
	LaneInternal           DataLane = "internal"
	LaneClientConfidential DataLane = "client-confidential"
	LaneRestricted         DataLane = "restricted"
	LaneExportControlled   DataLane = "export-controlled"
)

// Valid reports whether d is a recognized data lane.
func (d DataLane) Valid() bool {
	switch d {
	case LanePublic, LaneInternal, LaneClientConfidential, LaneRestricted, LaneExportControlled:
		return true
	default:
		return false
	}
}

// ProjectGrade classifies project consequence severity.
type ProjectGrade string

const (
	GradeGeneral  ProjectGrade = "general"
	GradeMaterial ProjectGrade = "material"
	GradeSafety   ProjectGrade = "safety"
)

// Valid reports whether g is a recognized project grade.
func (g ProjectGrade) Valid() bool {
	switch g {
	case GradeGeneral, GradeMaterial, GradeSafety:
		return true
	default:
		return false
	}
}

// Policy evaluation errors. All unknown or invalid inputs fail closed.
var (
	ErrUnknownActionClass    = errors.New("assurance: unknown or empty action class")
	ErrUnknownReversibility  = errors.New("assurance: unknown or empty reversibility")
	ErrUnknownDataLane       = errors.New("assurance: unknown or empty data lane")
	ErrUnknownProjectGrade   = errors.New("assurance: unknown or empty project grade")
	ErrInvalidAssuranceLevel = errors.New("assurance: unknown or invalid assurance level")
	ErrInvalidPolicy         = errors.New("assurance: invalid stakes policy")
)

// StakesPolicy configures workspace/organization assurance policy floors.
type StakesPolicy struct {
	// AssuranceLevel is the configured baseline assurance level for the workspace.
	// Optional; defaults to LevelSession. It may raise the required level above
	// PolicyFloor, but can never lower the requirement below PolicyFloor or hard
	// stakes-derived step-up rules.
	AssuranceLevel AssuranceLevel `json:"assurance_level,omitempty"`

	// PolicyFloor is an organization-enforced minimum assurance level across all
	// evaluated actions. Optional; defaults to LevelSession.
	PolicyFloor AssuranceLevel `json:"policy_floor,omitempty"`

	// AllowedStepUpLevels optionally restricts which step-up assurance mechanisms
	// are permitted when step-up is required. When empty, all four step-up levels
	// (webauthn, hardware-sshsig, enterprise-idp, enterprise-piv) are eligible
	// subject to MinimumLevel.
	AllowedStepUpLevels []AssuranceLevel `json:"allowed_step_up_levels,omitempty"`
}

// ActionRequest describes an action to evaluate against stakes-based assurance rules.
type ActionRequest struct {
	ActionClass    ActionClass    `json:"action_class"`
	Reversibility  Reversibility  `json:"reversibility"`
	DataLane       DataLane       `json:"data_lane"`
	ProjectGrade   ProjectGrade   `json:"project_grade"`
	PresentedLevel AssuranceLevel `json:"presented_level,omitempty"`
}

// StakesDecision is the deterministic output of EvaluateStakes.
type StakesDecision struct {
	// Allowed reports whether PresentedLevel (or configured AssuranceLevel if
	// PresentedLevel is empty) satisfies the evaluated requirement.
	Allowed bool `json:"allowed"`
	// RequireStepUp is true whenever hardware or enterprise step-up assurance is
	// mandatory and LevelSession must be rejected.
	RequireStepUp bool `json:"require_step_up"`
	// MinimumLevel is the lowest assurance tier that satisfies this decision.
	MinimumLevel AssuranceLevel `json:"minimum_level"`
	// AllowedLevels enumerates every AssuranceLevel accepted for this action.
	AllowedLevels []AssuranceLevel `json:"allowed_levels"`
	// Reasons lists every policy rule that contributed to the decision.
	Reasons []string `json:"reasons"`
}

// Allows reports whether level satisfies this decision.
func (d StakesDecision) Allows(level AssuranceLevel) bool {
	if !level.Valid() {
		return false
	}
	if d.RequireStepUp && !level.IsStepUp() {
		return false
	}
	if !level.Meets(d.MinimumLevel) {
		return false
	}
	for _, allowed := range d.AllowedLevels {
		if level == allowed {
			return true
		}
	}
	return false
}

// ApplyToVerifyOptions copies this decision's assurance constraints into opts.
func (d StakesDecision) ApplyToVerifyOptions(opts *VerifyOptions) {
	if opts == nil {
		return
	}
	opts.RequireStepUp = d.RequireStepUp
	opts.MinLevel = d.MinimumLevel
	opts.AllowedLevels = append([]AssuranceLevel(nil), d.AllowedLevels...)
}

// EvaluateStakes evaluates the required assurance level for req under policy.
//
// Core invariant:
//   - Reversible low-stakes local work requires LevelSession (zero popups -> Build Fast).
//   - Irreversible, restricted/export-controlled, safety-grade, override, policy-change,
//     lane-downgrade, SCRAM restart, and spillage-purge actions ALWAYS require
//     hardware/enterprise step-up assurance (webauthn, hardware-sshsig, enterprise-idp,
//     or enterprise-piv).
//   - Any unknown or invalid input fails closed with an error.
func EvaluateStakes(policy StakesPolicy, req ActionRequest) (StakesDecision, error) {
	if !req.ActionClass.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: %q", ErrUnknownActionClass, req.ActionClass)
	}
	if !req.Reversibility.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: %q", ErrUnknownReversibility, req.Reversibility)
	}
	if !req.DataLane.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: %q", ErrUnknownDataLane, req.DataLane)
	}
	if !req.ProjectGrade.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: %q", ErrUnknownProjectGrade, req.ProjectGrade)
	}

	configured := policy.AssuranceLevel
	if configured == "" {
		configured = LevelSession
	}
	if !configured.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: policy assurance_level %q", ErrInvalidAssuranceLevel, configured)
	}

	floor := policy.PolicyFloor
	if floor == "" {
		floor = LevelSession
	}
	if !floor.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: policy_floor %q", ErrInvalidAssuranceLevel, floor)
	}

	if req.PresentedLevel != "" && !req.PresentedLevel.Valid() {
		return StakesDecision{}, fmt.Errorf("%w: presented_level %q", ErrInvalidAssuranceLevel, req.PresentedLevel)
	}

	for _, lvl := range policy.AllowedStepUpLevels {
		if !lvl.Valid() || !lvl.IsStepUp() {
			return StakesDecision{}, fmt.Errorf("%w: allowed_step_up_levels entry %q must be a valid step-up level", ErrInvalidPolicy, lvl)
		}
	}

	var (
		requireStepUp bool
		reasons       []string
	)

	// 1. High-stakes action classes always require step-up assurance.
	switch req.ActionClass {
	case ActionOverrideChecker,
		ActionPolicyChange,
		ActionLaneDowngrade,
		ActionSCRAMRestart,
		ActionSpillagePurge:
		requireStepUp = true
		reasons = append(reasons, fmt.Sprintf("action class %q always requires hardware/enterprise step-up", req.ActionClass))
	}

	// 2. Irreversible actions always require step-up assurance.
	if req.Reversibility == ReversibilityIrreversible {
		requireStepUp = true
		reasons = append(reasons, "irreversible actions always require hardware/enterprise step-up")
	}

	// 3. Restricted and export-controlled data lanes always require step-up assurance.
	if req.DataLane == LaneRestricted || req.DataLane == LaneExportControlled {
		requireStepUp = true
		reasons = append(reasons, fmt.Sprintf("data lane %q always requires hardware/enterprise step-up", req.DataLane))
	}

	// 4. Safety-grade projects always require step-up assurance.
	if req.ProjectGrade == GradeSafety {
		requireStepUp = true
		reasons = append(reasons, "safety-grade projects always require hardware/enterprise step-up")
	}

	// 5. Formal work acceptance on material-grade projects or bounded client-confidential
	// work requires step-up assurance, while reversible local edits remain frictionless.
	if req.ActionClass == ActionAcceptWork {
		if req.ProjectGrade == GradeMaterial {
			requireStepUp = true
			reasons = append(reasons, "accepting work on material-grade projects requires hardware/enterprise step-up")
		}
		if req.DataLane == LaneClientConfidential && req.Reversibility == ReversibilityBounded {
			requireStepUp = true
			reasons = append(reasons, "bounded acceptance on client-confidential data requires hardware/enterprise step-up")
		}
	}

	// Compute minimum required assurance level without ever allowing configuration
	// to weaken stakes-derived requirements or PolicyFloor.
	minLevel := LevelSession
	if requireStepUp {
		// Lowest step-up tier so all four hardware/enterprise step-up mechanisms
		// (webauthn, hardware-sshsig, enterprise-idp, enterprise-piv) qualify unless
		// narrowed by PolicyFloor or AllowedStepUpLevels.
		minLevel = LevelEnterpriseIDP
	}

	if floor.Rank() > minLevel.Rank() {
		minLevel = floor
		if floor.IsStepUp() {
			requireStepUp = true
		}
		reasons = append(reasons, fmt.Sprintf("policy floor enforces minimum level %q", floor))
	}

	if configured.Rank() > minLevel.Rank() {
		minLevel = configured
		if configured.IsStepUp() {
			requireStepUp = true
		}
		reasons = append(reasons, fmt.Sprintf("configured assurance level raises minimum to %q", configured))
	}

	if len(reasons) == 0 {
		reasons = append(reasons, "reversible low-stakes action allowed with session assurance")
	}

	allowedLevels := computeAllowedLevels(requireStepUp, minLevel, policy.AllowedStepUpLevels)
	if len(allowedLevels) == 0 {
		return StakesDecision{}, fmt.Errorf("%w: no assurance level satisfies minimum %q with allowed_step_up_levels", ErrInvalidPolicy, minLevel)
	}

	decision := StakesDecision{
		RequireStepUp: requireStepUp,
		MinimumLevel:  minLevel,
		AllowedLevels: allowedLevels,
		Reasons:       reasons,
	}

	checkLevel := req.PresentedLevel
	if checkLevel == "" {
		checkLevel = configured
	}
	decision.Allowed = decision.Allows(checkLevel)

	return decision, nil
}

func computeAllowedLevels(requireStepUp bool, minLevel AssuranceLevel, restrictedStepUp []AssuranceLevel) []AssuranceLevel {
	candidates := AllAssuranceLevels()
	if requireStepUp && len(restrictedStepUp) > 0 {
		candidates = restrictedStepUp
	}

	seen := make(map[AssuranceLevel]bool, len(candidates))
	allowed := make([]AssuranceLevel, 0, len(candidates))
	for _, lvl := range candidates {
		if seen[lvl] {
			continue
		}
		seen[lvl] = true
		if requireStepUp && !lvl.IsStepUp() {
			continue
		}
		if !lvl.Meets(minLevel) {
			continue
		}
		allowed = append(allowed, lvl)
	}
	return allowed
}
