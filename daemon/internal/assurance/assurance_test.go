package assurance

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/digest"
)

// --- Synthetic OpenSSH SSHSIG builders for tests ---

func encodeSSHMPInt(v *big.Int) []byte {
	if v.Sign() == 0 {
		return nil
	}
	b := v.Bytes()
	if b[0]&0x80 != 0 {
		out := make([]byte, len(b)+1)
		copy(out[1:], b)
		return out
	}
	return b
}

func buildSKEd25519PublicKeyBlob(pub ed25519.PublicKey, application string) []byte {
	var buf bytes.Buffer
	writeSSHString(&buf, []byte(KeyTypeSKEd25519))
	writeSSHString(&buf, pub)
	writeSSHString(&buf, []byte(application))
	return buf.Bytes()
}

func buildSKECDSAP256PublicKeyBlob(pub *ecdsa.PublicKey, application string) []byte {
	sec1 := make([]byte, 65)
	sec1[0] = 0x04
	pub.X.FillBytes(sec1[1:33])
	pub.Y.FillBytes(sec1[33:65])

	var buf bytes.Buffer
	writeSSHString(&buf, []byte(KeyTypeSKECDSAP256))
	writeSSHString(&buf, []byte("nistp256"))
	writeSSHString(&buf, sec1)
	writeSSHString(&buf, []byte(application))
	return buf.Bytes()
}

func buildSoftwareEd25519PublicKeyBlob(pub ed25519.PublicKey) []byte {
	var buf bytes.Buffer
	writeSSHString(&buf, []byte("ssh-ed25519"))
	writeSSHString(&buf, pub)
	return buf.Bytes()
}

func armorSSHSIG(pubKeyBlob []byte, namespace string, reserved []byte, hashAlg string, sigBlob []byte) string {
	var body bytes.Buffer
	body.WriteString(sshsigMagic)
	var ver [4]byte
	binary.BigEndian.PutUint32(ver[:], SSHSIGVersion)
	body.Write(ver[:])
	writeSSHString(&body, pubKeyBlob)
	writeSSHString(&body, []byte(namespace))
	writeSSHString(&body, reserved)
	writeSSHString(&body, []byte(hashAlg))
	writeSSHString(&body, sigBlob)

	return string(pem.EncodeToMemory(&pem.Block{
		Type:  sshsigPEMType,
		Bytes: body.Bytes(),
	}))
}

func signSyntheticSKEd25519SSHSIG(t *testing.T, priv ed25519.PrivateKey, application, namespace, hashAlg string, flags byte, counter uint32, message []byte) (string, []byte) {
	t.Helper()
	pub := priv.Public().(ed25519.PublicKey)
	pubBlob := buildSKEd25519PublicKeyBlob(pub, application)

	signedData, err := buildSSHSIGSignedData(namespace, nil, hashAlg, message)
	if err != nil {
		t.Fatalf("buildSSHSIGSignedData: %v", err)
	}
	fidoBlob := buildFIDOSignedBlob(application, flags, counter, signedData)
	rawSig := ed25519.Sign(priv, fidoBlob)

	var sigBuf bytes.Buffer
	writeSSHString(&sigBuf, []byte(KeyTypeSKEd25519))
	writeSSHString(&sigBuf, rawSig)
	sigBuf.WriteByte(flags)
	var ctr [4]byte
	binary.BigEndian.PutUint32(ctr[:], counter)
	sigBuf.Write(ctr[:])

	return armorSSHSIG(pubBlob, namespace, nil, hashAlg, sigBuf.Bytes()), pubBlob
}

func signSyntheticSKECDSAP256SSHSIG(t *testing.T, priv *ecdsa.PrivateKey, application, namespace, hashAlg string, flags byte, counter uint32, message []byte) (string, []byte) {
	t.Helper()
	pubBlob := buildSKECDSAP256PublicKeyBlob(&priv.PublicKey, application)

	signedData, err := buildSSHSIGSignedData(namespace, nil, hashAlg, message)
	if err != nil {
		t.Fatalf("buildSSHSIGSignedData: %v", err)
	}
	fidoBlob := buildFIDOSignedBlob(application, flags, counter, signedData)
	sum := sha256.Sum256(fidoBlob)
	rVal, sVal, err := ecdsa.Sign(rand.Reader, priv, sum[:])
	if err != nil {
		t.Fatalf("ecdsa.Sign: %v", err)
	}

	var inner bytes.Buffer
	writeSSHString(&inner, encodeSSHMPInt(rVal))
	writeSSHString(&inner, encodeSSHMPInt(sVal))

	var sigBuf bytes.Buffer
	writeSSHString(&sigBuf, []byte(KeyTypeSKECDSAP256))
	writeSSHString(&sigBuf, inner.Bytes())
	sigBuf.WriteByte(flags)
	var ctr [4]byte
	binary.BigEndian.PutUint32(ctr[:], counter)
	sigBuf.Write(ctr[:])

	return armorSSHSIG(pubBlob, namespace, nil, hashAlg, sigBuf.Bytes()), pubBlob
}

func signSyntheticSoftwareEd25519SSHSIG(t *testing.T, priv ed25519.PrivateKey, namespace, hashAlg string, message []byte) string {
	t.Helper()
	pub := priv.Public().(ed25519.PublicKey)
	pubBlob := buildSoftwareEd25519PublicKeyBlob(pub)

	signedData, err := buildSSHSIGSignedData(namespace, nil, hashAlg, message)
	if err != nil {
		t.Fatalf("buildSSHSIGSignedData: %v", err)
	}
	rawSig := ed25519.Sign(priv, signedData)

	var sigBuf bytes.Buffer
	writeSSHString(&sigBuf, []byte("ssh-ed25519"))
	writeSSHString(&sigBuf, rawSig)

	return armorSSHSIG(pubBlob, namespace, nil, hashAlg, sigBuf.Bytes())
}

func samplePayload(now time.Time) CanonicalDecisionPayload {
	return CanonicalDecisionPayload{
		WorkID:            "work-01JABC1234",
		Revision:          "rev-7",
		DeliverableSHA256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
		VerdictDigest:     "4a44dc15364204a80fe80e9039455cc1608281820fe2b24f1e5233ade6af1dd5",
		ActionClass:       ActionAcceptWork,
		Nonce:             "nonce-9f8e7d6c5b4a",
		IssuedAt:          now.Add(-1 * time.Minute),
		ExpiresAt:         now.Add(5 * time.Minute),
	}
}

// --- CanonicalDecisionPayload Tests ---

func TestCanonicalDecisionPayloadDeterminismAndDigestCompatibility(t *testing.T) {
	utcNow := time.Date(2026, 12, 10, 14, 30, 0, 0, time.UTC)
	pst := time.FixedZone("PST", -8*3600)

	pUTC := samplePayload(utcNow)
	pPST := pUTC
	pPST.IssuedAt = pUTC.IssuedAt.In(pst)
	pPST.ExpiresAt = pUTC.ExpiresAt.In(pst)

	b1, err := pUTC.CanonicalBytes()
	if err != nil {
		t.Fatalf("pUTC.CanonicalBytes: %v", err)
	}
	b2, err := pPST.CanonicalBytes()
	if err != nil {
		t.Fatalf("pPST.CanonicalBytes: %v", err)
	}
	if !bytes.Equal(b1, b2) {
		t.Fatalf("canonical bytes differ across timezones:\n  UTC: %s\n  PST: %s", b1, b2)
	}

	d1, err := pUTC.Digest()
	if err != nil {
		t.Fatalf("pUTC.Digest: %v", err)
	}
	refDigest, err := digest.CanonicalSHA256(b1)
	if err != nil {
		t.Fatalf("digest.CanonicalSHA256: %v", err)
	}
	if d1 != refDigest {
		t.Fatalf("payload digest %q != digest.CanonicalSHA256 %q", d1, refDigest)
	}
}

// --- Hardware SSHSIG Tests ---

func TestHardwareSSHSIG_SKEd25519_EndToEnd(t *testing.T) {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("ed25519.GenerateKey: %v", err)
	}
	msg := []byte(`{"decision":"approve","work_id":"work-1"}`)

	for _, hashAlg := range []string{"sha256", "sha512"} {
		t.Run("valid_"+hashAlg, func(t *testing.T) {
			armored, pubBlob := signSyntheticSKEd25519SSHSIG(
				t, priv, "ssh:", DefaultSSHSIGNamespace, hashAlg,
				FIDOFlagUserPresent|FIDOFlagUserVerified, 42, msg,
			)
			res, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{
				AllowedPublicKeys: [][]byte{pubBlob},
				MinCounter:        10,
			})
			if err != nil {
				t.Fatalf("VerifyHardwareSSHSIG failed: %v", err)
			}
			if res.KeyType != KeyTypeSKEd25519 || !res.UserPresent || !res.UserVerified || res.Counter != 42 {
				t.Fatalf("unexpected result: %+v", res)
			}
			if res.PublicKeyFingerprint != SSHPublicKeyFingerprint(pubBlob) {
				t.Fatalf("fingerprint mismatch: got %q", res.PublicKeyFingerprint)
			}
		})
	}

	t.Run("missing_UV_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent, 43, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGMissingUV) {
			t.Fatalf("want ErrSSHSIGMissingUV, got %v", err)
		}
	})

	t.Run("missing_UP_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserVerified, 44, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGMissingUP) {
			t.Fatalf("want ErrSSHSIGMissingUP, got %v", err)
		}
	})

	t.Run("wrong_namespace_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", "git", "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 45, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGNamespaceMismatch) {
			t.Fatalf("want ErrSSHSIGNamespaceMismatch, got %v", err)
		}
	})

	t.Run("tampered_payload_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 46, msg,
		)
		tampered := []byte(`{"decision":"approve","work_id":"work-2"}`)
		_, err := VerifyHardwareSSHSIG(armored, tampered, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGVerificationFailed) {
			t.Fatalf("want ErrSSHSIGVerificationFailed, got %v", err)
		}
	})

	t.Run("software_only_ed25519_rejected", func(t *testing.T) {
		armored := signSyntheticSoftwareEd25519SSHSIG(t, priv, DefaultSSHSIGNamespace, "sha256", msg)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGSoftwareKeyNotAllowed) {
			t.Fatalf("want ErrSSHSIGSoftwareKeyNotAllowed, got %v", err)
		}
	})

	t.Run("unpinned_public_key_rejected", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 47, msg,
		)
		otherPub, _, _ := ed25519.GenerateKey(rand.Reader)
		otherBlob := buildSKEd25519PublicKeyBlob(otherPub, "ssh:")
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{
			AllowedPublicKeys: [][]byte{otherBlob},
		})
		if !errors.Is(err, ErrSSHSIGPublicKeyNotAllowed) {
			t.Fatalf("want ErrSSHSIGPublicKeyNotAllowed, got %v", err)
		}
	})

	t.Run("counter_below_minimum_rejected", func(t *testing.T) {
		armored, _ := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 5, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{MinCounter: 6})
		if !errors.Is(err, ErrSSHSIGCounterTooLow) {
			t.Fatalf("want ErrSSHSIGCounterTooLow, got %v", err)
		}
	})
}

func TestHardwareSSHSIG_SKECDSAP256_EndToEnd(t *testing.T) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("ecdsa.GenerateKey: %v", err)
	}
	msg := []byte(`{"decision":"policy-change","work_id":"work-ecdsa"}`)

	for _, hashAlg := range []string{"sha256", "sha512"} {
		t.Run("valid_"+hashAlg, func(t *testing.T) {
			armored, pubBlob := signSyntheticSKECDSAP256SSHSIG(
				t, priv, "ssh:controlrod", DefaultSSHSIGNamespace, hashAlg,
				FIDOFlagUserPresent|FIDOFlagUserVerified, 99, msg,
			)
			res, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{
				AllowedPublicKeys:   [][]byte{pubBlob},
				AllowedApplications: []string{"ssh:controlrod"},
			})
			if err != nil {
				t.Fatalf("VerifyHardwareSSHSIG failed: %v", err)
			}
			if res.KeyType != KeyTypeSKECDSAP256 || !res.UserPresent || !res.UserVerified || res.Counter != 99 {
				t.Fatalf("unexpected result: %+v", res)
			}
		})
	}

	t.Run("missing_UV_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKECDSAP256SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent, 100, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGMissingUV) {
			t.Fatalf("want ErrSSHSIGMissingUV, got %v", err)
		}
	})

	t.Run("missing_UP_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKECDSAP256SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserVerified, 101, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGMissingUP) {
			t.Fatalf("want ErrSSHSIGMissingUP, got %v", err)
		}
	})

	t.Run("tampered_payload_fails", func(t *testing.T) {
		armored, _ := signSyntheticSKECDSAP256SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 102, msg,
		)
		_, err := VerifyHardwareSSHSIG(armored, []byte("tampered"), SSHSIGVerifyOptions{})
		if !errors.Is(err, ErrSSHSIGVerificationFailed) {
			t.Fatalf("want ErrSSHSIGVerificationFailed, got %v", err)
		}
	})
}

// TestHardwareSSHSIG_OpenSSHInterop cross-verifies our synthetic FIDO/SK SSHSIG
// signatures against the real ssh-keygen -Y verify binary when available on PATH,
// proving wire-format parity with OpenSSH PROTOCOL.sshsig and PROTOCOL.u2f.
func TestHardwareSSHSIG_OpenSSHInterop(t *testing.T) {
	sshKeygen, err := exec.LookPath("ssh-keygen")
	if err != nil {
		t.Skip("ssh-keygen not installed; skipping OpenSSH interop test")
	}

	msg := []byte(`{"action_class":"policy-change","work_id":"interop-test"}`)
	tmpDir := t.TempDir()

	verifyWithOpenSSH := func(t *testing.T, keyType string, pubBlob []byte, armored string) {
		t.Helper()
		allowedFile := filepath.Join(tmpDir, keyType+".allowed")
		sigFile := filepath.Join(tmpDir, keyType+".sig")
		line := "approver@controlrod.dev " + keyType + " " + base64.StdEncoding.EncodeToString(pubBlob) + "\n"
		if err := os.WriteFile(allowedFile, []byte(line), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(sigFile, []byte(armored), 0o600); err != nil {
			t.Fatal(err)
		}

		cmd := exec.Command(
			sshKeygen, "-Y", "verify",
			"-f", allowedFile,
			"-I", "approver@controlrod.dev",
			"-n", DefaultSSHSIGNamespace,
			"-s", sigFile,
		)
		cmd.Stdin = bytes.NewReader(msg)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("ssh-keygen -Y verify failed for %s: %v\noutput: %s", keyType, err, out)
		}
	}

	t.Run("sk-ssh-ed25519", func(t *testing.T) {
		_, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		armored, pubBlob := signSyntheticSKEd25519SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha512",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 7, msg,
		)
		if _, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{}); err != nil {
			t.Fatalf("Go VerifyHardwareSSHSIG failed: %v", err)
		}
		verifyWithOpenSSH(t, KeyTypeSKEd25519, pubBlob, armored)
	})

	t.Run("sk-ecdsa-sha2-nistp256", func(t *testing.T) {
		priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		armored, pubBlob := signSyntheticSKECDSAP256SSHSIG(
			t, priv, "ssh:", DefaultSSHSIGNamespace, "sha256",
			FIDOFlagUserPresent|FIDOFlagUserVerified, 8, msg,
		)
		if _, err := VerifyHardwareSSHSIG(armored, msg, SSHSIGVerifyOptions{}); err != nil {
			t.Fatalf("Go VerifyHardwareSSHSIG failed: %v", err)
		}
		verifyWithOpenSSH(t, KeyTypeSKECDSAP256, pubBlob, armored)
	})
}

// --- PIV X.509 Certificate Signing & Verification Tests ---

type testPKI struct {
	caCert    *x509.Certificate
	caKey     crypto.Signer
	caPool    *x509.CertPool
	caCertPEM string
}

func newTestCA(t *testing.T, cn string, now time.Time) *testPKI {
	t.Helper()
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: cn, Organization: []string{"Control Rod Test PKI"}},
		NotBefore:             now.Add(-24 * time.Hour),
		NotAfter:              now.Add(365 * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, caKey.Public(), caKey)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(cert)
	pemStr := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	return &testPKI{caCert: cert, caKey: caKey, caPool: pool, caCertPEM: pemStr}
}

func (p *testPKI) issueLeaf(t *testing.T, cn string, pub crypto.PublicKey, notBefore, notAfter time.Time) string {
	t.Helper()
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(100),
		Subject:               pkix.Name{CommonName: cn, Organization: []string{"Control Rod Engineers"}},
		NotBefore:             notBefore,
		NotAfter:              notAfter,
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageContentCommitment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
		IsCA:                  false,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, p.caCert, pub, p.caKey)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func TestPIVX509Signature_EndToEnd(t *testing.T) {
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	trustedCA := newTestCA(t, "Enterprise PIV Root CA", now)
	untrustedCA := newTestCA(t, "Rogue CA", now)
	payload := []byte(`{"action_class":"policy-change","work_id":"piv-work-1"}`)

	t.Run("valid_ecdsa_p256_passes", func(t *testing.T) {
		leafKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		leafPEM := trustedCA.issueLeaf(t, "alice.piv@example.mil", leafKey.Public(), now.Add(-time.Hour), now.Add(24*time.Hour))
		sum := sha256.Sum256(payload)
		sig, err := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])
		if err != nil {
			t.Fatal(err)
		}
		res, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
			HashAlgorithm:  "sha256",
		}, trustedCA.caPool, nil, now)
		if err != nil {
			t.Fatalf("VerifyPIVX509Signature failed: %v", err)
		}
		if res.KeyAlgorithm != "ECDSA-P-256" || res.Fingerprint == "" {
			t.Fatalf("unexpected PIV result: %+v", res)
		}
	})

	t.Run("valid_ed25519_passes", func(t *testing.T) {
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		leafPEM := trustedCA.issueLeaf(t, "bob.piv@example.mil", pub, now.Add(-time.Hour), now.Add(24*time.Hour))
		sig := ed25519.Sign(priv, payload)
		res, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if err != nil {
			t.Fatalf("VerifyPIVX509Signature Ed25519 failed: %v", err)
		}
		if res.KeyAlgorithm != "Ed25519" {
			t.Fatalf("unexpected KeyAlgorithm: %q", res.KeyAlgorithm)
		}
	})

	t.Run("valid_rsa_pss_2048_passes", func(t *testing.T) {
		leafKey, err := rsa.GenerateKey(rand.Reader, 2048)
		if err != nil {
			t.Fatal(err)
		}
		leafPEM := trustedCA.issueLeaf(t, "carol.piv@example.mil", leafKey.Public(), now.Add(-time.Hour), now.Add(24*time.Hour))
		sum := sha256.Sum256(payload)
		sig, err := rsa.SignPSS(rand.Reader, leafKey, crypto.SHA256, sum[:], &rsa.PSSOptions{
			SaltLength: rsa.PSSSaltLengthEqualsHash,
		})
		if err != nil {
			t.Fatal(err)
		}
		res, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
			HashAlgorithm:  "sha256",
		}, trustedCA.caPool, nil, now)
		if err != nil {
			t.Fatalf("VerifyPIVX509Signature RSA-PSS failed: %v", err)
		}
		if res.KeyAlgorithm != "RSA-PSS-2048" {
			t.Fatalf("unexpected KeyAlgorithm: %q", res.KeyAlgorithm)
		}
	})

	t.Run("untrusted_CA_fails", func(t *testing.T) {
		leafKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		leafPEM := untrustedCA.issueLeaf(t, "mallory@rogue.invalid", leafKey.Public(), now.Add(-time.Hour), now.Add(24*time.Hour))
		sum := sha256.Sum256(payload)
		sig, _ := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])
		_, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if !errors.Is(err, ErrPIVCertUntrusted) {
			t.Fatalf("want ErrPIVCertUntrusted, got %v", err)
		}
	})

	t.Run("expired_cert_fails", func(t *testing.T) {
		leafKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		leafPEM := trustedCA.issueLeaf(t, "expired.piv@example.mil", leafKey.Public(), now.Add(-48*time.Hour), now.Add(-time.Minute))
		sum := sha256.Sum256(payload)
		sig, _ := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])
		_, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if !errors.Is(err, ErrPIVCertExpired) {
			t.Fatalf("want ErrPIVCertExpired, got %v", err)
		}
	})

	t.Run("not_yet_valid_cert_fails", func(t *testing.T) {
		leafKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		leafPEM := trustedCA.issueLeaf(t, "future.piv@example.mil", leafKey.Public(), now.Add(time.Hour), now.Add(48*time.Hour))
		sum := sha256.Sum256(payload)
		sig, _ := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])
		_, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if !errors.Is(err, ErrPIVCertNotYetValid) {
			t.Fatalf("want ErrPIVCertNotYetValid, got %v", err)
		}
	})

	t.Run("tampered_payload_fails", func(t *testing.T) {
		leafKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		leafPEM := trustedCA.issueLeaf(t, "alice.piv@example.mil", leafKey.Public(), now.Add(-time.Hour), now.Add(24*time.Hour))
		sum := sha256.Sum256(payload)
		sig, _ := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])
		_, err := VerifyPIVX509Signature([]byte(`{"tampered":true}`), &PIVProof{
			CertificatePEM: leafPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if !errors.Is(err, ErrPIVVerificationFailed) {
			t.Fatalf("want ErrPIVVerificationFailed, got %v", err)
		}
	})

	t.Run("ca_cert_as_leaf_rejected", func(t *testing.T) {
		sum := sha256.Sum256(payload)
		sig, _ := ecdsa.SignASN1(rand.Reader, trustedCA.caKey.(*ecdsa.PrivateKey), sum[:])
		_, err := VerifyPIVX509Signature(payload, &PIVProof{
			CertificatePEM: trustedCA.caCertPEM,
			Signature:      sig,
		}, trustedCA.caPool, nil, now)
		if !errors.Is(err, ErrPIVInvalidProof) {
			t.Fatalf("want ErrPIVInvalidProof, got %v", err)
		}
	})
}

// --- VerifyEnvelope End-to-End Tests ---

func TestVerifyEnvelope_AllLevelsAndFailures(t *testing.T) {
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	payload := samplePayload(now)
	canonical, err := payload.CanonicalBytes()
	if err != nil {
		t.Fatal(err)
	}
	payloadDigest, err := payload.Digest()
	if err != nil {
		t.Fatal(err)
	}

	_, skPriv, _ := ed25519.GenerateKey(rand.Reader)
	armored, pubBlob := signSyntheticSKEd25519SSHSIG(
		t, skPriv, "ssh:", DefaultSSHSIGNamespace, "sha256",
		FIDOFlagUserPresent|FIDOFlagUserVerified, 12, canonical,
	)

	makeHardwareEnv := func() *AssuranceEnvelope {
		return &AssuranceEnvelope{
			Version:       EnvelopeVersionV1,
			Level:         LevelHardwareSSHSIG,
			Payload:       payload,
			PayloadDigest: payloadDigest,
			SignerID:      "engineer@flyfission.dev",
			Proof: AssuranceProof{
				SSHSIG: &SSHSIGProof{ArmoredSignature: armored},
			},
		}
	}

	t.Run("valid_hardware_sshsig_envelope", func(t *testing.T) {
		res, err := VerifyEnvelope(makeHardwareEnv(), VerifyOptions{
			Now:                   now,
			ExpectedNonce:         payload.Nonce,
			ExpectedPayloadDigest: payloadDigest,
			ExpectedWorkID:        payload.WorkID,
			ExpectedActionClass:   payload.ActionClass,
			MinLevel:              LevelHardwareSSHSIG,
			RequireStepUp:         true,
			SSHSIG: SSHSIGVerifyOptions{
				AllowedPublicKeys: [][]byte{pubBlob},
			},
		})
		if err != nil {
			t.Fatalf("VerifyEnvelope failed: %v", err)
		}
		if res.Level != LevelHardwareSSHSIG || res.SSHSIG == nil || !res.SSHSIG.UserVerified {
			t.Fatalf("unexpected verification result: %+v", res)
		}
	})

	t.Run("expired_timestamp_rejected", func(t *testing.T) {
		_, err := VerifyEnvelope(makeHardwareEnv(), VerifyOptions{
			Now:           payload.ExpiresAt.Add(time.Second),
			ExpectedNonce: payload.Nonce,
			MinLevel:      LevelHardwareSSHSIG,
		})
		if !errors.Is(err, ErrExpired) {
			t.Fatalf("want ErrExpired, got %v", err)
		}
	})

	t.Run("not_yet_valid_timestamp_rejected", func(t *testing.T) {
		_, err := VerifyEnvelope(makeHardwareEnv(), VerifyOptions{
			Now:           payload.IssuedAt.Add(-time.Second),
			ExpectedNonce: payload.Nonce,
			MinLevel:      LevelHardwareSSHSIG,
		})
		if !errors.Is(err, ErrNotYetValid) {
			t.Fatalf("want ErrNotYetValid, got %v", err)
		}
	})

	t.Run("nonce_mismatch_rejected", func(t *testing.T) {
		_, err := VerifyEnvelope(makeHardwareEnv(), VerifyOptions{
			Now:           now,
			ExpectedNonce: "different-nonce",
			MinLevel:      LevelHardwareSSHSIG,
		})
		if !errors.Is(err, ErrNonceMismatch) {
			t.Fatalf("want ErrNonceMismatch, got %v", err)
		}
	})

	t.Run("digest_mismatch_rejected", func(t *testing.T) {
		env := makeHardwareEnv()
		env.PayloadDigest = "0000000000000000000000000000000000000000000000000000000000000000"
		_, err := VerifyEnvelope(env, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			MinLevel:      LevelHardwareSSHSIG,
		})
		if !errors.Is(err, ErrDigestMismatch) {
			t.Fatalf("want ErrDigestMismatch, got %v", err)
		}
	})

	t.Run("session_rejected_when_step_up_required", func(t *testing.T) {
		sessionEnv := &AssuranceEnvelope{
			Version:       EnvelopeVersionV1,
			Level:         LevelSession,
			Payload:       payload,
			PayloadDigest: payloadDigest,
			SignerID:      "engineer@flyfission.dev",
			Proof: AssuranceProof{
				Session: &SessionProof{
					SessionID:       "sess-123",
					Principal:       "engineer@flyfission.dev",
					AuthMethod:      "os-session",
					AuthenticatedAt: now.Add(-10 * time.Minute),
				},
			},
		}
		// Passes for session minimum:
		if _, err := VerifyEnvelope(sessionEnv, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			MinLevel:      LevelSession,
		}); err != nil {
			t.Fatalf("expected session envelope to pass MinLevel=session, got %v", err)
		}
		// Fails when step-up is required:
		if _, err := VerifyEnvelope(sessionEnv, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			RequireStepUp: true,
		}); !errors.Is(err, ErrInsufficientAssurance) {
			t.Fatalf("want ErrInsufficientAssurance, got %v", err)
		}
	})

	t.Run("valid_webauthn_envelope", func(t *testing.T) {
		waKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		pkixBytes, err := x509.MarshalPKIXPublicKey(&waKey.PublicKey)
		if err != nil {
			t.Fatal(err)
		}
		rpid := "controlrod.local"
		rpidHash := sha256.Sum256([]byte(rpid))
		authData := make([]byte, 37)
		copy(authData[0:32], rpidHash[:])
		authData[32] = FIDOFlagUserPresent | FIDOFlagUserVerified
		binary.BigEndian.PutUint32(authData[33:37], 1)

		digestRaw, _ := payload.DigestBytes()
		clientData, _ := json.Marshal(webAuthnClientData{
			Type:      "webauthn.get",
			Challenge: base64.RawURLEncoding.EncodeToString(digestRaw[:]),
			Origin:    "https://controlrod.local",
		})
		cdHash := sha256.Sum256(clientData)
		signed := append(append([]byte(nil), authData...), cdHash[:]...)
		sigSum := sha256.Sum256(signed)
		sig, err := ecdsa.SignASN1(rand.Reader, waKey, sigSum[:])
		if err != nil {
			t.Fatal(err)
		}

		waEnv := &AssuranceEnvelope{
			Version:       EnvelopeVersionV1,
			Level:         LevelWebAuthn,
			Payload:       payload,
			PayloadDigest: payloadDigest,
			SignerID:      "engineer@flyfission.dev",
			Proof: AssuranceProof{
				WebAuthn: &WebAuthnProof{
					CredentialID:      "cred-1",
					RPID:              rpid,
					AuthenticatorData: authData,
					ClientDataJSON:    clientData,
					Signature:         sig,
					PublicKeyPKIX:     pkixBytes,
				},
			},
		}
		if _, err := VerifyEnvelope(waEnv, VerifyOptions{
			Now:                  now,
			ExpectedNonce:        payload.Nonce,
			MinLevel:             LevelWebAuthn,
			RequireStepUp:        true,
			WebAuthnExpectedRPID: rpid,
		}); err != nil {
			t.Fatalf("VerifyEnvelope webauthn failed: %v", err)
		}
	})

	t.Run("valid_piv_envelope", func(t *testing.T) {
		ca := newTestCA(t, "Gov PIV CA", now)
		leafKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		leafPEM := ca.issueLeaf(t, "approver@agency.gov", leafKey.Public(), now.Add(-time.Hour), now.Add(24*time.Hour))
		sum := sha256.Sum256(canonical)
		sig, _ := ecdsa.SignASN1(rand.Reader, leafKey, sum[:])

		pivEnv := &AssuranceEnvelope{
			Version:       EnvelopeVersionV1,
			Level:         LevelEnterprisePIV,
			Payload:       payload,
			PayloadDigest: payloadDigest,
			SignerID:      "approver@agency.gov",
			Proof: AssuranceProof{
				PIV: &PIVProof{
					CertificatePEM: leafPEM,
					Signature:      sig,
				},
			},
		}
		res, err := VerifyEnvelope(pivEnv, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			MinLevel:      LevelEnterprisePIV,
			RequireStepUp: true,
			PIVRoots:      ca.caPool,
		})
		if err != nil {
			t.Fatalf("VerifyEnvelope PIV failed: %v", err)
		}
		if res.PIV == nil || res.PIV.KeyAlgorithm != "ECDSA-P-256" {
			t.Fatalf("unexpected PIV verification result: %+v", res.PIV)
		}
	})

	t.Run("enterprise_idp_requires_verifier", func(t *testing.T) {
		idpEnv := &AssuranceEnvelope{
			Version:       EnvelopeVersionV1,
			Level:         LevelEnterpriseIDP,
			Payload:       payload,
			PayloadDigest: payloadDigest,
			SignerID:      "approver@corp.example",
			Proof: AssuranceProof{
				EnterpriseIDP: &EnterpriseIDPProof{
					Issuer:       "https://idp.corp.example",
					Subject:      "user-1",
					Audience:     "control-rod",
					AMR:          []string{"mfa", "hwk"},
					AuthTime:     now.Add(-2 * time.Minute),
					Nonce:        payload.Nonce,
					RawAssertion: "eyJhbGciOiJFUzI1NiJ9.payload.sig",
				},
			},
		}
		// Without verifier -> fail closed.
		if _, err := VerifyEnvelope(idpEnv, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			RequireStepUp: true,
		}); !errors.Is(err, ErrInvalidVerifyOptions) {
			t.Fatalf("want ErrInvalidVerifyOptions when EnterpriseIDPVerifier missing, got %v", err)
		}
		// With verifier -> passes.
		if _, err := VerifyEnvelope(idpEnv, VerifyOptions{
			Now:           now,
			ExpectedNonce: payload.Nonce,
			RequireStepUp: true,
			EnterpriseIDPVerifier: func(_ []byte, _ string, _ *EnterpriseIDPProof, _ time.Time) error {
				return nil
			},
		}); err != nil {
			t.Fatalf("VerifyEnvelope enterprise-idp with verifier failed: %v", err)
		}
	})
}

// --- EvaluateStakes Truth Table Tests ---

func TestEvaluateStakes_TruthTable(t *testing.T) {
	defaultPolicy := StakesPolicy{
		AssuranceLevel: LevelSession,
		PolicyFloor:    LevelSession,
	}

	stepUpLevels := []AssuranceLevel{
		LevelWebAuthn,
		LevelHardwareSSHSIG,
		LevelEnterpriseIDP,
		LevelEnterprisePIV,
	}

	cases := []struct {
		name          string
		policy        StakesPolicy
		req           ActionRequest
		wantStepUp    bool
		wantMinLevel  AssuranceLevel
		wantAllowed   bool
		wantAllowList []AssuranceLevel
	}{
		{
			name:   "reversible_local_edit_internal_general_zero_friction",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:   false,
			wantMinLevel: LevelSession,
			wantAllowed:  true,
		},
		{
			name:   "reversible_pr_open_public_general_zero_friction",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionPROpen,
				Reversibility:  ReversibilityReversible,
				DataLane:       LanePublic,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:   false,
			wantMinLevel: LevelSession,
			wantAllowed:  true,
		},
		{
			name:   "reversible_accept_work_internal_general_session_ok",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionAcceptWork,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:   false,
			wantMinLevel: LevelSession,
			wantAllowed:  true,
		},
		{
			name:   "reversible_local_edit_material_zero_friction",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeMaterial,
				PresentedLevel: LevelSession,
			},
			wantStepUp:   false,
			wantMinLevel: LevelSession,
			wantAllowed:  true,
		},
		{
			name:   "accept_work_material_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionAcceptWork,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeMaterial,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "policy_change_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionPolicyChange,
				Reversibility:  ReversibilityReversible,
				DataLane:       LanePublic,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "override_checker_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionOverrideChecker,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelHardwareSSHSIG,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   true,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "lane_downgrade_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLaneDowngrade,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelWebAuthn,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   true,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "scram_restart_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionSCRAMRestart,
				Reversibility:  ReversibilityBounded,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelEnterpriseIDP,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   true,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "spillage_purge_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionSpillagePurge,
				Reversibility:  ReversibilityIrreversible,
				DataLane:       LaneRestricted,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelEnterprisePIV,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   true,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "irreversible_local_edit_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityIrreversible,
				DataLane:       LanePublic,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "restricted_lane_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneRestricted,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "export_controlled_lane_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionPROpen,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneExportControlled,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name:   "safety_grade_always_requires_step_up",
			policy: defaultPolicy,
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityReversible,
				DataLane:       LanePublic,
				ProjectGrade:   GradeSafety,
				PresentedLevel: LevelSession,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterpriseIDP,
			wantAllowed:   false,
			wantAllowList: stepUpLevels,
		},
		{
			name: "policy_floor_hardware_overrides_session_default",
			policy: StakesPolicy{
				AssuranceLevel: LevelSession,
				PolicyFloor:    LevelHardwareSSHSIG,
			},
			req: ActionRequest{
				ActionClass:    ActionLocalEdit,
				Reversibility:  ReversibilityReversible,
				DataLane:       LanePublic,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelEnterpriseIDP,
			},
			wantStepUp:   true,
			wantMinLevel: LevelHardwareSSHSIG,
			wantAllowed:  false,
		},
		{
			name: "policy_floor_piv_only_accepts_piv",
			policy: StakesPolicy{
				AssuranceLevel: LevelSession,
				PolicyFloor:    LevelEnterprisePIV,
			},
			req: ActionRequest{
				ActionClass:    ActionAcceptWork,
				Reversibility:  ReversibilityReversible,
				DataLane:       LaneInternal,
				ProjectGrade:   GradeGeneral,
				PresentedLevel: LevelHardwareSSHSIG,
			},
			wantStepUp:    true,
			wantMinLevel:  LevelEnterprisePIV,
			wantAllowed:   false,
			wantAllowList: []AssuranceLevel{LevelEnterprisePIV},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dec, err := EvaluateStakes(tc.policy, tc.req)
			if err != nil {
				t.Fatalf("EvaluateStakes unexpected error: %v", err)
			}
			if dec.RequireStepUp != tc.wantStepUp {
				t.Errorf("RequireStepUp: got %v, want %v (reasons=%v)", dec.RequireStepUp, tc.wantStepUp, dec.Reasons)
			}
			if dec.MinimumLevel != tc.wantMinLevel {
				t.Errorf("MinimumLevel: got %q, want %q", dec.MinimumLevel, tc.wantMinLevel)
			}
			if dec.Allowed != tc.wantAllowed {
				t.Errorf("Allowed: got %v, want %v (presented=%q, allowed=%v)", dec.Allowed, tc.wantAllowed, tc.req.PresentedLevel, dec.AllowedLevels)
			}
			if tc.wantStepUp && dec.Allows(LevelSession) {
				t.Errorf("step-up decision must never allow LevelSession")
			}
			for _, lvl := range tc.wantAllowList {
				if !dec.Allows(lvl) {
					t.Errorf("expected decision to allow %q, allowed=%v", lvl, dec.AllowedLevels)
				}
			}
		})
	}
}

func TestEvaluateStakes_FailsClosedOnUnknownInputs(t *testing.T) {
	validReq := ActionRequest{
		ActionClass:   ActionLocalEdit,
		Reversibility: ReversibilityReversible,
		DataLane:      LaneInternal,
		ProjectGrade:  GradeGeneral,
	}

	invalidCases := []struct {
		name    string
		policy  StakesPolicy
		req     ActionRequest
		wantErr error
	}{
		{
			name:    "unknown_action_class",
			req:     ActionRequest{ActionClass: "deploy-nuke", Reversibility: ReversibilityReversible, DataLane: LaneInternal, ProjectGrade: GradeGeneral},
			wantErr: ErrUnknownActionClass,
		},
		{
			name:    "empty_action_class",
			req:     ActionRequest{Reversibility: ReversibilityReversible, DataLane: LaneInternal, ProjectGrade: GradeGeneral},
			wantErr: ErrUnknownActionClass,
		},
		{
			name:    "unknown_reversibility",
			req:     ActionRequest{ActionClass: ActionLocalEdit, Reversibility: "maybe", DataLane: LaneInternal, ProjectGrade: GradeGeneral},
			wantErr: ErrUnknownReversibility,
		},
		{
			name:    "unknown_data_lane",
			req:     ActionRequest{ActionClass: ActionLocalEdit, Reversibility: ReversibilityReversible, DataLane: "top-secret", ProjectGrade: GradeGeneral},
			wantErr: ErrUnknownDataLane,
		},
		{
			name:    "unknown_project_grade",
			req:     ActionRequest{ActionClass: ActionLocalEdit, Reversibility: ReversibilityReversible, DataLane: LaneInternal, ProjectGrade: "nuclear"},
			wantErr: ErrUnknownProjectGrade,
		},
		{
			name:    "invalid_policy_floor",
			policy:  StakesPolicy{PolicyFloor: "magic-wand"},
			req:     validReq,
			wantErr: ErrInvalidAssuranceLevel,
		},
		{
			name:    "invalid_configured_assurance_level",
			policy:  StakesPolicy{AssuranceLevel: "trust-me"},
			req:     validReq,
			wantErr: ErrInvalidAssuranceLevel,
		},
		{
			name:    "invalid_presented_level",
			req:     ActionRequest{ActionClass: ActionLocalEdit, Reversibility: ReversibilityReversible, DataLane: LaneInternal, ProjectGrade: GradeGeneral, PresentedLevel: "bogus"},
			wantErr: ErrInvalidAssuranceLevel,
		},
		{
			name:    "session_in_allowed_step_up_levels",
			policy:  StakesPolicy{AllowedStepUpLevels: []AssuranceLevel{LevelSession}},
			req:     validReq,
			wantErr: ErrInvalidPolicy,
		},
	}

	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			dec, err := EvaluateStakes(tc.policy, tc.req)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("want error %v, got %v (decision=%+v)", tc.wantErr, err, dec)
			}
			if dec.Allowed {
				t.Fatalf("failed-closed decision must never have Allowed=true")
			}
		})
	}
}
