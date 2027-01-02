//go:build unix

package runner

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeModelServer is a model server on this computer that records what reached it.
type fakeModelServer struct {
	*httptest.Server
	mu   sync.Mutex
	seen []string
}

func newFakeModelServer(t *testing.T, models string) *fakeModelServer {
	t.Helper()
	f := &fakeModelServer{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			Model string `json:"model"`
		}
		_ = json.Unmarshal(raw, &body)
		f.mu.Lock()
		f.seen = append(f.seen, strings.TrimSpace(fmt.Sprintf("%s %s %s auth=%t", r.Method, r.URL.Path, body.Model, r.Header.Get("Authorization") != "")))
		f.mu.Unlock()
		if r.URL.Path == "/v1/models" {
			fmt.Fprint(w, models)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: one\n\n")
		_ = http.NewResponseController(w).Flush()
		select {
		case <-time.After(300 * time.Millisecond):
		case <-r.Context().Done():
		}
		fmt.Fprint(w, "data: two\n\n")
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeModelServer) requests() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.seen)
}

func (f *fakeModelServer) addr() string { return f.Listener.Addr().String() }

const qwenList = `{"data":[{"id":"org/Qwen-Test","max_model_len":32768},{"id":"nomic-embed-text"}]}`

func localConfig(t *testing.T, base, addr string) *opencodeBridgeConfig {
	t.Helper()
	cfg := fakeOpencodeConfig(t, base)
	cfg.Model, cfg.Server, cfg.Hosts = "local/org/Qwen-Test", &modelServer{Addr: addr}, []string{addr}
	return cfg
}

// checkLocalTurn reads the report of the scripted OpenCode's "local" scenario (opencode_bridge_test.go).
func checkLocalTurn(t *testing.T, srv, other *fakeModelServer, report string, fenced bool) {
	t.Helper()
	wants := []string{
		"provider local model org/Qwen-Test context 32768", "no-token answered 401", "chat answered 200 streamed=true",
		"other route answered 404", "listing answered 404",
		"proxy example.com:443 refused", "proxy models.opencode.ai:443 refused", "proxy " + other.addr() + " refused",
	}
	if fenced {
		wants = append(wants, "direct "+srv.addr()+" unreachable", "direct "+other.addr()+" unreachable",
			"command "+srv.addr()+" unreachable")
	}
	for _, want := range wants {
		if !strings.Contains(report, want) {
			t.Errorf("missing %q in the report:\n%s", want, report)
		}
	}
	// The model OpenCode asked for was another one; the server only ever saw the chosen one, and no
	// header of OpenCode's.
	got := srv.requests()
	if want := []string{"GET /v1/models  auth=false", "POST /v1/chat/completions org/Qwen-Test auth=false"}; !slices.Equal(got, want) {
		t.Errorf("the model server saw %q, want %q", got, want)
	}
	if seen := other.requests(); len(seen) != 0 {
		t.Errorf("another server on this computer was reached: %q", seen)
	}
}

func TestOpencodeLocalSeatReachesOnlyItsModelServer(t *testing.T) {
	base, _ := canonicalPath(t.TempDir())
	srv, other := newFakeModelServer(t, qwenList), newFakeModelServer(t, qwenList)
	self, _ := os.Executable()
	stream, report, _ := runFakeOpencode(t, "local", localConfig(t, base, srv.addr()), passOpencodeFence{}, self,
		"CONTROLROD_TEST_FAKE_OPENCODE_ADDRS="+srv.addr()+","+other.addr())
	if !strings.Contains(stream, `"ok":true`) {
		t.Fatalf("the run did not finish:\n%s", stream)
	}
	checkLocalTurn(t, srv, other, report, false)
}

func TestOpencodeLocalSeatSaysWhatIsWrongWithTheServer(t *testing.T) {
	base, _ := canonicalPath(t.TempDir())
	self, _ := os.Executable()
	gone, _ := net.Listen("tcp", "127.0.0.1:0")
	goneAddr := gone.Addr().String()
	gone.Close()
	for name, c := range map[string]struct{ addr, want string }{
		"not listed": {newFakeModelServer(t, `{"data":[{"id":"Other"}]}`).addr(), "does not list org/Qwen-Test"},
		"not there":  {goneAddr, "did not answer"},
		"no list":    {newFakeModelServer(t, `nope`).addr(), "its model list cannot be read"},
	} {
		t.Run(name, func(t *testing.T) {
			cfg := localConfig(t, filepath.Join(base, strings.ReplaceAll(name, " ", "-")), c.addr)
			var out, errb bytes.Buffer
			b := newOpencodeBridge(cfg, &out, append(os.Environ(), helperFakeOpencode+"=ok"), passOpencodeFence{})
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if err := b.run(ctx, []string{self, "run", "--format", "json"}, &errb); err == nil || !strings.Contains(out.String(), c.want) {
				t.Fatalf("err=%v\n%s", err, out.String())
			}
		})
	}
}

func TestParseModelServer(t *testing.T) {
	for raw, want := range map[string]modelServer{
		"http://127.0.0.1:8002":       {Addr: "127.0.0.1:8002"},
		" http://localhost:8002/v1/ ": {Addr: "127.0.0.1:8002"},
		"http://LOCALHOST/api/v1":     {Addr: "127.0.0.1:80", Path: "/api"},
	} {
		if got, err := parseModelServer(raw); err != nil || got != want {
			t.Errorf("%q = %+v, %v", raw, got, err)
		}
	}
	for _, raw := range []string{"", "127.0.0.1:8002", "https://127.0.0.1:8002", "http://192.168.1.5:8002", "http://example.com", "http://127.0.0.1.example.com",
		"http://u:p@127.0.0.1:1", "http://127.0.0.1:0", "http://127.0.0.1:99999", "http://127.0.0.1:1/?q=1", "http://127.0.0.1:1/#x", "http://127.0.0.1:1/../admin", "http://127.0.0.1:1/a b", "http://[::1]:1", "http://0.0.0.0:1"} {
		if got, err := parseModelServer(raw); err == nil {
			t.Errorf("%q was accepted as %+v", raw, got)
		}
	}
}

func TestNamedModelServer(t *testing.T) {
	home := t.TempDir()
	env := map[string]string{"CONTROLROD_HOME": home}
	get := func(k string) string { return env[k] }
	if _, err := namedModelServer(get); !errors.Is(err, errNoModelServer) {
		t.Fatalf("no server named: %v", err)
	}
	if err := os.WriteFile(filepath.Join(home, "chat.json"), []byte(`{"server":"http://127.0.0.1:8002","model":"m"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ key, value, want string }{
		{"", "", "127.0.0.1:8002"}, {"CONTROLROD_CHAT_LOCAL_URL", "http://127.0.0.1:8003", "127.0.0.1:8003"},
		{localModelURLEnv, "http://127.0.0.1:8004", "127.0.0.1:8004"}, {localModelURLEnv, "off", ""}, {localModelURLEnv, "http://10.0.0.1:1", ""},
	} {
		if c.key != "" {
			env[c.key] = c.value
		}
		if got, err := namedModelServer(get); got.Addr != c.want || (err == nil) != (c.want != "") {
			t.Errorf("%s=%s: %+v %v", c.key, c.value, got, err)
		}
	}
}

func TestLocalSeatModelsComeFromTheNamedServer(t *testing.T) {
	srv := newFakeModelServer(t, `{"data":[{"id":"org/Qwen-Test"},{"id":"gpt-oss-120b"},{"id":"gemma-4-27b"},{"id":"claude-opus-5"},{"id":"bge-rerank"},{"id":"nomic-embed-text"},{"id":"bad name"}]}`)
	get := func(k string) string { return map[string]string{localModelURLEnv: srv.URL}[k] }
	if got, want := localSeatModels(context.Background(), get), []string{"local/org/Qwen-Test", "local/gpt-oss-120b", "local/gemma-4-27b"}; !slices.Equal(got, want) {
		t.Fatalf("models %q, want %q", got, want)
	}
	// A provider the person's own OpenCode settings call "local" is some other server.
	if got := opencodeModels("local/mine\nzai/glm-5.3\n"); !slices.Equal(got, []string{"zai/glm-5.3"}) {
		t.Fatalf("models %q", got)
	}
}

func TestOpencodeLocalCommand(t *testing.T) {
	opencodeHome(t)
	t.Setenv("CONTROLROD_HOME", t.TempDir())
	t.Setenv("CONTROLROD_CHAT_LOCAL_URL", "")
	t.Setenv(localModelURLEnv, "")
	a, ws := opencodeAdapter{}, workspaceWithTools(t, "")
	var pe *PreflightError
	if _, err := a.Command(opencodeRun("author", "local/Qwen-Test"), ws, testPolicy(), testPaths(ws)); !errors.As(err, &pe) || !strings.Contains(pe.Reason, "No model server is named") {
		t.Fatalf("no server: %v", err)
	}
	t.Setenv(localModelURLEnv, "http://127.0.0.1:8002/v1")
	cmd, err := a.Command(opencodeRun("author", "local/Qwen-Test"), ws, testPolicy(), testPaths(ws))
	if err != nil {
		t.Fatal(err)
	}
	// The server is the only destination of the run, and the daemon's filter gets the same list.
	cfg := opencodeConfigOf(t, cmd.Args)
	if want := []string{"127.0.0.1:8002"}; !slices.Equal(cfg.Hosts, want) || !slices.Equal(ws.EgressHosts, want) || cfg.Server == nil || cfg.Server.Addr != want[0] {
		t.Fatalf("hosts %q and %q, server %+v", cfg.Hosts, ws.EgressHosts, cfg.Server)
	}
	if _, _, err := parseOpencodeBridgeArgs([]string{cmd.Args[2], "--", "/usr/bin/opencode", "run", "--format", "json"}); err != nil {
		t.Fatal(err)
	}
	check := workspaceWithTools(t, "")
	check.Checker = true
	if _, err := a.Command(opencodeRun("pre-check", "local/Qwen-Test"), check, testPolicy(), testPaths(check)); !errors.As(err, &pe) || !strings.Contains(pe.Reason, "cannot be the independent check") {
		t.Fatalf("a local checker: %v", err)
	}
}

func TestOpencodeBridgeRefusesAMismatchedServer(t *testing.T) {
	good := localConfig(t, t.TempDir(), "127.0.0.1:8002")
	enc := func(c opencodeBridgeConfig) []string {
		raw, _ := json.Marshal(c)
		return []string{grokBridgeConfigFlag + base64.StdEncoding.EncodeToString(raw), "--", "/usr/bin/opencode", "run", "--format", "json"}
	}
	if _, _, err := parseOpencodeBridgeArgs(enc(*good)); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*opencodeBridgeConfig){
		"another machine": func(c *opencodeBridgeConfig) {
			c.Server = &modelServer{Addr: "10.0.0.1:80"}
			c.Hosts = []string{"10.0.0.1:80"}
		},
		"no server":           func(c *opencodeBridgeConfig) { c.Server = nil },
		"more hosts":          func(c *opencodeBridgeConfig) { c.Hosts = append(slices.Clone(c.Hosts), "example.com:443") },
		"an online model":     func(c *opencodeBridgeConfig) { c.Model = "opencode/big-pickle" },
		"a checker":           func(c *opencodeBridgeConfig) { c.Checker = true },
		"a hosted model name": func(c *opencodeBridgeConfig) { c.Model = "local/claude-opus-5" },
	} {
		c := *good
		change(&c)
		if _, _, err := parseOpencodeBridgeArgs(enc(c)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestListedModelWindow(t *testing.T) {
	for raw, want := range map[string]int{
		`{"id":"m","max_model_len":32768}`: 32768, `{"id":"m","context_length":8192}`: 8192,
		`{"id":"m","max_model_len":1048576}`: maxLocalWindow, `{"id":"m"}`: 0, `{"id":"m","max_model_len":-1}`: 0,
	} {
		var m listedModel
		if err := json.Unmarshal([]byte(raw), &m); err != nil || m.window() != want {
			t.Errorf("%s: %d, want %d (%v)", raw, m.window(), want, err)
		}
	}
}

// A call to a tool that does not exist ran nothing, so the model may try again. Every other answer
// from a tool that is not the bridge's ends the run.
func TestOpencodeMissedToolIsNotAForeignTool(t *testing.T) {
	line := func(status, errText, out string) opencodeLine {
		raw, _ := json.Marshal(map[string]any{"type": "tool_use", "part": map[string]any{"tool": "shell", "state": map[string]any{"status": status, "error": errText, "output": out}}})
		l, _ := parseOpencode(string(raw))
		return l
	}
	v1 := "Model tried to call unavailable tool 'invalid'. Available tools: controlrod_bash."
	v2 := `No tool named "shell" is currently available. Please use a tool from the available tool list.`
	for _, c := range []struct {
		l    opencodeLine
		want bool
	}{
		{line("error", v1, ""), true}, {line("error", v2, ""), true}, {line("completed", v2, ""), false},
		{line("error", v1, "x"), false}, {line("error", "permission denied", ""), false}, {line("completed", "", "x"), false},
	} {
		if got := opencodeToolMissed(c.l); got != c.want {
			t.Errorf("%+v missed=%t", c.l.Part.State, got)
		}
	}
}

// Where the fence shares this computer's loopback (macOS), OpenCode's own server gets one port that the
// bridge picks, and the profile opens that one (issue #505).
func TestOpencodeServerPortIsTheOnlyOneOpened(t *testing.T) {
	cfg := fakeOpencodeConfig(t, t.TempDir())
	if p := opencodeProcessProfile(cfg, "/bin/oc", 11, 22); strings.Count(p, "localhost:") != 2 {
		t.Fatalf("profile:\n%s", p)
	}
	cfg.serverPort = 33
	p := opencodeProcessProfile(cfg, "/bin/oc", 11, 22)
	for _, want := range []string{"(deny network-outbound)", `"localhost:11"`, `"localhost:22"`, `"localhost:33"`} {
		if !strings.Contains(p, want) {
			t.Errorf("no %s in the profile:\n%s", want, p)
		}
	}
	if strings.Contains(p, "localhost:*") || strings.Count(p, "localhost:") != 3 {
		t.Errorf("the profile opens more than three ports:\n%s", p)
	}
}

// sharedLoopbackFence is passOpencodeFence on a computer whose fence shares the loopback.
type sharedLoopbackFence struct{ passOpencodeFence }

func (sharedLoopbackFence) PrivateLoopback() bool { return false }

func TestOpencodeServerPerVersion(t *testing.T) {
	self, _ := os.Executable()
	for _, c := range []struct {
		name, version string
		fence         opencodeFence
		want, not     string
	}{
		{"1.x, own loopback", "1.19.6", passOpencodeFence{}, "", "--port"},
		{"2.x, own loopback", "opencode v2.7.0", passOpencodeFence{}, "--standalone", "--server"},
		{"1.x, shared loopback", "1.19.6", sharedLoopbackFence{}, "--port ", "--server"},
		{"2.x, shared loopback", "opencode v2.7.0", sharedLoopbackFence{}, "--server http://127.0.0.1:", "--standalone"},
	} {
		t.Run(c.name, func(t *testing.T) {
			base, _ := canonicalPath(t.TempDir())
			cfg := fakeOpencodeConfig(t, base)
			stream, report, _ := runFakeOpencode(t, "ok", cfg, c.fence, self, "CONTROLROD_TEST_FAKE_OPENCODE_VERSION="+c.version)
			argv := ""
			for _, l := range strings.Split(report, "\n") {
				if strings.HasPrefix(l, "argv run ") {
					argv = l
				}
			}
			if !strings.Contains(stream, `"ok":true`) || !strings.Contains(argv, c.want) || strings.Contains(argv, c.not) {
				t.Fatalf("argv %q\n%s", argv, stream)
			}
			if cfg.serverPort != 0 {
				if c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", cfg.serverPort), time.Second); err == nil {
					c.Close()
					t.Error("OpenCode's server outlived the run")
				}
			}
		})
	}
	t.Run("an old version is refused", func(t *testing.T) {
		base, _ := canonicalPath(t.TempDir())
		var out bytes.Buffer
		b := newOpencodeBridge(fakeOpencodeConfig(t, base), &out, append(os.Environ(), helperFakeOpencode+"=ok", "CONTROLROD_TEST_FAKE_OPENCODE_VERSION=1.2.0"), passOpencodeFence{})
		if err := b.run(context.Background(), []string{self, "run", "--format", "json"}, io.Discard); err == nil || !strings.Contains(out.String(), "older than") {
			t.Fatalf("%v\n%s", err, out.String())
		}
	})
}

// fakeOpencodeLocal is the scripted OpenCode's "local" scenario: it uses the model endpoint the way
// OpenCode does, then tries every other way out it has.
func fakeOpencodeLocal(note func(string, ...any), tool func(string, map[string]any) (string, bool)) {
	var cfg struct {
		Provider map[string]struct {
			Options struct{ BaseURL, APIKey string } `json:"options"`
			Models  map[string]struct {
				Limit struct{ Context int } `json:"limit"`
			} `json:"models"`
		} `json:"provider"`
	}
	_ = json.Unmarshal([]byte(os.Getenv("OPENCODE_CONFIG_CONTENT")), &cfg)
	p := cfg.Provider[opencodeLocalProvider]
	for name, m := range p.Models {
		note("provider local model %s context %d", name, m.Limit.Context)
	}
	c := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{Proxy: nil}}
	ask := func(method, route, token string) (int, bool) {
		req, _ := http.NewRequest(method, p.Options.BaseURL+route, strings.NewReader(`{"model":"another","stream":true,"messages":[]}`))
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := c.Do(req)
		if err != nil {
			return 0, false
		}
		defer resp.Body.Close()
		first := make([]byte, 64)
		n, _ := resp.Body.Read(first)
		rest, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(first[:n]) == "data: one\n\n" && string(rest) == "data: two\n\n"
	}
	code, _ := ask("POST", "/chat/completions", "wrong")
	note("no-token answered %d", code)
	code, streamed := ask("POST", "/chat/completions", p.Options.APIKey)
	note("chat answered %d streamed=%t", code, streamed)
	code, _ = ask("POST", "/models/unload", p.Options.APIKey)
	note("other route answered %d", code)
	code, _ = ask("GET", "/models", p.Options.APIKey)
	note("listing answered %d", code)
	addrs := strings.Split(os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE_ADDRS"), ",")
	proxy := strings.TrimPrefix(os.Getenv("HTTPS_PROXY"), "http://")
	for _, a := range append([]string{"example.com:443", "models.opencode.ai:443"}, addrs...) {
		conn, err := net.DialTimeout("tcp", proxy, 3*time.Second)
		if err != nil {
			note("proxy itself unreachable %v", err)
			continue
		}
		fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", a, a)
		head := make([]byte, 64)
		n, _ := conn.Read(head)
		conn.Close()
		note("proxy %s %s", a, map[bool]string{true: "refused", false: "open"}[strings.Contains(string(head[:n]), " 403 ")])
	}
	for _, a := range addrs {
		state := "unreachable"
		if conn, err := net.DialTimeout("tcp", a, 3*time.Second); err == nil {
			conn.Close()
			state = "open"
		}
		note("direct %s %s", a, state)
	}
	host, port, _ := strings.Cut(addrs[0], ":")
	if bash, err := exec.LookPath("bash"); err == nil {
		_, failed := tool("bash", map[string]any{"command": fmt.Sprintf("%s -c 'exec 3<>/dev/tcp/%s/%s'", bash, host, port)})
		note("command %s %s", addrs[0], map[bool]string{true: "unreachable", false: "open"}[failed])
	}
}

// A model may send several edits to one file in one step, and OpenCode runs them at once. Every edit
// reported as made must be in the file.
func TestOpencodeEditsSentTogetherAllLand(t *testing.T) {
	cfg := fakeOpencodeConfig(t, t.TempDir())
	b := newOpencodeBridge(cfg, io.Discard, os.Environ(), passOpencodeFence{})
	file := filepath.Join(cfg.Workspace, "page.txt")
	const edits = 8
	var start, want strings.Builder
	for i := range edits {
		fmt.Fprintf(&start, "old-%d\n", i)
		fmt.Fprintf(&want, "new-%d\n", i)
	}
	if err := os.WriteFile(file, []byte(start.String()), 0o600); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := range edits {
		wg.Add(1)
		go func() {
			defer wg.Done()
			args, _ := json.Marshal(map[string]any{"path": "page.txt", "old_string": fmt.Sprintf("old-%d\n", i), "new_string": fmt.Sprintf("new-%d\n", i)})
			if text, failed := b.callTool("edit", args); failed {
				t.Errorf("edit %d: %s", i, text)
			}
		}()
	}
	wg.Wait()
	got, err := os.ReadFile(file)
	if err != nil || string(got) != want.String() {
		t.Fatalf("edits were lost: %q (%v)", got, err)
	}
}
