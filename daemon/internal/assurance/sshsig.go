package assurance

import (
	"bytes"
	"crypto"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"
)

const (
	// DefaultSSHSIGNamespace is the domain-separation namespace for Control Rod decision signatures.
	DefaultSSHSIGNamespace = "controlrod-decision-v1"

	// SSHSIGVersion is the only supported OpenSSH SSHSIG format version.
	SSHSIGVersion uint32 = 1

	// OpenSSH hardware-backed FIDO/SK key types.
	KeyTypeSKEd25519   = "sk-ssh-ed25519@openssh.com"
	KeyTypeSKECDSAP256 = "sk-ecdsa-sha2-nistp256@openssh.com"

	// FIDO2/U2F authenticator data flag bits per CTAP2 / WebAuthn / OpenSSH PROTOCOL.u2f.
	FIDOFlagUserPresent  byte = 0x01
	FIDOFlagUserVerified byte = 0x04

	sshsigPEMType    = "SSH SIGNATURE"
	sshsigMagic      = "SSHSIG"
	maxArmoredSSHSIG = 64 * 1024
	minRSAPIVKeyBits = 2048
)

// SSHSIG and PIV verification errors.
var (
	ErrSSHSIGInvalidFormat         = errors.New("assurance: invalid SSHSIG format")
	ErrSSHSIGUnsupportedVersion    = errors.New("assurance: unsupported SSHSIG version")
	ErrSSHSIGUnsupportedHash       = errors.New("assurance: unsupported SSHSIG hash algorithm")
	ErrSSHSIGNamespaceMismatch     = errors.New("assurance: SSHSIG namespace mismatch")
	ErrSSHSIGSoftwareKeyNotAllowed = errors.New("assurance: software-only SSH key is not allowed for hardware-sshsig")
	ErrSSHSIGKeyTypeMismatch       = errors.New("assurance: SSHSIG signature algorithm does not match public key type")
	ErrSSHSIGPublicKeyNotAllowed   = errors.New("assurance: SSHSIG public key is not in allowed set")
	ErrSSHSIGApplicationNotAllowed = errors.New("assurance: SSHSIG FIDO application is not allowed")
	ErrSSHSIGMissingUP             = errors.New("assurance: SSHSIG missing FIDO User Presence (UP) flag")
	ErrSSHSIGMissingUV             = errors.New("assurance: SSHSIG missing FIDO User Verification (UV) flag")
	ErrSSHSIGCounterTooLow         = errors.New("assurance: SSHSIG FIDO signature counter below required minimum")
	ErrSSHSIGVerificationFailed    = errors.New("assurance: SSHSIG cryptographic verification failed")

	ErrPIVInvalidProof       = errors.New("assurance: invalid PIV X.509 proof")
	ErrPIVCertNotYetValid    = errors.New("assurance: PIV certificate is not yet valid")
	ErrPIVCertExpired        = errors.New("assurance: PIV certificate has expired")
	ErrPIVCertUntrusted      = errors.New("assurance: PIV certificate chain verification failed")
	ErrPIVUnsupportedKey     = errors.New("assurance: unsupported PIV certificate public key")
	ErrPIVVerificationFailed = errors.New("assurance: PIV cryptographic signature verification failed")
)

// ParsedSSHSIG represents the parsed fields of an OpenSSH armored SSHSIG block.
type ParsedSSHSIG struct {
	Version              uint32
	PublicKeyBlob        []byte
	KeyType              string
	PublicKeyFingerprint string
	Namespace            string
	Reserved             []byte
	HashAlgorithm        string
	SignatureBlob        []byte
	SigType              string

	// Hardware FIDO/SK fields populated when IsHardwareKey is true.
	IsHardwareKey bool
	Application   string
	Flags         byte
	UserPresent   bool
	UserVerified  bool
	Counter       uint32

	// Internal parsed cryptographic material used during verification.
	ed25519Pub  ed25519.PublicKey
	ecdsaPub    *ecdsa.PublicKey
	innerSigRaw []byte
}

// SSHSIGVerifyOptions controls hardware SSHSIG verification.
// Its zero value enforces the strictest defaults: DefaultSSHSIGNamespace,
// hardware-only SK keys, and mandatory FIDO UP + UV flags.
type SSHSIGVerifyOptions struct {
	// Namespace defaults to DefaultSSHSIGNamespace ("controlrod-decision-v1") when empty.
	Namespace string
	// AllowedPublicKeys optionally pins accepted raw OpenSSH public key wire blobs.
	AllowedPublicKeys [][]byte
	// AllowedApplications optionally restricts the FIDO application string (e.g. "ssh:").
	// When empty, any non-empty application starting with "ssh:" is accepted.
	AllowedApplications []string
	// MinCounter, when > 0, requires the authenticator counter to be >= MinCounter.
	MinCounter uint32
}

// SSHSIGVerifyResult returns verified metadata from a hardware SSHSIG signature.
type SSHSIGVerifyResult struct {
	KeyType              string
	PublicKeyFingerprint string
	Namespace            string
	HashAlgorithm        string
	Application          string
	Flags                byte
	UserPresent          bool
	UserVerified         bool
	Counter              uint32
}

// SSHPublicKeyFingerprint returns the OpenSSH SHA-256 fingerprint ("SHA256:<b64>")
// for a raw OpenSSH public key wire blob.
func SSHPublicKeyFingerprint(pubKeyBlob []byte) string {
	sum := sha256.Sum256(pubKeyBlob)
	return "SHA256:" + base64.RawStdEncoding.EncodeToString(sum[:])
}

// ParseSSHSIG parses an OpenSSH PEM-armored SSHSIG signature block per PROTOCOL.sshsig.
func ParseSSHSIG(armored string) (*ParsedSSHSIG, error) {
	if len(armored) == 0 || len(armored) > maxArmoredSSHSIG {
		return nil, fmt.Errorf("%w: empty or oversized armored signature", ErrSSHSIGInvalidFormat)
	}

	block, rest := pem.Decode([]byte(strings.TrimSpace(armored)))
	if block == nil {
		return nil, fmt.Errorf("%w: missing PEM armor", ErrSSHSIGInvalidFormat)
	}
	if block.Type != sshsigPEMType {
		return nil, fmt.Errorf("%w: unexpected PEM block type %q", ErrSSHSIGInvalidFormat, block.Type)
	}
	if len(bytes.TrimSpace(rest)) != 0 {
		return nil, fmt.Errorf("%w: unexpected trailing data after PEM block", ErrSSHSIGInvalidFormat)
	}

	r := newSSHReader(block.Bytes)

	magic, err := r.readBytes(len(sshsigMagic))
	if err != nil || string(magic) != sshsigMagic {
		return nil, fmt.Errorf("%w: bad SSHSIG magic preamble", ErrSSHSIGInvalidFormat)
	}

	version, err := r.readUint32()
	if err != nil {
		return nil, fmt.Errorf("%w: missing version", ErrSSHSIGInvalidFormat)
	}
	if version != SSHSIGVersion {
		return nil, fmt.Errorf("%w: got %d, want %d", ErrSSHSIGUnsupportedVersion, version, SSHSIGVersion)
	}

	pubKeyBlob, err := r.readString()
	if err != nil || len(pubKeyBlob) == 0 {
		return nil, fmt.Errorf("%w: invalid public key blob", ErrSSHSIGInvalidFormat)
	}

	namespaceBytes, err := r.readString()
	if err != nil || len(namespaceBytes) == 0 {
		return nil, fmt.Errorf("%w: missing or empty namespace", ErrSSHSIGInvalidFormat)
	}

	reserved, err := r.readString()
	if err != nil {
		return nil, fmt.Errorf("%w: invalid reserved field", ErrSSHSIGInvalidFormat)
	}

	hashAlgBytes, err := r.readString()
	if err != nil {
		return nil, fmt.Errorf("%w: invalid hash algorithm", ErrSSHSIGInvalidFormat)
	}
	hashAlg := string(hashAlgBytes)
	if hashAlg != "sha256" && hashAlg != "sha512" {
		return nil, fmt.Errorf("%w: %q", ErrSSHSIGUnsupportedHash, hashAlg)
	}

	sigBlob, err := r.readString()
	if err != nil || len(sigBlob) == 0 {
		return nil, fmt.Errorf("%w: invalid signature blob", ErrSSHSIGInvalidFormat)
	}

	if !r.eof() {
		return nil, fmt.Errorf("%w: trailing bytes in SSHSIG blob", ErrSSHSIGInvalidFormat)
	}

	pubReader := newSSHReader(pubKeyBlob)
	keyTypeBytes, err := pubReader.readString()
	if err != nil || len(keyTypeBytes) == 0 {
		return nil, fmt.Errorf("%w: missing public key type", ErrSSHSIGInvalidFormat)
	}
	keyType := string(keyTypeBytes)

	sigReader := newSSHReader(sigBlob)
	sigTypeBytes, err := sigReader.readString()
	if err != nil || len(sigTypeBytes) == 0 {
		return nil, fmt.Errorf("%w: missing signature algorithm", ErrSSHSIGInvalidFormat)
	}
	sigType := string(sigTypeBytes)

	parsed := &ParsedSSHSIG{
		Version:              version,
		PublicKeyBlob:        append([]byte(nil), pubKeyBlob...),
		KeyType:              keyType,
		PublicKeyFingerprint: SSHPublicKeyFingerprint(pubKeyBlob),
		Namespace:            string(namespaceBytes),
		Reserved:             append([]byte(nil), reserved...),
		HashAlgorithm:        hashAlg,
		SignatureBlob:        append([]byte(nil), sigBlob...),
		SigType:              sigType,
	}

	switch keyType {
	case KeyTypeSKEd25519:
		pk, err := pubReader.readString()
		if err != nil || len(pk) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("%w: invalid sk-ssh-ed25519 public key length", ErrSSHSIGInvalidFormat)
		}
		appBytes, err := pubReader.readString()
		if err != nil || len(appBytes) == 0 || !pubReader.eof() {
			return nil, fmt.Errorf("%w: invalid sk-ssh-ed25519 application field", ErrSSHSIGInvalidFormat)
		}
		parsed.IsHardwareKey = true
		parsed.Application = string(appBytes)
		parsed.ed25519Pub = ed25519.PublicKey(append([]byte(nil), pk...))

	case KeyTypeSKECDSAP256:
		curveBytes, err := pubReader.readString()
		if err != nil || string(curveBytes) != "nistp256" {
			return nil, fmt.Errorf("%w: invalid sk-ecdsa curve name", ErrSSHSIGInvalidFormat)
		}
		pointBytes, err := pubReader.readString()
		if err != nil {
			return nil, fmt.Errorf("%w: missing sk-ecdsa public key point", ErrSSHSIGInvalidFormat)
		}
		ecdsaPub, err := parseP256Point(pointBytes)
		if err != nil {
			return nil, err
		}
		appBytes, err := pubReader.readString()
		if err != nil || len(appBytes) == 0 || !pubReader.eof() {
			return nil, fmt.Errorf("%w: invalid sk-ecdsa application field", ErrSSHSIGInvalidFormat)
		}
		parsed.IsHardwareKey = true
		parsed.Application = string(appBytes)
		parsed.ecdsaPub = ecdsaPub
	}

	if parsed.IsHardwareKey {
		if sigType != keyType {
			return nil, fmt.Errorf("%w: key type %q vs sig type %q", ErrSSHSIGKeyTypeMismatch, keyType, sigType)
		}
		innerSig, err := sigReader.readString()
		if err != nil || len(innerSig) == 0 {
			return nil, fmt.Errorf("%w: missing FIDO inner signature", ErrSSHSIGInvalidFormat)
		}
		flags, err := sigReader.readByte()
		if err != nil {
			return nil, fmt.Errorf("%w: missing FIDO flags byte", ErrSSHSIGInvalidFormat)
		}
		counter, err := sigReader.readUint32()
		if err != nil {
			return nil, fmt.Errorf("%w: missing FIDO counter", ErrSSHSIGInvalidFormat)
		}
		if !sigReader.eof() {
			return nil, fmt.Errorf("%w: trailing bytes in FIDO signature blob", ErrSSHSIGInvalidFormat)
		}
		parsed.innerSigRaw = append([]byte(nil), innerSig...)
		parsed.Flags = flags
		parsed.UserPresent = (flags & FIDOFlagUserPresent) != 0
		parsed.UserVerified = (flags & FIDOFlagUserVerified) != 0
		parsed.Counter = counter
	}

	return parsed, nil
}

// VerifyHardwareSSHSIG parses and cryptographically verifies an OpenSSH SSHSIG
// signature produced by a hardware FIDO2 / Secure Enclave SK key
// (sk-ssh-ed25519@openssh.com or sk-ecdsa-sha2-nistp256@openssh.com).
//
// It strictly enforces:
//   - hardware SK key type (software-only keys are rejected),
//   - exact namespace match (defaults to DefaultSSHSIGNamespace),
//   - FIDO authenticator flags UP (0x01) AND UV (0x04),
//   - optional public key allowlist, application allowlist, and minimum counter,
//   - exact OpenSSH PROTOCOL.sshsig + PROTOCOL.u2f cryptographic verification.
func VerifyHardwareSSHSIG(armored string, message []byte, opts SSHSIGVerifyOptions) (*SSHSIGVerifyResult, error) {
	parsed, err := ParseSSHSIG(armored)
	if err != nil {
		return nil, err
	}

	if !parsed.IsHardwareKey {
		return nil, fmt.Errorf("%w: got key type %q", ErrSSHSIGSoftwareKeyNotAllowed, parsed.KeyType)
	}

	wantNamespace := opts.Namespace
	if wantNamespace == "" {
		wantNamespace = DefaultSSHSIGNamespace
	}
	if parsed.Namespace != wantNamespace {
		return nil, fmt.Errorf("%w: got %q, want %q", ErrSSHSIGNamespaceMismatch, parsed.Namespace, wantNamespace)
	}

	if len(opts.AllowedPublicKeys) > 0 {
		matched := false
		for _, allowed := range opts.AllowedPublicKeys {
			if len(allowed) == len(parsed.PublicKeyBlob) &&
				subtle.ConstantTimeCompare(allowed, parsed.PublicKeyBlob) == 1 {
				matched = true
				break
			}
		}
		if !matched {
			return nil, fmt.Errorf("%w: fingerprint %s", ErrSSHSIGPublicKeyNotAllowed, parsed.PublicKeyFingerprint)
		}
	}

	if len(opts.AllowedApplications) > 0 {
		matched := false
		for _, app := range opts.AllowedApplications {
			if parsed.Application == app {
				matched = true
				break
			}
		}
		if !matched {
			return nil, fmt.Errorf("%w: %q", ErrSSHSIGApplicationNotAllowed, parsed.Application)
		}
	} else if !strings.HasPrefix(parsed.Application, "ssh:") {
		return nil, fmt.Errorf("%w: %q must start with \"ssh:\"", ErrSSHSIGApplicationNotAllowed, parsed.Application)
	}

	// Hardware assurance requires both User Presence (touch) and User Verification (PIN/biometric).
	if !parsed.UserPresent {
		return nil, fmt.Errorf("%w: flags=0x%02x", ErrSSHSIGMissingUP, parsed.Flags)
	}
	if !parsed.UserVerified {
		return nil, fmt.Errorf("%w: flags=0x%02x", ErrSSHSIGMissingUV, parsed.Flags)
	}
	if opts.MinCounter > 0 && parsed.Counter < opts.MinCounter {
		return nil, fmt.Errorf("%w: got %d, want >= %d", ErrSSHSIGCounterTooLow, parsed.Counter, opts.MinCounter)
	}

	// Construct the OpenSSH SSHSIG signed data structure:
	//   "SSHSIG" || string(namespace) || string(reserved) || string(hash_alg) || string(H(message))
	signedData, err := buildSSHSIGSignedData(parsed.Namespace, parsed.Reserved, parsed.HashAlgorithm, message)
	if err != nil {
		return nil, err
	}

	// Construct the OpenSSH PROTOCOL.u2f FIDO authenticator signed blob (69 bytes):
	//   SHA256(application) || byte(flags) || uint32(counter) || SHA256(signedData)
	fidoBlob := buildFIDOSignedBlob(parsed.Application, parsed.Flags, parsed.Counter, signedData)

	switch parsed.KeyType {
	case KeyTypeSKEd25519:
		if len(parsed.innerSigRaw) != ed25519.SignatureSize {
			return nil, fmt.Errorf("%w: invalid sk-ssh-ed25519 signature length %d", ErrSSHSIGInvalidFormat, len(parsed.innerSigRaw))
		}
		if !ed25519.Verify(parsed.ed25519Pub, fidoBlob, parsed.innerSigRaw) {
			return nil, ErrSSHSIGVerificationFailed
		}

	case KeyTypeSKECDSAP256:
		rVal, sVal, err := parseSSHECDSASignature(parsed.innerSigRaw, parsed.ecdsaPub.Curve.Params().N)
		if err != nil {
			return nil, err
		}
		digest := sha256.Sum256(fidoBlob)
		if !ecdsa.Verify(parsed.ecdsaPub, digest[:], rVal, sVal) {
			return nil, ErrSSHSIGVerificationFailed
		}

	default:
		return nil, fmt.Errorf("%w: %q", ErrSSHSIGSoftwareKeyNotAllowed, parsed.KeyType)
	}

	return &SSHSIGVerifyResult{
		KeyType:              parsed.KeyType,
		PublicKeyFingerprint: parsed.PublicKeyFingerprint,
		Namespace:            parsed.Namespace,
		HashAlgorithm:        parsed.HashAlgorithm,
		Application:          parsed.Application,
		Flags:                parsed.Flags,
		UserPresent:          parsed.UserPresent,
		UserVerified:         parsed.UserVerified,
		Counter:              parsed.Counter,
	}, nil
}

// buildSSHSIGSignedData builds the exact PROTOCOL.sshsig signed data payload:
//
//	byte[6]   "SSHSIG"
//	string    namespace
//	string    reserved
//	string    hash_algorithm
//	string    H(message)
func buildSSHSIGSignedData(namespace string, reserved []byte, hashAlg string, message []byte) ([]byte, error) {
	var msgHash []byte
	switch hashAlg {
	case "sha256":
		sum := sha256.Sum256(message)
		msgHash = sum[:]
	case "sha512":
		sum := sha512.Sum512(message)
		msgHash = sum[:]
	default:
		return nil, fmt.Errorf("%w: %q", ErrSSHSIGUnsupportedHash, hashAlg)
	}

	var buf bytes.Buffer
	buf.WriteString(sshsigMagic)
	writeSSHString(&buf, []byte(namespace))
	writeSSHString(&buf, reserved)
	writeSSHString(&buf, []byte(hashAlg))
	writeSSHString(&buf, msgHash)
	return buf.Bytes(), nil
}

// buildFIDOSignedBlob constructs the 69-byte blob signed by a FIDO2/U2F authenticator
// per OpenSSH PROTOCOL.u2f:
//
//	byte[32]  SHA256(application)
//	byte[1]   flags
//	uint32    counter (big-endian)
//	byte[32]  SHA256(data)
func buildFIDOSignedBlob(application string, flags byte, counter uint32, data []byte) []byte {
	appHash := sha256.Sum256([]byte(application))
	dataHash := sha256.Sum256(data)

	out := make([]byte, 32+1+4+32)
	copy(out[0:32], appHash[:])
	out[32] = flags
	binary.BigEndian.PutUint32(out[33:37], counter)
	copy(out[37:69], dataHash[:])
	return out
}

func parseP256Point(sec1 []byte) (*ecdsa.PublicKey, error) {
	if len(sec1) != 65 || sec1[0] != 0x04 {
		return nil, fmt.Errorf("%w: invalid uncompressed P-256 point", ErrSSHSIGInvalidFormat)
	}
	if _, err := ecdh.P256().NewPublicKey(sec1); err != nil {
		return nil, fmt.Errorf("%w: invalid P-256 public key: %v", ErrSSHSIGInvalidFormat, err)
	}
	return &ecdsa.PublicKey{
		Curve: elliptic.P256(),
		X:     new(big.Int).SetBytes(sec1[1:33]),
		Y:     new(big.Int).SetBytes(sec1[33:65]),
	}, nil
}

func parseSSHECDSASignature(raw []byte, order *big.Int) (*big.Int, *big.Int, error) {
	r := newSSHReader(raw)
	rVal, err := r.readPositiveMPInt()
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid ECDSA r: %v", ErrSSHSIGInvalidFormat, err)
	}
	sVal, err := r.readPositiveMPInt()
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid ECDSA s: %v", ErrSSHSIGInvalidFormat, err)
	}
	if !r.eof() {
		return nil, nil, fmt.Errorf("%w: trailing bytes in ECDSA signature", ErrSSHSIGInvalidFormat)
	}
	if rVal.Cmp(order) >= 0 || sVal.Cmp(order) >= 0 {
		return nil, nil, fmt.Errorf("%w: ECDSA r/s out of curve order", ErrSSHSIGInvalidFormat)
	}
	return rVal, sVal, nil
}

// PIVProof carries a PIV/CAC hardware X.509 certificate and signature over canonical payload bytes.
type PIVProof struct {
	CertificatePEM string   `json:"certificate_pem"`
	ChainPEM       []string `json:"chain_pem,omitempty"`
	Signature      []byte   `json:"signature"`
	// HashAlgorithm selects the digest for ECDSA/RSA-PSS ("sha256" default, "sha384", "sha512").
	// For Ed25519 certificates, leave empty or set "none"/"pure"/"ed25519".
	HashAlgorithm string `json:"hash_algorithm,omitempty"`
}

// PIVVerifyResult returns verified identity metadata from a PIV/CAC X.509 certificate signature.
type PIVVerifyResult struct {
	Subject      string
	Issuer       string
	SerialNumber string
	NotBefore    time.Time
	NotAfter     time.Time
	KeyAlgorithm string
	Fingerprint  string
}

// VerifyPIVX509Signature verifies an ECDSA (ASN.1 DER), Ed25519, or RSA-PSS signature
// produced by a PIV/CAC hardware X.509 certificate over payload, enforcing certificate
// validity window, end-entity leaf constraints, key usage, and trust-root verification.
func VerifyPIVX509Signature(payload []byte, proof *PIVProof, roots *x509.CertPool, intermediates *x509.CertPool, now time.Time) (*PIVVerifyResult, error) {
	if proof == nil || len(payload) == 0 || len(proof.Signature) == 0 || strings.TrimSpace(proof.CertificatePEM) == "" {
		return nil, fmt.Errorf("%w: missing certificate, payload, or signature", ErrPIVInvalidProof)
	}
	if roots == nil {
		return nil, fmt.Errorf("%w: trust roots pool is required", ErrPIVCertUntrusted)
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}

	cert, err := parseSingleCertificatePEM(proof.CertificatePEM)
	if err != nil {
		return nil, err
	}
	if cert.IsCA {
		return nil, fmt.Errorf("%w: CA certificate cannot sign as an end-entity PIV leaf", ErrPIVInvalidProof)
	}
	if now.Before(cert.NotBefore) {
		return nil, fmt.Errorf("%w: valid from %s, now %s", ErrPIVCertNotYetValid, cert.NotBefore.UTC().Format(time.RFC3339), now.UTC().Format(time.RFC3339))
	}
	if now.After(cert.NotAfter) {
		return nil, fmt.Errorf("%w: expired at %s, now %s", ErrPIVCertExpired, cert.NotAfter.UTC().Format(time.RFC3339), now.UTC().Format(time.RFC3339))
	}
	if cert.KeyUsage != 0 && (cert.KeyUsage&(x509.KeyUsageDigitalSignature|x509.KeyUsageContentCommitment)) == 0 {
		return nil, fmt.Errorf("%w: certificate lacks DigitalSignature/ContentCommitment key usage", ErrPIVInvalidProof)
	}

	var interPool *x509.CertPool
	if intermediates != nil {
		interPool = intermediates.Clone()
	} else if len(proof.ChainPEM) > 0 {
		interPool = x509.NewCertPool()
	}
	for _, pemStr := range proof.ChainPEM {
		chainCert, err := parseSingleCertificatePEM(pemStr)
		if err != nil {
			return nil, fmt.Errorf("%w: invalid intermediate certificate: %v", ErrPIVInvalidProof, err)
		}
		interPool.AddCert(chainCert)
	}

	if _, err := cert.Verify(x509.VerifyOptions{
		Roots:         roots,
		Intermediates: interPool,
		CurrentTime:   now,
		KeyUsages:     []x509.ExtKeyUsage{x509.ExtKeyUsageAny},
	}); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrPIVCertUntrusted, err)
	}

	hashAlg := strings.ToLower(strings.TrimSpace(proof.HashAlgorithm))
	var keyAlgorithm string

	switch pub := cert.PublicKey.(type) {
	case *ecdsa.PublicKey:
		if hashAlg == "" {
			hashAlg = "sha256"
		}
		_, digest, err := hashWithAlgorithm(hashAlg, payload)
		if err != nil {
			return nil, err
		}
		if !ecdsa.VerifyASN1(pub, digest, proof.Signature) {
			return nil, ErrPIVVerificationFailed
		}
		keyAlgorithm = fmt.Sprintf("ECDSA-%s", pub.Curve.Params().Name)

	case ed25519.PublicKey:
		if hashAlg != "" && hashAlg != "none" && hashAlg != "pure" && hashAlg != "ed25519" {
			return nil, fmt.Errorf("%w: unsupported Ed25519 hash algorithm %q", ErrPIVInvalidProof, proof.HashAlgorithm)
		}
		if !ed25519.Verify(pub, payload, proof.Signature) {
			return nil, ErrPIVVerificationFailed
		}
		keyAlgorithm = "Ed25519"

	case *rsa.PublicKey:
		if pub.N == nil || pub.N.BitLen() < minRSAPIVKeyBits {
			return nil, fmt.Errorf("%w: RSA key smaller than %d bits", ErrPIVUnsupportedKey, minRSAPIVKeyBits)
		}
		if hashAlg == "" {
			hashAlg = "sha256"
		}
		cryptoHash, digest, err := hashWithAlgorithm(hashAlg, payload)
		if err != nil {
			return nil, err
		}
		if err := rsa.VerifyPSS(pub, cryptoHash, digest, proof.Signature, &rsa.PSSOptions{
			SaltLength: rsa.PSSSaltLengthAuto,
		}); err != nil {
			return nil, ErrPIVVerificationFailed
		}
		keyAlgorithm = fmt.Sprintf("RSA-PSS-%d", pub.N.BitLen())

	default:
		return nil, fmt.Errorf("%w: %T", ErrPIVUnsupportedKey, cert.PublicKey)
	}

	fp := sha256.Sum256(cert.Raw)
	return &PIVVerifyResult{
		Subject:      cert.Subject.String(),
		Issuer:       cert.Issuer.String(),
		SerialNumber: cert.SerialNumber.Text(16),
		NotBefore:    cert.NotBefore.UTC(),
		NotAfter:     cert.NotAfter.UTC(),
		KeyAlgorithm: keyAlgorithm,
		Fingerprint:  hex.EncodeToString(fp[:]),
	}, nil
}

func parseSingleCertificatePEM(pemText string) (*x509.Certificate, error) {
	block, rest := pem.Decode([]byte(strings.TrimSpace(pemText)))
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, fmt.Errorf("%w: invalid PEM certificate block", ErrPIVInvalidProof)
	}
	if len(bytes.TrimSpace(rest)) != 0 {
		return nil, fmt.Errorf("%w: trailing data after PEM certificate", ErrPIVInvalidProof)
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("%w: failed to parse X.509 certificate: %v", ErrPIVInvalidProof, err)
	}
	return cert, nil
}

func hashWithAlgorithm(alg string, data []byte) (crypto.Hash, []byte, error) {
	switch alg {
	case "sha256":
		sum := sha256.Sum256(data)
		return crypto.SHA256, sum[:], nil
	case "sha384":
		sum := sha512.Sum384(data)
		return crypto.SHA384, sum[:], nil
	case "sha512":
		sum := sha512.Sum512(data)
		return crypto.SHA512, sum[:], nil
	default:
		return 0, nil, fmt.Errorf("%w: unsupported hash algorithm %q", ErrPIVInvalidProof, alg)
	}
}

// sshReader provides bounds-checked decoding of RFC 4251 SSH wire primitives.
type sshReader struct {
	data   []byte
	offset int
}

func newSSHReader(data []byte) *sshReader {
	return &sshReader{data: data}
}

func (r *sshReader) remaining() int {
	return len(r.data) - r.offset
}

func (r *sshReader) eof() bool {
	return r.offset == len(r.data)
}

func (r *sshReader) readBytes(n int) ([]byte, error) {
	if n < 0 || n > r.remaining() {
		return nil, ErrSSHSIGInvalidFormat
	}
	out := r.data[r.offset : r.offset+n]
	r.offset += n
	return out, nil
}

func (r *sshReader) readByte() (byte, error) {
	b, err := r.readBytes(1)
	if err != nil {
		return 0, err
	}
	return b[0], nil
}

func (r *sshReader) readUint32() (uint32, error) {
	b, err := r.readBytes(4)
	if err != nil {
		return 0, err
	}
	return binary.BigEndian.Uint32(b), nil
}

func (r *sshReader) readString() ([]byte, error) {
	n, err := r.readUint32()
	if err != nil {
		return nil, err
	}
	if uint64(n) > uint64(r.remaining()) {
		return nil, ErrSSHSIGInvalidFormat
	}
	return r.readBytes(int(n))
}

func (r *sshReader) readPositiveMPInt() (*big.Int, error) {
	b, err := r.readString()
	if err != nil {
		return nil, err
	}
	if len(b) == 0 {
		return nil, errors.New("zero mpint")
	}
	if b[0]&0x80 != 0 {
		return nil, errors.New("negative mpint")
	}
	if len(b) > 1 && b[0] == 0x00 && b[1]&0x80 == 0 {
		return nil, errors.New("non-canonical leading zero in mpint")
	}
	v := new(big.Int).SetBytes(b)
	if v.Sign() <= 0 {
		return nil, errors.New("non-positive mpint")
	}
	return v, nil
}

func writeSSHString(buf *bytes.Buffer, b []byte) {
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], uint32(len(b)))
	buf.Write(lenBuf[:])
	buf.Write(b)
}
