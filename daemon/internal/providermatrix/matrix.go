// Package providermatrix renders the provider capability table in docs/providers.md from the
// runner package's adapter registry. It uses only the runner's exported API, so the table cannot
// differ from what the adapters declare: a test fails when the document and the registry disagree.
// It does not check that those declarations are true of the CLIs.
package providermatrix

import (
	"fmt"
	"strings"

	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// Markers bound the generated table inside docs/providers.md.
const (
	BeginMarker = "<!-- providermatrix:begin -->"
	EndMarker   = "<!-- providermatrix:end -->"
)

var header = []string{
	"Runtime", "Roles", "Output format", "Tool allowlist", "Native sandbox",
	"Network host limit", "Multi-vendor", "Config isolation",
	"Sandbox required", "Confinement gap", "Platform limit", "Offered by Detect", "Daemon runs it",
}

type row []string

// Column positions in header, used by the tests.
const (
	colGap      = 9
	colPlatform = 10
	colRuns     = 12
)

// Cells for a macOS-only runtime. They state a rule that TestConfinementRuleMatchesCode checks on
// whichever platform it runs: no gap on macOS, a non-empty refusal reason everywhere else.
const (
	gapMacOnly  = "none on macOS; refused elsewhere (reason in the notes below)"
	runsMacOnly = "on macOS only"

	gapUnix  = "none on macOS and Linux; refused elsewhere (reason in the notes below)"
	runsUnix = "on macOS and Linux only"
)

// macOSAndLinux are the runtimes Control Rod fences behind its own bridge on macOS and Linux alone
// (change records grok-seat-linux, opencode-seat). TestConfinementRuleMatchesCode checks the list
// against each adapter's ConfinementGap on whichever platform it runs.
var macOSAndLinux = map[string]bool{runner.RuntimeGrok: true, runner.RuntimeOpenCode: true}

func rows() []row {
	var out []row
	for _, a := range runner.RegisteredAdapters() {
		out = append(out, rowFor(a))
	}
	return out
}

func rowFor(a runner.Adapter) row {
	c := a.Capabilities()
	macOnly := runner.MacOSOnlyRuntime(a.ID())

	// A macOS-only runtime has no gap on macOS and a gap everywhere else, so its gap text depends
	// on the host that renders the table, and a macOS host cannot read the reason at all. The
	// table states the rule instead, so it is the same on every platform; the test checks it.
	gap, runs := "none", "yes"
	platform := "none"
	if macOnly {
		gap, runs, platform = gapMacOnly, runsMacOnly, "macOS only"
	} else if macOSAndLinux[a.ID()] {
		gap, runs, platform = gapUnix, runsUnix, "macOS and Linux"
	} else if w, ok := a.(runner.AwaitingConfinement); ok {
		if g := w.ConfinementGap(); g != "" {
			gap, runs = g, "no"
		}
	}

	return row{
		fmt.Sprintf("`%s` (%s)", a.ID(), a.DisplayName()),
		strings.Join(c.Roles, ", "),
		orNone(c.OutputFormat),
		yesNo(c.ToolAllowlist),
		orNone(c.NativeSandbox),
		yesNo(c.NetworkHostLimit),
		yesNo(c.MultiVendor),
		orNone(strings.Join(c.ConfigIsolation, ", ")),
		yesNo(a.SandboxRequired()),
		gap,
		platform,
		detect(a),
		runs,
	}
}

// detect says what makes Detect offer the adapter, read from Available with stubbed lookups.
func detect(a runner.Adapter) string {
	found := func(string) (string, error) { return "/stub/" + a.Binary(), nil }
	missing := func(string) (string, error) { return "", fmt.Errorf("not found") }
	noEnv := func(string) string { return "" }
	switch {
	case a.Available(missing, noEnv):
		return "always"
	case a.Available(found, noEnv):
		return "when `" + a.Binary() + "` is on PATH"
	default:
		return "test flag only"
	}
}

func yesNo(b bool) string {
	if b {
		return "yes"
	}
	return "no"
}

func orNone(s string) string {
	if s == "" {
		return "none"
	}
	return s
}

func cell(s string) string {
	return strings.ReplaceAll(strings.ReplaceAll(s, "|", `\|`), "\n", " ")
}

// Render returns the Markdown table, one row per registered adapter, in registry order.
func Render() string {
	var b strings.Builder
	line := func(cells []string) {
		b.WriteString("|")
		for _, c := range cells {
			b.WriteString(" " + cell(c) + " |")
		}
		b.WriteString("\n")
	}
	line(header)
	rule := make([]string, len(header))
	for i := range rule {
		rule[i] = "---"
	}
	line(rule)
	for _, r := range rows() {
		line(r)
	}
	return b.String()
}

// Extract returns the text between the markers in doc.
func Extract(doc string) (string, error) {
	i, j, err := bounds(doc)
	if err != nil {
		return "", err
	}
	return doc[i:j], nil
}

// Splice returns doc with the text between the markers replaced by table.
func Splice(doc, table string) (string, error) {
	i, j, err := bounds(doc)
	if err != nil {
		return "", err
	}
	return doc[:i] + table + doc[j:], nil
}

// bounds returns the offsets of the text between the markers, excluding the newline after the
// begin marker and including the one before the end marker.
func bounds(doc string) (int, int, error) {
	b := strings.Index(doc, BeginMarker+"\n")
	if b < 0 {
		return 0, 0, fmt.Errorf("docs/providers.md has no %s line", BeginMarker)
	}
	start := b + len(BeginMarker) + 1
	e := strings.Index(doc[start:], EndMarker)
	if e < 0 {
		return 0, 0, fmt.Errorf("docs/providers.md has no %s line after the begin marker", EndMarker)
	}
	return start, start + e, nil
}
