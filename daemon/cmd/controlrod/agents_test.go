package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/flyfission/control-rod/daemon/internal/agentupdate"
)

func outdated() []agentupdate.Status {
	grok := agentupdate.Catalog[4]
	oc := agentupdate.Catalog[3]
	return []agentupdate.Status{
		{Agent: grok, Installed: "1.0.77", Latest: "1.0.92", Command: []string{"npm", "install", "--global", "@xai-official/grok@1.0.92"}},
		{Agent: oc, Installed: "1.19.5", Latest: "1.19.6", Command: []string{"npm", "install", "--global", "opencode-ai@1.19.6"}},
	}
}

type recorder struct{ ran []string }

func (r *recorder) run(name string, args []string) error {
	r.ran = append(r.ran, name+" "+strings.Join(args, " "))
	return nil
}

func TestUpdateRunsNothingWithoutYes(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	code := update(&out, strings.NewReader("n\n\n"), outdated(), nil, false, false, true, r.run, nil, nil)
	if code != 0 || len(r.ran) != 0 {
		t.Fatalf("ran %v without a yes (exit %d)", r.ran, code)
	}
	if !strings.Contains(out.String(), "will run: npm install --global @xai-official/grok@1.0.92") {
		t.Fatalf("the command was not shown before asking:\n%s", out.String())
	}
}

func TestUpdateOneAgentByName(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	code := update(&out, strings.NewReader("y\n"), outdated(), []string{"opencode"}, false, false, true, r.run, nil, nil)
	if code != 0 || len(r.ran) != 1 || r.ran[0] != "npm install --global opencode-ai@1.19.6" {
		t.Fatalf("exit %d, ran %v", code, r.ran)
	}
}

func TestUpdateAllAsksOnceForExactlyTheShownCommands(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	code := update(&out, strings.NewReader("y\n"), outdated(), nil, true, false, true, r.run, nil, nil)
	if code != 0 || len(r.ran) != 2 || strings.Count(out.String(), "[y/N]") != 1 {
		t.Fatalf("exit %d, ran %v\n%s", code, r.ran, out.String())
	}
}

func TestUpdateRefusesWithoutTerminalOrYes(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	if code := update(&out, strings.NewReader("y\n"), outdated(), nil, true, false, false, r.run, nil, nil); code != 2 || len(r.ran) != 0 {
		t.Fatalf("exit %d, ran %v", code, r.ran)
	}
}

func TestUpdateSkipsAgentWithNoCommand(t *testing.T) {
	sts := outdated()
	sts[1].Command, sts[1].Note = nil, "installed outside npm (/opt/homebrew/bin/opencode); update it with the tool you installed it with"
	var out bytes.Buffer
	r := &recorder{}
	update(&out, strings.NewReader(""), sts, nil, true, true, false, r.run, nil, nil)
	if len(r.ran) != 1 || !strings.Contains(out.String(), "not updated: installed outside npm") {
		t.Fatalf("ran %v\n%s", r.ran, out.String())
	}
}

func TestUpdateCheckOff(t *testing.T) {
	for _, v := range []string{"0", "off", "false", "NO"} {
		if !updateCheckOff(func(string) string { return v }) {
			t.Errorf("%q should turn the check off", v)
		}
	}
	if updateCheckOff(func(string) string { return "" }) {
		t.Error("the check is on by default")
	}
}

// A registry that did not answer, or a CLI that gave no version, is "could not check", never
// "up to date".
func TestCouldNotCheckIsNotUpToDate(t *testing.T) {
	grok := agentupdate.Catalog[4]
	sts := []agentupdate.Status{{Agent: grok, Installed: "1.0.77", Note: "latest version unavailable: timeout"}}
	var out bytes.Buffer
	printStatuses(&out, sts)
	if s := out.String(); strings.Contains(s, "up to date") || !strings.Contains(s, "Grok CLI could not be checked") || !strings.Contains(s, "(could not check)") {
		t.Fatalf("agents:\n%s", s)
	}
	out.Reset()
	r := &recorder{}
	if code := update(&out, strings.NewReader(""), sts, nil, true, true, false, r.run, nil, nil); code != 1 || strings.Contains(out.String(), "up to date") || len(r.ran) != 0 {
		t.Fatalf("agents update: code %d, ran %v:\n%s", code, r.ran, out.String())
	}
}

// With no agent found, or only one Control Rod cannot look up (Antigravity), nothing claims the
// agents are up to date; Antigravity is listed as not checked.
func TestNoCheckableAgentIsNotUpToDate(t *testing.T) {
	agy := agentupdate.Catalog[2]
	for _, sts := range [][]agentupdate.Status{nil, {{Agent: agy, Installed: "1.4.0"}}} {
		var out bytes.Buffer
		printStatuses(&out, sts)
		s := out.String()
		if strings.Contains(s, "up to date") || !strings.Contains(s, "No ") {
			t.Fatalf("agents:\n%s", s)
		}
		if len(sts) > 0 && !strings.Contains(s, "1.4.0 (not checked)") {
			t.Fatalf("agy not marked:\n%s", s)
		}
		out.Reset()
		r := &recorder{}
		if code := update(&out, strings.NewReader(""), sts, nil, true, true, false, r.run, nil, nil); code != 0 || strings.Contains(out.String(), "up to date") || !strings.Contains(out.String(), "No agent CLI found") || len(r.ran) != 0 {
			t.Fatalf("agents update: code %d, ran %v:\n%s", code, r.ran, out.String())
		}
	}
}

// With a checked agent current and Antigravity found, the summary says Antigravity was not checked.
func TestMixedCaseSaysAntigravityWasNotChecked(t *testing.T) {
	agy, grok := agentupdate.Catalog[2], agentupdate.Catalog[4]
	sts := []agentupdate.Status{{Agent: grok, Installed: "1.0.92", Latest: "1.0.92"}, {Agent: agy, Installed: "1.4.0"}}
	var out bytes.Buffer
	printStatuses(&out, sts)
	if !strings.Contains(out.String(), "Every agent checked is up to date; Antigravity CLI was not checked.") {
		t.Fatalf("agents:\n%s", out.String())
	}
	out.Reset()
	if code := update(&out, strings.NewReader(""), sts, nil, true, true, false, (&recorder{}).run, nil, nil); code != 0 || !strings.Contains(out.String(), "Antigravity CLI was not checked") {
		t.Fatalf("agents update: code %d:\n%s", code, out.String())
	}
}

// Naming an agent twice installs it once.
func TestUpdateNamedTwiceRunsOnce(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	if code := update(&out, strings.NewReader(""), outdated(), []string{"grok", "grok"}, false, true, false, r.run, nil, nil); code != 0 || len(r.ran) != 1 {
		t.Fatalf("code %d, ran %v:\n%s", code, r.ran, out.String())
	}
}

// After the yes, the agent is looked at again; whatever the recheck refuses is not installed.
func TestUpdateRechecksAfterTheYes(t *testing.T) {
	refuse := map[string]string{"grok": "1.0.92 is now installed, which is not older than 1.0.92"}
	recheck := func(s agentupdate.Status) string { return refuse[s.Agent.ID] }
	var out bytes.Buffer
	r := &recorder{}
	code := update(&out, strings.NewReader(""), outdated(), nil, true, true, false, r.run, recheck, nil)
	if code != 1 || len(r.ran) != 1 || !strings.Contains(r.ran[0], "opencode-ai@1.19.6") || !strings.Contains(out.String(), "not updated: 1.0.92 is now installed") {
		t.Fatalf("code %d, ran %v:\n%s", code, r.ran, out.String())
	}
}

func selfUpdating(id string) agentupdate.Status {
	var a agentupdate.Agent
	for _, c := range agentupdate.Catalog {
		if c.ID == id {
			a = c
		}
	}
	p := "/Users/u/.local/bin/" + a.Binary
	return agentupdate.Status{Agent: a, Path: p, Installed: "0.172.0", Latest: "0.175.0", SelfUpdate: []string{p, "update"},
		Note: agentupdate.OutsideNpmNote + p + ")"}
}

func TestUpdateRunsTheAgentsOwnUpdaterAfterYes(t *testing.T) {
	for _, id := range []string{"codex", "claude"} {
		var out bytes.Buffer
		r := &recorder{}
		rechecked := 0
		recheck := func(agentupdate.Status) string { rechecked++; return "" }
		code := update(&out, strings.NewReader("y\n"), []agentupdate.Status{selfUpdating(id)}, nil, false, false, true, r.run, recheck, nil)
		bin := map[string]string{"codex": "codex", "claude": "claude"}[id]
		want := "/Users/u/.local/bin/" + bin + " update"
		s := out.String()
		if code != 0 || len(r.ran) != 1 || r.ran[0] != want || rechecked != 1 || !strings.Contains(s, "will run: "+want) {
			t.Fatalf("%s: code %d, ran %v, rechecked %d:\n%s", id, code, r.ran, rechecked, s)
		}
		if !strings.Contains(s, "the updater chose the version; run controlrod agents to see what is installed now.") {
			t.Errorf("%s: version line missing:\n%s", id, s)
		}
		if !strings.Contains(s, "pinned") {
			t.Errorf("%s: pinned-runtime line missing:\n%s", id, s)
		}
		// Newer agents are trusted (switches, not refusal): no doctor step and no "not offered" line.
		if strings.Contains(s, "doctor") || strings.Contains(s, "not offered") || !strings.Contains(s, "checks it again before its next run") {
			t.Errorf("%s: after-update line:\n%s", id, s)
		}
	}
}

func TestUpdateAsksBeforeTheAgentsOwnUpdater(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	update(&out, strings.NewReader("n\n"), []agentupdate.Status{selfUpdating("codex")}, nil, false, false, true, r.run, nil, nil)
	if len(r.ran) != 0 {
		t.Fatalf("ran %v without a yes", r.ran)
	}
	// Update all shows the command before the one yes.
	out.Reset()
	update(&out, strings.NewReader("n\n"), []agentupdate.Status{selfUpdating("codex")}, nil, true, false, true, r.run, nil, nil)
	if !strings.Contains(out.String(), "Codex CLI: /Users/u/.local/bin/codex update") || len(r.ran) != 0 {
		t.Fatalf("ran %v:\n%s", r.ran, out.String())
	}
}

func TestStatusesShowTheAgentsOwnUpdater(t *testing.T) {
	var out bytes.Buffer
	printStatuses(&out, []agentupdate.Status{selfUpdating("codex")})
	if !strings.Contains(out.String(), "update runs: /Users/u/.local/bin/codex update") {
		t.Fatalf("agents:\n%s", out.String())
	}
}

// --yes without a terminal runs the agent's own updater, and the npm command shows no such line.
func TestYesWithoutTerminalRunsASelfUpdate(t *testing.T) {
	var out bytes.Buffer
	r := &recorder{}
	if code := update(&out, strings.NewReader(""), []agentupdate.Status{selfUpdating("claude")}, nil, true, true, false, r.run, nil, nil); code != 0 || len(r.ran) != 1 || r.ran[0] != "/Users/u/.local/bin/claude update" {
		t.Fatalf("code %d, ran %v:\n%s", code, r.ran, out.String())
	}
	out.Reset()
	update(&out, strings.NewReader(""), outdated()[:1], nil, true, true, false, r.run, nil, nil)
	if strings.Contains(out.String(), "own updater chose") {
		t.Fatalf("npm update printed the self-update line:\n%s", out.String())
	}
}

// An update that breaks the agent is never reported as done.
func TestUpdateSaysWhenTheAgentNoLongerStarts(t *testing.T) {
	r := &recorder{}
	var out strings.Builder
	settle := func(agentupdate.Status) string {
		return "Codex CLI 0.180.0 did not start on this computer, so Control Rod put 0.179.0 back."
	}
	code := update(&out, strings.NewReader(""), []agentupdate.Status{selfUpdating("codex")}, nil, true, true, false, r.run, nil, settle)
	if code != 1 || !strings.Contains(out.String(), "not updated: Codex CLI 0.180.0 did not start") || strings.Contains(out.String(), "  done") {
		t.Fatalf("code %d\n%s", code, out.String())
	}
}
