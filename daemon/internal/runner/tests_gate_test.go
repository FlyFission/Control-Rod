package runner

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func writeGateFiles(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, body := range files {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// The test command comes from the checkout's files, one per ecosystem, in a fixed order.
func TestTestCommandForEachEcosystem(t *testing.T) {
	withTest := `{"scripts":{"test":"vitest run"}}`
	cases := []struct {
		name  string
		files map[string]string
		want  []string
		by    string
	}{
		{"pnpm", map[string]string{"package.json": withTest, "pnpm-lock.yaml": ""}, []string{"pnpm", "test"}, "package.json"},
		{"bun", map[string]string{"package.json": withTest, "bun.lock": ""}, []string{"bun", "run", "test"}, "package.json"},
		{"npm lockfile", map[string]string{"package.json": withTest, "package-lock.json": "{}"}, []string{"npm", "test"}, "package.json"},
		{"npm without a lockfile", map[string]string{"package.json": withTest}, []string{"npm", "test"}, "package.json"},
		{"go", map[string]string{"go.mod": "module x\n"}, []string{"go", "test", "./..."}, "go.mod"},
		{"cargo", map[string]string{"Cargo.toml": "[package]\n"}, []string{"cargo", "test", "--offline"}, "Cargo.toml"},
		{"pytest.ini", map[string]string{"pytest.ini": "[pytest]\n"}, []string{"python3", "-m", "pytest"}, "pytest.ini"},
		{"pyproject with uv", map[string]string{"pyproject.toml": "[tool.pytest.ini_options]\n", "uv.lock": ""}, []string{"uv", "run", "--frozen", "--offline", "--no-sync", "pytest"}, "pyproject.toml"},
		{"package.json wins over go.mod", map[string]string{"package.json": withTest, "pnpm-lock.yaml": "", "go.mod": "module x\n"}, []string{"pnpm", "test"}, "package.json"},
		{"no test script falls through", map[string]string{"package.json": `{"scripts":{"build":"tsc"}}`, "go.mod": "module x\n"}, []string{"go", "test", "./..."}, "go.mod"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			writeGateFiles(t, dir, c.files)
			tc, ok := TestCommandFor(dir)
			if !ok || !slices.Equal(tc.argv(), c.want) || tc.ChosenBy != c.by {
				t.Fatalf("got %v (%s) %v, want %v (%s)", tc.argv(), tc.ChosenBy, ok, c.want, c.by)
			}
		})
	}
}

func TestTestCommandForNone(t *testing.T) {
	for name, files := range map[string]map[string]string{
		"empty":                 {},
		"npm's placeholder":     {"package.json": `{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}`},
		"pyproject, no pytest":  {"pyproject.toml": "[project]\nname='x'\n"},
		"bad package.json":      {"package.json": "{"},
		"a folder named go.mod": {"go.mod/x": ""},
	} {
		dir := t.TempDir()
		writeGateFiles(t, dir, files)
		if tc, ok := TestCommandFor(dir); ok {
			t.Fatalf("%s: found %v", name, tc.argv())
		}
	}
	// A linked manifest names nothing: it is not read through the link.
	dir := t.TempDir()
	other := filepath.Join(t.TempDir(), "package.json")
	writeGateFiles(t, filepath.Dir(other), map[string]string{"package.json": `{"scripts":{"test":"x"}}`})
	if err := os.Symlink(other, filepath.Join(dir, "package.json")); err != nil {
		t.Fatal(err)
	}
	if tc, ok := TestCommandFor(dir); ok {
		t.Fatalf("followed a link: %v", tc.argv())
	}
}

// plainFence runs the command unsandboxed and remembers the argv it was given.
type plainFence struct {
	argvs  [][]string
	hidden string
	fail   bool
}

func (f *plainFence) Command(argv []string, dir string) (*exec.Cmd, error) {
	f.argvs = append(f.argvs, slices.Clone(argv))
	if f.fail && len(f.argvs) == 1 {
		// The sandbox itself fails to start: the probe exits non-zero.
		return exec.Command("/bin/sh", "-c", "exit 71"), nil
	}
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir = dir
	return cmd, nil
}
func (f *plainFence) Hides(p string) bool { return f.hidden != "" && within(p, f.hidden) }
func (f *plainFence) Close()              {}

// gateLab is a checkout naming `pnpm test`, with a fake pnpm on PATH that runs body.
func gateLab(t *testing.T, body string) (dir, bin string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake test tool is a shell script")
	}
	dir = t.TempDir()
	writeGateFiles(t, dir, map[string]string{"package.json": `{"scripts":{"test":"x"}}`, "pnpm-lock.yaml": ""})
	bin = t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "pnpm"), []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+"/usr/bin"+string(os.PathListSeparator)+"/bin")
	return dir, bin
}

func TestRunTestsPassedRecordsCommandDigestAndTail(t *testing.T) {
	dir, bin := gateLab(t, "echo ran \"$@\"; exit 0\n")
	f := &plainFence{}
	got := RunTests(context.Background(), dir, f, nil, time.Minute, time.Now)
	if got.Outcome != TestsPassed || got.ExitCode == nil || *got.ExitCode != 0 {
		t.Fatalf("got %+v", got)
	}
	if !slices.Equal(got.Command, []string{"pnpm", "test"}) || got.ChosenBy != "package.json" {
		t.Fatalf("command %v by %s", got.Command, got.ChosenBy)
	}
	if got.OutputDigest == nil || got.OutputDigest.Value != sha256Hex([]byte("ran test\n")) || got.OutputTail != "ran test\n" {
		t.Fatalf("output %+v %q", got.OutputDigest, got.OutputTail)
	}
	// The probe first, then the argv itself: the program by its absolute path and no shell.
	last := f.argvs[len(f.argvs)-1]
	if !slices.Equal(last, []string{filepath.Join(bin, "pnpm"), "test"}) {
		t.Fatalf("argv %q", last)
	}
	if !strings.HasPrefix(got.Summary(), "Tests passed (pnpm test, ") {
		t.Fatalf("summary %q", got.Summary())
	}
}

func TestRunTestsFailedKeepsTheEndOfALongOutput(t *testing.T) {
	dir, _ := gateLab(t, "i=0; while [ $i -lt 2000 ]; do echo line $i; i=$((i+1)); done; exit 3\n")
	got := RunTests(context.Background(), dir, &plainFence{}, nil, time.Minute, time.Now)
	if got.Outcome != TestsFailed || got.ExitCode == nil || *got.ExitCode != 3 {
		t.Fatalf("got %+v", got)
	}
	if !strings.HasPrefix(got.OutputTail, "…") || !strings.HasSuffix(got.OutputTail, "line 1999\n") || len(got.OutputTail) > testTailBytes+4 {
		t.Fatalf("tail %d bytes: %q...", len(got.OutputTail), got.OutputTail[:40])
	}
	if !strings.Contains(got.Summary(), "exited with status 3") {
		t.Fatalf("summary %q", got.Summary())
	}
}

func TestRunTestsTimedOutIsNotRun(t *testing.T) {
	dir, _ := gateLab(t, "exec sleep 30\n")
	was := minTestTime
	minTestTime = 0
	t.Cleanup(func() { minTestTime = was })
	start := time.Now()
	got := RunTests(context.Background(), dir, &plainFence{}, nil, 300*time.Millisecond, time.Now)
	if got.Outcome != TestsNotRun || !strings.Contains(got.Reason, "took longer than") {
		t.Fatalf("got %+v", got)
	}
	if time.Since(start) > 10*time.Second {
		t.Fatal("the timed-out command was not stopped")
	}
}

// A stop from the owner ends the tests, and they did not run.
func TestRunTestsStoppedIsNotRun(t *testing.T) {
	dir, _ := gateLab(t, "exec sleep 30\n")
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(300*time.Millisecond, cancel)
	got := RunTests(ctx, dir, &plainFence{}, nil, time.Minute, time.Now)
	if got.Outcome != TestsNotRun || !strings.Contains(got.Reason, "stopped") {
		t.Fatalf("got %+v", got)
	}
}

func TestRunTestsNotRunReasons(t *testing.T) {
	dir, bin := gateLab(t, "exit 0\n")
	cases := []struct {
		name  string
		dir   string
		fence TestFence
		err   error
		limit time.Duration
		want  string
	}{
		{"no command", t.TempDir(), &plainFence{}, nil, time.Minute, "no test command"},
		{"no sandbox", dir, nil, errors.New("bubblewrap is not installed"), time.Minute, "sandbox could not be set up (bubblewrap is not installed)"},
		{"tool hidden", dir, &plainFence{hidden: bin}, nil, time.Minute, "a folder the sandbox hides"},
		{"sandbox refused", dir, &plainFence{fail: true}, nil, time.Minute, "sandbox refused to start"},
		{"no time left", dir, &plainFence{}, nil, time.Second, "no time was left"},
	}
	for _, c := range cases {
		got := RunTests(context.Background(), c.dir, c.fence, c.err, c.limit, time.Now)
		if got.Outcome != TestsNotRun || !strings.Contains(got.Reason, c.want) {
			t.Fatalf("%s: got %+v", c.name, got)
		}
		if !strings.HasPrefix(got.Summary(), "Tests did not run: ") {
			t.Fatalf("%s: summary %q", c.name, got.Summary())
		}
	}
	// A tool that is not installed.
	gone, _ := gateLab(t, "exit 0\n")
	t.Setenv("PATH", "/nonexistent")
	if got := RunTests(context.Background(), gone, &plainFence{}, nil, time.Minute, time.Now); got.Outcome != TestsNotRun || got.Reason != "pnpm is not installed on this computer." {
		t.Fatalf("missing tool: %+v", got)
	}
}

// A program in the checkout is never found by name: PATH loses the checkout's folders.
func TestRunTestsNeverRunsAProgramFromTheCheckoutByName(t *testing.T) {
	dir, _ := gateLab(t, "exit 0\n")
	if err := os.WriteFile(filepath.Join(dir, "pnpm"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	if got := RunTests(context.Background(), dir, &plainFence{}, nil, time.Minute, time.Now); got.Outcome != TestsNotRun {
		t.Fatalf("ran the checkout's own pnpm: %+v", got)
	}
}

// The daemon runs the tests after a successful author run in a checkout and reports them on the
// completion and in the run log.
func TestCheckoutAuthorRunReportsItsTests(t *testing.T) {
	b := checkoutFixtureWith(t, map[string]string{"go.mod": "module x\n"})
	d := New(Config{Home: t.TempDir(), Runtimes: []string{"fake"}, Timeout: time.Hour, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	var edited string
	code := 1
	took := int64(2000)
	d.tests = func(_ context.Context, ws *Workspace, _ *SandboxPolicy, limit time.Duration) TestRun {
		got, _ := os.ReadFile(filepath.Join(ws.Dir, "project.txt"))
		edited = string(got)
		if limit <= 0 || limit > TestTimeout {
			t.Errorf("limit %s", limit)
		}
		return TestRun{Outcome: TestsFailed, Command: []string{"go", "test", "./..."}, ExitCode: &code, DurationMS: &took}
	}
	comp, err := d.execute(context.Background(), authorCheckoutJob(t, "tests-after", b, checkoutEditScript))
	if err != nil {
		t.Fatal(err)
	}
	if comp.Status != "succeeded" || comp.Tests == nil || comp.Tests.Outcome != TestsFailed {
		t.Fatalf("%s %s tests %+v", comp.Status, comp.Error, comp.Tests)
	}
	if edited != "after\n" {
		t.Fatalf("the tests did not run on the author's work: %q", edited)
	}
	if !slices.ContainsFunc(comp.Events, func(e Event) bool { return e.Text == "Tests failed (go test ./... exited with status 1 after 2 s)." }) {
		t.Fatalf("no tests line in the run log: %+v", comp.Events)
	}
}

// A failed author run, and setup turned off, are reported honestly: no tests, or tests not run.
func TestCheckoutAuthorRunTestsOnlyAfterSuccess(t *testing.T) {
	b := checkoutFixtureWith(t, nil)
	d := New(Config{Home: t.TempDir(), Runtimes: []string{"fake"}, Timeout: time.Hour, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	ran := false
	d.tests = func(context.Context, *Workspace, *SandboxPolicy, time.Duration) TestRun {
		ran = true
		return TestRun{Outcome: TestsPassed}
	}
	comp, err := d.execute(context.Background(), authorCheckoutJob(t, "tests-fail", b, "#!/bin/sh\nexit 2\n"))
	if err != nil {
		t.Fatal(err)
	}
	if comp.Status == "succeeded" || comp.Tests != nil || ran {
		t.Fatalf("a failed run was tested: %s %+v", comp.Status, comp.Tests)
	}
}
