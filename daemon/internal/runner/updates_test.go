package runner

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/agentupdate"
)

type updateAPI struct {
	mu     sync.Mutex
	claims []map[string]json.RawMessage
	paths  []string
}

func (a *updateAPI) handler(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.paths = append(a.paths, r.URL.Path)
	if r.URL.Path == "/runner/claim" {
		var body map[string]json.RawMessage
		_ = json.NewDecoder(r.Body).Decode(&body)
		a.claims = append(a.claims, body)
		w.WriteHeader(http.StatusNoContent)
		return
	}
	http.NotFound(w, r)
}

// Run starts the check once; claims carry nothing before it finishes, then each outdated agent
// (with npm_global, never command text), and an empty report reaches the API as []. The daemon
// calls no route but the claim.
func TestDaemonStartupCheckReachesTheClaim(t *testing.T) {
	api := &updateAPI{}
	srv := httptest.NewServer(http.HandlerFunc(api.handler))
	t.Cleanup(srv.Close)
	grok := agentupdate.Catalog[4]
	d := New(Config{
		API: srv.URL, Token: "t", Home: t.TempDir(), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Container: &Container{}, PollInterval: 20 * time.Millisecond, Runtimes: []string{RuntimeFake},
		UpdateCheck: func(context.Context) []agentupdate.Status {
			return []agentupdate.Status{{Agent: grok, Installed: "1.0.77", Latest: "1.0.92",
				Command: []string{"npm", "install", "--global", "@xai-official/grok@1.0.92"}}}
		},
	})
	ctx := context.Background()

	// Before the startup check finishes, the claim carries no agent_updates at all.
	if _, err := d.client.Claim(ctx, nil, nil, 0, nil, d.updates.report(nil)...); err != ErrNoWork {
		t.Fatal(err)
	}
	if _, ok := api.claims[0]["agent_updates"]; ok {
		t.Fatal("agent_updates sent before the check ran")
	}
	// Run starts the check; its claims then carry what it found.
	runCtx, stop := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() { done <- d.Run(runCtx) }()
	deadline := time.Now().Add(10 * time.Second)
	var got string
	for time.Now().Before(deadline) {
		api.mu.Lock()
		for _, c := range api.claims[1:] {
			if v, ok := c["agent_updates"]; ok {
				got = string(v)
			}
		}
		api.mu.Unlock()
		if got != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	stop()
	runErr := <-done
	if !strings.Contains(got, `"latest":"1.0.92"`) || !strings.Contains(got, `"npm_global":true`) || strings.Contains(got, "command") {
		t.Fatalf("claim after startup: %s (Run: %v, calls: %v)", got, runErr, api.paths)
	}
	// Nothing outdated any more: the report is [], so the app clears the card.
	d.updates.set(nil)
	_, _ = d.client.Claim(ctx, nil, nil, 0, nil, d.updates.report(nil)...)
	api.mu.Lock()
	last := string(api.claims[len(api.claims)-1]["agent_updates"])
	api.mu.Unlock()
	if last != "[]" {
		t.Fatalf("empty report sent as %q", last)
	}
	for _, p := range api.paths {
		if p != "/runner/claim" {
			t.Fatalf("the daemon called %s", p)
		}
	}
}

// A check that could not finish for an agent keeps the update already known for it and names the
// agent as unchecked, so a control plane that knew more keeps its own row; a full check that finds
// it current clears it.
func TestAnIncompleteCheckKeepsAKnownUpdate(t *testing.T) {
	grok := agentupdate.Catalog[4]
	var u agentUpdates
	if u.report(nil) != nil {
		t.Fatal("reported before the check")
	}
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.77", Latest: "1.0.92", Command: []string{"npm"}}})
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.77", Note: "latest version unavailable: timeout"}})
	if r := u.report(nil); len(r) != 1 || len(r[0].List) != 1 || r[0].List[0].Latest != "1.0.92" || r[0].List[0].NpmGlobal || uncheckedIDs(r[0].Unchecked) != "grok@1.0.77" {
		t.Fatalf("an incomplete check wiped the known update: %#v", r)
	}
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.92", Latest: "1.0.92"}})
	if r := u.report(nil); len(r) != 1 || len(r[0].List) != 0 || len(r[0].Unchecked) != 0 {
		t.Fatalf("after a full check with nothing outdated: %#v", r)
	}
}

// A fresh daemon (nothing kept) whose check cannot finish reports the agent as unchecked rather
// than as current; an installed version that is not strict SemVer (too long, or with build
// metadata) counts as unchecked too; agy is never reported.
func TestAFreshDaemonsIncompleteCheckIsUnchecked(t *testing.T) {
	claude, agy, grok := agentupdate.Catalog[0], agentupdate.Catalog[2], agentupdate.Catalog[4]
	var u agentUpdates
	u.set([]agentupdate.Status{
		{Agent: grok, Installed: "1.0.77", Note: "latest version unavailable: timeout"},
		{Agent: claude, Installed: "1.0." + strings.Repeat("9", 70), Latest: "2.0.0", Command: []string{"npm"}},
		{Agent: agy, Installed: "1.0.0"},
		{Agent: agentupdate.Catalog[1], Installed: "0.170.0+build", Latest: "0.171.0", Command: []string{"npm"}},
	})
	r := u.report(nil)
	if len(r) != 1 || len(r[0].List) != 0 || uncheckedIDs(r[0].Unchecked) != "grok@1.0.77,claude@,codex@" {
		t.Fatalf("fresh incomplete check: %#v", r)
	}
	b, _ := json.Marshal(ClaimRequest{AgentUpdates: &r[0].List, AgentUpdatesUnchecked: r[0].Unchecked})
	if !strings.Contains(string(b), `"agent_updates":[]`) || !strings.Contains(string(b), `"agent_updates_unchecked":[{"agent":"grok","installed":"1.0.77"},{"agent":"claude"},{"agent":"codex"}]`) {
		t.Fatalf("claim body: %s", b)
	}
}

func uncheckedIDs(us []UncheckedAgent) string {
	var out []string
	for _, u := range us {
		out = append(out, u.Agent+"@"+u.Installed)
	}
	return strings.Join(out, ",")
}

// After the CLI was updated past the known latest, a check that cannot reach the registry keeps
// nothing: the old update would offer an older version. The new installed version is reported.
func TestAnUpdatedCLIDropsTheKnownUpdate(t *testing.T) {
	grok := agentupdate.Catalog[4]
	var u agentUpdates
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.77", Latest: "1.0.92", Command: []string{"npm"}}})
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.95", Note: "latest version unavailable: timeout"}})
	if r := u.report(nil); len(r) != 1 || len(r[0].List) != 0 || uncheckedIDs(r[0].Unchecked) != "grok@1.0.95" {
		t.Fatalf("a newer install kept the old update: %#v", r)
	}
}

// An agent whose binary changed while the daemon ran (installed or updated since the check read
// its version) loses its cached update and its unchecked installed version; one unchanged keeps it.
func TestAChangedBinaryDropsTheCachedUpdate(t *testing.T) {
	grok, oc, claude := agentupdate.Catalog[4], agentupdate.Catalog[3], agentupdate.Catalog[0]
	var u agentUpdates
	u.set([]agentupdate.Status{
		{Agent: grok, Installed: "1.0.77", Latest: "1.0.92", Command: []string{"npm"}, Stamp: "grok-a"},
		{Agent: oc, Installed: "1.19.5", Latest: "1.19.6", Command: []string{"npm"}, Stamp: "oc-a"},
		{Agent: claude, Installed: "2.0.0", Note: "latest version unavailable: timeout", Stamp: "claude-a"},
	})
	now := map[string]string{"grok": "grok-b", "opencode": "oc-a", "claude": "claude-b"}
	stamp := func(b string) string { return now[b] }
	r := u.report(stamp)
	if len(r) != 1 || len(r[0].List) != 1 || r[0].List[0].Agent != "opencode" || uncheckedIDs(r[0].Unchecked) != "claude@" {
		t.Fatalf("after grok and claude changed: %#v", r)
	}
	// Changing back does not bring the stale update back.
	now["grok"] = "grok-a"
	if r := u.report(stamp); len(r[0].List) != 1 {
		t.Fatalf("a stale update came back: %#v", r)
	}
	// A binary that is gone counts as changed.
	delete(now, "opencode")
	if r := u.report(stamp); len(r[0].List) != 0 {
		t.Fatalf("a removed binary kept its update: %#v", r)
	}
}

// With the check turned off, the first claim already carries an empty report, so an update an
// earlier daemon reported is cleared.
func TestTurnedOffCheckClearsTheReport(t *testing.T) {
	api := &updateAPI{}
	srv := httptest.NewServer(http.HandlerFunc(api.handler))
	t.Cleanup(srv.Close)
	d := New(Config{
		API: srv.URL, Token: "t", Home: t.TempDir(), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Container: &Container{}, PollInterval: 20 * time.Millisecond, Runtimes: []string{RuntimeFake},
		UpdateCheckOff: true,
	})
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- d.Run(ctx) }()
	deadline := time.Now().Add(10 * time.Second)
	var first string
	for time.Now().Before(deadline) && first == "" {
		api.mu.Lock()
		if len(api.claims) > 0 {
			first = string(api.claims[0]["agent_updates"])
			if first == "" {
				first = "<absent>"
			}
		}
		api.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	stop()
	<-done
	if first != "[]" {
		t.Fatalf("first claim with the check off carried agent_updates %s", first)
	}
}

// An update the person asked for: a claim answer says one waits; the daemon, holding no run,
// takes it, runs only UpdateRun with the agent IDs it was given, probes and checks again, and
// reports each result. The claims say it can run updates.
func TestDaemonRunsARequestedUpdateBetweenRuns(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	var supports []string
	var result map[string]any
	pending := true
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		paths = append(paths, r.URL.Path)
		switch r.URL.Path {
		case "/runner/claim":
			var body map[string]json.RawMessage
			_ = json.NewDecoder(r.Body).Decode(&body)
			supports = append(supports, string(body["supports_agent_update"]))
			if pending {
				w.Header().Set(AgentUpdateHeader, "pending")
			}
			w.WriteHeader(http.StatusNoContent)
		case "/runner/agent-updates/take":
			pending = false
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"id":"aur_1","agents":["codex"]}`)
		case "/runner/agent-updates/aur_1/result":
			_ = json.NewDecoder(r.Body).Decode(&result)
			w.WriteHeader(http.StatusNoContent)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	var ran [][]string
	checks := 0
	d := New(Config{
		API: srv.URL, Token: "t", Home: t.TempDir(), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Container: &Container{}, PollInterval: 20 * time.Millisecond, Runtimes: []string{RuntimeFake},
		UpdateCheck: func(context.Context) []agentupdate.Status {
			mu.Lock()
			checks++
			mu.Unlock()
			return nil
		},
		UpdateRun: func(_ context.Context, agents []string) []agentupdate.Result {
			mu.Lock()
			ran = append(ran, agents)
			mu.Unlock()
			return []agentupdate.Result{{Agent: "codex", Outcome: agentupdate.OutcomeUpdated, Installed: "0.177.0", Message: "Codex CLI updated to 0.177.0."}}
		},
	})
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- d.Run(ctx) }()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		got := result != nil
		mu.Unlock()
		if got {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	stop()
	<-done
	mu.Lock()
	defer mu.Unlock()
	if len(ran) != 1 || strings.Join(ran[0], ",") != "codex" {
		t.Fatalf("ran %v (calls %v)", ran, paths)
	}
	res, _ := json.Marshal(result)
	if string(res) != `{"results":[{"agent":"codex","installed":"0.177.0","message":"Codex CLI updated to 0.177.0.","outcome":"updated"}]}` {
		t.Fatalf("result %s", res)
	}
	// The startup check, then the check after the update.
	if checks < 2 {
		t.Fatalf("checked %d times", checks)
	}
	if supports[0] != "true" {
		t.Fatalf("claims did not say the daemon runs updates: %v", supports)
	}
}

// A daemon that cannot run updates says nothing about them and ignores the header.
func TestClaimWithoutUpdatesIgnoresThePendingHeader(t *testing.T) {
	var body map[string]json.RawMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set(AgentUpdateHeader, "pending")
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(srv.Close)
	_, err := NewClient(srv.URL, "t").Claim(context.Background(), nil, nil, 0, nil)
	if err != ErrNoWork {
		t.Fatalf("err %v", err)
	}
	if _, ok := body["supports_agent_update"]; ok {
		t.Fatalf("claim said it supports updates: %v", body)
	}
}

// A binary changed while the daemon runs is noticed once, so it is probed and checked again.
func TestAChangedBinaryIsNoticedOnce(t *testing.T) {
	grok := agentupdate.Catalog[4]
	var u agentUpdates
	u.set([]agentupdate.Status{{Agent: grok, Installed: "1.0.77", Latest: "1.0.92", Stamp: "a"}})
	stamp := "a"
	u.report(func(string) string { return stamp })
	if u.takeChanged() {
		t.Fatal("unchanged binary reported as changed")
	}
	stamp = "b"
	u.report(func(string) string { return stamp })
	if !u.takeChanged() || u.takeChanged() {
		t.Fatal("a changed binary is reported exactly once")
	}
}

// Codex 0.175.0 and newer list daemon_updates on, and only managed policy can turn it off; a run
// never starts the daemon it updates, so it does not take Codex out of work.
func TestCodexDaemonUpdatesDoesNotRefuseCodex(t *testing.T) {
	list := "daemon_auto_start                        stable             false\ndaemon_updates                           stable             true\n"
	if extra := unqualifiedCodexFeatures(list); len(extra) != 0 {
		t.Fatalf("refused: %v", extra)
	}
}

// npm removes the old copy before it puts the new one in place. An agent looked at in that gap is
// noticed again when it comes back.
func TestAnAgentGoneMidInstallIsNoticedWhenItReturns(t *testing.T) {
	codex := agentupdate.Catalog[1]
	var u agentUpdates
	u.set([]agentupdate.Status{{Agent: codex, Installed: "0.179.0", Latest: "0.180.0", Stamp: "old"}})
	u.set(nil) // checked in the gap: not on PATH
	stamp := ""
	u.report(func(string) string { return stamp })
	if u.takeChanged() {
		t.Fatal("still gone, reported as changed")
	}
	stamp = "new"
	u.report(func(string) string { return stamp })
	if !u.takeChanged() {
		t.Fatal("the agent came back unnoticed")
	}
}

// A runtime that stopped being ready when its files changed is probed again soon, until it is
// ready or the bounded number of probes is used up.
func TestSettlingProbesAgainSoonAndStops(t *testing.T) {
	old := settleEvery
	settleEvery = 0
	t.Cleanup(func() { settleEvery = old })
	var s settling
	s.watch([]string{"claude"}, []string{"claude"})
	if s.due() {
		t.Fatal("nothing was lost, yet a probe is due")
	}
	s.watch([]string{"claude", "codex"}, []string{"claude"})
	if !s.due() {
		t.Fatal("codex was lost and no probe is due")
	}
	s.watch([]string{"claude"}, []string{"claude", "codex"})
	if s.due() {
		t.Fatal("codex is ready again, yet a probe is due")
	}
	s.watch([]string{"codex"}, nil)
	n := 0
	for s.due() {
		n++
	}
	if n != settleProbes {
		t.Fatalf("%d probes, want %d", n, settleProbes)
	}
}

// Control Rod stopping during an update waits for it and still reports what it did.
func TestStoppingDuringAnUpdateStillReportsIt(t *testing.T) {
	reported := make(chan string, 1)
	ctx, stop := context.WithCancel(context.Background())
	taken := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/runner/agent-updates/take":
			taken = true
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"id":"aur_1","agents":["codex"]}`)
		case "/runner/agent-updates/aur_1/result":
			b, _ := io.ReadAll(r.Body)
			reported <- string(b)
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set(AgentUpdateHeader, "pending")
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	t.Cleanup(srv.Close)
	d := New(Config{
		API: srv.URL, Token: "t", Home: t.TempDir(), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Container: &Container{}, PollInterval: 20 * time.Millisecond, Runtimes: []string{RuntimeFake},
		UpdateRun: func(context.Context, []string) []agentupdate.Result {
			stop()
			return []agentupdate.Result{{Agent: "codex", Outcome: agentupdate.OutcomeUpdated, Installed: "0.180.0", Message: "Codex CLI updated to 0.180.0."}}
		},
	})
	if err := d.Run(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case b := <-reported:
		if !strings.Contains(b, `"outcome":"updated"`) {
			t.Fatalf("reported %s", b)
		}
	default:
		t.Fatalf("nothing reported (taken %v)", taken)
	}
}
