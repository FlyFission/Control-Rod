//go:build unix

package runner

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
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

	"github.com/santhosh-tekuri/jsonschema/v6"
)

func connectViaProxy(addr, target string) (*http.Response, error) {
	conn, err := net.DialTimeout("tcp", addr, 2*time.Second)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target); err != nil {
		return nil, err
	}
	return http.ReadResponse(bufio.NewReader(conn), nil)
}

func TestAuthorEgressFilterStartsAndInjectsProxyEnvDuringRun(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	t.Setenv("HTTP_PROXY", "http://stale.invalid:1")
	t.Setenv("http_proxy", "http://stale-lower.invalid:1")
	t.Setenv("HTTPS_PROXY", "http://stale.invalid:1")
	t.Setenv("https_proxy", "http://stale-lower.invalid:1")
	t.Setenv("NO_PROXY", "*")
	t.Setenv("no_proxy", "127.0.0.1,localhost")

	home := t.TempDir()
	readyFile := filepath.Join(t.TempDir(), "proxy-ready")
	releaseFile := filepath.Join(t.TempDir(), "release")
	script := fmt.Sprintf(`set -eu
printf '%%s\n%%s\n%%s\n%%s\n' "$HTTP_PROXY" "$http_proxy" "$HTTPS_PROXY" "$https_proxy" > %q
env > out/env.txt
i=0
while [ ! -f %q ] && [ "$i" -lt 200 ]; do
  sleep 0.02
  i=$((i + 1))
done
echo '{"type":"result","subtype":"success"}'
`, readyFile, releaseFile)

	job := &Job{
		Run: testRun("run-egress-author", "author"),
		Inputs: []NamedFile{
			{Name: "BRIEF.md", ContentBase64: b64("Run with egress filter.")},
			{Name: "FAKE.sh", ContentBase64: b64(script)},
		},
	}
	api := newEgressAPI(t, nil)
	d := New(Config{
		API:      api.srv.URL,
		Token:    testToken,
		Home:     home,
		Timeout:  15 * time.Second,
		Runtimes: []string{RuntimeFake},
		Version:  "test",
		Logger:   slog.New(slog.NewTextHandler(io.Discard, nil)),
	})

	done := make(chan Completion, 1)
	go func() {
		done <- d.Execute(context.Background(), job)
	}()

	var proxyURL string
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		b, err := os.ReadFile(readyFile)
		if err == nil {
			lines := strings.Split(strings.TrimSpace(string(b)), "\n")
			if len(lines) == 4 && lines[0] != "" &&
				lines[0] == lines[1] && lines[1] == lines[2] && lines[2] == lines[3] {
				proxyURL = lines[0]
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	if proxyURL == "" {
		_ = os.WriteFile(releaseFile, []byte("go"), 0o600)
		comp := <-done
		t.Fatalf("author run did not observe HTTP_PROXY/http_proxy/HTTPS_PROXY/https_proxy (status=%q err=%q)", comp.Status, comp.Error)
	}
	if !strings.HasPrefix(proxyURL, "http://127.0.0.1:") {
		_ = os.WriteFile(releaseFile, []byte("go"), 0o600)
		<-done
		t.Fatalf("unexpected proxy URL %q", proxyURL)
	}

	proxyAddr := strings.TrimPrefix(proxyURL, "http://")
	resp, err := connectViaProxy(proxyAddr, "blocked.example.com:443")
	if err != nil {
		_ = os.WriteFile(releaseFile, []byte("go"), 0o600)
		<-done
		t.Fatalf("proxy unreachable while author run active: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden || resp.Header.Get("X-ControlRod-Egress") != "blocked" {
		_ = os.WriteFile(releaseFile, []byte("go"), 0o600)
		<-done
		t.Fatalf("expected 403 X-ControlRod-Egress=blocked from active proxy, got %d (%q)", resp.StatusCode, resp.Header.Get("X-ControlRod-Egress"))
	}

	if err := os.WriteFile(releaseFile, []byte("go"), 0o600); err != nil {
		t.Fatal(err)
	}
	comp := <-done
	if comp.Status != "succeeded" {
		t.Fatalf("author run failed: status=%q err=%q", comp.Status, comp.Error)
	}

	// Verify deferred ef.Close() tore down the proxy once Execute finished.
	if conn, err := net.DialTimeout("tcp", proxyAddr, 200*time.Millisecond); err == nil {
		_ = conn.Close()
		t.Fatalf("egress proxy %s remained open after author run finished", proxyAddr)
	}

	envText := mustRead(t, filepath.Join(home, "work", "WP-0007", "r2", "author-1-run-egress-author", "out", "env.txt"))
	// Match whole variable names: YARN_HTTPS_PROXY or GLOBAL_AGENT_NO_PROXY in
	// the host environment are other variables, not a second HTTPS_PROXY.
	values := map[string][]string{}
	for _, line := range strings.Split(envText, "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			values[k] = append(values[k], v)
		}
	}
	for _, key := range []string{"HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy"} {
		if got := values[key]; len(got) != 1 || got[0] != proxyURL {
			t.Fatalf("expected single %s=%s in child env:\n%s", key, proxyURL, envText)
		}
	}
	for _, stripped := range []string{"NO_PROXY", "no_proxy"} {
		if _, ok := values[stripped]; ok {
			t.Fatalf("child env still contains %s=:\n%s", stripped, envText)
		}
	}
}

func TestWireAuthorEgressFilterPoliciesAndCheckerSkip(t *testing.T) {
	t.Run("enabled by default for real runtime when env unset", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "")
		cmd := exec.Command("true")
		ef, err := wireAuthorEgressFilter(RuntimeClaude, "public", cmd, &Workspace{}, testPolicy())
		if err != nil || ef == nil {
			t.Fatalf("expected active filter by default, got ef=%v err=%v", ef, err)
		}
		defer ef.Close()
		if v := envValue(cmd.Env, "HTTP_PROXY"); v != "http://"+ef.Addr() {
			t.Fatalf("HTTP_PROXY=%q want %q", v, "http://"+ef.Addr())
		}
	})

	t.Run("disabled when CONTROLROD_EGRESS_FILTER=0", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "0")
		cmd := exec.Command("true")
		ef, err := wireAuthorEgressFilter(RuntimeClaude, "public", cmd, &Workspace{}, testPolicy())
		if err != nil || ef != nil {
			t.Fatalf("expected nil filter, got ef=%v err=%v", ef, err)
		}
		if v := envValue(cmd.Env, "HTTP_PROXY"); v != "" {
			t.Fatalf("HTTP_PROXY injected when CONTROLROD_EGRESS_FILTER=0: %q", v)
		}
	})

	t.Run("checker workspace skips proxy even when enabled", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
		called := 0
		old := startEgressFilter
		startEgressFilter = func(hosts []string) (*EgressFilter, error) {
			called++
			return old(hosts)
		}
		t.Cleanup(func() { startEgressFilter = old })

		cmd := exec.Command("true")
		ef, err := wireAuthorEgressFilter(RuntimeClaude, "public", cmd, &Workspace{Checker: true}, testPolicy())
		if err != nil || ef != nil {
			t.Fatalf("expected nil filter for checker, got ef=%v err=%v", ef, err)
		}
		if called != 0 {
			t.Fatalf("startEgressFilter called %d times for checker", called)
		}
		for _, k := range []string{"HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy"} {
			if v := envValue(cmd.Env, k); v != "" {
				t.Fatalf("%s injected on checker command: %q", k, v)
			}
		}
	})

	t.Run("sandbox empty AllowedHosts with no provider hosts denies all outbound CONNECT", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
		cmd := exec.Command("true")
		cmd.Env = []string{"http_proxy=http://old:1", "ALL_PROXY=socks5://old:1", "all_proxy=socks5://old:1", "NO_PROXY=*", "no_proxy=localhost", "KEEP=1"}
		p := testPolicy()
		p.AllowedHosts = []string{}
		ef, err := wireAuthorEgressFilter("", "public", cmd, &Workspace{}, p)
		if err != nil || ef == nil {
			t.Fatalf("wireAuthorEgressFilter: ef=%v err=%v", ef, err)
		}
		defer ef.Close()

		want := "http://" + ef.Addr()
		for _, k := range []string{"HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy"} {
			if got := envValue(cmd.Env, k); got != want {
				t.Fatalf("%s=%q want %q", k, got, want)
			}
		}
		for _, k := range []string{"ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"} {
			if got := envValue(cmd.Env, k); got != "" {
				t.Fatalf("%s=%q was not stripped", k, got)
			}
		}
		if got := envValue(cmd.Env, "KEEP"); got != "1" {
			t.Fatalf("unrelated env KEEP=%q", got)
		}
		resp, err := connectViaProxy(ef.Addr(), "127.0.0.1:11434")
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("empty AllowedHosts should deny 127.0.0.1:11434, got %d", resp.StatusCode)
		}
	})

	t.Run("sandbox empty AllowedHosts still includes runtime provider host without mutating policy", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
		for _, tc := range []struct {
			runtime   string
			wantHosts []string
		}{
			// Claude carries its OAuth refresh hosts (harnessSignInHosts).
			{runtime: RuntimeClaude, wantHosts: []string{"api.anthropic.com:443", "platform.claude.com:443", "console.anthropic.com:443"}},
			// Codex also carries its ChatGPT sign-in hosts (harnessSignInHosts).
			{runtime: RuntimeCodex, wantHosts: []string{"api.openai.com:443", "chatgpt.com:443", "auth.openai.com:443"}},
		} {
			t.Run(tc.runtime, func(t *testing.T) {
				var gotHosts []string
				old := startEgressFilter
				startEgressFilter = func(hosts []string) (*EgressFilter, error) {
					gotHosts = append([]string(nil), hosts...)
					return old(hosts)
				}
				t.Cleanup(func() { startEgressFilter = old })

				cmd := exec.Command("true")
				p := testPolicy()
				p.AllowedHosts = []string{}
				ef, err := wireAuthorEgressFilter(tc.runtime, "public", cmd, &Workspace{}, p)
				if err != nil || ef == nil {
					t.Fatalf("wireAuthorEgressFilter: ef=%v err=%v", ef, err)
				}
				defer ef.Close()

				if !slices.Equal(gotHosts, tc.wantHosts) {
					t.Fatalf("hosts=%v want %v", gotHosts, tc.wantHosts)
				}
				if len(p.AllowedHosts) != 0 {
					t.Fatalf("sandbox.AllowedHosts was mutated: %v", p.AllowedHosts)
				}
				resp, err := connectViaProxy(ef.Addr(), "127.0.0.1:11434")
				if err != nil {
					t.Fatal(err)
				}
				_ = resp.Body.Close()
				if resp.StatusCode != http.StatusForbidden {
					t.Fatalf("non-provider host should be blocked, got %d", resp.StatusCode)
				}
			})
		}
	})

	t.Run("sandbox AllowedHosts combines with provider hosts, deduplicates, and preserves explicit ports", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
		var gotHosts []string
		old := startEgressFilter
		startEgressFilter = func(hosts []string) (*EgressFilter, error) {
			gotHosts = append([]string(nil), hosts...)
			return old(hosts)
		}
		t.Cleanup(func() { startEgressFilter = old })

		cmd := exec.Command("true")
		p := testPolicy()
		p.AllowedHosts = []string{"docs.example.org", "127.0.0.1:11434", "api.anthropic.com"}
		ef, err := wireAuthorEgressFilter(RuntimeClaude, "public", cmd, &Workspace{}, p)
		if err != nil || ef == nil {
			t.Fatalf("wireAuthorEgressFilter: ef=%v err=%v", ef, err)
		}
		defer ef.Close()

		want := []string{"docs.example.org:443", "127.0.0.1:11434", "api.anthropic.com:443", "platform.claude.com:443", "console.anthropic.com:443"}
		if !slices.Equal(gotHosts, want) {
			t.Fatalf("hosts=%v want %v", gotHosts, want)
		}
		if !slices.Equal(p.AllowedHosts, []string{"docs.example.org", "127.0.0.1:11434", "api.anthropic.com"}) {
			t.Fatalf("sandbox.AllowedHosts mutated: %v", p.AllowedHosts)
		}
	})
}

func TestCheckerExecuteNeverStartsAuthorEgressProxy(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")

	binDir := t.TempDir()
	claudeBin := filepath.Join(binDir, "claude")
	rawBin := []byte("#!/bin/sh\nexit 0\n")
	if err := os.WriteFile(claudeBin, rawBin, 0o755); err != nil {
		t.Fatal(err)
	}
	sumBytes := sha256.Sum256(rawBin)
	sumHex := hex.EncodeToString(sumBytes[:])

	oldResolve := resolveArtifact
	resolveArtifact = func(binary string) (RuntimeArtifact, error) {
		if binary != "claude" {
			return RuntimeArtifact{}, fmt.Errorf("unexpected binary %q", binary)
		}
		return RuntimeArtifact{
			Path:   claudeBin,
			Digest: Digest{Algorithm: "sha256", Value: sumHex},
		}, nil
	}
	t.Cleanup(func() { resolveArtifact = oldResolve })

	egressCalls := 0
	oldStart := startEgressFilter
	startEgressFilter = func(hosts []string) (*EgressFilter, error) {
		egressCalls++
		return oldStart(hosts)
	}
	t.Cleanup(func() { startEgressFilter = oldStart })

	pj := policyJob(t, testPolicy())
	run := pj.Run
	run.ID = "run-chk-egress"
	run.Role = "pre-check"
	run.Runtime = RuntimeRef{Kind: "subscription", Provider: RuntimeClaude, Model: "default"}
	job := &Job{
		Run:                 run,
		Inputs:              []NamedFile{{Name: "BRIEF.md", ContentBase64: b64("Check deliverables.")}},
		SandboxPolicyRaw:    pj.SandboxPolicyRaw,
		SandboxPolicyDigest: pj.SandboxPolicyDigest,
	}

	probe := answers(map[string]ans{
		"claude --version":   {"2.1.0 (Claude Code)", 0},
		"claude auth status": {"", 0},
	})
	d := New(Config{
		API:                "http://127.0.0.1:1",
		Token:              testToken,
		Home:               t.TempDir(),
		Timeout:            10 * time.Second,
		Runtimes:           []string{RuntimeClaude},
		Version:            "test",
		Probe:              probe.run,
		LookPath:           found,
		ManagedCodexConfig: []string{},
		Logger:             slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	d.probe(context.Background())

	comp := d.Execute(context.Background(), job)
	if egressCalls != 0 {
		t.Fatalf("checker run started author egress proxy %d times", egressCalls)
	}
	// Sanity check that the run progressed past VerifyLaunch (into checker admission)
	// rather than aborting before the egress wiring point.
	if strings.Contains(comp.Error, "has not passed the sandbox preflight") ||
		strings.Contains(comp.Error, "not available") ||
		strings.Contains(comp.Error, "sandbox policy") {
		t.Fatalf("checker run aborted before reaching egress wiring point: %+v", comp)
	}
}

// A ChatGPT-signed-in Codex talks to chatgpt.com and refreshes at auth.openai.com. The
// default-on author egress filter must let both through, or Codex fails on its first run.
func TestAuthorEgressHostsAllowCodexChatGPTSignIn(t *testing.T) {
	for _, sandbox := range []*SandboxPolicy{nil, {AllowedHosts: []string{"github.com"}}} {
		hosts := authorEgressHosts("codex", sandbox)
		ef, err := StartEgressFilter(hosts)
		if err != nil {
			t.Fatalf("start egress filter: %v", err)
		}
		for _, h := range []string{"api.openai.com:443", "chatgpt.com:443", "auth.openai.com:443"} {
			if !ef.isAllowed(h) {
				t.Errorf("sandbox=%v: %s blocked; allowlist %v", sandbox != nil, h, hosts)
			}
		}
		if ef.isAllowed("example.com:443") {
			t.Errorf("sandbox=%v: example.com allowed; allowlist %v", sandbox != nil, hosts)
		}
		_ = ef.Close()
	}
	for _, h := range authorEgressHosts("claude", nil) {
		if strings.HasPrefix(h, "chatgpt.com") || strings.HasPrefix(h, "auth.openai.com") {
			t.Errorf("claude allowlist carries Codex sign-in host %s", h)
		}
	}
}

// A subscription sign-in refreshes its token at a host that is not a model endpoint, so each
// harness's refresh host is on the allowlist (review DMN-6).
func TestAuthorEgressHostsCarryTheSignInRefreshHosts(t *testing.T) {
	for runtime, want := range map[string][]string{
		RuntimeClaude: {"platform.claude.com:443", "console.anthropic.com:443"},
		RuntimeCodex:  {"chatgpt.com:443", "auth.openai.com:443"},
		RuntimeAgy:    {"oauth2.googleapis.com:443"},
	} {
		got := authorEgressHosts(runtime, testPolicy())
		for _, h := range want {
			if !slices.Contains(got, h) {
				t.Errorf("%s: %s missing from %v", runtime, h, got)
			}
		}
	}
}

// egressAPI is a control plane that keeps every log post carrying an egress record.
type egressAPI struct {
	mu     sync.Mutex
	posts  []egressPost
	answer func(n int) (int, string) // status and body for the nth post, counting from 1
	srv    *httptest.Server
}

type egressPost struct {
	Path string
	Body []byte
}

func newEgressAPI(t *testing.T, answer func(n int) (int, string)) *egressAPI {
	t.Helper()
	a := &egressAPI{answer: answer}
	a.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var probe struct {
			Egress json.RawMessage `json:"egress"`
		}
		_ = json.Unmarshal(b, &probe)
		a.mu.Lock()
		status, body := 200, `{"stop":false,"lease_expires_at":"2099-01-01T00:00:00Z"}`
		if probe.Egress != nil {
			a.posts = append(a.posts, egressPost{Path: r.URL.Path, Body: b})
			if a.answer != nil {
				status, body = a.answer(len(a.posts))
			}
		}
		a.mu.Unlock()
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(a.srv.Close)
	return a
}

// egressOnlyAPI takes the egress record and answers 503 to everything else, so a run's events stay
// with its completion, where a test can read them.
func egressOnlyAPI(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var probe struct {
			Egress json.RawMessage `json:"egress"`
		}
		if json.NewDecoder(r.Body).Decode(&probe) != nil || probe.Egress == nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, `{"stop":false,"lease_expires_at":"2099-01-01T00:00:00Z"}`)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func (a *egressAPI) got() []egressPost {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.posts)
}

// egressBody is a log post as the control plane reads it.
type egressBody struct {
	ClaimToken string          `json:"claim_token"`
	Lines      []string        `json:"lines"`
	Egress     json.RawMessage `json:"egress"`
}

func parseEgress(t *testing.T, p egressPost) (egressBody, RunEgressWire) {
	t.Helper()
	var b egressBody
	if err := json.Unmarshal(p.Body, &b); err != nil {
		t.Fatal(err)
	}
	var rec RunEgressWire
	if err := json.Unmarshal(b.Egress, &rec); err != nil {
		t.Fatal(err)
	}
	return b, rec
}

// egressSchema compiles the generated RunEgress contract, so a test checks what the daemon sends
// against the control plane's own schema and not against a copy of it.
func egressSchema(t *testing.T) *jsonschema.Schema {
	t.Helper()
	dir := filepath.Join("..", "..", "..", "spec", "generated", "json-schema")
	c := jsonschema.NewCompiler()
	c.AssertFormat()
	for _, name := range []string{"RunEgress.json", "EgressConnection.json", "DataLane.json"} {
		raw, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if err := c.AddResource("https://controlrod.test/"+name, doc); err != nil {
			t.Fatal(err)
		}
	}
	s, err := c.Compile("https://controlrod.test/RunEgress.json")
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func validateEgress(t *testing.T, raw []byte) {
	t.Helper()
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if err := egressSchema(t).Validate(doc); err != nil {
		t.Fatalf("the record breaks the contract: %v\n%s", err, raw)
	}
}

func egressDaemon(t *testing.T, api string) *Daemon {
	t.Helper()
	return New(Config{
		API: api, Token: testToken, Home: t.TempDir(), Timeout: 20 * time.Second,
		Runtimes: []string{RuntimeFake}, Version: "test",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func fastEgressRetries(t *testing.T) {
	t.Helper()
	old := egressSendWaits
	egressSendWaits = []time.Duration{time.Millisecond, time.Millisecond}
	t.Cleanup(func() { egressSendWaits = old })
}

// egressJob is an author job whose package carries lane (none when empty). The script runs
// first; the run then ends as the script ends.
func egressJob(id, lane, script string) *Job {
	job := &Job{
		Run: testRun(id, "author"),
		Inputs: []NamedFile{
			{Name: "BRIEF.md", ContentBase64: b64("Run with egress filter.")},
			{Name: "FAKE.sh", ContentBase64: b64(script)},
		},
	}
	job.Claim.Token = "claim-" + id
	if lane != "" {
		job.Package = json.RawMessage(`{"data_lane":"` + lane + `"}`)
	}
	return job
}

const egressDoneScript = `echo '{"type":"result","subtype":"success"}'
`

// connectThroughTheFilter has the run's proxy refuse or take one CONNECT while the run is held
// open by its script, which waits for the release file. The script writes the proxy address
// first. The returned function releases the run.
func holdRunAndConnect(t *testing.T, d *Daemon, job *Job, target string, tail string) (Completion, int) {
	t.Helper()
	ready := filepath.Join(t.TempDir(), "ready")
	release := filepath.Join(t.TempDir(), "release")
	job.Inputs[1].ContentBase64 = b64(fmt.Sprintf(`printf '%%s' "$HTTP_PROXY" > %q.tmp && mv %q.tmp %q
i=0
while [ ! -f %q ] && [ "$i" -lt 500 ]; do sleep 0.02; i=$((i + 1)); done
%s`, ready, ready, ready, release, tail))
	done := make(chan Completion, 1)
	go func() { done <- d.Execute(context.Background(), job) }()
	var proxy string
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(15 * time.Millisecond) {
		if b, err := os.ReadFile(ready); err == nil && len(b) > 0 {
			proxy = strings.TrimPrefix(string(b), "http://")
			break
		}
	}
	status := 0
	if proxy != "" && target != "" {
		if resp, err := connectViaProxy(proxy, target); err == nil {
			status = resp.StatusCode
			_ = resp.Body.Close()
		}
	}
	_ = os.WriteFile(release, []byte("go"), 0o600)
	comp := <-done
	if proxy == "" {
		t.Fatalf("the run never reported its proxy (status=%q err=%q)", comp.Status, comp.Error)
	}
	return comp, status
}

func TestEgressRecordIsSentBeforeCompletionOnSuccess(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	comp, status := holdRunAndConnect(t, d, egressJob("egress-ok", "internal", ""), "blocked.example.com:443", egressDoneScript)
	if comp.Status != "succeeded" || status != http.StatusForbidden {
		t.Fatalf("status=%q err=%q connect=%d", comp.Status, comp.Error, status)
	}
	posts := api.got()
	if len(posts) != 1 || posts[0].Path != "/runner/runs/"+"egress-ok"+"/log" {
		t.Fatalf("posts = %+v", posts)
	}
	b, rec := parseEgress(t, posts[0])
	if b.ClaimToken != "claim-egress-ok" || b.Lines == nil || len(b.Lines) != 0 {
		t.Fatalf("body = %+v", b)
	}
	validateEgress(t, b.Egress)
	if rec.Coverage != EgressCoverageProxyHonouring || rec.Lane != "internal" || rec.NotItemised != 0 || len(rec.Connections) != 1 {
		t.Fatalf("record = %+v", rec)
	}
	c := rec.Connections[0]
	if c.Host != "blocked.example.com" || c.Port != 443 || c.Decision != EgressRefused || c.End != EgressEndRefused || c.BytesSent != 0 {
		t.Fatalf("connection = %+v", c)
	}
}

func TestEgressRecordIsSentWhenTheRunFails(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	comp, _ := holdRunAndConnect(t, d, egressJob("egress-fail", "public", ""), "blocked.example.com:443", "exit 3\n")
	if comp.Status != "failed" || strings.Contains(comp.Error, "record of what the run connected to") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("posts = %d", len(posts))
	}
	b, rec := parseEgress(t, posts[0])
	validateEgress(t, b.Egress)
	if len(rec.Connections) != 1 || rec.Connections[0].Host != "blocked.example.com" {
		t.Fatalf("record = %+v", rec)
	}
}

func TestEgressRecordIsSentWhenTheRunIsCancelled(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	job := egressJob("egress-cancel", "public", "")
	ready := filepath.Join(t.TempDir(), "ready")
	job.Inputs[1].ContentBase64 = b64(fmt.Sprintf(`printf '%%s' "$HTTP_PROXY" > %q.tmp && mv %q.tmp %q
sleep 60
`, ready, ready, ready))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan Completion, 1)
	go func() { done <- d.Execute(ctx, job) }()
	var proxy string
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(15 * time.Millisecond) {
		if b, err := os.ReadFile(ready); err == nil && len(b) > 0 {
			proxy = strings.TrimPrefix(string(b), "http://")
			break
		}
	}
	if proxy == "" {
		cancel()
		<-done
		t.Fatal("the run never reported its proxy")
	}
	if resp, err := connectViaProxy(proxy, "blocked.example.com:443"); err == nil {
		_ = resp.Body.Close()
	}
	cancel()
	var comp Completion
	select {
	case comp = <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("the cancelled run did not end")
	}
	if comp.Status == "succeeded" {
		t.Fatalf("a cancelled run succeeded: %+v", comp)
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("status=%q err=%q posts=%d", comp.Status, comp.Error, len(posts))
	}
	b, rec := parseEgress(t, posts[0])
	validateEgress(t, b.Egress)
	if len(rec.Connections) != 1 || rec.Connections[0].Decision != EgressRefused {
		t.Fatalf("record = %+v", rec)
	}
}

func TestEgressSendFailureFailsTheRunAfterBoundedRetries(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	fastEgressRetries(t)
	api := newEgressAPI(t, func(int) (int, string) { return 503, "down" })
	d := egressDaemon(t, api.srv.URL)
	comp := d.Execute(context.Background(), egressJob("egress-down", "public", egressDoneScript))
	if n := len(api.got()); n != 1+len(egressSendWaits) {
		t.Fatalf("tried %d times, want %d", n, 1+len(egressSendWaits))
	}
	if comp.Status != "failed" || !strings.Contains(comp.Error, "record of what the run connected to could not be delivered") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
}

func TestEgressSendIsRetriedAndThenAccepted(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	fastEgressRetries(t)
	api := newEgressAPI(t, func(n int) (int, string) {
		if n == 1 {
			return 502, "bad gateway"
		}
		return 200, `{"stop":false,"lease_expires_at":"2099-01-01T00:00:00Z"}`
	})
	d := egressDaemon(t, api.srv.URL)
	comp := d.Execute(context.Background(), egressJob("egress-retry", "public", egressDoneScript))
	if comp.Status != "succeeded" || len(api.got()) != 2 {
		t.Fatalf("status=%q err=%q posts=%d", comp.Status, comp.Error, len(api.got()))
	}
	first, second := api.got()[0].Body, api.got()[1].Body
	if !bytes.Equal(first, second) {
		t.Fatal("a resend differs from the first try, so the control plane would refuse it")
	}
}

func TestEgressRefusalForGoodIsNotRetriedAndKeepsAFailedRunFailed(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	fastEgressRetries(t)
	api := newEgressAPI(t, func(int) (int, string) {
		return 409, `{"refusal":{"code":"egress-already-recorded"}}`
	})
	d := egressDaemon(t, api.srv.URL)
	comp := d.Execute(context.Background(), egressJob("egress-409", "public", "exit 2\n"))
	if n := len(api.got()); n != 1 {
		t.Fatalf("a refusal for good was tried %d times", n)
	}
	if comp.Status != "failed" || !strings.Contains(comp.Error, "egress-already-recorded") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
}

func TestEgressLocalOnlyLaneRefusesEveryConnectionAndRecordsIt(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	comp, status := holdRunAndConnect(t, d, egressJob("egress-local", "restricted", ""), "api.anthropic.com:443", egressDoneScript)
	if comp.Status != "succeeded" || status != http.StatusForbidden {
		t.Fatalf("status=%q err=%q connect=%d", comp.Status, comp.Error, status)
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("posts = %d", len(posts))
	}
	b, rec := parseEgress(t, posts[0])
	validateEgress(t, b.Egress)
	if rec.Lane != "restricted" || len(rec.Connections) != 1 || rec.Connections[0].Decision != EgressRefused || rec.Connections[0].Host != "api.anthropic.com" {
		t.Fatalf("record = %+v", rec)
	}
}

func TestEgressLocalOnlyLaneEmptiesTheAllowlistEvenWhenTheSandboxAndProviderAllowHosts(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	var got []string
	old := startEgressFilter
	startEgressFilter = func(hosts []string) (*EgressFilter, error) {
		got = append([]string(nil), hosts...)
		return old(hosts)
	}
	t.Cleanup(func() { startEgressFilter = old })
	cmd := exec.Command("true")
	p := testPolicy()
	p.AllowedHosts = []string{"docs.example.org"}
	ef, err := wireAuthorEgressFilter(RuntimeClaude, "restricted", cmd, &Workspace{}, p)
	if err != nil || ef == nil {
		t.Fatalf("ef=%v err=%v", ef, err)
	}
	defer ef.Close()
	if len(got) != 0 {
		t.Fatalf("allowlist = %v", got)
	}
	for _, target := range []string{"docs.example.org:443", "api.anthropic.com:443"} {
		resp, err := connectViaProxy(ef.Addr(), target)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("%s: %d", target, resp.StatusCode)
		}
	}
	if l := ef.Stop(); len(l.Records) != 2 || l.Records[0].Decision != EgressRefused || l.Records[1].Decision != EgressRefused {
		t.Fatalf("ledger = %+v", l)
	}
}

func TestEgressLocalOnlyLaneFailsClosedWhenTheFilterCannotStart(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	old := startEgressFilter
	startEgressFilter = func([]string) (*EgressFilter, error) { return nil, fmt.Errorf("no port") }
	t.Cleanup(func() { startEgressFilter = old })
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	ran := filepath.Join(t.TempDir(), "ran")
	job := egressJob("egress-nostart", "restricted", "echo ran > "+ran+"\n"+egressDoneScript)
	comp := d.Execute(context.Background(), job)
	if comp.Status != "failed" || !strings.Contains(comp.Error, "start author egress filter") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	if _, err := os.Stat(ran); err == nil {
		t.Fatal("the run started without its filter")
	}
	// No process ran, so there is nothing to record; the completion's error says why.
	if n := len(api.got()); n != 0 {
		t.Fatalf("a run whose filter could not start sent %d records", n)
	}
}

func TestEgressRunRefusedBeforeWiringSendsNoRecord(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	job := egressJob("egress-early", "public", egressDoneScript)
	job.Run.Runtime.Provider = "claude" // not among this daemon's runtimes: refused at once
	comp := d.Execute(context.Background(), job)
	if comp.Status != "failed" || !strings.Contains(comp.Error, "not available") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	if n := len(api.got()); n != 0 {
		t.Fatalf("a run refused before the filter step sent %d records", n)
	}
}

func TestEgressRunFailingAfterWiringBeforeTheProcessStartsSendsNoRecord(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	ran := filepath.Join(t.TempDir(), "ran")
	job := egressJob("egress-prestart", "internal", "echo ran > "+ran+"\n"+egressDoneScript)
	// The run is stopped just after its filter starts, so the pre-start check refuses the launch.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	old := startEgressFilter
	startEgressFilter = func(hosts []string) (*EgressFilter, error) {
		ef, err := old(hosts)
		cancel()
		return ef, err
	}
	t.Cleanup(func() { startEgressFilter = old })
	comp := d.Execute(ctx, job)
	if comp.Status == "succeeded" {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	if _, err := os.Stat(ran); err == nil {
		t.Fatal("the process started")
	}
	if comp.Status != "failed" || comp.Error == "" {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	if n := len(api.got()); n != 0 {
		t.Fatalf("a run whose process never started sent %d records", n)
	}
}

func TestEgressSendIsRetriedAfterARateLimit(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	fastEgressRetries(t)
	api := newEgressAPI(t, func(n int) (int, string) {
		if n == 1 {
			return 429, "slow down"
		}
		return 200, `{"stop":false,"lease_expires_at":"2099-01-01T00:00:00Z"}`
	})
	d := egressDaemon(t, api.srv.URL)
	comp := d.Execute(context.Background(), egressJob("egress-429", "public", egressDoneScript))
	if comp.Status != "succeeded" || len(api.got()) != 2 {
		t.Fatalf("status=%q err=%q posts=%d", comp.Status, comp.Error, len(api.got()))
	}
}

func TestEgressSendWithNoControlPlaneIsASendFailure(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	fastEgressRetries(t)
	d := egressDaemon(t, "")
	comp := d.Execute(context.Background(), egressJob("egress-noapi", "public", egressDoneScript))
	if comp.Status != "failed" || !strings.Contains(comp.Error, "could not be delivered") {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
}

func TestEgressLocalOnlyLaneRefusesToRunWithTheFilterSwitchedOffOnARealRuntime(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "0")
	_, err := wireAuthorEgressFilter(RuntimeClaude, "restricted", exec.Command("true"), &Workspace{}, testPolicy())
	if err == nil || !strings.Contains(err.Error(), "switched off") {
		t.Fatalf("err = %v", err)
	}
	// Another lane may run with it off; the record then says so.
	if ef, err := wireAuthorEgressFilter(RuntimeClaude, "public", exec.Command("true"), &Workspace{}, testPolicy()); err != nil || ef != nil {
		t.Fatalf("ef=%v err=%v", ef, err)
	}
}

func TestPackageLaneReadsTheClaimAndFailsClosed(t *testing.T) {
	for raw, want := range map[string]string{
		`{"data_lane":"public"}`:              "public",
		`{"data_lane":"client-confidential"}`: "client-confidential",
		`{"data_lane":"restricted"}`:          "restricted",
		``:                                    "restricted",
		`{}`:                                  "restricted",
		`{"data_lane":"secret"}`:              "restricted",
		`{"data_lane":7}`:                     "restricted",
		`not json`:                            "restricted",
	} {
		if got := packageLane(json.RawMessage(raw)); got != want {
			t.Errorf("packageLane(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestEgressFilterOffSendsAnEmptyRecordThatSaysSo(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "0")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	comp := d.Execute(context.Background(), egressJob("egress-off", "proprietary", egressDoneScript))
	if comp.Status != "succeeded" {
		t.Fatalf("status=%q err=%q", comp.Status, comp.Error)
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("posts = %d", len(posts))
	}
	b, rec := parseEgress(t, posts[0])
	validateEgress(t, b.Egress)
	if rec.Coverage != EgressCoverageFilterOff || rec.Lane != "proprietary" || rec.NotItemised != 0 || rec.Connections == nil || len(rec.Connections) != 0 {
		t.Fatalf("record = %+v", rec)
	}
}

func TestEgressRecordIsSentForAuthorRunsOnly(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	api := newEgressAPI(t, nil)
	d := egressDaemon(t, api.srv.URL)
	job := egressJob("egress-intake", "", egressDoneScript) // an intake job carries no package
	job.Run.Role = "intake"
	d.Execute(context.Background(), job)
	if n := len(api.got()); n != 0 {
		t.Fatalf("an intake run sent %d egress records; the control plane takes them from author runs only", n)
	}
}

// An intake job has no package, and the control plane gives it none. It must keep the hosts its
// runtime needs, as it did before lanes were read.
func TestEgressIntakeRunKeepsItsProviderHostsWithNoPackage(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "1")
	for _, role := range []string{"intake", "pre-check", "something-else"} {
		var got []string
		old := startEgressFilter
		startEgressFilter = func(hosts []string) (*EgressFilter, error) {
			got = append([]string(nil), hosts...)
			return old(hosts)
		}
		lane := runEgressLane(role, nil)
		ef, err := wireAuthorEgressFilter(RuntimeClaude, lane, exec.Command("true"), &Workspace{}, testPolicy())
		startEgressFilter = old
		if err != nil || ef == nil {
			t.Fatalf("%s: ef=%v err=%v", role, ef, err)
		}
		ef.Close()
		for _, h := range []string{"api.anthropic.com:443", "platform.claude.com:443", "console.anthropic.com:443"} {
			if !slices.Contains(got, h) {
				t.Errorf("%s: allowlist %v lacks %s", role, got, h)
			}
		}
	}
	if got := runEgressLane("author", nil); got != "restricted" {
		t.Errorf("an author run with no package reads as %q", got)
	}
}

func TestEgressWireRecordNeverSendsAHostTheContractRefuses(t *testing.T) {
	long := strings.Repeat("a", 300)
	for name, host := range map[string]string{
		"empty":         "",
		"space":         "a b.example.com",
		"newline":       "a\nb.example.com",
		"escape":        "a\x1b[31m.example.com",
		"nul":           "a\x00b",
		"non-ascii":     "b\u00fccher.example.com",
		"slash":         "a/b.example.com",
		"star":          "*.example.com",
		"uppercase":     "API.example.com",
		"quote":         `a".example.com`,
		"too long":      long,
		"bad truncated": "a...[truncated]x",
	} {
		t.Run(name, func(t *testing.T) {
			ledger := EgressLedger{Records: []EgressRecord{{Host: host, Port: 443, Decision: EgressAllowed,
				BytesSent: 12, BytesReceived: 34, StartedAt: time.Date(2026, 12, 7, 1, 2, 3, 4, time.UTC), End: EgressEndCompleted}}}
			rec := ledger.WireRecord(EgressCoverageProxyHonouring, "public")
			raw, err := json.Marshal(rec)
			if err != nil {
				t.Fatal(err)
			}
			validateEgress(t, raw)
			c := rec.Connections[0]
			if c.Host != egressUnreadableHost || c.Port != 443 || c.Decision != EgressAllowed || c.BytesSent != 12 || c.BytesReceived != 34 || c.End != EgressEndCompleted {
				t.Fatalf("connection = %+v", c)
			}
		})
	}
	for _, host := range []string{"api.example.com", "10.0.0.1", "::1", "fe80::1%25en0", "a_b.example.com", boundHost(long), boundHost(strings.Repeat("\u00fc", 200))} {
		if got := wireEgressHost(host); got != host && host != boundHost(strings.Repeat("\u00fc", 200)) {
			t.Errorf("a host the contract accepts was changed: %q -> %q", host, got)
		}
	}
	if got := wireEgressHost(boundHost(strings.Repeat("\u00fc", 200))); got != egressUnreadableHost {
		t.Errorf("a non-ASCII host cut to fit was sent as %q", got)
	}
}

func TestEgressWireRecordKeepsNumbersInsideTheContract(t *testing.T) {
	ledger := EgressLedger{NotItemised: -4, Records: []EgressRecord{
		{Host: "a.example.com", Port: 70000, Decision: EgressRefused, BytesSent: -1, BytesReceived: 1 << 62, StartedAt: time.Now(), End: EgressEndRefused},
		{Host: "b.example.com", Port: -2, Decision: EgressRefused, StartedAt: time.Now(), End: EgressEndRefused},
	}}
	rec := ledger.WireRecord(EgressCoverageProxyHonouring, "public")
	raw, _ := json.Marshal(rec)
	validateEgress(t, raw)
	if rec.Connections[0].Port != 0 || rec.Connections[1].Port != 0 || rec.NotItemised != 0 {
		t.Fatalf("record = %+v", rec)
	}
}
