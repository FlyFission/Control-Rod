package tui

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The app's own fingerprint of this key (services/api sshsig.ts fingerprintOf), worked out there.
const testSkLine = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIPPUaP0m9NaojFAhznZJV2kgnX61Q4UK4PRlR1N5alyBAAAABHNzaDo= test@controlrod"
const testSkID = "ssh:SHA256:b4oPDQtVeFzqJ+H4rNwYvCUh9qc3aARZLyb+QynGAAY"

func TestSecurityKeyIsTheOneTheAppKnows(t *testing.T) {
	if id, err := credentialIDOf(testSkLine); err != nil || id != testSkID {
		t.Fatalf("%q %v", id, err)
	}
	if _, err := credentialIDOf("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGv5n7b5o2m8m4XlB8ZQw2s1jJYg3n6Yw6h1zQ0bS9Qx me"); err == nil {
		t.Fatal("a plain SSH key never signs a decision")
	}
	home, ssh := t.TempDir(), t.TempDir()
	if _, err := FindSecurityKey(home, ssh); err == nil || !strings.Contains(err.Error(), "controlrod key add") {
		t.Fatalf("no key says how to add one: %v", err)
	}
	_ = os.WriteFile(filepath.Join(ssh, "id_ed25519_sk.pub"), []byte(testSkLine+"\n"), 0o600)
	k, err := FindSecurityKey(home, ssh)
	if err != nil || k.CredentialID != testSkID || k.Private != filepath.Join(ssh, "id_ed25519_sk") {
		t.Fatalf("%+v %v", k, err)
	}
	// The key `controlrod key add` remembered wins over the one in ~/.ssh.
	other := filepath.Join(t.TempDir(), "work_sk")
	_ = os.WriteFile(other+".pub", []byte(testSkLine), 0o600)
	_ = os.WriteFile(filepath.Join(home, "signing-key"), []byte(other+".pub\n"), 0o600)
	if k, _ := FindSecurityKey(home, ssh); k.Private != other {
		t.Fatalf("remembered key: %+v", k)
	}
	if got := SigningArgs(k, "controlrod-decision-v1", "/tmp/c"); strings.Join(got, " ") != "ssh-keygen -Y sign -n controlrod-decision-v1 -f "+k.Private+" /tmp/c" {
		t.Fatalf("%v", got)
	}
}

func TestDecisionGoesWithTheKeysSignature(t *testing.T) {
	var sent map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/packages/P-1/decisions/options":
			_, _ = w.Write([]byte(`{"options":{"challenge":"CH4LL"},"namespace":"controlrod-decision-v1"}`))
		case "/packages/P-1/decisions":
			_ = json.NewDecoder(r.Body).Decode(&sent)
			w.WriteHeader(http.StatusCreated)
		case "/packages/P-2/decisions/options":
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"error":"no-terminal-key","message":"Add your security key first, in a terminal: controlrod key add. Or decide in the app."}`))
		}
	}))
	defer srv.Close()
	p, err := AskToDecide(context.Background(), srv.URL, "tok", "P-1", "Fix the login", "accept", 3)
	if err != nil || p.Challenge != "CH4LL" || p.Namespace != "controlrod-decision-v1" {
		t.Fatalf("%+v %v", p, err)
	}
	key := SecurityKey{CredentialID: testSkID}
	armored := "-----BEGIN SSH SIGNATURE-----\nAAA\n-----END SSH SIGNATURE-----\n"
	if err := SendDecision(context.Background(), srv.URL, "tok", p, key, armored); err != nil {
		t.Fatal(err)
	}
	if sent["kind"] != "accept" || sent["package_revision"].(float64) != 3 {
		t.Fatalf("%v", sent)
	}
	a := sent["assertion"].(map[string]any)
	resp := a["response"].(map[string]any)
	client, _ := base64.RawURLEncoding.DecodeString(resp["clientDataJSON"].(string))
	sig, _ := base64.RawURLEncoding.DecodeString(resp["signature"].(string))
	if a["id"] != testSkID || a["type"] != "controlrod-sshsig" || string(sig) != armored || !strings.Contains(string(client), `"challenge":"CH4LL"`) {
		t.Fatalf("%v %s", a, client)
	}
	if _, err := AskToDecide(context.Background(), srv.URL, "tok", "P-2", "x", "accept", 0); err == nil || !strings.Contains(err.Error(), "controlrod key add") {
		t.Fatalf("the app's words come back: %v", err)
	}
}

func TestChallengeFileAndSignature(t *testing.T) {
	f, err := writeChallenge("CH4LL")
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(f); string(b) != "CH4LL" {
		t.Fatalf("%q", b)
	}
	if _, ok := readSignature(f); ok {
		t.Fatal("no signature before ssh-keygen signs")
	}
	_ = os.WriteFile(f+".sig", []byte("-----BEGIN SSH SIGNATURE-----\nx\n"), 0o600)
	if s, ok := readSignature(f); !ok || !strings.Contains(s, "BEGIN") {
		t.Fatal("the signature is read")
	}
	if st, _ := os.Stat(filepath.Dir(f)); st.Mode().Perm() != 0o700 {
		t.Fatalf("the folder is the person's alone: %v", st.Mode())
	}
	_ = os.WriteFile(f+".sig", []byte(strings.Repeat("BEGIN SSH SIGNATURE", 2000)), 0o600)
	if _, ok := readSignature(f); ok {
		t.Fatal("a file far bigger than a signature is not read")
	}
	removeChallenge(f)
	if _, err := os.Stat(filepath.Dir(f)); err == nil {
		t.Fatal("the folder goes, with both files")
	}
}

// a and r on the decision card sign when the gate and revision are known, and only the decision
// that gate takes; otherwise they open the app, as before.
func TestDecideKeysFollowTheGate(t *testing.T) {
	st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
	item := FleetItem{ID: "P-1", Summary: "Fix the login", GateStage: "accept", Revision: 4, RevisionKnown: true}
	_, act := decideKey(st, item, false)
	if act.Kind != ActionSignDecision || act.Decision != "accept" || act.Revision != 4 || act.PromptText != "Fix the login" {
		t.Fatalf("%+v", act)
	}
	// Return takes a note: r asks for it here, and signs nothing until it is typed.
	if s, act := decideKey(st, item, true); act.Kind != ActionNone || s.ReturnNote.ID != "P-1" || s.ReturnNote.Revision != 4 {
		t.Fatalf("%+v %+v", act, s.ReturnNote)
	}
	item.GateStage = "release"
	if _, act := decideKey(st, item, false); act.Decision != "release" {
		t.Fatalf("%+v", act)
	}
	item.GateStage = "in-work"
	if s, act := decideKey(st, item, false); act.Kind != ActionNone || !strings.Contains(s.StatusToast, "Nothing to sign") {
		t.Fatalf("%+v %q", act, s.StatusToast)
	}
	item.GateStage, item.RevisionKnown = "accept", false
	if _, act := decideKey(st, item, false); act.Kind != ActionDecisionApprove {
		t.Fatalf("no revision reading: the app decides: %+v", act)
	}
	if _, act := decideKey(st, item, true); act.Kind != ActionDecisionReturn {
		t.Fatalf("no revision reading: the app takes the return: %+v", act)
	}
	held := st
	held.Review.Condition = "changed"
	item.RevisionKnown = true
	if s, act := decideKey(held, item, false); act.Kind != ActionNone || !strings.Contains(s.StatusToast, "held") {
		t.Fatalf("a changed review holds deciding: %+v", act)
	}
	if strings.Join(decideKeys(item), " ") != "a accept r send back" {
		t.Fatalf("%v", decideKeys(item))
	}
	item.GateStage = "in-work"
	if strings.Join(decideKeys(item), " ") != "r return in the app" {
		t.Fatalf("no a where there is nothing to sign: %v", decideKeys(item))
	}
}

// What agents and people wrote reaches the screen as text: no control sequence or direction
// override in a title can move the cursor, retitle the window or disguise a signing prompt.
func TestTitlesAreText(t *testing.T) {
	evil := "Fix\x1b]2;pwned\x07 login\x1b[2J\u202e\ttypo\x9b"
	if got := PlainText(evil); got != "Fix]2;pwned login[2J typo" {
		t.Fatalf("%q", got)
	}
	fleet := []FleetItem{{ID: "P\x1b1", Summary: evil, DiffPreview: []string{"+a\x1b[31m"}, OverlayFindings: []OverlayFinding{{Message: "m\x07"}}}}
	plainFleet(fleet)
	f := fleet[0]
	for _, s := range []string{f.ID, f.Summary, f.DiffPreview[0], f.OverlayFindings[0].Message} {
		if strings.ContainsAny(s, "\x1b\x07\u202e\x9b") {
			t.Fatalf("%q", s)
		}
	}
	if cardTitle(FleetItem{Summary: "a\x1bb"}) != "ab" {
		t.Fatal("the signing frame's title is text too")
	}
}

// Sending work back from the room: r opens the note, Enter signs a return of the revision on
// screen, and nothing is signed without a note, after a change, or on Esc.
func TestReturnNote(t *testing.T) {
	open := func() AppState {
		st := NewAppState(DemoSnapshot(fixedTime()), NewPalette(ColorNone))
		st.Width, st.Height, st.PromptMode, st.Level = 80, 24, false, Level3Decision
		item := FleetItem{ID: "P-1", Summary: "Fix the login", GateStage: "accept", Revision: 4, RevisionKnown: true}
		st.Review = PinnedReview{Item: item, OpenedAt: st.Now}
		st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: 'r'})
		if st.ReturnNote.ID != "P-1" {
			t.Fatalf("r opens the note: %+v %q", st.ReturnNote, st.StatusToast)
		}
		return st
	}
	typed := func(st AppState, text string) AppState {
		for _, r := range text {
			st, _ = Update(st, KeyEvent{Kind: KeyRune, Rune: r})
		}
		return st
	}
	enter := KeyEvent{Kind: KeyEnter}

	// Letters that are room keys (q, a, S, 1) are only text here.
	st := typed(open(), "quit as 1 S")
	if st.ReturnNote.Text != "quit as 1 S" || st.QuitConfirm || st.ScramConfirm || st.Level != Level3Decision {
		t.Fatalf("%+v", st.ReturnNote)
	}
	out := renderFrame(st)
	if !strings.Contains(out, "WHAT SHOULD CHANGE") || !strings.Contains(out, "quit as 1 S") {
		t.Fatalf("the box shows the note:\n%s", out)
	}
	st, act := Update(st, enter)
	if act.Kind != ActionSignDecision || act.Decision != "return" || act.Revision != 4 || act.PackageID != "P-1" || act.Reason != "quit as 1 S" || st.ReturnNote.ID != "" {
		t.Fatalf("%+v", act)
	}
	// Not signed, or refused: the note is back in its box, on that work only.
	p := DecisionPrompt{PackageID: "P-1", Title: "Fix the login", Kind: "return", Revision: 4, Reason: "quit as 1 S"}
	if back := keepReturnNote(st, p); back.ReturnNote.Text != "quit as 1 S" {
		t.Fatalf("%+v", back.ReturnNote)
	}
	other := st
	other.Review.Item.ID = "P-2"
	if back := keepReturnNote(other, p); back.ReturnNote.ID != "" {
		t.Fatal("never on another work's card")
	}

	if s, act := Update(typed(open(), "  "), enter); act.Kind != ActionNone || s.ReturnNote.ID == "" {
		t.Fatalf("an empty note signs nothing: %+v", act)
	}
	changed := typed(open(), "Keep the label")
	changed.Review.Condition = "changed"
	if s, act := Update(changed, enter); act.Kind != ActionNone || s.ReturnNote.Text != "Keep the label" {
		t.Fatalf("changed work is not signed for, and the note is kept: %+v", act)
	}
	moved := typed(open(), "Keep the label")
	moved.Review.Item.Revision = 5
	if _, act := Update(moved, enter); act.Kind != ActionNone {
		t.Fatalf("only the revision the note was opened on: %+v", act)
	}
	if s, act := Update(typed(open(), "x"), KeyEvent{Kind: KeyEsc}); act.Kind != ActionNone || s.ReturnNote.ID != "" {
		t.Fatalf("Esc sends nothing: %+v", act)
	}
	if s := typed(open(), strings.Repeat("a", maxReturnNote+5)); len(s.ReturnNote.Text) != maxReturnNote {
		t.Fatalf("a note is bounded: %d", len(s.ReturnNote.Text))
	}
}

// The note travels with the signed return, and an accept carries none.
func TestReturnSendsItsNote(t *testing.T) {
	var sent map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent = nil
		_ = json.NewDecoder(r.Body).Decode(&sent)
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()
	p := DecisionPrompt{PackageID: "P-1", Kind: "return", Revision: 2, Challenge: "c", Reason: "Keep the label"}
	if err := SendDecision(context.Background(), srv.URL, "tok", p, SecurityKey{CredentialID: "x"}, "sig"); err != nil || sent["reason"] != "Keep the label" || sent["kind"] != "return" {
		t.Fatalf("%v %v", sent, err)
	}
	p.Kind, p.Reason = "accept", ""
	if err := SendDecision(context.Background(), srv.URL, "tok", p, SecurityKey{CredentialID: "x"}, "sig"); err != nil || sent["reason"] != nil {
		t.Fatalf("%v %v", sent, err)
	}
}

// A return needs a signature only where the app says so; every other refusal is said as it is.
func TestSendReturn(t *testing.T) {
	refuse := ""
	var sent map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_, _ = w.Write([]byte(`{"package":{"revision":4},"subject_digest":{"algorithm":"sha256","value":"ab"}}`))
			return
		}
		sent = nil
		_ = json.NewDecoder(r.Body).Decode(&sent)
		if refuse != "" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"code":"` + refuse + `","message":"The app says no."}`))
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()
	ctx := context.Background()
	if err := SendReturn(ctx, srv.URL, "tok", "P-1", 4, "Keep the label"); err != nil {
		t.Fatal(err)
	}
	if sent["kind"] != "return" || sent["reason"] != "Keep the label" || sent["assertion"] != nil || sent["expected_subject_digest"].(map[string]any)["value"] != "ab" {
		t.Fatalf("%v", sent)
	}
	for _, code := range []string{"unsigned", "hardware-key-required"} {
		refuse = code
		if err := SendReturn(ctx, srv.URL, "tok", "P-1", 4, "x"); !errors.Is(err, errNeedsSignature) {
			t.Fatalf("%s: %v", code, err)
		}
	}
	refuse = "forbidden"
	if err := SendReturn(ctx, srv.URL, "tok", "P-1", 4, "x"); err == nil || errors.Is(err, errNeedsSignature) || err.Error() != "The app says no." {
		t.Fatalf("%v", err)
	}
	sent, refuse = nil, ""
	if err := SendReturn(ctx, srv.URL, "tok", "P-1", 3, "x"); err == nil || sent != nil {
		t.Fatalf("another revision than the one on screen is never sent back: %v %v", err, sent)
	}
}
