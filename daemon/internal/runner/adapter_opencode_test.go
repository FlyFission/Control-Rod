package runner

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func opencodeRun(role, model string) Run {
	run := testRun("run-opencode", role)
	run.Runtime = RuntimeRef{Kind: "subscription", Provider: RuntimeOpenCode, Model: model}
	return run
}

func opencodeConfigOf(t *testing.T, args []string) *opencodeBridgeConfig {
	t.Helper()
	var flag string
	for _, a := range args {
		if strings.HasPrefix(a, grokBridgeConfigFlag) {
			flag = strings.TrimPrefix(a, grokBridgeConfigFlag)
		}
	}
	raw, err := base64.StdEncoding.DecodeString(flag)
	if err != nil {
		t.Fatal(err)
	}
	var cfg opencodeBridgeConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		t.Fatal(err)
	}
	return &cfg
}

// opencodeHome gives the test its own home folder with OpenCode's data folder in it, so the
// adapter's login lookups never reach the real one.
func opencodeHome(t *testing.T) string {
	t.Helper()
	home, _ := canonicalPath(t.TempDir())
	t.Setenv("HOME", home)
	t.Setenv("XDG_DATA_HOME", "")
	t.Setenv("XDG_CACHE_HOME", "")
	if err := os.MkdirAll(filepath.Join(home, ".local", "share", "opencode"), 0o700); err != nil {
		t.Fatal(err)
	}
	return home
}

func TestOpencodeCommandIsTheBridge(t *testing.T) {
	home := opencodeHome(t)
	ws := workspaceWithTools(t, "")
	cmd, err := opencodeAdapter{}.Command(opencodeRun("author", "default"), ws, testPolicy(), testPaths(ws))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(ws.RunHome) })
	if cmd.Args[1] != opencodeBridgeCommand {
		t.Fatalf("OpenCode must start through the bridge: %q", cmd.Args)
	}
	oc := cmd.Args[bridgeExeIndex(cmd.Args):]
	if !slices.Equal(oc[1:], []string{"run", "--format", "json"}) {
		t.Fatalf("opencode argv %q", oc)
	}
	cfg := opencodeConfigOf(t, cmd.Args)
	data := filepath.Join(home, ".local", "share", "opencode")
	cache := filepath.Join(home, ".cache", "opencode")
	if cfg.Model != opencodeDefaultModel || cfg.DataDir != data || cfg.CacheDir != cache || len(cfg.Token) < 32 || cfg.Prompt != Prompt {
		t.Fatalf("bridge config %+v", cfg)
	}
	// Commands never read OpenCode's login or packages.
	for _, d := range []string{data, cache} {
		if !slices.ContainsFunc(cfg.Denied, func(x string) bool { return within(d, x) }) {
			t.Errorf("%s is not denied to commands: %v", d, cfg.Denied)
		}
	}
	if !slices.Contains(cfg.Hosts, "opencode.ai:443") || !slices.Contains(cfg.Hosts, "models.opencode.ai:443") {
		t.Fatalf("hosts %v", cfg.Hosts)
	}
	if !(opencodeAdapter{}).ExitStatusUntrusted() || !(opencodeAdapter{}).SelfConfinedChecker() {
		t.Fatal("the bridge's result line must decide the run")
	}
}

func TestOpencodeRefusesWhatItCannotConfine(t *testing.T) {
	opencodeHome(t)
	var pe *PreflightError
	a := opencodeAdapter{}
	ws := workspaceWithTools(t, "network: on\n")
	if _, err := a.Command(opencodeRun("author", ""), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) {
		t.Fatalf("a network role ran: %v", err)
	}
	ws = workspaceWithTools(t, "")
	ws.Checkout = &CheckoutBinding{Path: ws.Dir}
	if _, err := a.Command(opencodeRun("author", ""), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) || !strings.Contains(pe.Reason, "checkout") {
		t.Fatalf("a checkout run started: %v", err)
	}
	ws = workspaceWithTools(t, "")
	for _, m := range []string{"anthropic/claude-sonnet-5-5", "openrouter/openai/gpt-6", "opencode/gemini-4"} {
		if _, err := a.Command(opencodeRun("author", m), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) {
			t.Fatalf("%s ran: %v", m, err)
		}
	}
	p := testPolicy()
	p.EnabledTools = []string{"read"}
	if _, err := a.Command(opencodeRun("author", ""), ws, p, testPaths(ws)); err == nil {
		t.Fatal("a policy without commands ran")
	}
	if err := os.WriteFile(filepath.Join(ws.Dir, "opencode.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Command(opencodeRun("author", ""), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) || !strings.Contains(pe.Reason, "opencode.json") {
		t.Fatalf("a planted opencode.json was not refused: %v", err)
	}
}

func TestOpencodeRefusesALoginLinkedOutside(t *testing.T) {
	home := opencodeHome(t)
	elsewhere := filepath.Join(home, "elsewhere.json")
	if err := os.WriteFile(elsewhere, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(elsewhere, filepath.Join(home, ".local", "share", "opencode", "auth.json")); err != nil {
		t.Fatal(err)
	}
	ws := workspaceWithTools(t, "")
	var pe *PreflightError
	if _, err := (opencodeAdapter{}).Command(opencodeRun("author", ""), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) || !strings.Contains(pe.Reason, "auth.json") {
		t.Fatalf("a login linked outside its folder ran: %v", err)
	}
}

func TestOpencodeStreamBecomesEvents(t *testing.T) {
	a := opencodeAdapter{}
	if end, _ := a.TurnEnd(`{"type":"step_finish","part":{}}`); end {
		t.Fatal("a step is not the turn's end; the bridge's result line is")
	}
	if end, failed := a.TurnEnd(`{"opencode_bridge":"result","ok":false,"reason":"x"}`); !end || !failed {
		t.Fatal("a failed result must end the turn as failed")
	}
	if end, failed := a.TurnEnd(`{"opencode_bridge":"result","ok":true}`); !end || failed {
		t.Fatal("an ok result must end the turn")
	}
}
