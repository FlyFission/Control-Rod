package runner

import (
	"regexp"
	"strings"
	"time"
)

// Antigravity and Grok send no rate-limit event. When a limit stops one of them, its end-of-run
// report says so in words, sometimes with the time it resets. Only that report is read here, never a
// tool's output or the model's own text, so a page that mentions a quota cannot mark an agent as
// used up.

// limitNoticeMax is the longest reset believed. A longer one is more likely misread than real, and
// would hold the agent's cards for as long.
const limitNoticeMax = 8 * 24 * time.Hour

var (
	resetsIn = regexp.MustCompile(`(?i)\breset(?:s|ting)?\s+(?:in|after)\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b?[\s,]*(?:and\s+)?)+)`)
	resetsAt = regexp.MustCompile(`(?i)\breset(?:s|ting)?\s+(?:at|on)\s+(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))`)
	spanPart = regexp.MustCompile(`(?i)(\d+)\s*([dhms])`)
)

// failureReport is the text of an Antigravity or Grok end-of-run line that reports a failure.
func failureReport(line string) (string, bool) {
	if l, ok := parseAgy(line); ok {
		if l.Event != "result" || l.Result == nil || !l.Result.failed() || strings.TrimSpace(l.Result.Error) == "" {
			return "", false
		}
		return l.Result.Error, true
	}
	if l, ok := parseGrok(line); ok {
		if l.Kind != "result" || (l.OK != nil && *l.OK) || strings.TrimSpace(l.Reason) == "" {
			return "", false
		}
		return l.Reason, true
	}
	return "", false
}

// limitNotice reads a usage limit with a reset time from an end-of-run line. A limit without a reset
// time gives nothing: there would be no honest moment to let the agent's work start again.
func limitNotice(line string, now time.Time) (UsageWindow, bool) {
	said, ok := failureReport(line)
	if !ok || classifyTurnText(said) != turnReasonRateLimit {
		return UsageWindow{}, false
	}
	at, ok := resetTime(said, now)
	if !ok || !at.After(now) || at.Sub(now) > limitNoticeMax {
		return UsageWindow{}, false
	}
	return UsageWindow{ID: "primary", UsedPercent: 100, Status: "rejected", ResetsAt: at.UTC().Format(time.RFC3339)}, true
}

func resetTime(said string, now time.Time) (time.Time, bool) {
	if m := resetsAt.FindStringSubmatch(said); m != nil {
		t, err := time.Parse(time.RFC3339, strings.ToUpper(m[1]))
		return t, err == nil
	}
	m := resetsIn.FindStringSubmatch(said)
	if m == nil {
		return time.Time{}, false
	}
	unit := map[string]time.Duration{"d": 24 * time.Hour, "h": time.Hour, "m": time.Minute, "s": time.Second}
	var span time.Duration
	for _, p := range spanPart.FindAllStringSubmatch(m[1], -1) {
		n := 0
		for _, c := range p[1] {
			if n = n*10 + int(c-'0'); n > 1_000_000 {
				return time.Time{}, false
			}
		}
		span += time.Duration(n) * unit[strings.ToLower(p[2])]
	}
	return now.Add(span), true
}

// ParseUsageLine reads a usage limit from Antigravity's result line.
func (agyAdapter) ParseUsageLine(line string) (UsageWindow, bool) {
	return limitNotice(line, time.Now())
}

// ParseUsageLine reads a usage limit from the Grok bridge's result line.
func (grokAdapter) ParseUsageLine(line string) (UsageWindow, bool) {
	return limitNotice(line, time.Now())
}
