//go:build unix

package runner

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
)

// OpenCodeBridgeMain is `controlrod opencode-bridge --bridge-config=B64 -- /path/to/opencode run ...`.
func OpenCodeBridgeMain(args []string, stdout, stderr io.Writer) int {
	cfg, ocArgv, err := parseOpenCodeBridgeArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, "opencode-bridge:", err)
		return 2
	}
	if runtime.GOOS != "darwin" {
		fmt.Fprintln(stderr, "opencode-bridge: OpenCode Go is fenced with macOS Seatbelt only")
		return 2
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGHUP, syscall.SIGINT)
	defer stop()
	if err := runOpenCodeBridge(ctx, cfg, ocArgv, stdout, stderr, os.Environ(), seatbeltCmd); err != nil {
		fmt.Fprintln(stderr, "opencode-bridge:", err)
		return 1
	}
	return 0
}

func parseOpenCodeBridgeArgs(args []string) (*opencodeBridgeConfig, []string, error) {
	i := slices.Index(args, "--")
	if i != 1 || !strings.HasPrefix(args[0], opencodeBridgeConfigFlag) || len(args) < 4 {
		return nil, nil, errors.New("usage: opencode-bridge --bridge-config=B64 -- /path/to/opencode run ...")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(args[0], opencodeBridgeConfigFlag))
	if err != nil {
		return nil, nil, fmt.Errorf("bad bridge config: %w", err)
	}
	var cfg opencodeBridgeConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, nil, fmt.Errorf("bad bridge config: %w", err)
	}
	paths := append([]string{cfg.Workspace, cfg.RunHome, cfg.AuthDir}, append(cfg.WriteDirs, cfg.WriteFiles...)...)
	for _, p := range paths {
		if !filepath.IsAbs(p) || filepath.Clean(p) != p {
			return nil, nil, fmt.Errorf("bridge config path %q is not a clean absolute path", p)
		}
	}
	for _, p := range cfg.DeniedPrefixes {
		if !safePrefix.MatchString(p) {
			return nil, nil, fmt.Errorf("bridge config prefix %q has characters a profile cannot hold", p)
		}
	}
	if len(cfg.Denied) == 0 || len(cfg.WriteDirs) == 0 || len(cfg.Hosts) == 0 || cfg.Model == "" {
		return nil, nil, errors.New("bridge config is incomplete")
	}
	if !opencodeGoModelAllowed(cfg.Model) {
		return nil, nil, fmt.Errorf("model %q is not a registered OpenCode Go open-weight model", cfg.Model)
	}
	ocArgv := args[i+1:]
	// Launch by digest writes the verified program here. A bare name means the launch was not
	// verified, and nothing starts.
	if !filepath.IsAbs(ocArgv[0]) {
		return nil, nil, fmt.Errorf("opencode program %q is not the verified absolute path", ocArgv[0])
	}
	if len(ocArgv) < 2 || ocArgv[1] != "run" {
		return nil, nil, errors.New("the opencode command must be `opencode run ...`")
	}
	return &cfg, ocArgv, nil
}

func emitOpenCodeResult(w io.Writer, ok bool, model, reason string) {
	v := map[string]any{"opencode_bridge": "result", "ok": ok}
	if model != "" {
		v["model"] = model
	}
	if reason != "" {
		v["reason"] = reason
	}
	if raw, err := json.Marshal(v); err == nil {
		_, _ = w.Write(append(raw, '\n'))
	}
}

func runOpenCodeBridge(
	ctx context.Context,
	cfg *opencodeBridgeConfig,
	ocArgv []string,
	stdout, stderr io.Writer,
	baseEnv []string,
	sandboxed func(profile string, argv []string) *exec.Cmd,
) error {
	// Write the per-run OPENCODE_CONFIG before launching the sandboxed child.
	confBytes, err := opencodeConfigJSON(cfg)
	if err != nil {
		emitOpenCodeResult(stdout, false, cfg.Model, fmt.Sprintf("marshal opencode config: %v", err))
		return err
	}
	if err := os.WriteFile(cfg.configPath(), confBytes, 0o400); err != nil {
		emitOpenCodeResult(stdout, false, cfg.Model, fmt.Sprintf("write opencode config: %v", err))
		return err
	}

	proxy, err := StartEgressFilter(cfg.Hosts)
	if err != nil {
		emitOpenCodeResult(stdout, false, cfg.Model, fmt.Sprintf("start egress filter: %v", err))
		return err
	}
	defer proxy.Close()

	_, portStr, _ := strings.Cut(proxy.Addr(), ":")
	port, _ := strconv.Atoi(portStr)
	profile := opencodeProcessProfile(cfg, ocArgv[0], port)

	cmd := sandboxed(profile, ocArgv)
	cmd.Dir = cfg.Workspace
	cmd.Env = opencodeBridgeEnv(baseEnv, cfg, proxy.Addr())
	cmd.Stderr = stderr
	outPipe, err := cmd.StdoutPipe()
	if err != nil {
		emitOpenCodeResult(stdout, false, cfg.Model, fmt.Sprintf("stdout pipe: %v", err))
		return err
	}
	if err := cmd.Start(); err != nil {
		emitOpenCodeResult(stdout, false, cfg.Model, fmt.Sprintf("start opencode: %v", err))
		return err
	}

	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			if cmd.Process != nil {
				_ = cmd.Process.Signal(syscall.SIGTERM)
			}
		case <-done:
		}
	}()

	var sawError string
	var observedModel string
	var sawFinish bool

	sc := bufio.NewScanner(outPipe)
	sc.Buffer(make([]byte, 64<<10), opencodeMaxLine)
	for sc.Scan() {
		line := sc.Text()
		_, _ = io.WriteString(stdout, line+"\n")
		if m := opencodeStreamModel(line); m != "" {
			observedModel = m
		}
		if errMsg := opencodeStreamError(line); errMsg != "" {
			sawError = errMsg
		}
		if opencodeStreamFinished(line) {
			sawFinish = true
		}
	}
	scanErr := sc.Err()
	waitErr := cmd.Wait()
	close(done)

	model := observedModel
	if model == "" {
		model = cfg.Model
	}
	switch {
	case ctx.Err() != nil:
		emitOpenCodeResult(stdout, false, model, "canceled")
		return ctx.Err()
	case scanErr != nil:
		emitOpenCodeResult(stdout, false, model, scanErr.Error())
		return scanErr
	case sawError != "":
		emitOpenCodeResult(stdout, false, model, sawError)
		return errors.New(sawError)
	case waitErr != nil:
		emitOpenCodeResult(stdout, false, model, waitErr.Error())
		return waitErr
	case !sawFinish:
		msg := "opencode exited without a completion event"
		emitOpenCodeResult(stdout, false, model, msg)
		return errors.New(msg)
	default:
		emitOpenCodeResult(stdout, true, model, "")
		return nil
	}
}
