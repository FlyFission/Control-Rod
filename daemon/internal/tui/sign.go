package tui

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// Deciding from the room (plan step 14). The room signs a decision the way `controlrod sign`
// does: with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN prompt and
// "touch your key" run inside the room's frame. The server checks that signature in full, as it
// checks a passkey, and takes no decision from the command line's token without one.

// skTypes are the hardware security key types; a plain SSH key never signs a decision.
var skTypes = []string{"sk-ssh-ed25519@openssh.com", "sk-ecdsa-sha2-nistp256@openssh.com"}

// SecurityKey is the public key the room signs with, and the credential id the app knows it by.
type SecurityKey struct {
	Pub          string // path of the .pub file
	Private      string // the key handle file ssh-keygen signs with
	CredentialID string // "ssh:SHA256:…"
}

// FindSecurityKey finds the key the person added with `controlrod key add`: the one remembered in
// CONTROLROD_HOME/signing-key, else the only security key in ~/.ssh. The error says what to do.
func FindSecurityKey(home, sshDir string) (SecurityKey, error) {
	var pub string
	if b, err := os.ReadFile(filepath.Join(home, "signing-key")); err == nil && strings.TrimSpace(string(b)) != "" {
		pub = strings.TrimSpace(string(b))
		if !strings.HasSuffix(pub, ".pub") {
			pub += ".pub"
		}
	} else {
		var found []string
		for _, n := range []string{"id_ed25519_sk", "id_ecdsa_sk"} {
			if p := filepath.Join(sshDir, n+".pub"); fileExists(p) {
				found = append(found, p)
			}
		}
		switch len(found) {
		case 0:
			return SecurityKey{}, errNoSecurityKey
		case 1:
			pub = found[0]
		default:
			return SecurityKey{}, errors.New("more than one security key here: pick one with controlrod key add <key>, or decide in the app")
		}
	}
	line, err := os.ReadFile(pub)
	if err != nil {
		return SecurityKey{}, fmt.Errorf("no public key at %s: run controlrod key add again, or decide in the app", pub)
	}
	id, err := credentialIDOf(string(line))
	if err != nil {
		return SecurityKey{}, fmt.Errorf("%s is not a security key: add one with controlrod key add, or decide in the app", pub)
	}
	return SecurityKey{Pub: pub, Private: strings.TrimSuffix(pub, ".pub"), CredentialID: id}, nil
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

// credentialIDOf is the app's id for a security key's public key line (services/api sshsig.ts
// fingerprintOf): "ssh:SHA256:" and the unpadded base64 of the key blob's SHA-256.
func credentialIDOf(line string) (string, error) {
	f := strings.Fields(strings.TrimSpace(line))
	if len(f) < 2 || !containsString(skTypes, f[0]) {
		return "", errors.New("not a security key")
	}
	blob, err := base64.StdEncoding.DecodeString(f[1])
	if err != nil || len(blob) == 0 {
		return "", errors.New("not a security key")
	}
	sum := sha256.Sum256(blob)
	return "ssh:SHA256:" + base64.RawStdEncoding.EncodeToString(sum[:]), nil
}

func containsString(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// DecisionPrompt is what the room signs: the app's challenge for one decision on one revision.
type DecisionPrompt struct {
	PackageID string
	Title     string
	Kind      string // "release", "accept" or "return"
	Revision  int
	Challenge string
	Namespace string
	Reason    string // for a return: the note that says what to change
}

// AskToDecide asks the app for a decision's challenge, issued to the person, for this revision.
func AskToDecide(ctx context.Context, apiURL, token, packageID, title, kind string, revision int) (DecisionPrompt, error) {
	var out struct {
		Options struct {
			Challenge string `json:"challenge"`
		} `json:"options"`
		Namespace string `json:"namespace"`
	}
	if err := postJSON(ctx, apiURL, token, "/packages/"+url.PathEscape(packageID)+"/decisions/options",
		map[string]any{"kind": kind, "package_revision": revision}, http.StatusOK, &out); err != nil {
		return DecisionPrompt{}, err
	}
	if out.Options.Challenge == "" || out.Namespace == "" {
		return DecisionPrompt{}, errors.New("the app sent no challenge to sign")
	}
	return DecisionPrompt{PackageID: packageID, Title: title, Kind: kind, Revision: revision, Challenge: out.Options.Challenge, Namespace: out.Namespace}, nil
}

// SendDecision hands the app the decision with the security key's signature over its challenge.
func SendDecision(ctx context.Context, apiURL, token string, p DecisionPrompt, key SecurityKey, armored string) error {
	client, _ := json.Marshal(map[string]string{"type": "controlrod.sshsig", "challenge": p.Challenge})
	assertion := map[string]any{
		"id": key.CredentialID, "rawId": key.CredentialID, "type": "controlrod-sshsig", "clientExtensionResults": map[string]any{},
		"response": map[string]string{
			"authenticatorData": "",
			"clientDataJSON":    base64.RawURLEncoding.EncodeToString(client),
			"signature":         base64.RawURLEncoding.EncodeToString([]byte(armored)),
		},
	}
	body := map[string]any{"kind": p.Kind, "package_revision": p.Revision, "assertion": assertion}
	if p.Reason != "" {
		body["reason"] = p.Reason
	}
	return postJSON(ctx, apiURL, token, "/packages/"+url.PathEscape(p.PackageID)+"/decisions", body, http.StatusCreated, nil)
}

// errNoSecurityKey means this person has no key set up here, so the app is where they decide.
var errNoSecurityKey = errors.New("no security key here: run controlrod key add, or decide in the app")

// errNeedsSignature means the app takes this return only with a signature, as the board would.
var errNeedsSignature = errors.New("this card asks for a signature to send it back")

// SendReturn sends work back with a press, as the board does: the app takes it where the project's
// signing settings say a press is enough, and answers errNeedsSignature where they do not. It binds
// the revision on screen and the digest the app holds for it now.
func SendReturn(ctx context.Context, apiURL, token, packageID string, revision int, note string) error {
	base := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if base == "" || token == "" {
		return errors.New("the room is not signed in to Control Rod")
	}
	path := "/packages/" + url.PathEscape(packageID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := (&http.Client{Timeout: DefaultClientTimeout}).Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	var view struct {
		Package struct {
			Revision *int `json:"revision"`
		} `json:"package"`
		SubjectDigest json.RawMessage `json:"subject_digest"`
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("the app answered %d", resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&view); err != nil {
		return errors.New("the app's answer could not be read")
	}
	if view.Package.Revision == nil || *view.Package.Revision != revision || len(view.SubjectDigest) == 0 {
		return errors.New("this work changed: press u to reload the review")
	}
	err = postJSON(ctx, apiURL, token, path+"/decisions", map[string]any{
		"kind": "return", "package_revision": revision, "reason": note, "expected_subject_digest": view.SubjectDigest,
	}, http.StatusCreated, nil)
	var refused *refusedError
	if errors.As(err, &refused) {
		switch refused.code {
		case "unsigned", "hardware-key-required", "policy-signature-revoked":
			return errNeedsSignature
		}
	}
	return err
}

// refusedError is the app's own refusal: its words, and the code that says which one it is.
type refusedError struct{ code, message string }

func (e *refusedError) Error() string { return e.message }

// SigningArgs is the ssh-keygen command that signs the challenge file; it writes file+".sig".
func SigningArgs(key SecurityKey, namespace, file string) []string {
	return []string{"ssh-keygen", "-Y", "sign", "-n", namespace, "-f", key.Private, file}
}

// DecisionWords says a decision for the room: "accept", "release", "return".
func DecisionWords(kind string) string {
	switch kind {
	case "release":
		return "release"
	case "return":
		return "return"
	}
	return "accept"
}

func postJSON(ctx context.Context, apiURL, token, path string, body any, want int, into any) error {
	base := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if base == "" || token == "" {
		return errors.New("the room is not signed in to Control Rod")
	}
	raw, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := (&http.Client{Timeout: DefaultClientTimeout}).Do(req)
	if err != nil {
		return err
	}
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
	if resp.StatusCode != want {
		var refusal struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(data, &refusal)
		if m := strings.TrimSpace(refusal.Message); m != "" {
			return &refusedError{code: refusal.Code, message: m}
		}
		return fmt.Errorf("the app answered %d", resp.StatusCode)
	}
	if into != nil {
		return json.Unmarshal(data, into)
	}
	return nil
}

// pendingSign is a decision being signed in the frame; signResult is the app's answer to it.
type pendingSign struct {
	prompt DecisionPrompt
	key    SecurityKey
	file   string
	apiURL string
}

type signResult struct {
	prompt DecisionPrompt
	err    error
}

// writeChallenge puts the challenge in a file, in a folder only this person can open, for
// ssh-keygen to sign; it writes the signature beside it. No newline: the app checks the
// signature over the challenge's exact text.
func writeChallenge(challenge string) (string, error) {
	dir, err := os.MkdirTemp("", "controlrod-decision-*")
	if err != nil {
		return "", err
	}
	file := filepath.Join(dir, "challenge")
	if err := os.WriteFile(file, []byte(challenge), 0o600); err != nil {
		_ = os.RemoveAll(dir)
		return "", err
	}
	return file, nil
}

// removeChallenge removes the challenge's folder with everything in it.
func removeChallenge(file string) {
	if dir := filepath.Dir(file); strings.HasPrefix(filepath.Base(dir), "controlrod-decision-") {
		_ = os.RemoveAll(dir)
	}
}

// readSignature is the armored signature ssh-keygen wrote beside the challenge, if it signed:
// a regular file of a signature's size, never more.
func readSignature(file string) (string, bool) {
	const most = 16 << 10
	st, err := os.Lstat(file + ".sig")
	if err != nil || !st.Mode().IsRegular() {
		return "", false
	}
	f, err := os.Open(file + ".sig")
	if err != nil {
		return "", false
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, most+1))
	if err != nil || len(b) > most || !strings.Contains(string(b), "BEGIN SSH SIGNATURE") {
		return "", false
	}
	return string(b), true
}

// controlRodHome is CONTROLROD_HOME, or ~/.controlrod.
func controlRodHome() string {
	if home := os.Getenv("CONTROLROD_HOME"); home != "" {
		return home
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".controlrod")
	}
	return ""
}

func sshDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".ssh")
}

// pastTense says a decision done: "accepted", "released", "returned".
func pastTense(kind string) string {
	switch kind {
	case "release":
		return "released"
	case "return":
		return "returned"
	}
	return "accepted"
}
