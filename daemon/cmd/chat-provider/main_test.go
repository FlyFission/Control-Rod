package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// Re-enter the native test executable as the CLI. A script would bypass the
// same artifact checks that are part of a production launch.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "--safe-mode" {
		os.Exit(fakeCLI())
	}
	os.Exit(m.Run())
}

func fakeCLI() int {
	dir := os.Getenv("HOME")
	file := func(name string) string { return filepath.Join(dir, name) }
	if err := os.WriteFile(file("called"), []byte("yes"), 0600); err != nil {
		return 1
	}
	args := strings.Join(os.Args[1:], " ")
	cwd, _ := os.Getwd()
	if strings.Contains(args, "private") || strings.Contains(strings.Join(os.Environ(), " "), "leak-marker") || !strings.HasPrefix(filepath.Base(cwd), "controlrod-chat-") {
		return 1
	}
	if strings.HasSuffix(args, "auth status") {
		data, err := os.ReadFile(file("status"))
		if err != nil {
			return 1
		}
		os.Stdout.Write(data)
		return 0
	}
	b, err := io.ReadAll(os.Stdin)
	if err != nil || os.WriteFile(file("prompt"), b, 0600) != nil {
		return 1
	}
	for _, want := range []string{"--restricted", "--tools  --", "--disallowedTools *", "--strict-mcp-config", `--mcp-config {"mcpServers":{}}`, "--setting-sources  --", "--disable-slash-commands", "--no-session-persistence", "--include-partial-messages", "--max-turns 1"} {
		if !strings.Contains(args, want) {
			return 1
		}
	}
	fmt.Fprintln(os.Stderr, "private diagnostics")
	events, err := os.ReadFile(file("events"))
	if err != nil {
		return 1
	}
	os.Stdout.Write(events)
	if _, err := os.Stat(file("hang")); err == nil {
		time.Sleep(30 * time.Second)
	}
	if _, err := os.Stat(file("fail")); err == nil {
		return 1
	}
	return 0
}

func install(t *testing.T, status string) string {
	t.Helper()
	dir := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(exe, filepath.Join(dir, "claude")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "status"), []byte(status), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	t.Setenv("HOME", dir)
	return dir
}

const question = `{"messages":[{"role":"system","content":"Answer."},{"role":"user","content":"private question"}]}`

func TestNoAPIKeyFallback(t *testing.T) {
	dir := install(t, `{"loggedIn":true,"authMethod":"api_key","apiProvider":"firstParty","subscriptionType":"team","email":"private"}`)
	var out bytes.Buffer
	if run(context.Background(), []string{"claude"}, strings.NewReader(question), &out) == nil || out.Len() != 0 {
		t.Fatal("accepted API-key auth or exposed the status")
	}
	if _, err := os.Stat(filepath.Join(dir, "called")); err != nil {
		t.Fatal("did not check sign-in")
	}
	if _, err := os.Stat(filepath.Join(dir, "prompt")); !os.IsNotExist(err) {
		t.Fatal("sent the question")
	}
}

const team = `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"team","email":"private"}`
const initFrame = `{"type":"system","subtype":"init","tools":[],"mcp_servers":[],"plugins":[],"apiKeySource":"none"}
`
const deltaFrames = `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"private"}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"A "}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"B"}}}
{"type":"assistant","message":{"content":[{"type":"text","text":"A B"}]}}
`
const resultFrame = `{"type":"result","subtype":"success","is_error":false,"stop_reason":"end_turn","result":"A B"}
`

func TestTeamChat(t *testing.T) {
	dir := install(t, team)
	for _, key := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "HTTPS_PROXY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "NODE_OPTIONS", "LC_PRIVATE", "DATABASE_URL"} {
		t.Setenv(key, "leak-marker")
	}
	var out bytes.Buffer
	if run(context.Background(), []string{"--check", "claude"}, nil, &out) != nil || out.Len() != 0 {
		t.Fatal("subscription not recognized")
	}
	if _, err := os.Stat(filepath.Join(dir, "prompt")); !os.IsNotExist(err) {
		t.Fatal("check generated text")
	}
	if err := os.WriteFile(filepath.Join(dir, "events"), []byte(initFrame+deltaFrames+resultFrame), 0600); err != nil {
		t.Fatal(err)
	}
	if run(context.Background(), []string{"claude"}, strings.NewReader(question), &out) != nil || out.String() != `{"text":"A "}
{"text":"B"}
{"done":true}
` {
		t.Fatal("expected two deltas and one completion, got", out.String())
	}
	sent, err := os.ReadFile(filepath.Join(dir, "prompt"))
	if err != nil || !bytes.Contains(sent, []byte("private question")) {
		t.Fatal("missing prompt")
	}
}

func TestRejectBeforeLookup(t *testing.T) {
	dir := install(t, team)
	for _, args := range [][]string{{"codex"}, {"agy"}, {"--check", "agy"}, {"claude", "--model", "x"}, {"anthropic"}, {"./claude"}} {
		if run(context.Background(), args, strings.NewReader(question), io.Discard) == nil {
			t.Fatal("unexpected provider")
		}
	}
	for _, data := range []string{question + "{}", question + "\xff", strings.Replace(question, "user", "tool", 1), strings.Replace(question, "user", "assistant", 1), strings.Replace(question, `"role"`, `"role":"tool","role"`, 1), strings.Replace(question, `"role"`, `"tool":"sh","role"`, 1), strings.Repeat(" ", 1<<20) + question} {
		if run(context.Background(), []string{"claude"}, strings.NewReader(data), io.Discard) == nil {
			t.Fatal("unexpected input")
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "called")); !os.IsNotExist(err) {
		t.Fatal("invalid input reached CLI")
	}
}

func TestRefuseToolOrBrokenTurn(t *testing.T) {
	a, _ := runner.AdapterFor(runner.RuntimeClaude)
	for _, data := range []string{
		strings.Replace(initFrame, `"tools":[]`, `"tools":["Read"]`, 1) + resultFrame,
		strings.Replace(initFrame, `"plugins":[]`, `"plugins":["x"]`, 1) + resultFrame,
		strings.Replace(initFrame, `"none"`, `"user"`, 1) + resultFrame,
		strings.Replace(initFrame, `"mcp_servers":[]`, `"mcp_servers":["x"]`, 1) + resultFrame,
		initFrame + `{"type":"assistant","message":{"content":[{"type":"tool_use"}]}}` + "\n" + resultFrame,
		initFrame + deltaFrames,
		initFrame + deltaFrames + strings.Replace(resultFrame, "A B", "different", 1),
		initFrame + strings.Replace(resultFrame, "end_turn", "max_tokens", 1),
		initFrame + strings.Replace(resultFrame, "false", "true", 1),
		initFrame + resultFrame + resultFrame,
		initFrame + strings.Replace(resultFrame, `"is_error":false`, `"is_error":true,"is_error":false`, 1),
		initFrame + strings.Replace(resultFrame, `"is_error":false`, `"is_error":false,"permission_denials":[{"tool_name":"Read"}]`, 1),
		initFrame + strings.Repeat(" ", 512<<10) + resultFrame,
		initFrame + "\xff\n" + resultFrame,
	} {
		var out bytes.Buffer
		if stream(context.Background(), a, strings.NewReader(data), &out) == nil || strings.Contains(out.String(), `"done"`) {
			t.Errorf("accepted invalid stream %.250s", data)
		}
	}
}

func TestNonzeroExitIsNeverComplete(t *testing.T) {
	dir := install(t, team)
	for name, body := range map[string]string{"events": initFrame + resultFrame, "fail": ""} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	if run(context.Background(), []string{"claude"}, strings.NewReader(question), &out) == nil || out.String() != "{\"text\":\"A B\"}\n" {
		t.Fatal("missing partial text or emitted false completion")
	}
}

type cancelOnDelta struct {
	bytes.Buffer
	cancel context.CancelFunc
}

func (w *cancelOnDelta) Write(p []byte) (int, error) {
	w.cancel()
	return w.Buffer.Write(p)
}

func TestCancelOnFirstDelta(t *testing.T) {
	dir := install(t, team)
	for name, body := range map[string]string{"events": initFrame + deltaFrames, "hang": ""} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out := &cancelOnDelta{cancel: cancel}
	if run(ctx, []string{"claude"}, strings.NewReader(question), out) == nil || ctx.Err() != context.Canceled || out.String() != "{\"text\":\"A \"}\n" {
		t.Fatal("expected a live delta followed by cancellation")
	}
}
