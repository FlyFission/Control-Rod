package runner

import (
	"errors"
	"fmt"
	"os/exec"
	"testing"
)

// Each error the daemon makes maps to its fixed failure kind; anything else has none (change
// record failure-kinds).
func TestFailKind(t *testing.T) {
	exitErr := exec.Command("false").Run()
	if exitErr == nil {
		t.Fatal("expected false to exit with an error status")
	}
	cases := []struct {
		err  error
		want string
	}{
		{nil, ""},
		{ErrTimeout, "timeout"},
		{fmt.Errorf("run: %w", ErrTimeout), "timeout"},
		{errShutdown, "shutdown"},
		{errLost, "lost"},
		{errStopped, "stopped"},
		{errOutOfContact, "out-of-contact"},
		{errSettled, "unfinished-turn"},
		{errBreaker{reason: "too many tool calls"}, "breaker"},
		{fmt.Errorf("run: %w", errBreaker{reason: "x"}), "breaker"},
		{fmt.Errorf("run: %w", errOutOfContact), "out-of-contact"},
		{fmt.Errorf("agent: %w", exitErr), "exited"},
		{errors.New("boom"), ""},
	}
	for _, c := range cases {
		if got := failKind(c.err); got != c.want {
			t.Errorf("failKind(%v) = %q, want %q", c.err, got, c.want)
		}
	}
}

// Only an outage the CLI's own failed report names is a service outage. Everything else keeps its
// kind, and the model's text or a stderr line never makes one (change record outage-retry).
func TestRunFailKindNamesAServiceOutage(t *testing.T) {
	exitErr := exec.Command("false").Run()
	cases := []struct {
		name, line string
		err        error
		want       string
	}{
		{"overloaded, clean exit", `{"type":"result","subtype":"success","is_error":true,"result":"API Error","api_error_status":529}`, errTurnFailed, "service-outage"},
		{"overloaded, error exit", `{"type":"result","subtype":"success","is_error":true,"result":"API Error","api_error_status":529}`, exitErr, "service-outage"},
		{"codex server error", `{"type":"turn.failed","error":{"message":"stream error: unexpected status 503 Service Unavailable"}}`, exitErr, "service-outage"},
		{"usage limit", `{"type":"turn.failed","error":{"message":"You've hit your usage limit. Try again later."}}`, exitErr, "exited"},
		{"sign-in", `{"type":"result","subtype":"success","is_error":true,"result":"Invalid API key"}`, errTurnFailed, ""},
		{"a bare number", `{"type":"turn.failed","error":{"message":"wrote 500 lines, then stopped"}}`, exitErr, "exited"},
		{"stderr", `[stderr] Error: 503 Service Unavailable`, exitErr, "exited"},
		{"the model's own words", `{"type":"assistant","message":{"content":[{"type":"text","text":"503 Service Unavailable, overloaded"}]}}`, exitErr, "exited"},
		{"timeout", `{"type":"result","subtype":"success","is_error":true,"result":"API Error","api_error_status":529}`, ErrTimeout, "timeout"},
		{"stopped", `{"type":"result","subtype":"success","is_error":true,"result":"API Error","api_error_status":529}`, errStopped, "stopped"},
	}
	for _, c := range cases {
		buf := &logBuffer{}
		buf.add(c.line)
		if got := runFailKind(c.err, buf); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

// A usage limit whose report says when it resets is its own kind, so the card can wait for it (change
// record agent-usage-limits). Without a reset time it stays what it was.
func TestRunFailKindNamesAUsageLimitWithAReset(t *testing.T) {
	exitErr := exec.Command("false").Run()
	for _, c := range []struct {
		name  string
		adapt Adapter
		line  string
		err   error
		want  string
	}{
		{"antigravity, clean exit", agyAdapter{}, agyFailed("Usage limit reached. Resets in 2h"), errTurnFailed, "usage-limit"},
		{"grok, error exit", grokAdapter{}, grokFailed("Usage limit reached. Resets in 2h"), exitErr, "usage-limit"},
		{"no reset time", agyAdapter{}, agyFailed("Usage limit reached."), errTurnFailed, ""},
		{"stopped by the person", agyAdapter{}, agyFailed("Usage limit reached. Resets in 2h"), errStopped, "stopped"},
	} {
		buf := &logBuffer{adapt: c.adapt, admit: NewAdmission(20, 200)}
		buf.add(c.line)
		if got := runFailKind(c.err, buf); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}
