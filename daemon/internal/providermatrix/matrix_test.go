package providermatrix

import (
	"flag"
	"os"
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
