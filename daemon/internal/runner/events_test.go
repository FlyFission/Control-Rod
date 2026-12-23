//go:build unix

package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var t0 = time.Date(2026, 10, 31, 12, 0, 0, 0, time.UTC)

func TestNormalizesClaudeStreamJSON(t *testing.T) {
	lines := []string{
		`{"type":"system","subtype":"init","model":"claude-x"}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Reading the brief"},{"type":"tool_use","id":"tu_1","name":"Read","input":{"file_path":"/w/inputs/BRIEF.md"}}],"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":3}}}`,
		`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_1","content":"ok"}]}}`,
		`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_2","is_error":true,"content":[{"type":"text","text":"Output redirection needs approval"}]}]}}`,
		`{"type":"result","subtype":"error","is_error":true,"result":"boom","usage":{"input_tokens":20,"output_tokens":7}}`,
		`[stderr] warning: something`,
	}
	var got []Event
	for _, l := range lines {
		got = append(got, Normalize(l, t0)...)
	}
	kinds := []string{}
	for _, e := range got {
		kinds = append(kinds, e.Kind)
	}
	want := "message,tool_start,usage,tool_end,tool_end,error,usage"
	if strings.Join(kinds, ",") != want {
		t.Fatalf("kinds %v, want %s", kinds, want)
	}
	start := got[1]
	if start.Tool != "Read" || start.Summary != "Read: BRIEF.md" || len(start.InputDigest) != 64 || start.CallID != "tu_1" {
		t.Fatalf("tool_start %+v", start)
	}
	if !*got[3].OK || *got[4].OK || got[4].Text != "Output redirection needs approval" {
		t.Fatalf("tool_end %+v %+v", got[3], got[4])
	}
	// All the input: what was fresh and what came from the cache.
	if *got[2].InputTokens != 13 || *got[2].CachedTokens != 3 {
		t.Fatalf("usage %+v", got[2])
	}
}

func TestNormalizesCodexJSON(t *testing.T) {
	lines := []string{
		`{"type":"thread.started","thread_id":"t"}`,
		`{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"python3 calc.py --x 1","status":"in_progress"}}`,
		`{"type":"item.completed","item":{"id":"i1","type":"command_execution","command":"python3 calc.py --x 1","exit_code":2,"status":"failed"}}`,
		`{"type":"item.completed","item":{"id":"i2","type":"file_change","changes":[{"path":"out/report.md","kind":"add"}]}}`,
		`{"type":"item.completed","item":{"id":"i3","type":"agent_message","text":"Done."}}`,
		`{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":9}}`,
		`{"type":"turn.failed","error":{"message":"rate limited"}}`,
	}
	var got []Event
	for _, l := range lines {
		got = append(got, Normalize(l, t0)...)
	}
	kinds := []string{}
	for _, e := range got {
		kinds = append(kinds, e.Kind)
	}
	if strings.Join(kinds, ",") != "tool_start,tool_end,file_change,message,usage,error" {
		t.Fatalf("kinds %v", kinds)
	}
	if got[0].Summary != "Run: python3" || *got[1].OK || got[2].Path != "out/report.md" || *got[4].CachedTokens != 40 || got[5].Text != "rate limited" {
		t.Fatalf("events %+v", got)
	}
}

func TestEventTextIsClipped(t *testing.T) {
	long := strings.Repeat("é", MaxEventText)
	got := Normalize(`{"type":"assistant","message":{"content":[{"type":"text","text":"`+long+`"}]}}`, t0)
	if len(got) != 1 || len(got[0].Text) > MaxEventText+len("…") || !strings.HasSuffix(got[0].Text, "…") {
		t.Fatalf("not clipped: %d bytes", len(got[0].Text))
	}
}

func TestAdmissionCountsWhatItRefuses(t *testing.T) {
	a := NewAdmission(1, 3)
	burst := make([]Event, 10)
	for i := range burst {
		burst[i] = Event{Kind: EvToolStart, At: "x"}
	}
	first := a.Admit(burst, t0)
	if len(first) != 3 {
		t.Fatalf("admitted %d, want the burst of 3", len(first))
	}
	// Five seconds later the bucket is full: one token goes to the notice and one to the event.
	later := a.Admit([]Event{{Kind: EvMessage, At: "y"}}, t0.Add(5*time.Second))
	if len(later) != 2 || later[0].Kind != EvDropped || later[0].Dropped != 7 || later[1].Kind != EvMessage {
		t.Fatalf("got %+v", later)
	}
}

func TestAdmissionReportsGapBeforeResuming(t *testing.T) {
	message := Event{Kind: EvMessage}
	a := NewAdmission(1, 3)
	a.Admit([]Event{message, message, message, message, message}, t0)
	if got := a.Admit([]Event{message}, t0.Add(1500*time.Millisecond)); len(got) != 0 {
		t.Fatalf("event came before its gap: %+v", got)
	}
	if got := a.Admit([]Event{message}, t0.Add(2*time.Second)); len(got) != 2 ||
		got[0].Kind != EvDropped || got[0].Dropped != 3 || got[1].Kind != EvMessage {
		t.Fatalf("gap must precede the next message: %+v", got)
	}

	small := NewAdmission(1, 1)
	small.Admit([]Event{message, message}, t0)
	if got := small.Admit([]Event{message}, t0.Add(time.Second)); len(got) != 2 ||
		got[0].Kind != EvDropped || got[0].Dropped != 1 || got[1].Kind != EvMessage {
		t.Fatalf("one-token bucket did not recover: %+v", got)
	}
}

func TestPermissionHookSettingsAndPayloads(t *testing.T) {
	ws := &Workspace{Dir: "/w", Inputs: "/w/inputs", Out: "/w/out", HookFile: "/home/x/it's/hooks.jsonl"}
	var settings struct {
		Hooks map[string][]struct {
			Matcher string `json:"matcher"`
			Hooks   []struct{ Type, Command string }
		} `json:"hooks"`
	}
	if err := json.Unmarshal([]byte(ClaudeSettings(testPolicy(), testPaths(ws), ws.HookFile)), &settings); err != nil {
		t.Fatal(err)
	}
	hook := settings.Hooks["PermissionRequest"][0]
	if hook.Matcher != "*" || hook.Hooks[0].Type != "command" || hook.Hooks[0].Command != `{ cat; echo; } >> '/home/x/it'\''s/hooks.jsonl'` {
		t.Fatalf("settings %+v", settings)
	}
	payload := `{"hook_event_name":"PermissionRequest","tool_name":"Bash","tool_input":{"command":"rm -rf /tmp/x"}}` + "\n" + `not json` + "\n"
	got := PermissionEvents([]byte(payload), t0)
	if len(got) != 1 || got[0].Kind != EvPermission || got[0].Tool != "Bash" || got[0].Summary != "Run: rm" || len(got[0].InputDigest) != 64 {
		t.Fatalf("got %+v", got)
	}
}

// recordedEvents reads posted batches the way the control plane does: each event is kept once by
// its index (EventsFrom plus its place in the batch). A batch can arrive twice when the run ends
// while its post is in flight: the server records it, the daemon abandons the post, puts the
// batch back and the final flush sends it again from the same index.
func recordedEvents(batches []LogBatch) []Event {
	var out []Event
	seen := map[int]bool{}
	for _, b := range batches {
		for i, e := range b.Events {
			if idx := b.EventsFrom + i; !seen[idx] {
				seen[idx] = true
				out = append(out, e)
			}
		}
	}
	return out
}

func TestDaemonSendsNormalizedEventsAndTheExit(t *testing.T) {
	home := t.TempDir()
	script := `echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Write","input":{"file_path":"out/r.md"}}]}}'; echo done > out/r.md`
	job := &Job{Run: testRun("run-events", "author"), Inputs: []NamedFile{{Name: "BRIEF.md", ContentBase64: b64("x")}, {Name: "FAKE.sh", ContentBase64: b64(script)}}}
	api, srv := newFakeAPI(t, job)
	var logs bytes.Buffer
	cancel, stopped := startDaemon(t, srv, home, time.Minute, &logs)
	api.wait(t, 1)
	cancel()
	<-stopped
	api.mu.Lock()
	defer api.mu.Unlock()
	var kinds []string
	for _, e := range recordedEvents(api.logs["run-events"]) {
		kinds = append(kinds, e.Kind)
	}
	if got := strings.Join(kinds, ","); got != "tool_start,exit" {
		t.Fatalf("events %q", got)
	}
}

func TestBreakerStopsARunawayRun(t *testing.T) {
	home := t.TempDir()
	line := `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":"Bash","input":{"command":"ls"}}]}}`
	script := `for i in $(seq 1 50); do echo '` + line + `'; sleep 0.02; done; sleep 30`
	job := &Job{Run: testRun("run-runaway", "author"), Inputs: []NamedFile{{Name: "BRIEF.md", ContentBase64: b64("x")}, {Name: "FAKE.sh", ContentBase64: b64(script)}}}
	api, srv := newFakeAPI(t, job)
	d := New(Config{API: srv.URL, Token: testToken, Home: home, Parallel: 1, Timeout: time.Minute, PollInterval: 20 * time.Millisecond,
		LogInterval: 20 * time.Millisecond, Runtimes: []string{RuntimeFake}, StopAfterHangup: 100 * time.Millisecond, StopGrace: 500 * time.Millisecond,
		Breaker: &BreakerPolicy{RepeatWarn: 3, RepeatTrip: 6}, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() { _ = d.Run(ctx); close(stopped) }()
	api.wait(t, 1)
	cancel()
	<-stopped
	api.mu.Lock()
	defer api.mu.Unlock()
	c := api.done["run-runaway"]
	if c.Status != "failed" || !strings.Contains(c.Error, "breaker: the same Bash call with the same input 6 times in a row") {
		t.Fatalf("completion %q %q", c.Status, c.Error)
	}
	var notices []string
	for _, e := range recordedEvents(api.logs["run-runaway"]) {
		if e.Kind == EvNotice {
			notices = append(notices, e.Text)
		}
	}
	if len(notices) != 2 || !strings.HasPrefix(notices[0], "Breaker warning") || !strings.HasPrefix(notices[1], "Breaker tripped") {
		t.Fatalf("notices %v", notices)
	}
}

func TestHookTailSkipsAnOversizedRecordAndResumesWhereTheLoopStopped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "hooks.jsonl")
	appendTo := func(s string) {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if _, err := f.WriteString(s); err != nil {
			t.Fatal(err)
		}
	}
	req := func(tool string) string { return `{"tool_name":"` + tool + `","tool_input":{"command":"ls"}}` + "\n" }
	h := &hookTail{path: path}
	appendTo(req("Bash") + `{"tool_name":"Wri`)
	if got := h.next(t0); len(got) != 1 || got[0].Tool != "Bash" {
		t.Fatalf("whole lines only: %+v", got)
	}
	// The rest of the partial record arrives, then one larger than a read, then a normal one.
	appendTo(`te","tool_input":{}}` + "\n")
	appendTo(`{"tool_name":"Bash","tool_input":{"command":"` + strings.Repeat("x", maxHookRead+10) + `"}}` + "\n")
	appendTo(req("Read"))
	// The same tail continues (as the final drain does after the flush loop), so nothing repeats.
	got := h.next(t0)
	var kinds []string
	for _, e := range got {
		kinds = append(kinds, e.Kind+":"+e.Tool)
	}
	if strings.Join(kinds, ",") != "permission_request:Write,notice:,permission_request:Read" {
		t.Fatalf("got %v", kinds)
	}
	if again := h.next(t0); len(again) != 0 {
		t.Fatalf("nothing is reported twice: %+v", again)
	}
}

func TestTheExitEventIsNeverRefusedByAdmission(t *testing.T) {
	a := NewAdmission(1, 1)
	out := a.Admit([]Event{{Kind: EvMessage}, {Kind: EvMessage}, {Kind: EvMessage}, {Kind: EvExit, At: "t"}}, t0)
	if n := len(out); n != 3 || out[1].Kind != EvDropped || out[1].Dropped != 2 || out[2].Kind != EvExit {
		t.Fatalf("got %+v", out)
	}
}

// A reported zero is sent as zero, and a count the runtime did not report is left out, so the
// control plane can tell a known zero from a missing count.
func TestUsageKeepsReportedZeroAndOmitsMissing(t *testing.T) {
	got := Normalize(`{"type":"result","subtype":"success","result":"ok","usage":{"input_tokens":12,"output_tokens":0}}`, t0)
	var usage *Event
	for i := range got {
		if got[i].Kind == EvUsage {
			usage = &got[i]
		}
	}
	if usage == nil {
		t.Fatalf("no usage event in %+v", got)
	}
	b, err := json.Marshal(usage)
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	if !strings.Contains(s, `"input_tokens":12`) || !strings.Contains(s, `"output_tokens":0`) || strings.Contains(s, "cached_tokens") {
		t.Fatalf("usage serialized as %s", s)
	}
}

// Input is everything the model read, whichever way a vendor splits it, so agents' totals compare:
// Claude reports the cache read and the cache write beside its fresh input, Codex counts them inside.
func TestInputTokensAreAllTheInput(t *testing.T) {
	for _, c := range []struct {
		line          string
		input, cached int
	}{
		{`{"type":"assistant","message":{"content":[],"usage":{"input_tokens":2,"output_tokens":5,"cache_read_input_tokens":1000,"cache_creation_input_tokens":300}}}`, 1302, 1000},
		{`{"type":"result","subtype":"success","result":"ok","usage":{"input_tokens":4,"output_tokens":9,"cache_read_input_tokens":2000,"cache_creation_input_tokens":500}}`, 2504, 2000},
		{`{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":9}}`, 100, 40},
	} {
		got := Normalize(c.line, t0)
		if len(got) != 1 || got[0].InputTokens == nil || *got[0].InputTokens != c.input || *got[0].CachedTokens != c.cached {
			t.Errorf("%s: %+v, want input %d, cached %d", c.line, got, c.input, c.cached)
		}
	}
	// Input the vendor did not report stays unreported; the cache alone is not the input.
	if got := Normalize(`{"type":"assistant","message":{"content":[],"usage":{"output_tokens":5,"cache_read_input_tokens":7}}}`, t0); len(got) != 1 || got[0].InputTokens != nil {
		t.Errorf("missing input read as %+v", got)
	}
}

// Claude's result carries the whole run's usage, so it is marked cumulative; a step's usage is not.
func TestClaudeResultUsageIsCumulative(t *testing.T) {
	step := Normalize(`{"type":"assistant","message":{"content":[],"usage":{"input_tokens":10,"output_tokens":5}}}`, t0)
	result := Normalize(`{"type":"result","subtype":"success","result":"ok","usage":{"input_tokens":30,"output_tokens":9}}`, t0)
	if len(step) != 1 || step[0].Cumulative {
		t.Fatalf("step usage %+v", step)
	}
	if len(result) != 1 || !result[0].Cumulative || *result[0].InputTokens != 30 {
		t.Fatalf("result usage %+v", result)
	}
}

func TestRecordedEventsKeepsAResentBatchOnce(t *testing.T) {
	first := LogBatch{Events: []Event{{Kind: EvToolStart}}}
	// The same batch again, as the final flush resends a post the run's end abandoned.
	again := LogBatch{Events: []Event{{Kind: EvToolStart}}}
	exit := LogBatch{Events: []Event{{Kind: EvExit}}, EventsFrom: 1}
	var kinds []string
	for _, e := range recordedEvents([]LogBatch{first, again, exit}) {
		kinds = append(kinds, e.Kind)
	}
	if got := strings.Join(kinds, ","); got != "tool_start,exit" {
		t.Fatalf("events %q", got)
	}
}
