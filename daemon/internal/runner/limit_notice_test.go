package runner

import (
	"testing"
	"time"
)

// These lines are written by hand in each stream's shape. No real limit message from either CLI was
// available when this was written; replace one of each when a run log holds it.
func agyFailed(text string) string {
	return encodeJSON(map[string]any{"event": "result", "result": map[string]any{"status": "ERROR", "error": text, "finished_reason": "ERROR"}})
}

func grokFailed(text string) string {
	return encodeJSON(map[string]any{"grok_bridge": "result", "ok": false, "reason": text})
}

func TestLimitNotice(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for name, c := range map[string]struct{ line, reset string }{
		"agy, short span":         {agyFailed("You have reached your usage limit. Resets in 3h32m4s."), "2026-12-23T15:32:04Z"},
		"agy, a day and hours":    {agyFailed("Quota exceeded, resets in 1 day, 2 hours"), "2026-12-24T14:00:00Z"},
		"grok, minutes":           {grokFailed("rate limit hit; reset after 45 minutes"), "2026-12-23T12:45:00Z"},
		"grok, a time":            {grokFailed("Usage limit reached. Resets at 2026-12-23T18:00:00+02:00"), "2026-12-23T16:00:00Z"},
		"no reset time":           {agyFailed("You have reached your usage limit."), ""},
		"already reset":           {grokFailed("usage limit, resets at 2026-12-23T11:00:00Z"), ""},
		"too far to believe":      {agyFailed("quota exceeded, resets in 90 days"), ""},
		"a number too big":        {agyFailed("quota exceeded, resets in 99999999999999999999h"), ""},
		"another failure":         {agyFailed("Cache resets in 3h"), ""},
		"a finished run":          {`{"event":"result","result":{"status":"SUCCESS","response":"The usage limit resets in 3h"}}`, ""},
		"the model's words":       {`{"event":"result","result":{"status":"ERROR","response":"usage limit, resets in 3h","finished_reason":"ERROR"}}`, ""},
		"an agy tool's error":     {`{"event":"step_update","step_update":{"step_type":"tool","state":"ERROR","tool_info":{"error":{"message":"quota exceeded, resets in 3h"}}}}`, ""},
		"a grok tool's error":     {`{"grok_bridge":"tool","state":"error","text":"quota exceeded, resets in 3h"}`, ""},
		"grok finished":           {`{"grok_bridge":"result","ok":true,"reason":"usage limit resets in 3h"}`, ""},
		"another agent's failure": {`{"type":"turn.failed","error":{"message":"usage limit, resets in 3h"}}`, ""},
	} {
		w, ok := limitNotice(c.line, now)
		if ok != (c.reset != "") || w.ResetsAt != c.reset {
			t.Errorf("%s: got %+v, %v; want reset %q", name, w, ok, c.reset)
		}
		if ok && (w.ID != "primary" || w.Status != "rejected" || w.UsedPercent != 100) {
			t.Errorf("%s: %+v does not read as used up", name, w)
		}
	}
}

func TestTurnErrorOfReadsAntigravityAndGrok(t *testing.T) {
	for _, line := range []string{agyFailed("You have reached your usage limit."), grokFailed("usage limit reached")} {
		te, ok := TurnErrorOf(line)
		if !ok || te.Reason != turnReasonRateLimit || te.Said == "" || te.Outage {
			t.Errorf("%s: got %+v, %v", line, te, ok)
		}
	}
	for _, line := range []string{
		`{"event":"step_update","step_update":{"step_type":"tool","state":"ERROR","tool_info":{"error":{"message":"quota exceeded"}}}}`,
		`{"event":"result","result":{"status":"SUCCESS","response":"usage limit"}}`,
		`{"grok_bridge":"tool","state":"error","text":"usage limit"}`,
	} {
		if te, ok := TurnErrorOf(line); ok {
			t.Errorf("%s: read as a failed turn: %+v", line, te)
		}
	}
}

func TestLimitedAgentIsReportedUsedUp(t *testing.T) {
	var got []UsageWindow
	b := &logBuffer{adapt: agyAdapter{}, admit: NewAdmission(20, 200), onUsage: func(w UsageWindow) { got = append(got, w) }}
	b.add(agyFailed("You have reached your usage limit. Resets in 2h"))
	if len(got) != 1 || got[0].Status != "rejected" {
		t.Fatalf("the limit was not reported: %+v", got)
	}
	if b.turnErr == nil || b.turnErr.Reason != turnReasonRateLimit {
		t.Fatalf("the run's error does not say why: %+v", b.turnErr)
	}
}
