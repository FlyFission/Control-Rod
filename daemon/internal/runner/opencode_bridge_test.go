//go:build unix

package runner

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

const helperFakeOpencode = "CONTROLROD_TEST_FAKE_OPENCODE"

// fakeOpencode stands in for `opencode run --format json`: it reads the configuration the bridge
// gave it, calls the bridge's tool server the way OpenCode 1.19.6 does (JSON-RPC over HTTP POST
// with the bearer from its MCP headers), and prints OpenCode-shaped JSON lines. It writes what it
// saw, one line per check, to $CONTROLROD_TEST_FAKE_OPENCODE_REPORT.
func fakeOpencode(scenario string) int {
	if slices.Contains(os.Args, "--version") {
		v := os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_VERSION")
		if v == "" {
			v = "1.19.6"
		}
		fmt.Println(v)
		return 0
	}
	if slices.Contains(os.Args, "serve") {
		// OpenCode 2's server: it holds its port until the bridge stops it.
		ln, err := net.Listen("tcp", "127.0.0.1:"+os.Args[len(os.Args)-1])
		if err != nil || os.Getenv("OPENCODE_PASSWORD") == "" {
			return 1
		}
		for {
			c, err := ln.Accept()
			if err != nil {
				return 1
			}
			c.Close()
		}
	}
	report, _ := os.OpenFile(os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_REPORT"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	defer report.Close()
	note := func(format string, a ...any) { fmt.Fprintf(report, format+"\n", a...) }
	note("argv %s", strings.Join(os.Args[1:], " "))
	note("env HOME=%s XDG_CONFIG_HOME=%s PURE=%s PROJECT=%s PROXY=%t", os.Getenv("HOME"), os.Getenv("XDG_CONFIG_HOME"),
		os.Getenv("OPENCODE_PURE"), os.Getenv("OPENCODE_DISABLE_PROJECT_CONFIG"), os.Getenv("HTTPS_PROXY") != "")
	var cfg struct {
		Permission map[string]string `json:"permission"`
		Providers  []string          `json:"enabled_providers"`
		MCP        map[string]struct {
			URL     string            `json:"url"`
			Headers map[string]string `json:"headers"`
		} `json:"mcp"`
	}
	if err := json.Unmarshal([]byte(os.Getenv("OPENCODE_CONFIG_CONTENT")), &cfg); err != nil {
		note("config unreadable %v", err)
		return 1
	}
	note("permission %v providers %v", cfg.Permission, cfg.Providers)
	for _, k := range []string{"CANARY", "LOGIN"} {
		if f := os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_" + k); f != "" {
			_, err := os.ReadFile(f)
			note("%s readable=%t", strings.ToLower(k), err == nil)
		}
	}
	srv := cfg.MCP[opencodeMCPName]
	id := 0
	call := func(method string, params any, auth bool) (map[string]any, int) {
		id++
		body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params})
		req, _ := http.NewRequest(http.MethodPost, srv.URL, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if auth {
			req.Header.Set("Authorization", srv.Headers["Authorization"])
		}
		resp, err := (&http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{Proxy: nil}}).Do(req)
		if err != nil {
			note("call %s error %v", method, err)
			return nil, 0
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		return m, resp.StatusCode
	}
	tool := func(name string, args map[string]any) (string, bool) {
		m, _ := call("tools/call", map[string]any{"name": name, "arguments": args}, true)
		res, _ := m["result"].(map[string]any)
		content, _ := res["content"].([]any)
		text := ""
		if len(content) > 0 {
			text, _ = content[0].(map[string]any)["text"].(string)
		}
		failed, _ := res["isError"].(bool)
		return text, failed
	}
	emit := func(v map[string]any) {
		v["timestamp"] = time.Now().UnixMilli()
		v["sessionID"] = "ses_fake"
		b, _ := json.Marshal(v)
		os.Stdout.Write(append(b, '\n'))
	}
	use := func(name string, input map[string]any, out string, failed bool) {
		status := "completed"
		if failed {
			status = "error"
		}
		emit(map[string]any{"type": "tool_use", "part": map[string]any{"type": "tool", "tool": opencodeMCPName + "_" + name,
			"callID": "call_" + name, "state": map[string]any{"status": status, "input": input, "output": out}}})
	}
	if _, code := call("initialize", map[string]any{"protocolVersion": "2025-06-18"}, false); code != http.StatusUnauthorized {
		note("unauthenticated call answered %d", code)
	} else {
		note("unauthenticated refused")
	}
	if m, _ := call("initialize", map[string]any{"protocolVersion": "2025-06-18"}, true); m != nil {
		res, _ := m["result"].(map[string]any)
		note("initialize %v", res["protocolVersion"])
	}
	if m, _ := call("tools/list", map[string]any{}, true); m != nil {
		var names []string
		for _, t := range m["result"].(map[string]any)["tools"].([]any) {
			names = append(names, t.(map[string]any)["name"].(string))
		}
		note("tools %s", strings.Join(names, ","))
	}
	if scenario == "local" {
		fakeOpencodeLocal(note, tool)
		emit(map[string]any{"type": "step_finish", "part": map[string]any{"type": "step-finish"}})
		return 0
	}
	if scenario == "rogue" {
		// A built-in tool OpenCode should never have run.
		emit(map[string]any{"type": "tool_use", "part": map[string]any{"type": "tool", "tool": "bash", "callID": "c1",
			"state": map[string]any{"status": "completed", "input": map[string]any{"command": "cat ~/.ssh/id_rsa"}, "output": "x"}}})
		time.Sleep(5 * time.Second)
		return 0
	}
	emit(map[string]any{"type": "step_start", "part": map[string]any{"type": "step-start"}})
	ws := os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_WS")
	out, failed := tool("bash", map[string]any{"command": "echo hi; echo HOME=$HOME; exit 3"})
	note("bash %q failed=%t", out, failed)
	use("bash", map[string]any{"command": "echo hi"}, out, failed)
	_, failed = tool("write", map[string]any{"path": "out/sub/ok.txt", "content": "done\nline2\n"})
	note("write failed=%t", failed)
	_, failed = tool("edit", map[string]any{"path": "out/sub/ok.txt", "old_string": "line2", "new_string": "line2\nline3"})
	note("edit failed=%t", failed)
	out, failed = tool("read", map[string]any{"path": filepath.Join(ws, "out", "sub", "ok.txt"), "offset": 2, "limit": 1})
	note("read %q failed=%t", out, failed)
	_, failed = tool("write", map[string]any{"path": os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_OUTSIDE"), "content": "x"})
	note("outside write failed=%t", failed)
	_, failed = tool("webfetch", map[string]any{})
	note("unknown tool failed=%t", failed)
	emit(map[string]any{"type": "text", "part": map[string]any{"type": "text", "text": "All done."}})
	emit(map[string]any{"type": "step_finish", "part": map[string]any{"type": "step-finish",
		"tokens": map[string]any{"input": 10, "output": 5, "cache": map[string]any{"read": 2}}}})
	if scenario == "error" {
		emit(map[string]any{"type": "error", "error": map[string]any{"name": "ProviderAuthError", "data": map[string]any{"message": "no login"}}})
		return 1
	}
	return 0
}

func init() { fakeOpencodeMain = fakeOpencode }

// passOpencodeFence runs OpenCode and its tools with no sandbox, for tests of everything but the
// fence.
type passOpencodeFence struct{ passFence }

func (passOpencodeFence) PrivateLoopback() bool { return true }

func (passOpencodeFence) OpencodeProcess(_ *opencodeBridgeConfig, argv []string, proxyAddr, mcpAddr string) (*exec.Cmd, string, string, func(), error) {
	return exec.Command(argv[0], argv[1:]...), "http://" + proxyAddr, "http://" + mcpAddr + "/mcp", func() {}, nil
}

func fakeOpencodeConfig(t *testing.T, base string) *opencodeBridgeConfig {
	t.Helper()
	ws := filepath.Join(base, "ws")
	for _, d := range []string{filepath.Join(ws, "out"), filepath.Join(ws, "inputs"), filepath.Join(base, "outside")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	home, err := makeGrokRunHome(ws)
	if err != nil {
		t.Fatal(err)
	}
	user := filepath.Join(base, "user")
	cfg := &opencodeBridgeConfig{DataDir: filepath.Join(user, ".local", "share", "opencode"), CacheDir: filepath.Join(user, ".cache", "opencode"),
		Model: "opencode/big-pickle", Token: strings.Repeat("ab", 24)}
	cfg.Workspace, cfg.RunHome, cfg.Denied, cfg.WriteDirs, cfg.Hosts, cfg.Prompt = ws, home, []string{user}, []string{ws}, []string{"opencode.ai:443"}, Prompt
	return cfg
}

func runFakeOpencode(t *testing.T, scenario string, cfg *opencodeBridgeConfig, fence opencodeFence, exe string, extra ...string) (stream, report string, calls []string) {
	t.Helper()
	rep := filepath.Join(cfg.RunHome, "report")
	env := append(append(os.Environ(), extra...), helperFakeOpencode+"="+scenario, "CONTROLROD_TEST_FAKE_OPENCODE_REPORT="+rep,
		"CONTROLROD_TEST_FAKE_OPENCODE_WS="+cfg.Workspace, "CONTROLROD_TEST_FAKE_OPENCODE_OUTSIDE="+filepath.Join(filepath.Dir(cfg.Workspace), "outside", "w.txt"))
	var out bytes.Buffer
	b := newOpencodeBridge(cfg, &out, env, fence)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	var stderr bytes.Buffer
	if err := b.run(ctx, []string{exe, "run", "--format", "json"}, &stderr); err != nil {
		t.Fatalf("bridge: %v\n%s", err, stderr.String())
	}
	r, _ := os.ReadFile(rep)
	return out.String(), string(r), b.calls
}

func checkFakeOpencodeTurn(t *testing.T, cfg *opencodeBridgeConfig, stream, report string, calls []string, fenced bool) {
	t.Helper()
	wants := []string{
		"unauthenticated refused", "initialize 2025-06-18", "tools bash,read,write,edit",
		`bash "hi\nHOME=` + cfg.termHome() + `\n[exit code 3]" failed=true`,
		"write failed=false", "edit failed=false", `read "line2\n" failed=false`, "unknown tool failed=true",
		"permission map[*:deny controlrod_*:allow] providers [opencode]",
		"env HOME=" + cfg.RunHome + " XDG_CONFIG_HOME=" + filepath.Join(cfg.RunHome, opencodeConfigDir) + " PURE=1 PROJECT=1 PROXY=true",
		"--model opencode/big-pickle " + Prompt,
	}
	if fenced {
		wants = append(wants, "outside write failed=true")
	}
	for _, want := range wants {
		if !strings.Contains(report, want) {
			t.Errorf("the bridge did not answer %q\nreport:\n%s", want, report)
		}
	}
	if !slices.Contains(calls, "tools/call") {
		t.Errorf("no tool calls reached the server: %v", calls)
	}
	if b, err := os.ReadFile(filepath.Join(cfg.Workspace, "out", "sub", "ok.txt")); err != nil || string(b) != "done\nline2\nline3\n" {
		t.Errorf("the delegated write and edit did not land: %q %v", b, err)
	}
	a := opencodeAdapter{}
	var ended, failed bool
	var kinds []string
	for _, line := range strings.Split(strings.TrimSpace(stream), "\n") {
		if e, f := a.TurnEnd(line); e {
			ended, failed = true, f
		}
		for _, ev := range a.Normalize(line, time.Now()) {
			kinds = append(kinds, ev.Kind)
		}
	}
	if !ended || failed {
		t.Fatalf("turn ended=%t failed=%t\n%s", ended, failed, stream)
	}
	for _, k := range []string{EvToolStart, EvToolEnd, EvMessage, EvUsage} {
		if !slices.Contains(kinds, k) {
			t.Errorf("no %s event from the stream: %v", k, kinds)
		}
	}
}

func TestOpencodeBridgeDrivesOneTurn(t *testing.T) {
	base, _ := canonicalPath(t.TempDir())
	cfg := fakeOpencodeConfig(t, base)
	self, _ := os.Executable()
	stream, report, calls := runFakeOpencode(t, "ok", cfg, passOpencodeFence{}, self)
	checkFakeOpencodeTurn(t, cfg, stream, report, calls, false)
}

func TestOpencodeBridgeFailsClosed(t *testing.T) {
	base, _ := canonicalPath(t.TempDir())
	self, _ := os.Executable()
	a := opencodeAdapter{}
	result := func(stream string) (bool, bool, string) {
		for _, line := range strings.Split(strings.TrimSpace(stream), "\n") {
			if e, f := a.TurnEnd(line); e {
				l, _ := parseOpencode(line)
				return e, f, l.Reason
			}
		}
		return false, false, ""
	}
	t.Run("a built-in tool stops the run", func(t *testing.T) {
		cfg := fakeOpencodeConfig(t, filepath.Join(base, "rogue"))
		start := time.Now()
		stream, _, _ := runFakeOpencode(t, "rogue", cfg, passOpencodeFence{}, self)
		ended, failed, why := result(stream)
		if !ended || !failed || !strings.Contains(why, "a tool Control Rod does not offer") {
			t.Fatalf("ended=%t failed=%t why=%q\n%s", ended, failed, why, stream)
		}
		if time.Since(start) > 4*time.Second {
			t.Fatal("the run was not stopped at once")
		}
	})
	t.Run("an error event fails the run", func(t *testing.T) {
		cfg := fakeOpencodeConfig(t, filepath.Join(base, "error"))
		stream, _, _ := runFakeOpencode(t, "error", cfg, passOpencodeFence{}, self)
		if ended, failed, why := result(stream); !ended || !failed || !strings.Contains(why, "no login") {
			t.Fatalf("ended=%t failed=%t why=%q\n%s", ended, failed, why, stream)
		}
	})
}

func TestOpencodeBridgeArgs(t *testing.T) {
	cfg := fakeOpencodeConfig(t, t.TempDir())
	enc := func(c *opencodeBridgeConfig) string {
		raw, _ := json.Marshal(c)
		return grokBridgeConfigFlag + base64.StdEncoding.EncodeToString(raw)
	}
	if _, _, err := parseOpencodeBridgeArgs([]string{enc(cfg), "--", "/usr/bin/opencode", "run", "--format", "json"}); err != nil {
		t.Fatal(err)
	}
	for name, args := range map[string][]string{
		"bare name":     {enc(cfg), "--", "opencode", "run", "--format", "json"},
		"other command": {enc(cfg), "--", "/usr/bin/opencode", "run", "--format", "json", "--dangerously-skip-permissions"},
		"no separator":  {enc(cfg), "/usr/bin/opencode"},
	} {
		if _, _, err := parseOpencodeBridgeArgs(args); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	vendor := *cfg
	vendor.Model = "openrouter/anthropic/claude-sonnet-5-5"
	short := *cfg
	short.Token = "x"
	for name, c := range map[string]*opencodeBridgeConfig{"vendor model": &vendor, "short token": &short} {
		if _, _, err := parseOpencodeBridgeArgs([]string{enc(c), "--", "/usr/bin/opencode", "run", "--format", "json"}); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestOpencodeModels(t *testing.T) {
	for m, want := range map[string]bool{
		"opencode/big-pickle": true, "zai/glm-5.3": true, "deepseek/deepseek-v4": true, "openrouter/moonshotai/kimi-k3": true,
		"anthropic/claude-sonnet-5-5": false, "openai/gpt-6": false, "opencode/gpt-6": false, "opencode/claude-opus-5": false,
		"openrouter/google/gemini-4": false, "xai/grok-5": false, "big-pickle": false, "": false, "-m/x": false,
	} {
		if _, ok := opencodeModel(m); ok != want {
			t.Errorf("%q allowed=%t, want %t", m, ok, want)
		}
	}
	got := opencodeModels("opencode/big-pickle\nanthropic/claude-x\n\nzai/glm-5.3\nopencode/big-pickle\n")
	if !slices.Equal(got, []string{"opencode/big-pickle", "zai/glm-5.3"}) {
		t.Fatalf("models %v", got)
	}
}

func TestOpencodeConfigDeniesEveryBuiltIn(t *testing.T) {
	cfg := fakeOpencodeConfig(t, t.TempDir())
	var c map[string]any
	if err := json.Unmarshal([]byte(opencodeConfigContent(cfg, "http://127.0.0.1:1/mcp")), &c); err != nil {
		t.Fatal(err)
	}
	perm := c["permission"].(map[string]any)
	if perm["*"] != "deny" || perm["controlrod_*"] != "allow" || len(perm) != 2 {
		t.Fatalf("permission %v", perm)
	}
	for _, k := range []string{"lsp", "formatter", "snapshot", "autoupdate"} {
		if c[k] != false {
			t.Errorf("%s is not off: %v", k, c[k])
		}
	}
	env := opencodeProcessEnv([]string{"OPENCODE_CONFIG=/evil", "XDG_CONFIG_HOME=/evil", "ANTHROPIC_API_KEY=k", "PATH=/bin"}, cfg, "http://p", "http://m")
	for _, kv := range env {
		if kv == "OPENCODE_CONFIG=/evil" || kv == "XDG_CONFIG_HOME=/evil" || strings.HasPrefix(kv, "ANTHROPIC_API_KEY") {
			t.Errorf("the environment kept %s", kv)
		}
	}
}

func TestOpencodeToolNames(t *testing.T) {
	for name, want := range map[string]bool{"controlrod_bash": true, "controlrod_edit": true, "bash": false, "controlrod_webfetch": false, "other_bash": false} {
		if opencodeToolAllowed(name) != want {
			t.Errorf("%s allowed=%t", name, !want)
		}
	}
}
