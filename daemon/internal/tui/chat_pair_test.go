package tui

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestChatPairUsesOneUseCodeOnce(t *testing.T) {
	code, grant := strings.Repeat("a", 64), strings.Repeat("b", 64)
	var exchanges, checks atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "" || r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") != "none" {
			t.Error("unexpected browser context")
		}
		switch r.URL.Path {
		case "/chat/devices/exchange":
			exchanges.Add(1)
			body, _ := io.ReadAll(r.Body)
			if r.Method != "POST" || strings.TrimSpace(string(body)) != "{}" || r.Header.Get("Authorization") != "Bearer "+code {
				t.Error("invalid exchange")
			}
			json.NewEncoder(w).Encode(map[string]any{"token": grant, "expiresIn": 600})
		case "/chat/capabilities":
			checks.Add(1)
			if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+grant {
				t.Error("reused the pairing code")
			}
			json.NewEncoder(w).Encode(chatFixture().Chat.Binding)
		default:
			t.Error("unexpected route")
		}
	}))
	defer srv.Close()
	initial := NewChatClient(defaultChatEndpoint, code)
	initial.base = srv.URL
	session := initial.exchange(t.Context(), "cli")
	if session == nil || session.expired() || time.Until(session.expiresAt) > 600*time.Second {
		t.Fatal("missing or unbounded grant")
	}
	out := make(chan chatResult, 1)
	session.check(t.Context(), out)
	if r := <-out; r.err != nil || !r.binding.ready() {
		t.Fatal("capabilities failed")
	}
	session.expiresAt = time.Now().Add(-time.Second)
	session.check(t.Context(), out)
	if r := <-out; r.err != chatStatus(401) {
		t.Fatal("expired grant was used")
	}
	if exchanges.Load() != 1 || checks.Load() != 1 {
		t.Fatal("incorrect exchanges or checks")
	}
}

func TestChatPairRejectsUnsafeGrants(t *testing.T) {
	code, cli := strings.Repeat("a", 64), strings.Repeat("b", 64)
	for _, tc := range []struct {
		name, returned string
		expiry         int
	}{
		{"missing token", "", 600}, {"short", "x", 600}, {"reused grant", code, 600}, {"CLI bearer", cli, 600}, {"missing expiry", strings.Repeat("c", 64), 0}, {"overlong expiry", strings.Repeat("c", 64), 601},
	} {
		t.Run(tc.name, func(t *testing.T) {
			first := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/chat/devices/exchange" {
					t.Error("unapproved route")
				}
				json.NewEncoder(w).Encode(map[string]any{"token": tc.returned, "expiresIn": tc.expiry})
			})
			if session := first.exchange(t.Context(), cli); session != nil {
				t.Fatal("accepted unsafe grant")
			}
		})
	}
	redirect := testChatClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/devices/exchange" {
			t.Error("followed redirect")
		}
		http.Redirect(w, r, "/other", http.StatusTemporaryRedirect)
	})
	if redirect.exchange(t.Context(), cli) != nil {
		t.Fatal("accepted redirect")
	}
	if NewChatClient("http://localhost:7300", code) != nil || NewChatClient(defaultChatEndpoint+"/elsewhere", code) != nil {
		t.Fatal("accepted unpinned destination")
	}
}

func TestChatAccessiblePairDoesNotEcho(t *testing.T) {
	s := chatFixture()
	s.Chat.Binding = ChatBinding{}
	s = typeKeys(typeKeys(s, runes("/pair")...), KeyEvent{Kind: KeyEnter})
	var r chatReader
	grant := strings.Repeat("fe", 32)
	for _, key := range runes(grant) {
		s, _ = Update(s, key)
		if strings.Contains(r.announce(s), "fefe") {
			t.Fatal("unmasked grant")
		}
	}
}
