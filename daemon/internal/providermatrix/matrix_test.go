package providermatrix

import (
	"flag"
	"os"
	"runtime"
	"strings"
	"testing"

	"github.com/flyfission/control-rod/daemon/internal/runner"
)

var update = flag.Bool("update", false, "rewrite the table in docs/providers.md from the registry")

const docPath = "../../../docs/providers.md"

const regenerate = "cd daemon && go test ./internal/providermatrix -run TestProvidersDocMatchesRegistry -update"

func TestProvidersDocMatchesRegistry(t *testing.T) {
	raw, err := os.ReadFile(docPath)
	if err != nil {
		t.Fatalf("read %s: %v", docPath, err)
	}
	doc := string(raw)
	want := Render()
	if *update {
		next, err := Splice(doc, want)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(docPath, []byte(next), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	got, err := Extract(doc)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("the table in docs/providers.md differs from the adapter registry.\nRegenerate it with:\n  %s\n\ngot:\n%s\nwant:\n%s", regenerate, got, want)
	}
}

func TestRenderHasOneRowPerAdapter(t *testing.T) {
	table := Render()
	body := strings.Count(table, "\n") - 2 // minus the header and rule lines
	if want := len(runner.RegisteredAdapters()); body != want {
		t.Fatalf("table has %d body rows, registry has %d adapters", body, want)
	}
}

func TestSpliceAndExtractRoundTrip(t *testing.T) {
	doc := "intro\n" + BeginMarker + "\nold\n" + EndMarker + "\ntail\n"
	next, err := Splice(doc, "new\n")
	if err != nil {
		t.Fatal(err)
	}
	got, err := Extract(next)
	if err != nil || got != "new\n" {
		t.Fatalf("Extract = %q, %v", got, err)
	}
	if !strings.HasPrefix(next, "intro\n") || !strings.HasSuffix(next, "tail\n") {
		t.Fatalf("text outside the markers changed: %q", next)
	}
	if _, err := Extract("no markers"); err == nil {
		t.Fatal("Extract without markers must fail")
	}
}

// The table states one rule for macOS-only runtimes and prints the same cells on every platform.
// This test checks that rule against the code on whichever platform it runs on, so macOS and Linux
// CI together cover both halves of it.
// A new non-empty gap on macOS for a macOS-only adapter turns only the macOS run red; Linux CI
// stays green.
func TestConfinementRuleMatchesCode(t *testing.T) {
	for _, a := range runner.RegisteredAdapters() {
		r := rowFor(a)
		gap := ""
		if w, ok := a.(runner.AwaitingConfinement); ok {
			gap = w.ConfinementGap()
		}
		if runner.MacOSOnlyRuntime(a.ID()) {
			if runtime.GOOS == "darwin" && gap != "" {
				t.Errorf("%s: macOS-only but has a confinement gap on macOS: %q", a.ID(), gap)
			}
			if runtime.GOOS != "darwin" && gap == "" {
				t.Errorf("%s: macOS-only but has no refusal reason off macOS", a.ID())
			}
			if r[colGap] != gapMacOnly || r[colRuns] != runsMacOnly || r[colPlatform] != "macOS only" {
				t.Errorf("%s: macOS-only cells = %q, %q, %q", a.ID(), r[colGap], r[colPlatform], r[colRuns])
			}
			continue
		}
		if macOSAndLinux[a.ID()] {
			fenced := runtime.GOOS == "darwin" || runtime.GOOS == "linux"
			if fenced && gap != "" {
				t.Errorf("%s: macOS and Linux runtime but has a confinement gap here: %q", a.ID(), gap)
			}
			if !fenced && gap == "" {
				t.Errorf("%s: macOS and Linux runtime but has no refusal reason here", a.ID())
			}
			if r[colGap] != gapUnix || r[colRuns] != runsUnix || r[colPlatform] != "macOS and Linux" {
				t.Errorf("%s: macOS and Linux cells = %q, %q, %q", a.ID(), r[colGap], r[colPlatform], r[colRuns])
			}
			continue
		}
		want := gap
		if want == "" {
			want = "none"
		}
		if r[colGap] != want {
			t.Errorf("%s: gap cell = %q, ConfinementGap() = %q", a.ID(), r[colGap], gap)
		}
		wantRuns := "yes"
		if gap != "" {
			wantRuns = "no"
		}
		if r[colRuns] != wantRuns {
			t.Errorf("%s: runs cell = %q, want %q", a.ID(), r[colRuns], wantRuns)
		}
	}
}
