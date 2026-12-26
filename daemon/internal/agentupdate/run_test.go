package agentupdate

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"strings"
	"testing"
	"time"
)

type fakeInfo struct{ dir bool }

func (f fakeInfo) Name() string       { return "f" }
func (f fakeInfo) Size() int64        { return 1 }
func (f fakeInfo) Mode() fs.FileMode  { return 0o755 }
func (f fakeInfo) ModTime() time.Time { return time.Unix(1, 0) }
func (f fakeInfo) IsDir() bool        { return f.dir }
func (f fakeInfo) Sys() any           { return nil }

func statOnly(files ...string) func(string) (os.FileInfo, error) {
	return func(p string) (os.FileInfo, error) {
		for _, f := range files {
			if f == p {
				return fakeInfo{}, nil
			}
		}
		return nil, os.ErrNotExist
	}
}

// A copy inside Homebrew's Cellar or Caskroom, under a name the catalog lists, is updated with
// that Homebrew's own brew; a name the catalog does not list, or a missing brew, gets none.
func TestCheckOffersHomebrewForAHomebrewCopy(t *testing.T) {
	cask := "/opt/homebrew/Caskroom/codex/0.175.0/codex-aarch64-apple-darwin"
	formula := "/usr/local/Cellar/opencode/1.2.0/bin/opencode"
	other := "/opt/homebrew/Cellar/not-claude/2.0.0/bin/claude"
	env := fakeEnv(
		map[string]string{"codex": cask, "opencode": formula, "claude": other},
		map[string]string{cask: "codex-cli 0.175.0", formula: "1.2.0", other: "2.0.0 (Claude Code)"},
		map[string]string{"@openai/codex": "0.177.0", "opencode-ai": "1.3.0", "@anthropic-ai/claude-code": "2.1.0"},
	)
	env.Stat = statOnly("/opt/homebrew/bin/brew", "/usr/local/bin/brew")
	by := map[string]Status{}
	for _, s := range Check(context.Background(), env, Catalog) {
		by[s.Agent.ID] = s
	}
	if got := strings.Join(by["codex"].Updater(), " "); got != "/opt/homebrew/bin/brew upgrade --cask codex" {
		t.Fatalf("codex cask: %q", got)
	}
	if got := strings.Join(by["opencode"].Updater(), " "); got != "/usr/local/bin/brew upgrade opencode" {
		t.Fatalf("opencode formula: %q", got)
	}
	// Not a listed formula name: the agent's own updater, not brew.
	if c := by["claude"]; c.Brew != nil || strings.Join(c.Updater(), " ") != other+" update" {
		t.Fatalf("claude: %+v", c)
	}
	env.Stat = statOnly()
	for _, s := range Check(context.Background(), env, Catalog) {
		if s.Brew != nil {
			t.Fatalf("%s: brew offered with no brew beside it: %v", s.Agent.ID, s.Brew)
		}
	}
}

// Update runs only the command it picks itself for each named agent, reads the version again,
// and says plainly what happened. Unknown names run nothing.
func TestUpdateRunsTheCatalogCommandAndReadsTheVersionAgain(t *testing.T) {
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	grok := "/home/u/.grok/downloads/grok-1.0.77-linux-x86_64"
	versions := map[string]string{npmCodex: "codex-cli 0.175.0", grok: "grok 1.0.77"}
	env := fakeEnv(map[string]string{"codex": npmCodex, "grok": grok}, versions,
		map[string]string{"@openai/codex": "0.177.0", "@xai-official/grok": "1.0.106"})
	var ran []string
	run := func(_ context.Context, argv []string) (string, error) {
		ran = append(ran, strings.Join(argv, " "))
		switch argv[0] {
		case "npm":
			versions[npmCodex] = "codex-cli 0.177.0"
			return "added 1 package", nil
		default:
			return "\x1b[31merror: network unreachable\x1b[0m\n", errors.New("exit status 1")
		}
	}
	got := Update(context.Background(), env, Catalog, []string{"codex", "grok", "codex", "rm -rf /"}, run)
	if len(ran) != 2 || ran[0] != "npm install --global @openai/codex@0.177.0" || ran[1] != grok+" update" {
		t.Fatalf("ran %q", ran)
	}
	if len(got) != 2 {
		t.Fatalf("results %+v", got)
	}
	if got[0] != (Result{Agent: "codex", Outcome: OutcomeUpdated, Installed: "0.177.0", Message: "Codex CLI updated to 0.177.0."}) {
		t.Fatalf("codex %+v", got[0])
	}
	if g := got[1]; g.Outcome != OutcomeFailed || g.Installed != "1.0.77" || g.Message != "Grok CLI's update failed: error: network unreachable" {
		t.Fatalf("grok %+v", g)
	}
	if r := Update(context.Background(), env, Catalog, []string{"nope"}, run); len(r) != 0 || len(ran) != 2 {
		t.Fatalf("unknown name ran something: %+v %q", r, ran)
	}
}

// An agent already current, one with no updater Control Rod can run, and an npm copy that needs
// administrator rights each get a plain result, and only the npm one runs anything.
func TestUpdateSaysWhyNothingChanged(t *testing.T) {
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	claude := "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"
	agy := "/usr/local/bin/agy"
	oc := "/srv/tools/opencode"
	env := fakeEnv(map[string]string{"codex": npmCodex, "claude": claude, "agy": agy, "opencode": oc},
		map[string]string{npmCodex: "0.175.0", claude: "2.1.0", agy: "1.5.17", oc: "1.2.0"},
		map[string]string{"@openai/codex": "0.177.0", "@anthropic-ai/claude-code": "2.1.0", "opencode-ai": "1.3.0"})
	var ran []string
	run := func(_ context.Context, argv []string) (string, error) {
		ran = append(ran, strings.Join(argv, " "))
		if argv[0] == "npm" {
			return "npm error code EACCES\nnpm error syscall mkdir", errors.New("exit status 243")
		}
		return "", nil // opencode upgrade "succeeds" but changes nothing
	}
	got := Update(context.Background(), env, Catalog, []string{"claude", "codex", "agy", "opencode"}, run)
	want := map[string]string{
		"claude":   OutcomeCurrent,
		"codex":    OutcomeFailed,
		"agy":      OutcomeManual, // no package, so the newest version is unknown
		"opencode": OutcomeFailed,
	}
	for _, r := range got {
		if r.Outcome != want[r.Agent] {
			t.Errorf("%s: %+v", r.Agent, r)
		}
	}
	if !strings.Contains(got[1].Message, "administrator rights") {
		t.Errorf("codex EACCES message: %q", got[1].Message)
	}
	if !strings.Contains(got[3].Message, "still reports 1.2.0") {
		t.Errorf("opencode no-change message: %q", got[3].Message)
	}
	if len(ran) != 2 {
		t.Fatalf("ran %q", ran)
	}
}

// The updater is measured against the version read just before it runs, and a copy whose version
// cannot be read afterwards is said so plainly, with no version claimed.
func TestUpdateMeasuresAgainstTheVersionReadJustBefore(t *testing.T) {
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	versions := map[string]string{npmCodex: "codex-cli 0.175.0"}
	env := fakeEnv(map[string]string{"codex": npmCodex}, versions, map[string]string{"@openai/codex": "0.177.0"})
	read := env.Version
	calls := 0
	env.Version = func(ctx context.Context, p string) (string, error) {
		calls++
		if calls == 2 { // the read just before the updater: changed in a terminal meanwhile
			versions[npmCodex] = "codex-cli 0.176.0"
		}
		return read(ctx, p)
	}
	noop := func(context.Context, []string) (string, error) { return "", nil }
	got := Update(context.Background(), env, Catalog, []string{"codex"}, noop)
	if len(got) != 1 || got[0].Outcome != OutcomeFailed || got[0].Installed != "0.176.0" || !strings.Contains(got[0].Message, "still reports 0.176.0") {
		t.Fatalf("no-op updater after a change in a terminal: %+v", got)
	}

	settleWait = 0
	versions[npmCodex] = "codex-cli 0.175.0"
	calls = 0
	gone := func(context.Context, []string) (string, error) { delete(versions, npmCodex); return "", nil }
	got = Update(context.Background(), env, Catalog, []string{"codex"}, gone)
	if len(got) != 1 || got[0].Outcome != OutcomeFailed || got[0].Installed != "" || !strings.Contains(got[0].Message, "does not start after its update") {
		t.Fatalf("unreadable after the update: %+v", got)
	}
}

// An npm update that leaves the agent not starting (npm stopped part way, or a build that does not
// run here) puts the version it had back, whatever the updater's exit code said.
func TestAnUpdateThatBreaksAnNpmAgentPutsTheOldVersionBack(t *testing.T) {
	settleWait = 0
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	for name, exit := range map[string]error{"exit 0": nil, "killed": errors.New("signal: killed")} {
		versions := map[string]string{npmCodex: "codex-cli 0.179.0"}
		env := fakeEnv(map[string]string{"codex": npmCodex}, versions, map[string]string{"@openai/codex": "0.180.0"})
		var ran []string
		run := func(_ context.Context, argv []string) (string, error) {
			ran = append(ran, strings.Join(argv, " "))
			if len(ran) == 1 {
				delete(versions, npmCodex)
				return "", exit
			}
			versions[npmCodex] = "codex-cli 0.179.0"
			return "", nil
		}
		got := Update(context.Background(), env, Catalog, []string{"codex"}, run)
		if len(ran) != 2 || ran[1] != "npm install --global @openai/codex@0.179.0" {
			t.Fatalf("%s: ran %q", name, ran)
		}
		want := Result{Agent: "codex", Outcome: OutcomeFailed, Installed: "0.179.0",
			Message: "Codex CLI 0.180.0 did not start on this computer, so Control Rod put 0.179.0 back. It works as before."}
		if len(got) != 1 || got[0] != want {
			t.Fatalf("%s: %+v", name, got)
		}
	}
}

// A new build whose first start is slow is asked again before it counts as broken.
func TestASlowFirstStartIsNotUndone(t *testing.T) {
	settleWait = 0
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	versions := map[string]string{npmCodex: "codex-cli 0.179.0"}
	env := fakeEnv(map[string]string{"codex": npmCodex}, versions, map[string]string{"@openai/codex": "0.180.0"})
	read, slow, ran := env.Version, 0, 0
	env.Version = func(ctx context.Context, p string) (string, error) {
		if slow > 0 {
			slow--
			return "", context.DeadlineExceeded
		}
		return read(ctx, p)
	}
	run := func(context.Context, []string) (string, error) {
		ran++
		versions[npmCodex], slow = "codex-cli 0.180.0", 2
		return "", nil
	}
	got := Update(context.Background(), env, Catalog, []string{"codex"}, run)
	if ran != 1 || len(got) != 1 || got[0].Outcome != OutcomeUpdated {
		t.Fatalf("ran %d, %+v", ran, got)
	}
}

// Control Rod stopping (its context ends) does not stop an updater that has started, and starts no
// further one.
func TestStoppingControlRodLetsAStartedUpdateFinish(t *testing.T) {
	npmCodex := "/usr/lib/node_modules/@openai/codex/bin/codex.js"
	npmClaude := "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"
	versions := map[string]string{npmCodex: "codex-cli 0.179.0", npmClaude: "2.1.0"}
	env := fakeEnv(map[string]string{"codex": npmCodex, "claude": npmClaude}, versions,
		map[string]string{"@openai/codex": "0.180.0", "@anthropic-ai/claude-code": "2.2.0"})
	ctx, stop := context.WithCancel(context.Background())
	ran := 0
	run := func(c context.Context, _ []string) (string, error) {
		ran++
		stop()
		if c.Err() != nil {
			t.Error("the updater's context ended with Control Rod's")
		}
		versions[npmCodex] = "codex-cli 0.180.0"
		return "", nil
	}
	got := Update(ctx, env, Catalog, []string{"codex", "claude"}, run)
	if ran != 1 || len(got) != 2 || got[0].Outcome != OutcomeUpdated || got[1].Outcome != OutcomeFailed || !strings.Contains(got[1].Message, "stopping") {
		t.Fatalf("ran %d, %+v", ran, got)
	}
}
