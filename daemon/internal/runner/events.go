package runner

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Event is one normalized thing an agent did (specification 20): a message, a tool call starting
// or ending, a file change, a permission request, token usage, an error, or the exit. The daemon
// builds these from each runtime's own output so the browser only renders; the raw lines stay in
// the run log. Text is clipped and tool inputs are kept only as a digest and a short summary.
type Event struct {
	Kind string `json:"kind"`
	At   string `json:"at"`
	// Tool is the tool name for tool_start, tool_end and permission_request.
	Tool string `json:"tool,omitempty"`
	// Summary is a short plain label built from the tool's arguments (see toolLabel).
	Summary string `json:"summary,omitempty"`
	// InputDigest is the SHA-256 of the tool input as the runtime sent it.
	InputDigest string `json:"input_digest,omitempty"`
	// CallID links a tool_end to its tool_start.
	CallID string `json:"call_id,omitempty"`
	OK     *bool  `json:"ok,omitempty"`
	// Path is the changed file for file_change, relative to the workspace when it can be.
	Path string `json:"path,omitempty"`
	// Text is message or error text, clipped to MaxEventText bytes.
	Text string `json:"text,omitempty"`
	// Token counts as the runtime reported them: nil when it reported none, so a reported zero is
	// sent as zero and never mistaken for a missing count. InputTokens is all the input the model
	// read, and CachedTokens is the part of it read from the vendor's cache, so runs of different
	// agents add up the same way (see wholeInput).
	InputTokens  *int `json:"input_tokens,omitempty"`
	OutputTokens *int `json:"output_tokens,omitempty"`
	CachedTokens *int `json:"cached_tokens,omitempty"`
	// Cumulative marks usage that is the whole run's so far (Claude's result), not one step's.
	Cumulative bool `json:"cumulative,omitempty"`
	// Dropped counts events admission refused since the last one sent (kind "dropped").
	Dropped int `json:"dropped,omitempty"`

	// idx is the event's place in the run's sequence, given when it is kept; it travels as a
	// batch's events_from, never in the event itself.
	idx int
}

// Event kinds.
const (
	EvMessage    = "message"
	EvToolStart  = "tool_start"
	EvToolEnd    = "tool_end"
	EvFileChange = "file_change"
	EvPermission = "permission_request"
	EvUsage      = "usage"
	EvError      = "error"
	EvExit       = "exit"
	EvDropped    = "dropped"
	EvNotice     = "notice"
)

// MaxEventText bounds the text an event carries.
const MaxEventText = 2000

func clipText(s string) string {
	s = strings.TrimSpace(s)
	if len(s) <= MaxEventText {
		return s
	}
	cut := MaxEventText
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "…"
}

func digestOf(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func yes(b bool) *bool { return &b }

// TurnEnd reports whether a stdout line is the runtime's own report that its one turn is over:
// Claude Code's final "result" event, or Codex's "turn.completed" or "turn.failed". failed is set
// when that report says the turn failed. Only the top-level type counts, so text that merely
// mentions these words (a message, a tool result) never ends a run.
func TurnEnd(line string) (ended, failed bool) {
	if !strings.HasPrefix(line, "{") || !(strings.Contains(line, `"result"`) || strings.Contains(line, `"turn.`)) {
		return false, false
	}
	var ev struct {
		Type    string `json:"type"`
		Subtype string `json:"subtype"`
		IsError bool   `json:"is_error"`
	}
	if json.Unmarshal([]byte(line), &ev) != nil {
		return false, false
	}
	switch ev.Type {
	case "result":
		return true, ev.IsError || strings.HasPrefix(ev.Subtype, "error")
	case "turn.completed":
		return true, false
	case "turn.failed":
		return true, true
	}
	return false, false
}

// Normalize turns one line of Claude Code stream-json or Codex --json output into events. Lines
// that are not JSON events (stderr, plain text) give none; they remain in the raw log.
func Normalize(line string, now time.Time) []Event {
	if !strings.HasPrefix(strings.TrimSpace(line), "{") {
		return nil
	}
	var ev map[string]any
	if json.Unmarshal([]byte(line), &ev) != nil {
		return nil
	}
	at := now.UTC().Format(time.RFC3339Nano)
	str := func(m map[string]any, k string) string { v, _ := m[k].(string); return v }
	num := func(m map[string]any, k string) *int {
		v, ok := m[k].(float64)
		if !ok {
			return nil
		}
		n := int(v)
		return &n
	}
	var out []Event
	switch typ := str(ev, "type"); typ {
	// Claude Code stream-json.
	case "assistant":
		msg, _ := ev["message"].(map[string]any)
		content, _ := msg["content"].([]any)
		for _, c := range content {
			block, _ := c.(map[string]any)
			switch str(block, "type") {
			case "text":
				if t := clipText(str(block, "text")); t != "" {
					out = append(out, Event{Kind: EvMessage, At: at, Text: t})
				}
			case "tool_use":
				name := str(block, "name")
				input, _ := block["input"].(map[string]any)
				out = append(out, Event{Kind: EvToolStart, At: at, Tool: token(name, 60), Summary: toolLabel(name, input),
					InputDigest: digestOf(block["input"]), CallID: token(str(block, "id"), 80)})
			}
		}
		if usage, ok := msg["usage"].(map[string]any); ok {
			out = append(out, Event{Kind: EvUsage, At: at, InputTokens: claudeInput(usage), OutputTokens: num(usage, "output_tokens"),
				CachedTokens: num(usage, "cache_read_input_tokens")})
		}
	case "user":
		msg, _ := ev["message"].(map[string]any)
		content, _ := msg["content"].([]any)
		for _, c := range content {
			block, _ := c.(map[string]any)
			if str(block, "type") != "tool_result" {
				continue
			}
			failed, _ := block["is_error"].(bool)
			e := Event{Kind: EvToolEnd, At: at, CallID: token(str(block, "tool_use_id"), 80), OK: yes(!failed)}
			if failed {
				e.Text = clipText(resultText(block["content"]))
			}
			out = append(out, e)
		}
	case "result":
		failed, _ := ev["is_error"].(bool)
		if failed {
			out = append(out, Event{Kind: EvError, At: at, Text: clipText(str(ev, "result"))})
		}
		// The result's usage is the whole run's, not this step's (Claude's cost tracking documents it
		// as cumulative), so it is marked to replace the steps' counts, never to add to them.
		if usage, ok := ev["usage"].(map[string]any); ok {
			out = append(out, Event{Kind: EvUsage, At: at, InputTokens: claudeInput(usage), OutputTokens: num(usage, "output_tokens"),
				CachedTokens: num(usage, "cache_read_input_tokens"), Cumulative: true})
		}
	// Codex --json.
	case "item.started", "item.completed":
		item, _ := ev["item"].(map[string]any)
		done := typ == "item.completed"
		id := token(str(item, "id"), 80)
		switch str(item, "type") {
		case "agent_message":
			if done {
				if t := clipText(str(item, "text")); t != "" {
					out = append(out, Event{Kind: EvMessage, At: at, Text: t})
				}
			}
		case "command_execution":
			cmd := str(item, "command")
			if !done {
				out = append(out, Event{Kind: EvToolStart, At: at, Tool: "command", Summary: clip("Run: " + firstWord(cmd)), InputDigest: digestOf(cmd), CallID: id})
			} else {
				code, hasCode := item["exit_code"].(float64)
				ok := str(item, "status") == "completed" && (!hasCode || code == 0)
				out = append(out, Event{Kind: EvToolEnd, At: at, Tool: "command", CallID: id, OK: yes(ok)})
			}
		case "file_change":
			if done {
				changes, _ := item["changes"].([]any)
				for _, c := range changes {
					ch, _ := c.(map[string]any)
					out = append(out, Event{Kind: EvFileChange, At: at, Path: clipText(str(ch, "path"))})
				}
			}
		case "web_search":
			if !done {
				out = append(out, Event{Kind: EvToolStart, At: at, Tool: "web_search", Summary: "Search", InputDigest: digestOf(item["query"]), CallID: id})
			} else {
				out = append(out, Event{Kind: EvToolEnd, At: at, Tool: "web_search", CallID: id, OK: yes(true)})
			}
		case "error":
			if done {
				out = append(out, Event{Kind: EvError, At: at, Text: clipText(str(item, "message"))})
			}
		}
	case "turn.completed":
		if usage, ok := ev["usage"].(map[string]any); ok {
			out = append(out, Event{Kind: EvUsage, At: at, InputTokens: num(usage, "input_tokens"), OutputTokens: num(usage, "output_tokens"),
				CachedTokens: num(usage, "cached_input_tokens")})
		}
	case "turn.failed":
		e, _ := ev["error"].(map[string]any)
		out = append(out, Event{Kind: EvError, At: at, Text: clipText(str(e, "message"))})
	case "error":
		out = append(out, Event{Kind: EvError, At: at, Text: clipText(str(ev, "message"))})
	}
	return out
}

// resultText reads a tool_result's content, which is a string or a list of text blocks.
func resultText(v any) string {
	switch c := v.(type) {
	case string:
		return c
	case []any:
		var parts []string
		for _, b := range c {
			if m, ok := b.(map[string]any); ok {
				if t, ok := m["text"].(string); ok {
					parts = append(parts, t)
				}
			}
		}
		return strings.Join(parts, "\n")
	}
	return ""
}

// Admission bounds telemetry per run (specification 20): at most Burst events at once, refilled
// at Rate per second. Refused events are counted and reported as one "dropped" event, so a gap is
// visible rather than silent.
type Admission struct {
	mu      sync.Mutex
	Rate    float64
	Burst   float64
	tokens  float64
	last    time.Time
	dropped int
}

// NewAdmission returns an admission bucket, full.
func NewAdmission(rate, burst float64) *Admission {
	return &Admission{Rate: rate, Burst: burst, tokens: burst}
}

// Admit filters events through the bucket, prefixing a "dropped" event when some were refused
// since the last admitted one.
func (a *Admission) Admit(events []Event, now time.Time) []Event {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.last.IsZero() {
		a.last = now
	} else if now.After(a.last) {
		a.tokens = min(a.Burst, a.tokens+now.Sub(a.last).Seconds()*a.Rate)
		a.last = now
	}
	var out []Event
	for _, e := range events {
		// The exit event always gets through, after the count of anything refused before it, so a
		// run's story never ends without its ending.
		if e.Kind == EvExit {
			if a.dropped > 0 {
				out = append(out, Event{Kind: EvDropped, At: e.At, Dropped: a.dropped})
				a.dropped = 0
			}
			out = append(out, e)
			continue
		}
		cost := 1.0
		if a.dropped > 0 && a.Burst >= 2 {
			cost++
		}
		if a.tokens < cost {
			a.dropped++
			continue
		}
		// A bucket that cannot hold two tokens reports the gap alongside its next event.
		if a.dropped > 0 {
			out = append(out, Event{Kind: EvDropped, At: e.At, Dropped: a.dropped})
			a.dropped = 0
		}
		out = append(out, e)
		a.tokens -= cost
	}
	return out
}

// wholeInput is a runtime's fresh input plus the cached input it reports beside it (read from the
// cache, written to it). Codex counts cached input inside its input already and needs none of this;
// Claude Code, OpenCode and OMP report the parts apart. nil when the fresh input was not reported.
func wholeInput(fresh *int, cached ...*int) *int {
	if fresh == nil {
		return nil
	}
	n := *fresh
	for _, c := range cached {
		if c != nil && *c > 0 {
			n += *c
		}
	}
	return &n
}

// claudeInput is all the input of a Claude Code usage block: its input_tokens leaves out both what
// was read from the cache and what was written to it.
func claudeInput(usage map[string]any) *int {
	n := func(k string) *int {
		v, ok := usage[k].(float64)
		if !ok {
			return nil
		}
		i := int(v)
		return &i
	}
	return wholeInput(n("input_tokens"), n("cache_read_input_tokens"), n("cache_creation_input_tokens"))
}
