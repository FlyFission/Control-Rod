package tui

import (
	"strings"
	"testing"
)

func TestSignalsChangeOnlyWithAttention(t *testing.T) {
	none := Attention{Known: true}
	two := Attention{Known: true, NeedsYou: 2}
	three := Attention{Known: true, NeedsYou: 3}
	if SignalChange(two, two, "app", false, true) != "" {
		t.Fatal("nothing changed, nothing sent")
	}
	s := SignalChange(none, two, "app", false, true)
	if !strings.Contains(s, "9;4;4;") || !strings.Contains(s, "▲ 2 need you · Control Rod · app") {
		t.Fatalf("amber: %q", s)
	}
	// Two \a end the mark and the title; a third is the bell.
	if strings.Count(s, "\a") != 3 {
		t.Fatalf("amber sets the mark, the title and rings once: %q", s)
	}
	if s := SignalChange(two, three, "app", false, true); strings.Count(s, "\a") != 2 {
		t.Fatalf("more of the same never rings again: %q", s)
	}
	if s := SignalChange(two, none, "app", false, true); !strings.Contains(s, "9;4;0;0") || strings.Contains(s, "need you") {
		t.Fatalf("resolved clears: %q", s)
	}
	if s := SignalChange(two, two, "app", true, true); s == "" || strings.Count(s, "\a") != 2 {
		t.Fatalf("a forced redraw never rings: %q", s)
	}
	if s := SignalChange(none, Attention{Scram: true}, "", false, true); !strings.Contains(s, "9;4;2;") || !strings.Contains(s, "SCRAM") {
		t.Fatalf("SCRAM is the error mark: %q", s)
	}
}

func TestAttentionNeverFromAnUnreadReading(t *testing.T) {
	s := DemoSnapshot(fixedTime())
	if a := AttentionOf(s); !a.Known || a.NeedsYou != 2 {
		t.Fatalf("got %+v", a)
	}
	s.Stale = true
	if a := AttentionOf(s); a.Known {
		t.Fatal("a stale reading claims nothing")
	}
}

func TestProgressMarkOnlyWhereKnown(t *testing.T) {
	env := func(kv map[string]string) func(string) string { return func(k string) string { return kv[k] } }
	if ProgressMarkSupported(env(map[string]string{"TERM_PROGRAM": "Apple_Terminal"})) {
		t.Fatal("Terminal.app gets no mark")
	}
	if ProgressMarkSupported(env(map[string]string{"TERM_PROGRAM": "iTerm.app", "TERM_PROGRAM_VERSION": "3.5.4"})) ||
		ProgressMarkSupported(env(map[string]string{"TERM_PROGRAM": "iTerm.app", "TERM_PROGRAM_VERSION": "3.6.5"})) {
		t.Fatal("older iTerm2 shows OSC 9 as a notification")
	}
	if !ProgressMarkSupported(env(map[string]string{"TERM_PROGRAM": "iTerm.app", "TERM_PROGRAM_VERSION": "3.6.6"})) ||
		!ProgressMarkSupported(env(map[string]string{"WT_SESSION": "x"})) || !ProgressMarkSupported(env(map[string]string{"TERM_PROGRAM": "ghostty"})) {
		t.Fatal("known terminals get the mark")
	}
	if s := SignalChange(Attention{Known: true}, Attention{Known: true, NeedsYou: 1}, "", false, false); strings.Contains(s, "9;4") || !strings.Contains(s, "need you") {
		t.Fatalf("without the mark, the title still says it: %q", s)
	}
}

// A reading that is not in keeps what was shown: no clear, and no second bell when it returns.
func TestUnknownReadingKeepsAttention(t *testing.T) {
	two := Attention{Known: true, NeedsYou: 2}
	shown := two
	next := Carry(shown, Attention{})
	if next != two || SignalChange(shown, next, "", false, true) != "" {
		t.Fatalf("an unknown reading changes nothing: %+v", next)
	}
	if s := SignalChange(next, Carry(next, two), "", false, true); s != "" {
		t.Fatalf("the same count coming back never rings: %q", s)
	}
	if got := Carry(Attention{}, Attention{Scram: true}); got.Known || !got.Scram {
		t.Fatalf("SCRAM still shows: %+v", got)
	}
	scram := Attention{Known: true, ScramKnown: true, Scram: true}
	if got := Carry(scram, Attention{Known: true}); got != scram {
		t.Fatalf("an unread SCRAM reading keeps SCRAM shown: %+v", got)
	}
	if got := Carry(scram, Attention{Known: true, ScramKnown: true}); got.Scram {
		t.Fatal("a read SCRAM reading that is clear clears it")
	}
}
