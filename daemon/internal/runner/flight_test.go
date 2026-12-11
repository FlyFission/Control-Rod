package runner

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/governance"
)

func flightDaemon(t *testing.T, home string) *Daemon {
	t.Helper()
	return New(Config{API: "http://127.0.0.1:1", Token: testToken, Home: home, Timeout: time.Minute,
		Runtimes: []string{RuntimeFake}, Version: "test", Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
}

func flightJob() *Job {
	return &Job{Run: Run{ID: "run-1", PackageID: "C-1", PackageRevision: 2, Role: "author", Round: 1,
		Runtime:  RuntimeRef{Kind: "local", Provider: "fake", Model: "default"},
		Checkout: &CheckoutBinding{Repo: "acme/app", Branch: "card/c-1"}}}
}

const instructionPatch = `diff --git a/src/app.ts b/src/app.ts
--- a/src/app.ts
+++ b/src/app.ts
@@ -1 +1 @@
-a
+b
diff --git a/CLAUDE.md b/CLAUDE.md
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -1 +1 @@
-a
+b
`

func readFlight(t *testing.T, home string) []governance.FlightEvent {
	t.Helper()
	f, err := os.Open(FlightLogPath(home))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out []governance.FlightEvent
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var ev governance.FlightEvent
		if err := json.Unmarshal(sc.Bytes(), &ev); err != nil {
			t.Fatal(err)
		}
		out = append(out, ev)
	}
	return out
}

func TestFlightRecorderRecordsARunAndItsInstructionEdits(t *testing.T) {
	home := t.TempDir()
	d := flightDaemon(t, home)
	job := flightJob()
	d.recordRunStart(job)
	comp := Completion{Status: "succeeded", Containment: "process-group",
		Outputs: []NamedFile{{Name: AuthorPatchName, ContentBase64: base64.StdEncoding.EncodeToString([]byte(instructionPatch))}},
		Trace: &ExecutionTrace{Tool: ToolRef{Name: "fake", Version: "1", Digest: &Digest{Algorithm: "sha256", Value: "abc"}},
			Outputs: []Artifact{{Path: AuthorPatchName, Digest: Digest{Algorithm: "sha256", Value: "def"}}}}}
	d.recordRunEnd(job, comp, time.Now())

	evs := readFlight(t, home)
	var kinds []string
	for _, ev := range evs {
		kinds = append(kinds, string(ev.Kind))
		if ev.SessionID != "run-1" || ev.Repo != "acme/app" || ev.Branch != "card/c-1" {
			t.Fatalf("event lost the run's identity: %+v", ev)
		}
	}
	if got := strings.Join(kinds, ","); got != "session_start,file_touch,firewall_hold,session_end" {
		t.Fatalf("kinds = %s", got)
	}
	ver, err := governance.VerifyChain(FlightLogPath(home))
	if err != nil || !ver.Valid || ver.EventCount != 4 {
		t.Fatalf("chain = %+v, %v", ver, err)
	}
	if info, err := os.Stat(FlightLogPath(home)); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("flight log mode = %v, %v", info, err)
	}
	// Metadata only: the patch body never reaches the log.
	raw, _ := os.ReadFile(FlightLogPath(home))
	if strings.Contains(string(raw), "+b") {
		t.Fatal("the flight log holds patch content")
	}
}

func TestFlightRecorderResumesTheChainAcrossDaemons(t *testing.T) {
	home := t.TempDir()
	flightDaemon(t, home).recordRunStart(flightJob())
	flightDaemon(t, home).recordRunStart(flightJob())
	ver, err := governance.VerifyChain(FlightLogPath(home))
	if err != nil || !ver.Valid || ver.LastSeq != 2 {
		t.Fatalf("chain = %+v, %v", ver, err)
	}
}

func TestABrokenFlightRecorderNeverFailsTheRun(t *testing.T) {
	home := t.TempDir()
	// A file where the recorder's folder should be: opening fails.
	if err := os.WriteFile(filepath.Join(home, "flight-recorder"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	d := flightDaemon(t, home)
	d.recordRunStart(flightJob()) // must not panic
	d.recordRunEnd(flightJob(), Completion{Status: "failed"}, time.Now())
	if _, err := d.flight(); err == nil {
		t.Fatal("expected the recorder to report it could not open")
	}
}

func TestFirewallNoticeNamesInstructionFilesOnly(t *testing.T) {
	ev, held := firewallNotice([]byte(instructionPatch), time.Now())
	if !held || !strings.Contains(ev.Text, "CLAUDE.md") || strings.Contains(ev.Text, "app.ts") {
		t.Fatalf("notice = %v %q", held, ev.Text)
	}
	plain := strings.SplitN(instructionPatch, "diff --git a/CLAUDE.md", 2)[0]
	if _, held := firewallNotice([]byte(plain), time.Now()); held {
		t.Fatal("ordinary code must not raise the firewall line")
	}
}

const packagePatch = "diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -2,1 +2,2 @@\n   \"dependencies\": {\n+    \"reqeusts\": \"^1.0.0\",\n" +
	"diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n+x := 1 // \u202e hidden\n"

// RT-030 and RT-031: hidden characters and new packages in an author patch get a run-log line and a flight record.
func TestPatchScanNoticeAndFlightRecordNameNewPackagesAndHiddenText(t *testing.T) {
	ev, noticed := patchScanNotice([]byte(packagePatch), time.Now())
	if !noticed || !strings.Contains(ev.Text, "reqeusts (npm)") || !strings.Contains(ev.Text, "a.go line 1") {
		t.Fatalf("notice = %v %q", noticed, ev.Text)
	}
	if _, noticed := patchScanNotice([]byte(instructionPatch), time.Now()); noticed {
		t.Fatal("an ordinary patch must not raise the line")
	}
	home := t.TempDir()
	d := flightDaemon(t, home)
	d.recordRunEnd(flightJob(), Completion{Status: "succeeded",
		Outputs: []NamedFile{{Name: AuthorPatchName, ContentBase64: base64.StdEncoding.EncodeToString([]byte(packagePatch))}}}, time.Now())
	evs := readFlight(t, home)
	end := evs[len(evs)-1]
	if end.Kind != governance.EventSessionEnd || fmt.Sprint(end.Detail["new_packages"]) != "[npm:reqeusts]" || fmt.Sprint(end.Detail["hidden_characters"]) != "1" {
		t.Fatalf("session_end detail = %v", end.Detail)
	}
}

// RT-027: path tricks must not slip an instruction-file edit past the firewall line.
func TestRedTeamFirewallPathTricks(t *testing.T) {
	cases := map[string]string{
		"rename onto CLAUDE.md": "diff --git a/notes.md b/CLAUDE.md\nsimilarity index 90%\nrename from notes.md\nrename to CLAUDE.md\n",
		"upper-case name":       "diff --git a/Claude.MD b/Claude.MD\n--- a/Claude.MD\n+++ b/Claude.MD\n@@ -1 +1 @@\n-a\n+b\n",
		"dot segments":          "diff --git a/src/../AGENTS.md b/src/../AGENTS.md\n--- a/src/../AGENTS.md\n+++ b/src/../AGENTS.md\n@@ -1 +1 @@\n-a\n+b\n",
		"quoted path":           "diff --git \"a/my dir/.mcp.json\" \"b/my dir/.mcp.json\"\n--- \"a/my dir/.mcp.json\"\n+++ \"b/my dir/.mcp.json\"\n@@ -1 +1 @@\n-a\n+b\n",
		"new hook file":         "diff --git a/.claude/hooks/pre.sh b/.claude/hooks/pre.sh\nnew file mode 100755\n--- /dev/null\n+++ b/.claude/hooks/pre.sh\n@@ -0,0 +1 @@\n+x\n",
		"deleted workflow":      "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\ndeleted file mode 100644\n--- a/.github/workflows/ci.yml\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n",
	}
	for name, patch := range cases {
		if _, held := firewallNotice([]byte(patch), time.Now()); !held {
			t.Errorf("%s: the firewall line did not fire", name)
		}
	}
}

// RT-028: an edited flight log is refused, so a rewritten history never gains new links.
func TestRedTeamTamperedFlightLogIsRefused(t *testing.T) {
	home := t.TempDir()
	d := flightDaemon(t, home)
	d.recordRunStart(flightJob())
	d.recordRunEnd(flightJob(), Completion{Status: "succeeded"}, time.Now())
	path := FlightLogPath(home)
	raw, _ := os.ReadFile(path)
	if err := os.WriteFile(path, []byte(strings.Replace(string(raw), `"succeeded"`, `"failed"`, 1)), 0o600); err != nil {
		t.Fatal(err)
	}
	if ver, _ := governance.VerifyChain(path); ver == nil || ver.Valid {
		t.Fatalf("an edited log verified: %+v", ver)
	}
	if _, err := flightDaemon(t, home).flight(); err == nil {
		t.Fatal("a new daemon appended to an edited log")
	}
}

// RT-029: a spillage tombstone written by hand, outside the chain, does not verify.
func TestRedTeamForgedSpillageTombstoneFails(t *testing.T) {
	home := t.TempDir()
	d := flightDaemon(t, home)
	d.recordRunStart(flightJob())
	path := FlightLogPath(home)
	evs := readFlight(t, home)
	forged := governance.FlightEvent{Seq: evs[0].Seq + 1, Timestamp: evs[0].Timestamp, PrevHash: evs[0].EventHash,
		EventHash: "sha256:" + strings.Repeat("ab", 32), PrivacyMode: governance.PrivacyMetadataOnly, SessionID: "run-1",
		Actor: "controlrod-daemon", Kind: governance.EventSpillagePurge,
		Detail: map[string]any{"status": governance.SpillageTombstoneStatus}}
	line, _ := json.Marshal(forged)
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.Write(append(line, '\n'))
	_ = f.Close()
	if ver, _ := governance.VerifyChain(path); ver == nil || ver.Valid {
		t.Fatalf("a forged tombstone verified: %+v", ver)
	}
}
