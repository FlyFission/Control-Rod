//go:build linux

package runner

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// These tests run a whole checker run through Daemon.Execute: launch by digest, admission, the
// real bubblewrap mount, the egress filter, the record and the attestation. The checker is a copy
// of this test binary named claude (fakeCheckerMain).

const fakeCheckerModel = "claude-sonnet-5-5"

func init() { fakeCheckerMain = runFakeChecker }

// runFakeChecker asks its proxy for every target its brief lists, reports the answers as evidence
// and passes the check.
func runFakeChecker() int {
	// Long enough for the daemon to see the verified program running (confirmWait); a program that is
	// gone before that is stopped as unconfirmed.
	defer time.Sleep(2 * time.Second)
	brief, err := os.ReadFile(filepath.Join("inputs", "TARGETS.txt"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	report := "leak=" + os.Getenv(egressProxyEnv) + "\n"
	for _, target := range strings.Fields(string(brief)) {
		report += target + " " + askProxy(strings.TrimPrefix(os.Getenv("HTTPS_PROXY"), "http://"), target) + "\n"
	}
	for name, body := range map[string]string{"evidence/egress.md": report, "verification.json": `{"outcome":"pass","findings":[]}`} {
		if err := os.WriteFile(filepath.Join("scratch", name), []byte(body), 0o600); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
	}
	fmt.Printf(`{"type":"system","subtype":"init","model":%q}`+"\n", fakeCheckerModel)
	fmt.Println(`{"type":"result","subtype":"success"}`)
	return 0
}

func askProxy(proxy, target string) string {
	conn, err := net.DialTimeout("tcp", proxy, 2*time.Second)
	if err != nil {
		return "no-proxy"
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target)
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		return "no-answer"
	}
	return fmt.Sprint(resp.StatusCode)
}

// runEgressChecker runs one checker run with its package on lane, and returns its completion.
func runEgressChecker(t *testing.T, api, id, lane string, allowed []string, targets ...string) Completion {
	t.Helper()
	requireBwrap(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	// The signing key is a file of this test; the real one is never touched.
	t.Setenv("CONTROLROD_HOME", filepath.Join(home, "cr"))
	t.Setenv("CONTROLROD_TEST_ATTESTATION_KEY", "")
	t.Setenv("CONTROLROD_SIGNING_KEY_STORE", "")
	if _, err := InitSigningKey(); err != nil {
		t.Fatal(err)
	}

	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "claude")
	if err := copyRegularFile(self, bin); err != nil {
		t.Fatal(err)
	}
	// The launch names the CLI before it swaps in the verified path, so the name must resolve on a
	// machine with no Claude Code installed.
	t.Setenv("PATH", filepath.Dir(bin)+string(os.PathListSeparator)+os.Getenv("PATH"))
	sum, err := fileDigest(bin)
	if err != nil {
		t.Fatal(err)
	}
	old := resolveArtifact
	resolveArtifact = func(string) (RuntimeArtifact, error) {
		return RuntimeArtifact{Path: bin, Digest: Digest{Algorithm: "sha256", Value: sum}}, nil
	}
	t.Cleanup(func() { resolveArtifact = old })

	policy := testPolicy()
	policy.AllowedHosts = append(policy.AllowedHosts, allowed...)
	job := policyJob(t, policy)
	job.Run.ID, job.Run.Role = id, "pre-check"
	job.Run.Runtime = RuntimeRef{Kind: "subscription", Provider: RuntimeClaude, Model: fakeCheckerModel}
	job.Claim.Token = "claim-" + id
	job.RuntimePin = &RuntimePin{Runtime: RuntimeClaude, Digest: Digest{Algorithm: "sha256", Value: sum}}
	job.Package = json.RawMessage(`{"data_lane":"` + lane + `","grade":"general-service"}`)
	job.Inputs = []NamedFile{
		{Name: "BRIEF.md", ContentBase64: b64("Check the deliverables.")},
		{Name: "TARGETS.txt", ContentBase64: b64(strings.Join(targets, "\n"))},
		{Name: "deliverables/report.md", ContentBase64: b64("The work.")},
	}

	probe := answers(map[string]ans{"claude --version": {"2.1.0 (Claude Code)", 0}, "claude auth status": {"", 0}})
	d := New(Config{
		API: api, Token: testToken, Home: t.TempDir(), Timeout: 30 * time.Second,
		Runtimes: []string{RuntimeClaude}, Version: "test", Probe: probe.run, LookPath: found,
		ManagedCodexConfig: []string{}, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	d.probe(context.Background())
	return d.Execute(context.Background(), &job)
}

func checkerReport(comp Completion) string {
	for _, f := range comp.Outputs {
		if f.Name == "evidence/egress.md" {
			b, _ := decodeB64(f.ContentBase64)
			return string(b)
		}
	}
	return ""
}

func TestCheckerRunGoesThroughTheFilterAndSendsItsRecord(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "")
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go acceptAll(ln)
	listed := ln.Addr().String()

	api := newEgressAPI(t, nil)
	comp := runEgressChecker(t, api.srv.URL, "chk-egress", "internal", []string{listed}, "blocked.example.com:443", listed)
	if comp.Status != "succeeded" || comp.Verification == nil || comp.Attestation == nil {
		t.Fatalf("status=%q err=%q verification=%s attested=%v", comp.Status, comp.Error, comp.Verification, comp.Attestation != nil)
	}
	// The label is not raised by the record (ADR 0022).
	if comp.Attestation.EndpointEnforcement != EndpointNotEnforced {
		t.Fatalf("endpoint_enforcement = %q", comp.Attestation.EndpointEnforcement)
	}
	if got, want := checkerReport(comp), "leak=\nblocked.example.com:443 403\n"+listed+" 200\n"; got != want {
		t.Fatalf("the checker saw %q, want %q", got, want)
	}
	posts := api.got()
	if len(posts) != 1 || posts[0].Path != "/runner/runs/chk-egress/log" {
		t.Fatalf("posts = %+v", posts)
	}
	b, rec := parseEgress(t, posts[0])
	validateEgress(t, b.Egress)
	if b.ClaimToken != "claim-chk-egress" || rec.Coverage != EgressCoverageProxyHonouring || rec.Lane != "internal" || len(rec.Connections) != 2 {
		t.Fatalf("record = %+v", rec)
	}
	i := slices.IndexFunc(rec.Connections, func(c EgressConnectionWire) bool { return c.Host == "blocked.example.com" })
	if i < 0 {
		t.Fatalf("the refused host is not in the record: %+v", rec.Connections)
	}
	if c := rec.Connections[i]; c.Decision != EgressRefused || c.End != EgressEndRefused || c.BytesSent != 0 || c.BytesReceived != 0 {
		t.Fatalf("refused connection = %+v", c)
	}
	if c := rec.Connections[1-i]; c.Host != "127.0.0.1" || c.Decision != EgressAllowed {
		t.Fatalf("allowed connection = %+v", c)
	}
}

func TestCheckerRunOnTheRestrictedLaneReachesNothing(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "")
	api := newEgressAPI(t, nil)
	comp := runEgressChecker(t, api.srv.URL, "chk-restricted", "restricted", []string{"docs.example.org"}, "api.anthropic.com:443", "docs.example.org:443")
	// The checker passed the work, but it tried to leave: the check fails closed and gives no verdict.
	if comp.Status != "failed" || comp.Verification != nil || comp.Attestation != nil || !strings.Contains(comp.Error, "keeps its work on this computer") {
		t.Fatalf("status=%q err=%q verification=%s attested=%v", comp.Status, comp.Error, comp.Verification, comp.Attestation != nil)
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("posts = %d", len(posts))
	}
	_, rec := parseEgress(t, posts[0])
	if rec.Lane != "restricted" || len(rec.Connections) != 2 {
		t.Fatalf("record = %+v", rec)
	}
	// A failed check uploads no evidence of its own, so the record is what shows both hosts were refused.
	for i, host := range []string{"api.anthropic.com", "docs.example.org"} {
		if c := rec.Connections[i]; c.Host != host || c.Port != 443 || c.Decision != EgressRefused || c.End != EgressEndRefused || c.BytesSent != 0 || c.BytesReceived != 0 {
			t.Fatalf("connection %d = %+v", i, c)
		}
	}
}

func TestCheckerRunOnTheRestrictedLaneFailsClosedWithoutTheFilter(t *testing.T) {
	check := func(t *testing.T, id, why string) {
		api := newEgressAPI(t, nil)
		comp := runEgressChecker(t, api.srv.URL, id, "restricted", nil, "api.anthropic.com:443")
		if comp.Status != "failed" || comp.Verification != nil || comp.Attestation != nil || comp.Containment != "none" || !strings.Contains(comp.Error, why) {
			t.Fatalf("completion = %+v", comp)
		}
		if n := len(api.got()); n != 0 {
			t.Fatalf("a check that never started sent %d records", n)
		}
	}
	t.Run("switched off", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "0")
		check(t, "chk-off", "switched off")
	})
	t.Run("cannot start", func(t *testing.T) {
		t.Setenv("CONTROLROD_EGRESS_FILTER", "")
		old := startEgressFilter
		startEgressFilter = func([]string) (*EgressFilter, error) { return nil, fmt.Errorf("no port") }
		t.Cleanup(func() { startEgressFilter = old })
		check(t, "chk-nostart", "start egress filter")
	})
}

func TestCheckerRunWhoseRecordIsNotDeliveredGivesNoVerdict(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "")
	fastEgressRetries(t)
	api := newEgressAPI(t, func(int) (int, string) { return 503, "down" })
	comp := runEgressChecker(t, api.srv.URL, "chk-undelivered", "internal", nil, "blocked.example.com:443")
	if comp.Status != "failed" || comp.Verification != nil || comp.Attestation != nil || !strings.Contains(comp.Error, "could not be delivered") {
		t.Fatalf("status=%q err=%q verification=%s attested=%v", comp.Status, comp.Error, comp.Verification, comp.Attestation != nil)
	}
	if n := len(api.got()); n != len(egressSendWaits)+1 {
		t.Fatalf("tries = %d", n)
	}
}

func TestCheckerRunWithTheFilterOffSaysSo(t *testing.T) {
	t.Setenv("CONTROLROD_EGRESS_FILTER", "0")
	api := newEgressAPI(t, nil)
	comp := runEgressChecker(t, api.srv.URL, "chk-unwatched", "internal", nil, "blocked.example.com:443")
	if comp.Status != "succeeded" || checkerReport(comp) != "leak=\nblocked.example.com:443 no-proxy\n" {
		t.Fatalf("status=%q err=%q report=%q", comp.Status, comp.Error, checkerReport(comp))
	}
	posts := api.got()
	if len(posts) != 1 {
		t.Fatalf("posts = %d", len(posts))
	}
	if _, rec := parseEgress(t, posts[0]); rec.Coverage != EgressCoverageFilterOff || len(rec.Connections) != 0 {
		t.Fatalf("record = %+v", rec)
	}
}

// The bridges give their program the daemon's filter, so its connections are in the run's record.
func TestBridgesUseTheRunsFilterThroughTheFence(t *testing.T) {
	ef, err := StartEgressFilter(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()
	addr, stop, err := bridgeProxy([]string{"A=1", egressProxyEnv + "=" + ef.Addr()}, []string{"opencode.ai:443"})
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	lab := newFenceLab(t, false)
	if lab.process(addr)(t, "connect", "opencode.ai:443") {
		t.Fatal("the bridge's own list let a host through that the run's filter refuses")
	}
	if l := ef.Stop(); len(l.Records) != 1 || l.Records[0].Host != "opencode.ai" || l.Records[0].Decision != EgressRefused {
		t.Fatalf("the run's ledger = %+v", l)
	}
}
