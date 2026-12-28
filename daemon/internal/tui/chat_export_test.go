package tui

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func exportFixture(t *testing.T) AppState {
	t.Helper()
	s := chatFixture()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.chatExportHome = home
	s.Chat.ThreadID = "private"
	s.Chat.Turns = []ChatTurn{{TurnID: "tr_1", Question: "hidden original", Answer: "hidden response", State: "completed", Citations: []ChatCitation{{Quote: "private evidence"}}}}
	s.Chat.Brief, s.Chat.BriefRevision = "Public \x1b[31mnotes\x1b[0m\u202e", 2
	return s
}

func TestChatLocalExport(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires owner-only Unix permissions")
	}
	s := exportFixture(t)
	enter := KeyEvent{Kind: KeyEnter}
	s, a := Update(typeKeys(s, runes("/export")...), enter)
	if a.Kind != ActionNone || s.Chat.Dialog != "Save local brief" || !strings.Contains(s.Chat.Info, "Public notes") || strings.Contains(s.Chat.Info, "hidden") {
		t.Fatalf("bad preview %q", s.Chat.Info)
	}
	if _, err := os.Stat(filepath.Join(s.chatExportHome, chatExports)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("preview created a directory")
	}
	cancelled, act := Update(s, enter)
	if act.Kind != ActionNone || cancelled.Chat.exportPlan.body != "" {
		t.Fatal("cancel saved")
	}
	s, a = Update(typeKeys(s, KeyEvent{Kind: KeyDown}), enter)
	if a.Kind != ActionChatExport || !s.Chat.Loading {
		t.Fatal("confirmation missing")
	}
	c := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Error("export wrote to server")
		}
		switch r.URL.Path {
		case "/chat/capabilities":
			json.NewEncoder(w).Encode(s.Chat.Binding)
		case "/chat/turns/tr_1":
			json.NewEncoder(w).Encode(s.Chat.Turns[0])
		default:
			t.Error("unexpected export request")
		}
	})
	plan := s.Chat.exportPlan
	ch := make(chan chatResult, 1)
	c.perform(t.Context(), ch, a, s.Chat)
	result := <-ch
	if result.err != nil {
		t.Fatal(result.err)
	}
	b, err := os.ReadFile(plan.path())
	if err != nil || string(b) != "Public notes\n" {
		t.Fatalf("unexpected export %q: %v", b, err)
	}
	for path, want := range map[string]os.FileMode{plan.path(): 0600, filepath.Dir(plan.path()): 0700} {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != want {
			t.Fatalf("wrong permissions %s", path)
		}
	}
	if err := writeChatExport(t.Context(), plan); err == nil {
		t.Fatal("replaced an existing file")
	}
	c.applyChat(t.Context(), ch, &s.Chat, result)
	if s.Chat.Loading || s.Chat.Dialog != "Local brief saved" || s.Chat.Info != plan.path() {
		t.Fatal("missing export confirmation")
	}
}

func TestChatExportRejectsUnsafeAndStale(t *testing.T) {
	s := exportFixture(t)
	s, _ = previewChatExport(s)
	p := s.Chat.exportPlan
	if !p.valid(s.Chat) {
		t.Fatal("fixture")
	}
	changed := s.Chat
	changed.BriefRevision++
	if p.valid(changed) {
		t.Fatal("accepted stale revision")
	}
	for _, brief := range []string{"Authorization: hidden", "token=hidden", "Bearer topsecret", strings.Repeat("a", 64)} {
		bad := s
		bad.Chat.Brief = brief
		out, _ := previewChatExport(bad)
		if out.Chat.Dialog != "Export unavailable" || strings.Contains(out.Chat.Info, brief) {
			t.Fatal("preview permitted a credential")
		}
	}
	denied := testChatClient(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(401) })
	if err := denied.exportBrief(t.Context(), s.Chat); err != chatStatus(401) {
		t.Fatal("revocation", err)
	}
	if _, err := os.Stat(p.path()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("created an unauthorized export")
	}
	forged := p
	forged.name = "../escape.txt"
	if err := writeChatExport(t.Context(), forged); err == nil {
		t.Fatal("escaped")
	}
	if runtime.GOOS == "windows" {
		return
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Dir(p.path())); err != nil {
		t.Fatal(err)
	}
	if err := writeChatExport(t.Context(), p); err == nil {
		t.Fatal("wrote through a symlink")
	}
	if files, err := os.ReadDir(outside); err != nil || len(files) != 0 {
		t.Fatal("changed an external directory")
	}
}
