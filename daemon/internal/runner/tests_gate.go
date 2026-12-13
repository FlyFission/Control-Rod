package runner

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

// The project's tests, run by the daemon after an author run in a checkout (issue #469, change record
// machine-gate). A checker gets the deliverables and no repository, so nobody else can run them: the
// daemon runs them once, outside the agent, and the control plane decides what the card may do with
// the result. The command comes from the checkout's own files, never from a model; it runs as an argv
// (no shell) in the author's command sandbox with no network, and the result is reported as it is.

// TestTimeout bounds one test run. Past it the tests are stopped and reported as not run.
const TestTimeout = 15 * time.Minute

// testTailBytes is how much of the end of the output the record keeps for the card.
const testTailBytes = 4096

// minTestTime is the least time worth starting the tests with; less than this is reported as not run.
var minTestTime = 30 * time.Second

// Test outcomes, as spec TestRun has them.
const (
	TestsPassed = "passed"
	TestsFailed = "failed"
	TestsNotRun = "not-run"
)

// TestRun is spec ControlRod.Records.TestRun.
type TestRun struct {
	Outcome      string   `json:"outcome"`
	Reason       string   `json:"reason,omitempty"`
	Command      []string `json:"command,omitempty"`
	ChosenBy     string   `json:"chosen_by,omitempty"`
	ExitCode     *int     `json:"exit_code,omitempty"`
	DurationMS   *int64   `json:"duration_ms,omitempty"`
	OutputDigest *Digest  `json:"output_digest,omitempty"`
	OutputTail   string   `json:"output_tail,omitempty"`
	// Baseline is the same command on the unchanged base, run before the author (tests_baseline.go).
	Baseline *TestBaseline `json:"baseline,omitempty"`
	// environmental marks a not-run whose cause is this computer's toolchain (a missing or hidden
	// program, status 126 or 127, a package the offline sandbox could not fetch), as opposed to a
	// timeout, a stop or a sandbox that would not start. Only the daemon reads it; it is never sent.
	environmental bool
}

// Summary is the record in one plain line, for the run log and the card.
func (t TestRun) Summary() string {
	cmd := strings.Join(t.Command, " ")
	took := ""
	if t.DurationMS != nil {
		took = humanDuration(time.Duration(*t.DurationMS) * time.Millisecond)
	}
	switch t.Outcome {
	case TestsPassed:
		return fmt.Sprintf("Tests passed (%s, %s).", cmd, took)
	case TestsFailed:
		code := "an error"
		if t.ExitCode != nil {
			code = fmt.Sprintf("status %d", *t.ExitCode)
		}
		return fmt.Sprintf("Tests failed (%s exited with %s after %s).", cmd, code, took)
	default:
		return "Tests did not run: " + t.Reason
	}
}

func humanDuration(d time.Duration) string {
	switch {
	case d < time.Second:
		return "under 1 s"
	case d < time.Minute:
		return fmt.Sprintf("%d s", int(d.Round(time.Second)/time.Second))
	default:
		d = d.Round(time.Second)
		return fmt.Sprintf("%d min %d s", int(d/time.Minute), int(d%time.Minute/time.Second))
	}
}

func notRun(reason string, tc *TestCommand) TestRun {
	t := TestRun{Outcome: TestsNotRun, Reason: clipReason(reason)}
	if tc != nil {
		t.Command, t.ChosenBy = tc.argv(), tc.ChosenBy
	}
	return t
}

// TestCommand is the test command a checkout's files name.
type TestCommand struct {
	// ChosenBy is the file that chose it.
	ChosenBy string
	// Bin is the program, found by name on the daemon's PATH less any folder in the checkout.
	Bin  string
	Args []string
}

func (c TestCommand) argv() []string { return append([]string{c.Bin}, c.Args...) }

// npmDefaultTest is the test script `npm init` writes, which only fails.
const npmDefaultTest = "no test specified"

// TestCommandFor reads the checkout's top level and returns its test command, or false when it names
// none. The first match wins, in this order:
//
//   - package.json with a "test" script: `pnpm test`, `bun run test` or `npm test`, by the lockfile
//     next to it (npm when there is none);
//   - go.mod: `go test ./...`;
//   - Cargo.toml: `cargo test --offline`;
//   - pytest settings (pytest.ini, or a [tool.pytest.ini_options] table in pyproject.toml):
//     `uv run --frozen --offline --no-sync pytest` with uv.lock, else `python3 -m pytest`.
//
// Files are read without following links; a link or a file that cannot be read names nothing.
func TestCommandFor(dir string) (TestCommand, bool) {
	has := func(name string) bool {
		fi, err := os.Lstat(filepath.Join(dir, name))
		return err == nil && fi.Mode().IsRegular()
	}
	if b, ok, err := readCheckoutFile(dir, "package.json"); ok && err == nil {
		var m struct {
			Scripts map[string]any `json:"scripts"`
		}
		if json.Unmarshal(b, &m) == nil {
			if s, _ := m.Scripts["test"].(string); strings.TrimSpace(s) != "" && !strings.Contains(s, npmDefaultTest) {
				switch {
				case has("pnpm-lock.yaml"):
					return TestCommand{ChosenBy: "package.json", Bin: "pnpm", Args: []string{"test"}}, true
				case has("bun.lock") || has("bun.lockb"):
					return TestCommand{ChosenBy: "package.json", Bin: "bun", Args: []string{"run", "test"}}, true
				default:
					return TestCommand{ChosenBy: "package.json", Bin: "npm", Args: []string{"test"}}, true
				}
			}
		}
	}
	if has("go.mod") {
		return TestCommand{ChosenBy: "go.mod", Bin: "go", Args: []string{"test", "./..."}}, true
	}
	if has("Cargo.toml") {
		return TestCommand{ChosenBy: "Cargo.toml", Bin: "cargo", Args: []string{"test", "--offline"}}, true
	}
	chosen := ""
	if has("pytest.ini") {
		chosen = "pytest.ini"
	} else if b, ok, err := readCheckoutFile(dir, "pyproject.toml"); ok && err == nil && strings.Contains(string(b), "[tool.pytest.ini_options]") {
		chosen = "pyproject.toml"
	}
	if chosen != "" {
		if has("uv.lock") {
			return TestCommand{ChosenBy: chosen, Bin: "uv", Args: []string{"run", "--frozen", "--offline", "--no-sync", "pytest"}}, true
		}
		return TestCommand{ChosenBy: chosen, Bin: "python3", Args: []string{"-m", "pytest"}}, true
	}
	return TestCommand{}, false
}

// TestFence runs a command in the author's command sandbox: no network, the policy's denied folders
// hidden, and writes only in the checkout and the fence's own home.
type TestFence interface {
	// Command wraps argv (argv[0] an absolute path) to run in dir, with its environment set.
	Command(argv []string, dir string) (*exec.Cmd, error)
	// Hides reports whether the sandbox hides path, so a program there cannot run inside it.
	Hides(path string) bool
	Close()
}

// errNoTestFence is the fence error on a platform Control Rod cannot sandbox commands on.
var errNoTestFence = errors.New("Control Rod sandboxes the tests on macOS and Linux only")

// RunTests picks the checkout's test command and runs it once in the fence, within limit. It never
// fails the run: anything that keeps the tests from running is a not-run record with the reason. A
// checkout that names no test command returns the zero TestRun (no Outcome): there is no record.
func RunTests(ctx context.Context, dir string, fence TestFence, fenceErr error, limit time.Duration, now func() time.Time) TestRun {
	tc, ok := TestCommandFor(dir)
	if !ok {
		// Nothing to prove: a project with no tests (documents, a plain folder, a repository that
		// names none) gets no record, so the card is judged on its check alone, as before this gate.
		return TestRun{}
	}
	bin := resolveTool(dir, tc.Bin, setupPath(os.Getenv("PATH"), dir))
	if bin == "" {
		t := notRun(fmt.Sprintf("%s is not installed on this computer.", tc.Bin), &tc)
		t.environmental = true
		return t
	}
	if fenceErr != nil || fence == nil {
		if fenceErr == nil {
			fenceErr = errNoTestFence
		}
		return notRun(fmt.Sprintf("the sandbox could not be set up (%v).", fenceErr), &tc)
	}
	if fence.Hides(bin) {
		t := notRun(fmt.Sprintf("%s is installed in %s, a folder the sandbox hides, so it cannot run there.", tc.Bin, filepath.Dir(bin)), &tc)
		t.environmental = true
		return t
	}
	if limit < minTestTime {
		return notRun("the run used up its time limit, so no time was left to run them.", &tc)
	}
	// The sandbox must start before a failure can be the tests' own.
	if cerr := probeFence(ctx, fence, dir); cerr != nil {
		if ctx.Err() != nil {
			return notRun("the run was stopped before the tests started.", &tc)
		}
		return notRun(fmt.Sprintf("the sandbox refused to start (%v).", cerr), &tc)
	}
	cmd, err := fence.Command(append([]string{bin}, tc.Args...), dir)
	if err != nil {
		return notRun(fmt.Sprintf("the sandbox refused the command (%v).", err), &tc)
	}
	out := &testOutput{sum: sha256.New()}
	tctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	start := now()
	exitCode, err := runFenced(tctx, cmd, out)
	took := now().Sub(start).Milliseconds()
	res := TestRun{Command: tc.argv(), ChosenBy: tc.ChosenBy, DurationMS: &took,
		OutputDigest: &Digest{Algorithm: "sha256", Value: hex.EncodeToString(out.sum.Sum(nil))}, OutputTail: out.tailText()}
	switch {
	case ctx.Err() != nil:
		res.Outcome, res.Reason = TestsNotRun, "the run was stopped before the tests finished."
	case errors.Is(tctx.Err(), context.DeadlineExceeded):
		res.Outcome, res.Reason = TestsNotRun, fmt.Sprintf("%s took longer than %s and was stopped.", strings.Join(tc.argv(), " "), humanDuration(limit))
	case exitCode == 0:
		res.Outcome, res.ExitCode = TestsPassed, &exitCode
	case exitCode >= 0:
		if why, env := environmentFailure(exitCode, res.OutputTail); env {
			res.Outcome, res.Reason, res.ExitCode = TestsNotRun, clipReason(why), &exitCode
			res.environmental = true
			break
		}
		res.Outcome, res.ExitCode = TestsFailed, &exitCode
	default:
		res.Outcome, res.Reason = TestsNotRun, clipReason(fmt.Sprintf("the command could not be run (%v).", err))
	}
	return res
}

// probeFence starts `true` in the fence, so a sandbox that cannot start is told apart from tests that
// fail. nil when it started, or when there is no `true` to start.
func probeFence(ctx context.Context, fence TestFence, dir string) error {
	probe, err := lookIn("true", setupPath(os.Getenv("PATH"), dir))
	if err != nil {
		return nil
	}
	cmd, err := fence.Command([]string{probe}, dir)
	if err != nil {
		return err
	}
	pctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = runFenced(pctx, cmd, nil)
	return err
}

// lookIn finds name in the folders of pathList, as exec.LookPath does with PATH.
func lookIn(name, pathList string) (string, error) {
	for _, d := range filepath.SplitList(pathList) {
		if d == "" || !filepath.IsAbs(d) {
			continue
		}
		p := filepath.Join(d, name)
		if fi, err := os.Stat(p); err == nil && fi.Mode().IsRegular() && fi.Mode()&0o111 != 0 {
			return p, nil
		}
	}
	return "", exec.ErrNotFound
}

// testOutput hashes everything written to it and keeps the last testTailBytes.
type testOutput struct {
	sum  hash.Hash
	tail []byte
}

func (o *testOutput) Write(p []byte) (int, error) {
	o.sum.Write(p)
	o.tail = append(o.tail, p...)
	if len(o.tail) > testTailBytes {
		o.tail = append(o.tail[:0:0], o.tail[len(o.tail)-testTailBytes:]...)
	}
	return len(p), nil
}

// tailText is the kept output as valid UTF-8, starting at a whole character, marked when cut.
func (o *testOutput) tailText() string {
	b := o.tail
	cut := len(b) == testTailBytes
	for len(b) > 0 && !utf8.RuneStart(b[0]) {
		b = b[1:]
	}
	s := strings.ToValidUTF8(string(b), "�")
	s = strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || r >= 0x20 && r != 0x7f {
			return r
		}
		return -1
	}, s)
	if cut {
		s = "…" + s
	}
	return s
}

// maxTestReason is spec TestRun.reason's maxLength: a longer reason (an error from the system can
// be any length) would make the control plane refuse the whole completion.
const maxTestReason = 500

func clipReason(s string) string {
	if len(s) <= maxTestReason {
		return s
	}
	cut := maxTestReason - len("…")
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "…"
}
