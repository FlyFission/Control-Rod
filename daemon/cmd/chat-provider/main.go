// Command chat-provider runs one text-only turn in the owner's signed-in CLI.
// It has no task, checkout, account setup, URL, or model selection interface.
package main

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/runner"
)

var refused = errors.New("chat unavailable")

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	go func() { <-ctx.Done(); os.Stdin.Close() }()
	if run(ctx, os.Args[1:], os.Stdin, os.Stdout) != nil {
		// Neither input, auth status, CLI diagnostics nor raw errors go to the caller.
		os.Exit(1)
	}
}

type session struct {
	adapter  runner.Adapter
	artifact runner.RuntimeArtifact
	dir      string
	env      []string
}

func run(ctx context.Context, args []string, in io.Reader, out io.Writer) error {
	// Codex and Antigravity require command and file tools under their
	// current runner policies. Never substitute an author/checker launch.
	check := slices.Equal(args, []string{"--check", "claude"})
	if !check && !slices.Equal(args, []string{"claude"}) {
		return refused
	}
	var prompt []byte
	if !check {
		prompt = readPrompt(in)
		if prompt == nil {
			return refused
		}
	}
	a, ok := runner.AdapterFor(runner.RuntimeClaude)
	if !ok || !a.Capabilities().ToolAllowlist || runner.QualifiedPlatform() != nil {
		return refused
	}
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return refused
	}
	path, err := runner.LookPathAgent(a.Binary())
	if err != nil || !filepath.IsAbs(path) {
		return refused
	}
	artifact, err := runner.ResolveArtifact(a.Binary())
	if err != nil || artifact.Root != "" || len(artifact.Env) > 0 {
		return refused
	}
	dir, err := os.MkdirTemp("/tmp", "controlrod-chat-")
	if err != nil {
		return refused
	}
	defer os.RemoveAll(dir)
	if !cleanRoot(dir) {
		return refused
	}
	s := session{a, artifact, dir, []string{
		"HOME=" + home, "PATH=/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR=" + dir,
		"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1",
		"CLAUDE_CODE_DISABLE_CLAUDE_MDS=1", "CLAUDE_CODE_DISABLE_AUTO_MEMORY=1",
		"CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1", "CLAUDE_CODE_DISABLE_CRON=1",
	}}
	if !s.signedIn(ctx) {
		return refused
	}
	if check {
		return nil
	}
	// Unlike a task, a chat has no allowed tools or permission hooks.
	flags := append([]string{
		"--safe-mode", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
		"--max-turns", "1", "--tools", "", "--disallowedTools", "*", "--permission-mode", "dontAsk",
	}, runner.ClaudeIsolationArgs()...)
	flags = append(flags, "--settings", `{"disableAllHooks":true,"autoMemoryEnabled":false,"syncClaudeAiSkills":false,"syncClaudeAiPlugins":false}`)
	if s.invoke(ctx, flags, prompt, func(r io.Reader) error {
		return stream(ctx, s.adapter, r, out)
	}) != nil {
		return refused
	}
	_, err = io.WriteString(out, "{\"done\":true}\n")
	return err
}

// Keep the normal login HOME. Refuse system policy files and accidental
// parent repositories in the temporary directory, even for auth status.
func cleanRoot(dir string) bool {
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return false
	}
	for _, p := range []string{"/etc/claude-code", "/Library/Application Support/ClaudeCode", "/Library/Managed Preferences/com.anthropic.claudecode.plist"} {
		if _, err := os.Lstat(p); !os.IsNotExist(err) {
			return false
		}
	}
	for d := real; ; d = filepath.Dir(d) {
		for _, name := range []string{".git", ".claude", ".mcp.json", "CLAUDE.md", "CLAUDE.local.md"} {
			if _, err := os.Lstat(filepath.Join(d, name)); !os.IsNotExist(err) {
				return false
			}
		}
		if d == filepath.Dir(d) {
			return true
		}
	}
}

// Use the same native binary for the check and turn, including when the
// installed CLI is updated while a turn is starting.
func (s session) invoke(ctx context.Context, args []string, prompt []byte, read func(io.Reader) error) error {
	verified, err := runner.VerifyLaunch(s.adapter.ID(), nil, &s.artifact)
	if err != nil {
		return refused
	}
	defer verified.Close()
	cmd := exec.CommandContext(ctx, verified.Path, args...)
	cmd.Dir, cmd.Env = s.dir, s.env
	verified.Apply(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return refused
	}
	defer stdout.Close()
	stop := context.AfterFunc(ctx, func() { stdout.Close() })
	defer stop()
	var stdin io.WriteCloser
	if prompt != nil {
		stdin, err = cmd.StdinPipe()
		if err != nil {
			return refused
		}
		defer stdin.Close()
	}
	if verified.Ready() != nil || cmd.Start() != nil {
		return refused
	}
	if verified.Confirm(cmd.Process.Pid) != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return refused
	}
	// No conversation bytes cross the pipe before the verified program
	// actually starts. Read and write concurrently for large evidence packets.
	sent := make(chan error, 1)
	if stdin != nil {
		go func() {
			_, err := stdin.Write(prompt)
			stdin.Close()
			sent <- err
		}()
	}
	if read(stdout) != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return refused
	}
	if cmd.Wait() != nil || ctx.Err() != nil || (stdin != nil && <-sent != nil) {
		return refused
	}
	return nil
}

func (s session) signedIn(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	args := []string{"--safe-mode", "--restricted", "--setting-sources", "", "auth", "status"}
	return s.invoke(ctx, args, nil, func(r io.Reader) error {
		var status struct {
			LoggedIn                                                bool
			AuthMethod, APIProvider, SubscriptionType, APIKeySource string
		}
		data, err := io.ReadAll(io.LimitReader(r, 65537))
		if err != nil || len(data) > 65536 || !decodeRecord(data, &status) ||
			!status.LoggedIn || status.AuthMethod != "claude.ai" || status.APIProvider != "firstParty" ||
			(status.APIKeySource != "" && status.APIKeySource != "none") ||
			!slices.Contains([]string{"pro", "max", "team"}, status.SubscriptionType) {
			return refused
		}
		return nil
	}) == nil
}
