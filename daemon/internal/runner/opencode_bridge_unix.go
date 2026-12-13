//go:build unix

package runner

import (
	"bufio"
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
)

// opencodeFence is a grokFence that can also start OpenCode: its process fence differs from
// Grok's in what it reads and writes, and in its second network port (the bridge's tool server).
type opencodeFence interface {
	grokFence
	OpencodeProcess(c *opencodeBridgeConfig, argv []string, proxyAddr, mcpAddr string) (cmd *exec.Cmd, proxyURL, mcpURL string, cleanup func(), err error)
}

// OpencodeBridgeMain is `controlrod opencode-bridge --bridge-config=... -- /path/to/opencode run --format json`.
func OpencodeBridgeMain(args []string, stdout, stderr io.Writer) int {
	cfg, argv, err := parseOpencodeBridgeArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, "opencode-bridge:", err)
		return 2
	}
	f, err := platformGrokFence(cfg.fence())
	if err != nil {
		fmt.Fprintln(stderr, "opencode-bridge:", err)
		return 2
	}
	of, ok := f.(opencodeFence)
	if !ok {
		fmt.Fprintln(stderr, "opencode-bridge: this platform has no fence for OpenCode")
		return 2
	}
	b := newOpencodeBridge(cfg, stdout, os.Environ(), of)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGHUP, syscall.SIGINT)
	defer stop()
	if err := b.run(ctx, argv, stderr); err != nil {
		fmt.Fprintln(stderr, "opencode-bridge:", err)
		return 1
	}
	return 0
}

func parseOpencodeBridgeArgs(args []string) (*opencodeBridgeConfig, []string, error) {
	i := slices.Index(args, "--")
	if i != 1 || !strings.HasPrefix(args[0], grokBridgeConfigFlag) || len(args) < 3 {
		return nil, nil, errors.New("usage: opencode-bridge --bridge-config=B64 -- /path/to/opencode run --standalone --format json")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(args[0], grokBridgeConfigFlag))
	if err != nil {
		return nil, nil, fmt.Errorf("bad bridge config: %w", err)
	}
	var cfg opencodeBridgeConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, nil, fmt.Errorf("bad bridge config: %w", err)
	}
	for _, p := range append([]string{cfg.Workspace, cfg.RunHome, cfg.DataDir, cfg.CacheDir}, append(cfg.WriteDirs, cfg.WriteFiles...)...) {
		if !filepath.IsAbs(p) || filepath.Clean(p) != p {
			return nil, nil, fmt.Errorf("bridge config path %q is not a clean absolute path", p)
		}
	}
	for _, p := range cfg.DeniedPrefixes {
		if !safePrefix.MatchString(p) {
			return nil, nil, fmt.Errorf("bridge config prefix %q has characters a profile cannot hold", p)
		}
	}
	if len(cfg.Denied) == 0 || len(cfg.WriteDirs) == 0 || cfg.Prompt == "" || len(cfg.Token) < 32 {
		return nil, nil, errors.New("bridge config is incomplete")
	}
	if _, ok := opencodeModel(cfg.Model); !ok {
		return nil, nil, fmt.Errorf("model %q is not one an OpenCode seat may run", cfg.Model)
	}
	argv := args[i+1:]
	if !filepath.IsAbs(argv[0]) {
		return nil, nil, fmt.Errorf("opencode program %q is not the verified absolute path", argv[0])
	}
	if !slices.Equal(argv[1:], opencodeRunArgs) {
		return nil, nil, errors.New("the opencode command is not `run --standalone --format json`")
	}
	return &cfg, argv, nil
}

type opencodeBridge struct {
	cfg     *opencodeBridgeConfig
	out     io.Writer
	outM    sync.Mutex
	fence   opencodeFence
	baseEnv []string

	refusedM sync.Mutex
	refused  string   // the first tool OpenCode ran that is not the bridge's
	calls    []string // the tool server's methods, in order (for tests and the stderr log)
}

func newOpencodeBridge(cfg *opencodeBridgeConfig, out io.Writer, env []string, fence opencodeFence) *opencodeBridge {
	return &opencodeBridge{cfg: cfg, out: out, fence: fence, baseEnv: env}
}

func (b *opencodeBridge) line(raw []byte) {
	b.outM.Lock()
	defer b.outM.Unlock()
	_, _ = b.out.Write(append(raw, '\n'))
}

func (b *opencodeBridge) emit(v map[string]any) {
	raw, err := json.Marshal(v)
	if err == nil {
		b.line(raw)
	}
}

func (b *opencodeBridge) finish(ok bool, reason string) {
	v := map[string]any{"opencode_bridge": "result", "ok": ok}
	if reason != "" {
		v["reason"] = reason
	}
	b.emit(v)
}

// run starts the tool server and OpenCode, passes its stream on and reports one result.
func (b *opencodeBridge) run(ctx context.Context, argv []string, stderr io.Writer) (err error) {
	defer func() {
		if err != nil {
			b.finish(false, err.Error())
		}
	}()
	ef, err := StartEgressFilter(b.cfg.Hosts)
	if err != nil {
		return err
	}
	defer ef.Close()
	mcp, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: b, ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = srv.Serve(mcp) }()
	defer srv.Close()

	full := append(slices.Clone(argv), "--model", b.cfg.Model, b.cfg.Prompt)
	cmd, proxyURL, mcpURL, cleanup, err := b.fence.OpencodeProcess(b.cfg, full, ef.Addr(), mcp.Addr().String())
	if err != nil {
		return fmt.Errorf("fence OpenCode: %w", err)
	}
	defer cleanup()
	for _, d := range []string{opencodeConfigDir, opencodeStateDir, grokTmpDir} {
		if err := os.MkdirAll(filepath.Join(b.cfg.RunHome, d), 0o700); err != nil {
			return err
		}
	}
	cmd.Dir = b.cfg.Workspace
	cmd.Env = opencodeProcessEnv(b.baseEnv, b.cfg, proxyURL, mcpURL)
	logf, err := os.OpenFile(filepath.Join(b.cfg.RunHome, opencodeStderrLog), os.O_CREATE|os.O_WRONLY|os.O_TRUNC|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return err
	}
	defer logf.Close()
	cmd.Stderr = logf
	outPipe, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start OpenCode: %w", err)
	}
	stopped := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = cmd.Process.Signal(syscall.SIGTERM)
			time.Sleep(3 * time.Second)
			killTree(cmd.Process.Pid)
		case <-stopped:
		}
	}()
	sum := b.stream(outPipe, func() { killTree(cmd.Process.Pid) })
	waitErr := cmd.Wait()
	close(stopped)
	b.refusedM.Lock()
	refused := b.refused
	b.refusedM.Unlock()
	switch {
	case refused != "":
		b.finish(false, "OpenCode ran "+token(refused, 60)+", a tool Control Rod does not offer, so the run is stopped")
	case ctx.Err() != nil:
		b.finish(false, "the run was stopped")
	case sum.errText != "":
		tailLog("opencode", filepath.Join(b.cfg.RunHome, opencodeStderrLog), stderr)
		b.finish(false, "OpenCode: "+clipText(sum.errText))
	case waitErr != nil:
		tailLog("opencode", filepath.Join(b.cfg.RunHome, opencodeStderrLog), stderr)
		b.finish(false, "OpenCode exited with an error")
	case !sum.finished:
		b.finish(false, "OpenCode ended without finishing a step")
	default:
		b.finish(true, "")
	}
	return nil
}

type opencodeSummary struct {
	finished bool
	errText  string
}

// stream passes OpenCode's JSON lines on. A tool that is not the bridge's stops the run at once.
func (b *opencodeBridge) stream(r io.Reader, kill func()) opencodeSummary {
	var sum opencodeSummary
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64<<10), grokMaxLine)
	for sc.Scan() {
		raw := sc.Bytes()
		l, ok := parseOpencode(string(raw))
		if !ok {
			continue
		}
		switch l.Type {
		case "tool_use":
			if !opencodeToolAllowed(l.Part.Tool) {
				b.refusedM.Lock()
				if b.refused == "" {
					b.refused = l.Part.Tool
				}
				b.refusedM.Unlock()
				kill()
			}
		case "step_finish":
			sum.finished = true
		case "error":
			sum.errText = l.errorText()
		}
		b.line(slices.Clone(raw))
	}
	return sum
}

// ---- the tool server (MCP over HTTP, JSON responses only) ----

func (b *opencodeBridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	want := "Bearer " + b.cfg.Token
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte(want)) != 1 {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if r.URL.Path != "/mcp" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodPost {
		// No server-sent stream: every answer is in the POST's response.
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, grokMaxLine))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	var m rpcMsg
	if json.Unmarshal(body, &m) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if len(m.ID) == 0 {
		// A notification (notifications/initialized and the like).
		w.WriteHeader(http.StatusAccepted)
		return
	}
	b.refusedM.Lock()
	b.calls = append(b.calls, m.Method)
	b.refusedM.Unlock()
	res, rerr := b.mcpHandle(m.Method, m.Params)
	reply := rpcMsg{JSONRPC: "2.0", ID: m.ID, Error: rerr}
	if rerr == nil {
		reply.Result, _ = json.Marshal(res)
	}
	out, _ := json.Marshal(reply)
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(out)
}

var opencodeToolSchemas = []map[string]any{
	{"name": "bash", "description": "Run a shell command in the workspace (sh -c). It has no network, cannot read the home folder, and can write only where this run may write. Returns its output and exit code.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
			"command": map[string]any{"type": "string", "description": "The command to run."},
		}, "required": []string{"command"}}},
	{"name": "read", "description": "Read a text file. A relative path is inside the workspace.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
			"path":   map[string]any{"type": "string"},
			"offset": map[string]any{"type": "integer", "description": "First line to return, from 1."},
			"limit":  map[string]any{"type": "integer", "description": "Most lines to return."},
		}, "required": []string{"path"}}},
	{"name": "write", "description": "Write a text file, replacing it, making its folders. A relative path is inside the workspace.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
			"path":    map[string]any{"type": "string"},
			"content": map[string]any{"type": "string"},
		}, "required": []string{"path", "content"}}},
	{"name": "edit", "description": "Replace text in a file. old_string must occur exactly once unless replace_all is true.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
			"path":        map[string]any{"type": "string"},
			"old_string":  map[string]any{"type": "string"},
			"new_string":  map[string]any{"type": "string"},
			"replace_all": map[string]any{"type": "boolean"},
		}, "required": []string{"path", "old_string", "new_string"}}},
}

func (b *opencodeBridge) mcpHandle(method string, params json.RawMessage) (any, *rpcError) {
	switch method {
	case "initialize":
		var p struct {
			Version string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(params, &p)
		v := p.Version
		if v == "" {
			v = "2025-06-18"
		}
		return map[string]any{"protocolVersion": v, "capabilities": map[string]any{"tools": map[string]any{}},
			"serverInfo": map[string]any{"name": "controlrod", "version": "1"}}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": opencodeToolSchemas}, nil
	case "tools/call":
		var p struct {
			Name string          `json:"name"`
			Args json.RawMessage `json:"arguments"`
		}
		if json.Unmarshal(params, &p) != nil {
			return nil, &rpcError{Code: -32602, Message: "invalid params"}
		}
		text, failed := b.callTool(p.Name, p.Args)
		return map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}, "isError": failed}, nil
	}
	return nil, &rpcError{Code: -32601, Message: "method not supported by Control Rod"}
}

// path resolves a tool's path against the workspace. The fence, not this, decides what it reaches.
func (b *opencodeBridge) path(p string) string {
	if p == "" {
		return ""
	}
	if !filepath.IsAbs(p) {
		p = filepath.Join(b.cfg.Workspace, p)
	}
	return filepath.Clean(p)
}

const opencodeMaxOutput = 256 << 10

func (b *opencodeBridge) callTool(name string, args json.RawMessage) (string, bool) {
	var a struct {
		Command    string `json:"command"`
		Path       string `json:"path"`
		Offset     *int   `json:"offset"`
		Limit      *int   `json:"limit"`
		Content    string `json:"content"`
		Old        string `json:"old_string"`
		New        string `json:"new_string"`
		ReplaceAll bool   `json:"replace_all"`
	}
	if json.Unmarshal(args, &a) != nil {
		return "invalid arguments", true
	}
	switch name {
	case "bash":
		if strings.TrimSpace(a.Command) == "" {
			return "no command", true
		}
		return b.shell(a.Command)
	case "read":
		p := b.path(a.Path)
		if p == "" {
			return "no path", true
		}
		data, err := b.fenced([]string{"/bin/cat", "--", p}, nil, grokMaxRead)
		if err != nil {
			return grokFenceReason + ": cannot read " + p, true
		}
		return sliceLines(string(data), a.Offset, a.Limit), false
	case "write":
		p := b.path(a.Path)
		if p == "" {
			return "no path", true
		}
		if err := b.write(p, a.Content); err != nil {
			return grokFenceReason + ": cannot write " + p, true
		}
		return "wrote " + p, false
	case "edit":
		p := b.path(a.Path)
		if p == "" || a.Old == "" {
			return "a path and old_string are needed", true
		}
		data, err := b.fenced([]string{"/bin/cat", "--", p}, nil, grokMaxRead)
		if err != nil {
			return grokFenceReason + ": cannot read " + p, true
		}
		s := string(data)
		n := strings.Count(s, a.Old)
		switch {
		case n == 0:
			return "old_string was not found in " + p, true
		case n > 1 && !a.ReplaceAll:
			return fmt.Sprintf("old_string occurs %d times in %s; give more context or set replace_all", n, p), true
		}
		if a.ReplaceAll {
			s = strings.ReplaceAll(s, a.Old, a.New)
		} else {
			s = strings.Replace(s, a.Old, a.New, 1)
		}
		if err := b.write(p, s); err != nil {
			return grokFenceReason + ": cannot write " + p, true
		}
		return "edited " + p, false
	}
	return "unknown tool " + token(name, 60), true
}

func (b *opencodeBridge) write(p, content string) error {
	script := `d=$(/usr/bin/dirname -- "$1") && /bin/mkdir -p -- "$d" && exec /bin/cat > "$1"`
	_, err := b.fenced([]string{"/bin/sh", "-c", script, "sh", p}, strings.NewReader(content), 1<<10)
	return err
}

func (b *opencodeBridge) fenced(argv []string, stdin io.Reader, max int64) ([]byte, error) {
	cmd := b.fence.Command(b.cfg.fence(), argv, b.cfg.Workspace)
	cmd.Env = grokCommandEnv(b.baseEnv, nil, b.cfg.fence())
	cmd.Stdin = stdin
	var out limitedBuffer
	out.max = int(max)
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	if out.over {
		return nil, errors.New("output too large")
	}
	return out.buf.Bytes(), nil
}

// opencodeCommandTimeout bounds one shell command; the run's own timeout bounds the whole run.
var opencodeCommandTimeout = 10 * time.Minute

func (b *opencodeBridge) shell(command string) (string, bool) {
	cmd := b.fence.Command(b.cfg.fence(), []string{"/bin/sh", "-c", command}, b.cfg.Workspace)
	cmd.Env = grokCommandEnv(b.baseEnv, nil, b.cfg.fence())
	var out tailBuffer
	out.limit = opencodeMaxOutput
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Start(); err != nil {
		return "the command could not start", true
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	var err error
	select {
	case err = <-done:
	case <-time.After(opencodeCommandTimeout):
		killTree(cmd.Process.Pid)
		err = <-done
	}
	text, trunc := out.snapshot()
	if trunc {
		text = "[earlier output cut]\n" + text
	}
	code := 0
	if err != nil {
		code = 1
		if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() >= 0 {
			code = cmd.ProcessState.ExitCode()
		}
	}
	return fmt.Sprintf("%s\n[exit code %d]", strings.TrimRight(text, "\n"), code), code != 0
}
