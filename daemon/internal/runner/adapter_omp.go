package runner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

type ompAdapter struct{ sandboxedBase }

// ConfinementGap keeps this runtime listed but never started; see AwaitingConfinement.
func (ompAdapter) ConfinementGap() string {
	return "Control Rod does not yet wrap Oh My Pi (omp) in an outer sandbox bridge (ADR 0021) or enforce single-vendor model-family pinning (O6 quorum) for its multi-provider routing."
}

func (ompAdapter) ID() string          { return RuntimeOMP }
func (ompAdapter) Binary() string      { return "omp" }
func (ompAdapter) DisplayName() string { return "Oh My Pi" }
func (ompAdapter) Family() string      { return "Oh My Pi" }

func (ompAdapter) Providers() []string {
	return []string{"omp", "oh-my-pi"}
}

func (a ompAdapter) Available(lookPath func(string) (string, error), _ func(string) string) bool {
	return availableBinary(a, lookPath)
}

func (ompAdapter) Capabilities() Capabilities {
	return Capabilities{
		Roles:            []string{"author", "pre-check", "intake"},
		OutputFormat:     "ndjson",
		ToolAllowlist:    false,
		NativeSandbox:    "none",
		NetworkHostLimit: true,
		MultiVendor:      true,
		ConfigIsolation:  []string{"OMP_CONFIG_DIR"},
	}
}

func (a ompAdapter) Probe(ctx context.Context, _ string, run CommandRunner) RuntimeStatus {
	return probeInstalled(ctx, a.ID(), a.Binary(), run, nil)
}

// validateSafeCLIArg rejects flag-injection and control-character payloads in untrusted CLI values.
func validateSafeCLIArg(val string) error {
	if strings.HasPrefix(val, "-") {
		return errors.New("CLI argument must not start with '-'")
	}
	if strings.ContainsAny(val, "\r\n\x00") {
		return errors.New("CLI argument must not contain CR, LF, or NUL")
	}
	return nil
}

func (a ompAdapter) Command(run Run, ws *Workspace, p *SandboxPolicy, _ SandboxPaths) (*exec.Cmd, error) {
	if p == nil {
		return nil, errors.New("sandbox policy required")
	}
	args := []string{"--mode", "rpc", "--no-session"}
	if m := RequestedModel(run); m != "" {
		if err := validateSafeCLIArg(m); err != nil {
			return nil, fmt.Errorf("invalid model argument: %w", err)
		}
		args = append(args, "--model", m)
	}
	prompt := Prompt
	if run.Role == "pre-check" {
		prompt = CheckerPrompt
	}
	args = append(args, "-p", prompt)
	cmd := exec.Command(a.Binary(), args...)
	if ws != nil {
		cmd.Dir = ws.Dir
	}
	return cmd, nil
}

func (ompAdapter) LaunchInfo(run Run, _ *Workspace, p *SandboxPolicy) Launch {
	l := baseLaunch(run)
	l.Sandbox = sandboxLabel(p)
	return l
}

// TurnEnd reports whether an omp NDJSON RPC line signals the end of a turn.
func (ompAdapter) TurnEnd(line string) (ended, failed bool) {
	trim := strings.TrimSpace(line)
	if !strings.HasPrefix(trim, "{") {
		return false, false
	}
	var ev struct {
		Type         string          `json:"type"`
		IsError      bool            `json:"isError"`
		IsErrorSnake bool            `json:"is_error"`
		StopReason   string          `json:"stopReason"`
		Error        any             `json:"error"`
		Message      json.RawMessage `json:"message"`
	}
	if json.Unmarshal([]byte(trim), &ev) != nil {
		return false, false
	}
	switch ev.Type {
	case "turn_end":
		var msg struct {
			StopReason   string `json:"stopReason"`
			ErrorMessage string `json:"errorMessage"`
		}
		if len(ev.Message) > 0 && ev.Message[0] == '{' {
			_ = json.Unmarshal(ev.Message, &msg)
		}
		hasErr := ev.IsError || ev.IsErrorSnake ||
			ev.StopReason == "error" || msg.StopReason == "error" ||
			msg.ErrorMessage != "" || ompErrorText(ev.Error) != ""
		return true, hasErr
	case "error":
		return true, true
	}
	return false, false
}

// Normalize turns one omp NDJSON RPC event line into Control Rod telemetry events.
func (ompAdapter) Normalize(line string, now time.Time) []Event {
	trim := strings.TrimSpace(line)
	if !strings.HasPrefix(trim, "{") {
		return nil
	}
	var ev map[string]any
	if json.Unmarshal([]byte(trim), &ev) != nil {
		return nil
	}
	at := now.UTC().Format(time.RFC3339Nano)
	str := func(m map[string]any, keys ...string) string {
		for _, k := range keys {
			if v, ok := m[k].(string); ok && v != "" {
				return v
			}
		}
		return ""
	}
	var out []Event
	switch str(ev, "type") {
	case "message_end":
		msg, _ := ev["message"].(map[string]any)
		role := strings.ToLower(str(msg, "role"))
		if role == "" || role == "assistant" {
			if text := ompMessageText(msg, ev); text != "" {
				out = append(out, Event{Kind: EvMessage, At: at, Text: clipText(text)})
			}
		}
		if u := ompUsageEvent(msg, ev, at); u != nil {
			out = append(out, *u)
		}
	case "tool_execution_start":
		name := str(ev, "toolName", "tool", "name")
		callID := str(ev, "toolCallId", "callId", "call_id", "id")
		rawArgs := ompFirstPresent(ev, "args", "input", "arguments")
		argsMap, _ := rawArgs.(map[string]any)
		out = append(out, Event{
			Kind:        EvToolStart,
			At:          at,
			Tool:        token(name, 60),
			Summary:     ompToolLabel(name, argsMap),
			InputDigest: digestOf(rawArgs),
			CallID:      token(callID, 80),
		})
	case "tool_execution_end":
		name := str(ev, "toolName", "tool", "name")
		callID := str(ev, "toolCallId", "callId", "call_id", "id")
		isErr := ompBool(ev, "isError", "is_error")
		e := Event{
			Kind:   EvToolEnd,
			At:     at,
			Tool:   token(name, 60),
			CallID: token(callID, 80),
			OK:     yes(!isErr),
		}
		if isErr {
			errText := ompErrorText(ev["error"])
			if errText == "" {
				errText = resultText(ev["result"])
			}
			if errText == "" {
				errText = str(ev, "message")
			}
			e.Text = clipText(errText)
		}
		out = append(out, e)
	case "turn_end":
		msg, _ := ev["message"].(map[string]any)
		isErr := ompBool(ev, "isError", "is_error") ||
			str(ev, "stopReason") == "error" ||
			str(msg, "stopReason") == "error"
		errText := ompErrorText(ev["error"])
		if errText == "" {
			errText = str(msg, "errorMessage")
		}
		if isErr || errText != "" {
			out = append(out, Event{Kind: EvError, At: at, Text: clipText(errText)})
		}
		if u := ompUsageEvent(msg, ev, at); u != nil {
			out = append(out, *u)
		}
	case "error":
		errText := ompErrorText(ev["error"])
		if errText == "" {
			errText = str(ev, "message")
		}
		out = append(out, Event{Kind: EvError, At: at, Text: clipText(errText)})
	}
	return out
}

func ompFirstPresent(m map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			return v
		}
	}
	return nil
}

func ompBool(m map[string]any, keys ...string) bool {
	for _, k := range keys {
		if v, ok := m[k].(bool); ok {
			return v
		}
	}
	return false
}

func ompErrorText(v any) string {
	switch e := v.(type) {
	case string:
		return e
	case map[string]any:
		if msg, ok := e["message"].(string); ok {
			return msg
		}
	}
	return ""
}

func ompMessageText(msg, ev map[string]any) string {
	if msg != nil {
		if t := resultText(msg["content"]); t != "" {
			return t
		}
		if t, ok := msg["text"].(string); ok && t != "" {
			return t
		}
	}
	if t, ok := ev["text"].(string); ok {
		return t
	}
	return ""
}

func ompUsageEvent(msg, ev map[string]any, at string) *Event {
	var usage map[string]any
	if msg != nil {
		usage, _ = msg["usage"].(map[string]any)
	}
	if usage == nil {
		usage, _ = ev["usage"].(map[string]any)
	}
	if usage == nil {
		return nil
	}
	num := func(keys ...string) *int {
		for _, k := range keys {
			if v, ok := usage[k].(float64); ok {
				n := int(v)
				return &n
			}
		}
		return nil
	}
	inTok := num("input", "input_tokens", "inputTokens")
	outTok := num("output", "output_tokens", "outputTokens")
	cacheTok := num("cacheRead", "cache_read_input_tokens", "cached_input_tokens")
	if inTok == nil && outTok == nil && cacheTok == nil {
		return nil
	}
	// OMP's own names (input, cacheRead, cacheWrite) keep cached input apart from input.
	if usage["input"] != nil {
		inTok = wholeInput(inTok, num("cacheRead"), num("cacheWrite"))
	}
	return &Event{
		Kind:         EvUsage,
		At:           at,
		InputTokens:  inTok,
		OutputTokens: outTok,
		CachedTokens: cacheTok,
	}
}

func ompToolLabel(name string, args map[string]any) string {
	str := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := args[k].(string); ok && v != "" {
				return v
			}
		}
		return ""
	}
	switch strings.ToLower(name) {
	case "read":
		return clip("Read: " + base(str("path", "file_path")))
	case "write", "edit", "multiedit":
		return clip("Edit: " + base(str("path", "file_path")))
	case "bash", "shell", "command":
		return clip("Run: " + firstWord(str("command", "cmd")))
	case "grep", "glob", "find":
		return "Search files"
	case "fetch", "webfetch", "web_fetch":
		return clip("Fetch: " + host(str("url")))
	case "search", "websearch", "web_search":
		return "Search"
	default:
		return toolLabel(name, args)
	}
}
