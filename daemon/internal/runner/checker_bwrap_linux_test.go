//go:build linux

package runner

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeBwrap writes a stand-in "system bubblewrap" and points the copy folder at a temp dir.
func fakeBwrap(t *testing.T, body string) (system, copyDir string) {
	t.Helper()
	root := t.TempDir()
	system = filepath.Join(root, "usr-bin-bwrap")
	if err := os.WriteFile(system, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	copyDir = filepath.Join(root, "home", "bin")
	prevDir, prevProbe := checkerBwrapCopyDir, nestedProbe
	checkerBwrapCopyDir = func() (string, error) { return copyDir, nil }
	t.Cleanup(func() {
		checkerBwrapCopyDir, nestedProbe = prevDir, prevProbe
		bwrapChoicesMu.Lock()
		bwrapChoices = map[string]bwrapChoice{}
		bwrapChoicesMu.Unlock()
	})
	return system, copyDir
}

func TestCheckerBwrapKeepsTheSystemOneWhenNestingWorks(t *testing.T) {
	system, copyDir := fakeBwrap(t, "bwrap 1")
	nestedProbe = func(outer, inner string) error { return nil }
	got, err := checkerBwrap(system)
	if err != nil || got != system {
		t.Fatalf("checkerBwrap = %q, %v; want the system bubblewrap", got, err)
	}
	if _, err := os.Stat(copyDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("no copy should be made when the system bubblewrap nests: %v", err)
	}
}

func TestCheckerBwrapUsesThePrivateCopyWhenOnlyItNests(t *testing.T) {
	system, copyDir := fakeBwrap(t, "bwrap 1")
	var calls [][2]string
	nestedProbe = func(outer, inner string) error {
		calls = append(calls, [2]string{outer, inner})
		if outer == system {
			return errors.New("No permissions to create a new namespace")
		}
		return nil
	}
	got, err := checkerBwrap(system)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(got) != copyDir || !strings.HasPrefix(filepath.Base(got), "bwrap-") {
		t.Fatalf("checkerBwrap = %q; want a copy in %s", got, copyDir)
	}
	// The CLI inside keeps the system bubblewrap: the copy is only the outer sandbox.
	if len(calls) != 2 || calls[1] != [2]string{got, system} {
		t.Fatalf("probes = %v; want system/system then copy/system", calls)
	}
	b, _ := os.ReadFile(got)
	if string(b) != "bwrap 1" {
		t.Fatalf("copy holds %q", b)
	}
	st, _ := os.Stat(copyDir)
	if st.Mode().Perm() != 0o700 {
		t.Fatalf("copy folder mode %v, want 0700", st.Mode().Perm())
	}
}

// Where neither nests, the checker mount keeps working as it did before the probe: the outer
// mount holds, and each CLI reports its own sandbox failing.
func TestCheckerBwrapKeepsTheSystemOneWhenNeitherNests(t *testing.T) {
	system, _ := fakeBwrap(t, "bwrap 1")
	nestedProbe = func(outer, inner string) error { return errors.New("refused") }
	got, err := checkerBwrap(system)
	if err != nil || got != system {
		t.Fatalf("got %q, %v; want the system bubblewrap", got, err)
	}
}

func TestBwrapCopyFollowsAnUpdatedSystemBubblewrap(t *testing.T) {
	system, copyDir := fakeBwrap(t, "bwrap 1")
	first, err := stageBwrapCopy(system, copyDir)
	if err != nil {
		t.Fatal(err)
	}
	again, err := stageBwrapCopy(system, copyDir)
	if err != nil || again != first {
		t.Fatalf("same bubblewrap should reuse its copy: %q %q %v", first, again, err)
	}
	if err := os.WriteFile(system, []byte("bwrap 2, security update"), 0o755); err != nil {
		t.Fatal(err)
	}
	second, err := stageBwrapCopy(system, copyDir)
	if err != nil || second == first {
		t.Fatalf("an updated bubblewrap needs a new copy: %q %q %v", first, second, err)
	}
	if b, _ := os.ReadFile(second); string(b) != "bwrap 2, security update" {
		t.Fatalf("new copy holds %q", b)
	}
	// A copy that was changed on disk is replaced, never run.
	if err := os.Chmod(second, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(second, []byte("tampered"), 0o700); err != nil {
		t.Fatal(err)
	}
	third, err := stageBwrapCopy(system, copyDir)
	if err != nil || third != second {
		t.Fatalf("restage = %q, %v", third, err)
	}
	if b, _ := os.ReadFile(third); string(b) != "bwrap 2, security update" {
		t.Fatalf("tampered copy kept: %q", b)
	}
}

func TestBwrapCopyRefusesAFolderOthersCanWrite(t *testing.T) {
	system, copyDir := fakeBwrap(t, "bwrap 1")
	if err := os.MkdirAll(copyDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(copyDir, 0o777); err != nil {
		t.Fatal(err)
	}
	if _, err := stageBwrapCopy(system, copyDir); err == nil || !strings.Contains(err.Error(), "written by others") {
		t.Fatalf("err = %v; want a refusal", err)
	}
}

// The release proof's entry point runs a command inside the real checker mount: it runs and it
// can't write to the read-only root. Whether a nested sandbox starts depends on the host; the
// installed-linux job proves that on stock Ubuntu.
func TestCheckerNestCheckRunsInsideTheRealCheckerMount(t *testing.T) {
	requireBwrap(t)
	t.Setenv("CONTROLROD_HOME", t.TempDir())
	_, _, out, err := CheckerNestCheck([]string{"/bin/sh", "-c", "echo inside; if touch /cr-nest-denied 2>/dev/null; then echo wrote; fi"})
	if err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	if out != "inside" {
		t.Fatalf("the command did not run, or wrote to the read-only root: %q", out)
	}
}

// The probes run once per bubblewrap, and again when bubblewrap changes.
func TestCheckerBwrapProbesOncePerBubblewrap(t *testing.T) {
	system, _ := fakeBwrap(t, "bwrap 1")
	probes := 0
	nestedProbe = func(outer, inner string) error {
		probes++
		if outer == system {
			return errors.New("refused")
		}
		return nil
	}
	first, err := checkerBwrap(system)
	if err != nil || first == system {
		t.Fatalf("first = %q, %v; want the copy", first, err)
	}
	again, err := checkerBwrap(system)
	if err != nil || again != first || probes != 2 {
		t.Fatalf("again = %q, %v after %d probes; want the same copy with no new probe", again, err, probes)
	}
	if err := os.WriteFile(system, []byte("bwrap 2"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := checkerBwrap(system); err != nil || probes != 4 {
		t.Fatalf("an updated bubblewrap should be probed again: %d probes, %v", probes, err)
	}
}
