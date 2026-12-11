// Package assurance implements Control Rod's universal assurance envelopes,
// hardware-backed cryptographic verification (OpenSSH FIDO/SK SSHSIG and PIV/CAC X.509),
// and stakes- and reversibility-based assurance policy evaluation.
package assurance

import (
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/gowebpki/jcs"
)

// EnvelopeVersionV1 is the current assurance envelope schema version.
const EnvelopeVersionV1 = "controlrod-assurance-v1"

// AssuranceLevel identifies the authentication / signing assurance mechanism
// backing a Control Rod decision envelope.
type AssuranceLevel string

const (
	// LevelSession is an authenticated local/OS session for reversible low-stakes work.
	LevelSession AssuranceLevel = "session"
	// LevelWebAuthn is a FIDO2/WebAuthn assertion envelope.
	LevelWebAuthn AssuranceLevel = "webauthn"
	// LevelHardwareSSHSIG is an OpenSSH SSHSIG backed by a hardware security key
	// (sk-ecdsa-sha2-nistp256@openssh.com or sk-ssh-ed25519@openssh.com) with
	// mandatory UP+UV flags (macOS Secure Enclave via sc_auth/ssh-keychain.dylib
	// or Linux/Windows FIDO2 USB keys).
	LevelHardwareSSHSIG AssuranceLevel = "hardware-sshsig"
	// LevelEnterpriseIDP is an enterprise OIDC step-up / MFA claim envelope.
	LevelEnterpriseIDP AssuranceLevel = "enterprise-idp"
	// LevelEnterprisePIV is a PIV/CAC hardware X.509 certificate signature envelope.
	LevelEnterprisePIV AssuranceLevel = "enterprise-piv"
)

// AllAssuranceLevels returns all recognized assurance levels in ascending tier order.
func AllAssuranceLevels() []AssuranceLevel {
	return []AssuranceLevel{
		LevelSession,
		LevelEnterpriseIDP,
		LevelWebAuthn,
		LevelHardwareSSHSIG,
		LevelEnterprisePIV,
	}
}

// Valid reports whether l is a recognized assurance level.
func (l AssuranceLevel) Valid() bool {
	return l.Rank() > 0
}

// IsStepUp reports whether l provides hardware or enterprise step-up assurance
// beyond a baseline local/OS session.
func (l AssuranceLevel) IsStepUp() bool {
	switch l {
	case LevelWebAuthn, LevelHardwareSSHSIG, LevelEnterpriseIDP, LevelEnterprisePIV:
		return true
	default:
		return false
	}
}

// Rank returns the assurance tier rank for l (0 for unknown/invalid).
//
// Tier ordering:
//   - 1: session (baseline local/OS session)
//   - 2: enterprise-idp (federated enterprise OIDC MFA step-up)
//   - 3: webauthn, hardware-sshsig (FIDO2 / Secure Enclave hardware key with UP+UV)
//   - 4: enterprise-piv (PIV/CAC hardware smartcard X.509 certificate)
func (l AssuranceLevel) Rank() int {
	switch l {
	case LevelSession:
		return 1
	case LevelEnterpriseIDP:
		return 2
	case LevelWebAuthn, LevelHardwareSSHSIG:
		return 3
	case LevelEnterprisePIV:
		return 4
	default:
		return 0
	}
}

// Meets reports whether l satisfies at least minimum assurance level.
// Unknown or invalid levels always return false (fail closed).
func (l AssuranceLevel) Meets(minimum AssuranceLevel) bool {
	if !l.Valid() || !minimum.Valid() {
		return false
	}
	return l.Rank() >= minimum.Rank()
}

// Envelope verification errors.
var (
	ErrInvalidEnvelope       = errors.New("assurance: invalid assurance envelope")
	ErrInvalidPayload        = errors.New("assurance: invalid canonical decision payload")
	ErrInvalidVerifyOptions  = errors.New("assurance: invalid verification options")
	ErrNonceMismatch         = errors.New("assurance: payload nonce mismatch")
	ErrDigestMismatch        = errors.New("assurance: payload digest mismatch")
	ErrNotYetValid           = errors.New("assurance: payload is not yet valid")
	ErrExpired               = errors.New("assurance: payload has expired")
	ErrInsufficientAssurance = errors.New("assurance: assurance level does not meet policy requirement")
	ErrProofMissing          = errors.New("assurance: missing proof for declared assurance level")
	ErrProofVerification     = errors.New("assurance: proof verification failed")
)

// CanonicalDecisionPayload is the deterministic signed decision payload bound
// inside an AssuranceEnvelope.
type CanonicalDecisionPayload struct {
	WorkID            string      `json:"work_id"`
	Revision          string      `json:"revision"`
	DeliverableSHA256 string      `json:"deliverable_sha256"`
	VerdictDigest     string      `json:"verdict_digest"`
	ActionClass       ActionClass `json:"action_class"`
	Nonce             string      `json:"nonce"`
	IssuedAt          time.Time   `json:"issued_at"`
	ExpiresAt         time.Time   `json:"expires_at"`
}

type canonicalPayloadWire struct {
	ActionClass       string `json:"action_class"`
	DeliverableSHA256 string `json:"deliverable_sha256"`
	ExpiresAt         string `json:"expires_at"`
	IssuedAt          string `json:"issued_at"`
	Nonce             string `json:"nonce"`
	Revision          string `json:"revision"`
	VerdictDigest     string `json:"verdict_digest"`
	WorkID            string `json:"work_id"`
}

// Validate checks that every required field in p is present and well-formed.
func (p CanonicalDecisionPayload) Validate() error {
	if strings.TrimSpace(p.WorkID) == "" {
		return fmt.Errorf("%w: work_id is required", ErrInvalidPayload)
	}
	if strings.TrimSpace(p.Revision) == "" {
		return fmt.Errorf("%w: revision is required", ErrInvalidPayload)
	}
	if strings.TrimSpace(p.DeliverableSHA256) == "" {
		return fmt.Errorf("%w: deliverable_sha256 is required", ErrInvalidPayload)
	}
	if strings.TrimSpace(p.VerdictDigest) == "" {
		return fmt.Errorf("%w: verdict_digest is required", ErrInvalidPayload)
	}
	if !p.ActionClass.Valid() {
		return fmt.Errorf("%w: invalid action_class %q", ErrInvalidPayload, p.ActionClass)
	}
	if strings.TrimSpace(p.Nonce) == "" {
		return fmt.Errorf("%w: nonce is required", ErrInvalidPayload)
	}
	if p.IssuedAt.IsZero() {
		return fmt.Errorf("%w: issued_at is required", ErrInvalidPayload)
	}
	if p.ExpiresAt.IsZero() {
		return fmt.Errorf("%w: expires_at is required", ErrInvalidPayload)
	}
	if !p.ExpiresAt.After(p.IssuedAt) {
		return fmt.Errorf("%w: expires_at must be after issued_at", ErrInvalidPayload)
	}
	return nil
}

// CanonicalBytes serializes p into deterministic RFC 8785 canonical JSON bytes
// with timestamps normalized to UTC RFC3339Nano format.
func (p CanonicalDecisionPayload) CanonicalBytes() ([]byte, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	wire := canonicalPayloadWire{
		ActionClass:       string(p.ActionClass),
		DeliverableSHA256: p.DeliverableSHA256,
		ExpiresAt:         p.ExpiresAt.UTC().Format(time.RFC3339Nano),
		IssuedAt:          p.IssuedAt.UTC().Format(time.RFC3339Nano),
		Nonce:             p.Nonce,
		Revision:          p.Revision,
		VerdictDigest:     p.VerdictDigest,
		WorkID:            p.WorkID,
	}
	raw, err := json.Marshal(wire)
	if err != nil {
		return nil, fmt.Errorf("%w: marshal canonical payload: %v", ErrInvalidPayload, err)
	}
	canonical, err := jcs.Transform(raw)
	if err != nil {
		return nil, fmt.Errorf("%w: canonicalize payload: %v", ErrInvalidPayload, err)
	}
	return canonical, nil
}

// DigestBytes returns the raw 32-byte SHA-256 digest of p.CanonicalBytes().
func (p CanonicalDecisionPayload) DigestBytes() ([32]byte, error) {
	canonical, err := p.CanonicalBytes()
	if err != nil {
		return [32]byte{}, err
	}
	return sha256.Sum256(canonical), nil
}

// Digest returns the lowercase hex SHA-256 digest of p.CanonicalBytes(),
// matching daemon/internal/digest.CanonicalSHA256.
func (p CanonicalDecisionPayload) Digest() (string, error) {
	sum, err := p.DigestBytes()
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(sum[:]), nil
}

// SessionProof records an authenticated local/OS session proof for LevelSession.
type SessionProof struct {
	SessionID       string    `json:"session_id"`
	Principal       string    `json:"principal"`
	AuthMethod      string    `json:"auth_method"`
	AuthenticatedAt time.Time `json:"authenticated_at"`
	TokenDigest     string    `json:"token_digest,omitempty"`
}

// WebAuthnProof carries a FIDO2/WebAuthn assertion over the payload digest.
type WebAuthnProof struct {
	CredentialID      string `json:"credential_id"`
	RPID              string `json:"rp_id"`
	AuthenticatorData []byte `json:"authenticator_data"`
	ClientDataJSON    []byte `json:"client_data_json"`
	Signature         []byte `json:"signature"`
	// PublicKeyPKIX optionally carries the SubjectPublicKeyInfo DER bytes
	// (ECDSA P-256 or Ed25519) for built-in pure-Go assertion verification.
	PublicKeyPKIX []byte `json:"public_key_pkix,omitempty"`
}

// SSHSIGProof carries an OpenSSH hardware-backed SSHSIG armored signature.
type SSHSIGProof struct {
	ArmoredSignature string `json:"armored_signature"`
}

// EnterpriseIDPProof carries an enterprise OIDC step-up / MFA assertion envelope.
type EnterpriseIDPProof struct {
	Issuer       string    `json:"issuer"`
	Subject      string    `json:"subject"`
	Audience     string    `json:"audience"`
	ACR          string    `json:"acr,omitempty"`
	AMR          []string  `json:"amr"`
	AuthTime     time.Time `json:"auth_time"`
	Nonce        string    `json:"nonce"`
	RawAssertion string    `json:"raw_assertion"`
}

// AssuranceProof holds the level-specific proof payload for an AssuranceEnvelope.
type AssuranceProof struct {
	Session       *SessionProof       `json:"session,omitempty"`
	WebAuthn      *WebAuthnProof      `json:"webauthn,omitempty"`
	SSHSIG        *SSHSIGProof        `json:"sshsig,omitempty"`
	EnterpriseIDP *EnterpriseIDPProof `json:"enterprise_idp,omitempty"`
	PIV           *PIVProof           `json:"piv,omitempty"`
}

// AssuranceEnvelope binds a CanonicalDecisionPayload to a verifiable assurance proof.
type AssuranceEnvelope struct {
	Version       string                   `json:"version"`
	Level         AssuranceLevel           `json:"level"`
	Payload       CanonicalDecisionPayload `json:"payload"`
	PayloadDigest string                   `json:"payload_digest"`
	SignerID      string                   `json:"signer_id"`
	Proof         AssuranceProof           `json:"proof"`
}

// VerifyOptions specifies mandatory verification constraints and trust anchors for VerifyEnvelope.
type VerifyOptions struct {
	// Now overrides the current UTC time for validity checks (defaults to time.Now().UTC()).
	Now time.Time
	// MaxClockSkew allows a bounded clock skew tolerance around IssuedAt/ExpiresAt (default 0 = strict).
	MaxClockSkew time.Duration

	// ExpectedNonce is required (non-empty) and must match env.Payload.Nonce.
	ExpectedNonce string
	// ExpectedPayloadDigest optionally pins the expected canonical SHA-256 hex digest.
	ExpectedPayloadDigest string
	// ExpectedWorkID optionally pins env.Payload.WorkID.
	ExpectedWorkID string
	// ExpectedActionClass optionally pins env.Payload.ActionClass.
	ExpectedActionClass ActionClass

	// MinLevel sets the minimum accepted assurance level. At least one of MinLevel,
	// AllowedLevels, or RequireStepUp must be set (fail closed).
	MinLevel AssuranceLevel
	// AllowedLevels optionally restricts accepted assurance levels to an explicit set.
	AllowedLevels []AssuranceLevel
	// RequireStepUp rejects LevelSession when true.
	RequireStepUp bool

	// SSHSIG holds options for LevelHardwareSSHSIG verification.
	SSHSIG SSHSIGVerifyOptions

	// PIVRoots is required when verifying LevelEnterprisePIV envelopes.
	PIVRoots *x509.CertPool
	// PIVIntermediates optionally supplies intermediate CA certificates for PIV verification.
	PIVIntermediates *x509.CertPool

	// MaxSessionAge optionally bounds how old SessionProof.AuthenticatedAt may be.
	MaxSessionAge time.Duration
	// SessionVerifier optionally verifies LevelSession proofs against a local session store.
	SessionVerifier func(canonical []byte, digest string, proof *SessionProof, now time.Time) error

	// WebAuthnExpectedRPID optionally pins WebAuthnProof.RPID.
	WebAuthnExpectedRPID string
	// WebAuthnVerifier optionally overrides built-in pure-Go WebAuthn assertion verification.
	WebAuthnVerifier func(canonical []byte, digest string, proof *WebAuthnProof, now time.Time) error

	// EnterpriseIDPVerifier verifies the signed OIDC/JWT assertion for LevelEnterpriseIDP.
	// Required whenever verifying LevelEnterpriseIDP (fail closed).
	EnterpriseIDPVerifier func(canonical []byte, digest string, proof *EnterpriseIDPProof, now time.Time) error
}

// VerificationResult returns normalized metadata after an envelope passes all checks.
type VerificationResult struct {
	Level         AssuranceLevel
	SignerID      string
	PayloadDigest string
	WorkID        string
	ActionClass   ActionClass
	VerifiedAt    time.Time
	SSHSIG        *SSHSIGVerifyResult
	PIV           *PIVVerifyResult
}

// VerifyEnvelope validates an AssuranceEnvelope with strict expiry, nonce, digest,
// minimum assurance level, and cryptographic proof enforcement.
func VerifyEnvelope(env *AssuranceEnvelope, opts VerifyOptions) (*VerificationResult, error) {
	if env == nil {
		return nil, fmt.Errorf("%w: envelope is nil", ErrInvalidEnvelope)
	}
	if env.Version != EnvelopeVersionV1 {
		return nil, fmt.Errorf("%w: unsupported version %q", ErrInvalidEnvelope, env.Version)
	}
	if !env.Level.Valid() {
		return nil, fmt.Errorf("%w: unknown assurance level %q", ErrInvalidAssuranceLevel, env.Level)
	}
	if strings.TrimSpace(env.SignerID) == "" {
		return nil, fmt.Errorf("%w: signer_id is required", ErrInvalidEnvelope)
	}
	if strings.TrimSpace(opts.ExpectedNonce) == "" {
		return nil, fmt.Errorf("%w: ExpectedNonce is required", ErrInvalidVerifyOptions)
	}
	if opts.MaxClockSkew < 0 {
		return nil, fmt.Errorf("%w: MaxClockSkew must be non-negative", ErrInvalidVerifyOptions)
	}
	if opts.MinLevel == "" && len(opts.AllowedLevels) == 0 && !opts.RequireStepUp {
		return nil, fmt.Errorf("%w: at least one of MinLevel, AllowedLevels, or RequireStepUp must be set", ErrInvalidVerifyOptions)
	}
	if opts.MinLevel != "" && !opts.MinLevel.Valid() {
		return nil, fmt.Errorf("%w: invalid MinLevel %q", ErrInvalidVerifyOptions, opts.MinLevel)
	}
	for _, allowed := range opts.AllowedLevels {
		if !allowed.Valid() {
			return nil, fmt.Errorf("%w: invalid AllowedLevels entry %q", ErrInvalidVerifyOptions, allowed)
		}
	}

	// Validate and canonicalize decision payload.
	canonicalBytes, err := env.Payload.CanonicalBytes()
	if err != nil {
		return nil, err
	}
	digestBytes := sha256.Sum256(canonicalBytes)
	computedDigest := hex.EncodeToString(digestBytes[:])

	// Strict digest match (constant-time).
	if !constantTimeEqualString(env.PayloadDigest, computedDigest) {
		return nil, fmt.Errorf("%w: envelope payload_digest does not match canonical payload", ErrDigestMismatch)
	}
	if opts.ExpectedPayloadDigest != "" && !constantTimeEqualString(opts.ExpectedPayloadDigest, computedDigest) {
		return nil, fmt.Errorf("%w: computed digest does not match ExpectedPayloadDigest", ErrDigestMismatch)
	}

	// Strict nonce match (constant-time).
	if !constantTimeEqualString(env.Payload.Nonce, opts.ExpectedNonce) {
		return nil, ErrNonceMismatch
	}

	// Optional binding checks.
	if opts.ExpectedWorkID != "" && env.Payload.WorkID != opts.ExpectedWorkID {
		return nil, fmt.Errorf("%w: work_id %q does not match expected %q", ErrInvalidPayload, env.Payload.WorkID, opts.ExpectedWorkID)
	}
	if opts.ExpectedActionClass != "" && env.Payload.ActionClass != opts.ExpectedActionClass {
		return nil, fmt.Errorf("%w: action_class %q does not match expected %q", ErrInvalidPayload, env.Payload.ActionClass, opts.ExpectedActionClass)
	}

	// Strict validity window enforcement.
	now := opts.Now
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	if now.Before(env.Payload.IssuedAt.UTC().Add(-opts.MaxClockSkew)) {
		return nil, fmt.Errorf("%w: issued_at=%s now=%s", ErrNotYetValid, env.Payload.IssuedAt.UTC().Format(time.RFC3339), now.Format(time.RFC3339))
	}
	if !now.Before(env.Payload.ExpiresAt.UTC().Add(opts.MaxClockSkew)) {
		return nil, fmt.Errorf("%w: expires_at=%s now=%s", ErrExpired, env.Payload.ExpiresAt.UTC().Format(time.RFC3339), now.Format(time.RFC3339))
	}

	// Strict minimum assurance level enforcement.
	if opts.RequireStepUp && !env.Level.IsStepUp() {
		return nil, fmt.Errorf("%w: level %q does not satisfy step-up requirement", ErrInsufficientAssurance, env.Level)
	}
	if opts.MinLevel != "" && !env.Level.Meets(opts.MinLevel) {
		return nil, fmt.Errorf("%w: level %q is below minimum %q", ErrInsufficientAssurance, env.Level, opts.MinLevel)
	}
	if len(opts.AllowedLevels) > 0 {
		allowed := false
		for _, candidate := range opts.AllowedLevels {
			if env.Level == candidate {
				allowed = true
				break
			}
		}
		if !allowed {
			return nil, fmt.Errorf("%w: level %q is not in allowed levels", ErrInsufficientAssurance, env.Level)
		}
	}

	res := &VerificationResult{
		Level:         env.Level,
		SignerID:      env.SignerID,
		PayloadDigest: computedDigest,
		WorkID:        env.Payload.WorkID,
		ActionClass:   env.Payload.ActionClass,
		VerifiedAt:    now,
	}

	// Dispatch level-specific cryptographic / proof verification.
	switch env.Level {
	case LevelHardwareSSHSIG:
		if env.Proof.SSHSIG == nil || strings.TrimSpace(env.Proof.SSHSIG.ArmoredSignature) == "" {
			return nil, fmt.Errorf("%w: sshsig proof required", ErrProofMissing)
		}
		sshRes, err := VerifyHardwareSSHSIG(env.Proof.SSHSIG.ArmoredSignature, canonicalBytes, opts.SSHSIG)
		if err != nil {
			return nil, err
		}
		res.SSHSIG = sshRes

	case LevelEnterprisePIV:
		if env.Proof.PIV == nil {
			return nil, fmt.Errorf("%w: piv proof required", ErrProofMissing)
		}
		pivRes, err := VerifyPIVX509Signature(canonicalBytes, env.Proof.PIV, opts.PIVRoots, opts.PIVIntermediates, now)
		if err != nil {
			return nil, err
		}
		res.PIV = pivRes

	case LevelSession:
		if err := verifySessionProof(canonicalBytes, computedDigest, env.Proof.Session, opts, now); err != nil {
			return nil, err
		}

	case LevelWebAuthn:
		if err := verifyWebAuthnProof(canonicalBytes, digestBytes[:], computedDigest, env.Proof.WebAuthn, opts, now); err != nil {
			return nil, err
		}

	case LevelEnterpriseIDP:
		if err := verifyEnterpriseIDPProof(canonicalBytes, computedDigest, env.Payload.Nonce, env.Proof.EnterpriseIDP, opts, now); err != nil {
			return nil, err
		}

	default:
		return nil, fmt.Errorf("%w: %q", ErrInvalidAssuranceLevel, env.Level)
	}

	return res, nil
}

func verifySessionProof(canonical []byte, digest string, proof *SessionProof, opts VerifyOptions, now time.Time) error {
	if proof == nil {
		return fmt.Errorf("%w: session proof required", ErrProofMissing)
	}
	if strings.TrimSpace(proof.SessionID) == "" || strings.TrimSpace(proof.Principal) == "" {
		return fmt.Errorf("%w: session_id and principal are required", ErrProofVerification)
	}
	if proof.AuthenticatedAt.IsZero() {
		return fmt.Errorf("%w: session authenticated_at is required", ErrProofVerification)
	}
	if now.Before(proof.AuthenticatedAt.UTC().Add(-opts.MaxClockSkew)) {
		return fmt.Errorf("%w: session authenticated_at is in the future", ErrProofVerification)
	}
	if opts.MaxSessionAge > 0 && now.Sub(proof.AuthenticatedAt.UTC()) > opts.MaxSessionAge+opts.MaxClockSkew {
		return fmt.Errorf("%w: session exceeds max age", ErrExpired)
	}
	if opts.SessionVerifier != nil {
		if err := opts.SessionVerifier(canonical, digest, proof, now); err != nil {
			return fmt.Errorf("%w: %v", ErrProofVerification, err)
		}
	}
	return nil
}

type webAuthnClientData struct {
	Type      string `json:"type"`
	Challenge string `json:"challenge"`
	Origin    string `json:"origin"`
}

func verifyWebAuthnProof(canonical, digestRaw []byte, digestHex string, proof *WebAuthnProof, opts VerifyOptions, now time.Time) error {
	if proof == nil {
		return fmt.Errorf("%w: webauthn proof required", ErrProofMissing)
	}
	if strings.TrimSpace(proof.CredentialID) == "" || strings.TrimSpace(proof.RPID) == "" {
		return fmt.Errorf("%w: webauthn credential_id and rp_id are required", ErrProofVerification)
	}
	if opts.WebAuthnExpectedRPID != "" && proof.RPID != opts.WebAuthnExpectedRPID {
		return fmt.Errorf("%w: webauthn rp_id %q does not match expected %q", ErrProofVerification, proof.RPID, opts.WebAuthnExpectedRPID)
	}
	// WebAuthn authenticatorData is at least 37 bytes: rpIdHash(32) || flags(1) || signCount(4).
	if len(proof.AuthenticatorData) < 37 || len(proof.ClientDataJSON) == 0 || len(proof.Signature) == 0 {
		return fmt.Errorf("%w: incomplete webauthn assertion fields", ErrProofVerification)
	}

	// Verify rpIdHash matches SHA256(RPID).
	wantRPIDHash := sha256.Sum256([]byte(proof.RPID))
	if subtle.ConstantTimeCompare(proof.AuthenticatorData[:32], wantRPIDHash[:]) != 1 {
		return fmt.Errorf("%w: webauthn rpIdHash mismatch", ErrProofVerification)
	}

	// Require both UP (0x01) and UV (0x04) authenticator flags.
	flags := proof.AuthenticatorData[32]
	if flags&FIDOFlagUserPresent == 0 {
		return fmt.Errorf("%w: webauthn missing UP flag", ErrProofVerification)
	}
	if flags&FIDOFlagUserVerified == 0 {
		return fmt.Errorf("%w: webauthn missing UV flag", ErrProofVerification)
	}
	_ = binary.BigEndian.Uint32(proof.AuthenticatorData[33:37])

	var clientData webAuthnClientData
	if err := json.Unmarshal(proof.ClientDataJSON, &clientData); err != nil {
		return fmt.Errorf("%w: invalid webauthn clientDataJSON: %v", ErrProofVerification, err)
	}
	if clientData.Type != "webauthn.get" {
		return fmt.Errorf("%w: unexpected webauthn clientData type %q", ErrProofVerification, clientData.Type)
	}
	wantChallenge := base64.RawURLEncoding.EncodeToString(digestRaw)
	if !constantTimeEqualString(clientData.Challenge, wantChallenge) {
		return fmt.Errorf("%w: webauthn challenge does not match canonical payload digest", ErrProofVerification)
	}

	if opts.WebAuthnVerifier != nil {
		if err := opts.WebAuthnVerifier(canonical, digestHex, proof, now); err != nil {
			return fmt.Errorf("%w: %v", ErrProofVerification, err)
		}
		return nil
	}

	if len(proof.PublicKeyPKIX) == 0 {
		return fmt.Errorf("%w: webauthn public key or WebAuthnVerifier is required", ErrProofVerification)
	}
	pubAny, err := x509.ParsePKIXPublicKey(proof.PublicKeyPKIX)
	if err != nil {
		return fmt.Errorf("%w: invalid webauthn public key: %v", ErrProofVerification, err)
	}

	clientDataHash := sha256.Sum256(proof.ClientDataJSON)
	signedData := make([]byte, 0, len(proof.AuthenticatorData)+len(clientDataHash))
	signedData = append(signedData, proof.AuthenticatorData...)
	signedData = append(signedData, clientDataHash[:]...)

	switch pub := pubAny.(type) {
	case *ecdsa.PublicKey:
		sum := sha256.Sum256(signedData)
		if !ecdsa.VerifyASN1(pub, sum[:], proof.Signature) {
			return fmt.Errorf("%w: webauthn ECDSA signature invalid", ErrProofVerification)
		}
	case ed25519.PublicKey:
		if !ed25519.Verify(pub, signedData, proof.Signature) {
			return fmt.Errorf("%w: webauthn Ed25519 signature invalid", ErrProofVerification)
		}
	default:
		return fmt.Errorf("%w: unsupported webauthn public key type %T", ErrProofVerification, pubAny)
	}
	return nil
}

func verifyEnterpriseIDPProof(canonical []byte, digest, expectedNonce string, proof *EnterpriseIDPProof, opts VerifyOptions, now time.Time) error {
	if proof == nil {
		return fmt.Errorf("%w: enterprise-idp proof required", ErrProofMissing)
	}
	if strings.TrimSpace(proof.Issuer) == "" || strings.TrimSpace(proof.Subject) == "" || strings.TrimSpace(proof.RawAssertion) == "" {
		return fmt.Errorf("%w: issuer, subject, and raw_assertion are required", ErrProofVerification)
	}
	if proof.AuthTime.IsZero() || now.Before(proof.AuthTime.UTC().Add(-opts.MaxClockSkew)) {
		return fmt.Errorf("%w: invalid enterprise-idp auth_time", ErrProofVerification)
	}
	if !constantTimeEqualString(proof.Nonce, expectedNonce) {
		return ErrNonceMismatch
	}
	if !hasStepUpAMR(proof.AMR) {
		return fmt.Errorf("%w: enterprise-idp assertion lacks MFA/hardware AMR claim", ErrProofVerification)
	}
	if opts.EnterpriseIDPVerifier == nil {
		return fmt.Errorf("%w: EnterpriseIDPVerifier is required for enterprise-idp verification", ErrInvalidVerifyOptions)
	}
	if err := opts.EnterpriseIDPVerifier(canonical, digest, proof, now); err != nil {
		return fmt.Errorf("%w: %v", ErrProofVerification, err)
	}
	return nil
}

func hasStepUpAMR(amr []string) bool {
	for _, entry := range amr {
		switch strings.ToLower(strings.TrimSpace(entry)) {
		case "mfa", "hwk", "fido", "sc", "otp", "webauthn", "piv":
			return true
		}
	}
	return false
}

func constantTimeEqualString(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
