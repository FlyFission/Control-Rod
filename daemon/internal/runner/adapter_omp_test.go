package runner

import (
	"errors"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestOMPAdapterIdentityAndRegistration(t *testing.T) {
	a, ok := AdapterFor(RuntimeOMP)
	if !ok {
		t.Fatalf("AdapterFor(%q) not found", RuntimeOMP)
	}
	if a.ID() != "omp" {
		t.Errorf("ID() = %q, want %q", a.ID(), "omp")
	}
	if a.Binary() != "omp" {
		t.Errorf("Binary() = %q, want %q", a.Binary(), "omp")
	}
	if a.DisplayName() != "Oh My Pi" {
		t.Errorf("DisplayName() = %q, want %q", a.DisplayName(), "Oh My Pi")
	}
	if !a.SandboxRequired() {
		t.Errorf("SandboxRequired() = false, want true")
	}
	for _, alias := range []string{"omp", "oh-my-pi", "OH-MY-PI"} {
		if got := RuntimeFor(alias); got != RuntimeOMP {
			t.Errorf("RuntimeFor(%q) = %q, want %q", alias, got, RuntimeOMP)
		}
	}
	caps := a.Capabilities()
	if caps.NativeSandbox != "none" {
		t.Errorf("NativeSandbox = %q, want %q", caps.NativeSandbox, "none")
	}
	if !caps.MultiVendor {
		t.Errorf("MultiVendor = false, want true")
	}
	if len(caps.Roles) == 0 || caps.OutputFormat == "" {
		t.Errorf("unexpected capabilities: %+v", caps)
	}
}

func TestOMPAdapterAwaitingConfinementFailsClosed(t *testing.T) {
	a, ok := AdapterFor(RuntimeOMP)
	if !ok {
		t.Fatalf("AdapterFor(%q) not found", RuntimeOMP)
	}
	ac, ok := a.(AwaitingConfinement)
	if !ok {
		t.Fatalf("ompAdapter does not implement AwaitingConfinement")
	}
	gap := ac.ConfinementGap()
	if !strings.Contains(gap, "ADR 0021") || !strings.Contains(gap, "O6") {
		t.Errorf("ConfinementGap() = %q, want mention of ADR 0021 and O6 quorum", gap)
	}

	look := func(string) (string, error) { return "/usr/bin/omp", nil }
	err := PreflightHost(RuntimeOMP, look, nil)
	var pe *PreflightError
	if !errors.As(err, &pe) || !strings.Contains(pe.Reason, "cannot run work yet") {
		t.Fatalf("PreflightHost(RuntimeOMP) = %v, want PreflightError with confinement gap", err)
	}

	ws := workspaceWithTools(t, "")
	if _, err := Command(RuntimeOMP, Run{Role: "author"}, ws, nil, testPaths(ws)); !errors.Is(err, ErrNoPolicy) {
		t.Fatalf("Command with nil policy = %v, want ErrNoPolicy", err)
	}
	cmd, err := Command(RuntimeOMP, Run{Role: "author"}, ws, testPolicy(), testPaths(ws))
	if !errors.As(err, &pe) || !strings.Contains(pe.Reason, "cannot run work yet") || cmd != nil {
		t.Fatalf("Command with policy = (%v, %v), want fail-closed PreflightError", cmd, err)
	}
}

func TestValidateSafeCLIArg(t *testing.T) {
	for _, bad := range []string{
		"-m",
		"--exec=sh",
		"-",
		"anthropic/claude\n--evil",
		"anthropic/claude\r--evil",
		"anthropic/claude\x00--evil",
	} {
		if err := validateSafeCLIArg(bad); err == nil {
			t.Errorf("validateSafeCLIArg(%q) = nil, want error", bad)
		}
	}
	for _, good := range []string{
		"anthropic/claude-sonnet-4-5",
		"openai/gpt-4.1",
		"gemini-2.5-pro:latest",
		"",
	} {
		if err := validateSafeCLIArg(good); err != nil {
			t.Errorf("validateSafeCLIArg(%q) = %v, want nil", good, err)
		}
	}
}

func TestOMPAdapterDirectCommandGuard(t *testing.T) {
	ws := workspaceWithTools(t, "")
	a := ompAdapter{}

	if _, err := a.Command(Run{Role: "author"}, ws, nil, SandboxPaths{}); err == nil {
		t.Fatal("ompAdapter.Command with nil policy succeeded, want error")
	}

	injectedRun := Run{Role: "author", Runtime: RuntimeRef{Model: "--eval=pwn"}}
	if _, err := a.Command(injectedRun, ws, testPolicy(), SandboxPaths{}); err == nil {
		t.Fatal("ompAdapter.Command with leading-dash model succeeded, want flag-injection error")
	}

	newlineRun := Run{Role: "author", Runtime: RuntimeRef{Model: "claude\n--danger"}}
	if _, err := a.Command(newlineRun, ws, testPolicy(), SandboxPaths{}); err == nil {
		t.Fatal("ompAdapter.Command with newline model succeeded, want control-char error")
	}

	validRun := Run{Role: "author", Runtime: RuntimeRef{Model: "anthropic/claude-sonnet-4-5"}}
	cmd, err := a.Command(validRun, ws, testPolicy(), SandboxPaths{})
	if err != nil {
		t.Fatalf("ompAdapter.Command valid run: %v", err)
	}
	joined := strings.Join(cmd.Args, " ")
	if !strings.Contains(joined, "--model anthropic/claude-sonnet-4-5") {
		t.Errorf("cmd.Args = %v, want --model anthropic/claude-sonnet-4-5", cmd.Args)
	}
	if cmd.Dir != ws.Dir {
		t.Errorf("cmd.Dir = %q, want %q", cmd.Dir, ws.Dir)
	}
}

func TestOMPAdapterNormalizeAndTurnEnd(t *testing.T) {
	a := ompAdapter{}
	now := time.Date(2026, 11, 30, 16, 45, 0, 0, time.UTC)

	lines := []string{
		`not json at all`,
		`{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Inspecting workspace."}],"usage":{"input":120,"output":45,"cacheRead":30}}}`,
		`{"type":"tool_execution_start","toolCallId":"call_42","toolName":"read","args":{"path":"/w/inputs/BRIEF.md"}}`,
		`{"type":"tool_execution_end","toolCallId":"call_42","toolName":"read","isError":false,"result":"ok"}`,
		`{"type":"tool_execution_end","toolCallId":"call_43","toolName":"bash","isError":true,"result":"permission denied"}`,
		`{"type":"turn_end","isError":false,"usage":{"input":200,"output":80}}`,
		`{"type":"turn_end","isError":true,"error":"budget exceeded"}`,
		`{"type":"error","message":"transport closed"}`,
	}

	var got []Event
	for _, l := range lines {
		got = append(got, a.Normalize(l, now)...)
	}

	var kinds []string
	for _, e := range got {
		kinds = append(kinds, e.Kind)
	}
	wantKinds := "message,usage,tool_start,tool_end,tool_end,usage,error,error"
	if strings.Join(kinds, ",") != wantKinds {
		t.Fatalf("event kinds = %v, want %s", kinds, wantKinds)
	}

	if got[0].Text != "Inspecting workspace." {
		t.Errorf("message text = %q", got[0].Text)
	}
	if got[1].InputTokens == nil || *got[1].InputTokens != 120 || *got[1].OutputTokens != 45 || *got[1].CachedTokens != 30 {
		t.Errorf("usage = %+v", got[1])
	}
	start := got[2]
	if start.Tool != "read" || start.CallID != "call_42" || start.Summary != "Read: BRIEF.md" || len(start.InputDigest) != 64 {
		t.Errorf("tool_start = %+v", start)
	}
	if got[3].OK == nil || !*got[3].OK {
		t.Errorf("tool_end ok = %+v", got[3])
	}
	if got[4].OK == nil || *got[4].OK || got[4].Text != "permission denied" {
		t.Errorf("tool_end error = %+v", got[4])
	}
	if got[6].Text != "budget exceeded" || got[7].Text != "transport closed" {
		t.Errorf("errors = %+v, %+v", got[6], got[7])
	}

	// Verify MaxEventText clipping preserves valid UTF-8.
	longText := strings.Repeat("é", MaxEventText)
	longLine := `{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"` + longText + `"}]}}`
	clipped := a.Normalize(longLine, now)
	if len(clipped) != 1 {
		t.Fatalf("clipped events = %d, want 1", len(clipped))
	}
	if !utf8.ValidString(clipped[0].Text) || len(clipped[0].Text) > MaxEventText+len("…") {
		t.Errorf("clipped text invalid or too long: len=%d valid=%v", len(clipped[0].Text), utf8.ValidString(clipped[0].Text))
	}

	// TurnEnd checks.
	turnCases := []struct {
		line   string
		ended  bool
		failed bool
	}{
		{`plain text`, false, false},
		{`{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"turn_end"}]}}`, false, false},
		{`{"type":"turn_end","isError":false}`, true, false},
		{`{"type":"turn_end","isError":true,"error":"boom"}`, true, true},
		{`{"type":"turn_end","stopReason":"error"}`, true, true},
		{`{"type":"error","message":"fatal"}`, true, true},
	}
	for _, tc := range turnCases {
		ended, failed := a.TurnEnd(tc.line)
		if ended != tc.ended || failed != tc.failed {
			t.Errorf("TurnEnd(%s) = (%v, %v), want (%v, %v)", tc.line, ended, failed, tc.ended, tc.failed)
		}
	}
}
