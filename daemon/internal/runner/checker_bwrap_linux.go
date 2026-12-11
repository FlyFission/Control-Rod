//go:build linux

package runner

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// The checker mount is a sandbox around a CLI that starts a sandbox of its own (Claude Code's and
// Codex's bubblewrap, for every command the checker runs). Ubuntu 26.04 attaches its
// bwrap-userns-restrict profile to /usr/bin/bwrap, and every program bubblewrap starts runs under
// unpriv_bwrap, which strips the capabilities a second bubblewrap needs: a sandbox inside a sandbox is
// refused. Started by the Control Rod app, the daemon runs under the app's own AppArmor profile, which
// grants user namespaces. A copy of the same bubblewrap at another path has no profile attached, so it
// stays in the app's profile and the CLI's own sandbox can start inside it (measured on stock 24.04 and
// 26.04, change record ubuntu-sandbox).
//
// checkerBwrap picks by trying, never by reading policy: the system bubblewrap when a nested sandbox
// works with it (24.04 under the app, other distributions, WSL2), otherwise the private copy when a
// nested sandbox works with that, otherwise the system bubblewrap as before, with a warning in the
// log: the outer mount still holds, and each CLI reports its own sandbox failing. Only the checker
// mount uses this; the Grok and OpenCode fences do not nest and keep the system bubblewrap.

// noNestingWarning goes to the log when neither bubblewrap can start a sandbox inside a sandbox here.
const noNestingWarning = "bubblewrap can start a sandbox here but not a sandbox inside one, which the agents' own " +
	"sandboxes need. On Ubuntu 24.04 and later, run Control Rod from the app installed from the .deb"

// nestedProbe runs outer as the checker mount does, with inner (the CLI's own bubblewrap) inside it.
var nestedProbe = func(outer, inner string) error {
	ctx, cancel := context.WithTimeout(context.Background(), probeTimeout)
	defer cancel()
	c := exec.CommandContext(ctx, outer,
		"--die-with-parent", "--unshare-pid", "--unshare-ipc",
		"--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
		"--", inner, "--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "true")
	c.WaitDelay = probeWaitDelay
	out, err := c.CombinedOutput()
	if err != nil {
		if why := strings.TrimSpace(string(out)); why != "" {
			return fmt.Errorf("%w: %s", err, why)
		}
	}
	return err
}

// checkerBwrapCopyDir is where the private copy lives: the daemon's own home, never /tmp (which may be
// mounted noexec, and is shared).
var checkerBwrapCopyDir = func() (string, error) {
	home, err := Home(os.Getenv)
	if err != nil {
		return "", err
	}
	return filepath.Abs(filepath.Join(home, "bin"))
}

// bwrapChoice remembers, per system bubblewrap and its digest, what the probes decided, so a check
// runs them once per daemon and not on every check; an updated bubblewrap is probed again.
type bwrapChoice int

const (
	choiceSystem bwrapChoice = iota + 1
	choiceCopy
	choiceNone
)

var (
	bwrapChoicesMu sync.Mutex
	bwrapChoices   = map[string]bwrapChoice{}
)

// checkerBwrap returns the bubblewrap the checker mount runs as its outer sandbox.
func checkerBwrap(system string) (string, error) {
	key := system
	if digest, err := fileDigest(system); err == nil {
		key += "@" + digest
	}
	bwrapChoicesMu.Lock()
	known := bwrapChoices[key]
	bwrapChoicesMu.Unlock()
	switch known {
	case choiceSystem, choiceNone:
		return system, nil
	case choiceCopy:
		// The copy is verified against the system bubblewrap again on every use.
		if dir, err := checkerBwrapCopyDir(); err == nil {
			if copyPath, err := stageBwrapCopy(system, dir); err == nil {
				return copyPath, nil
			}
		}
	}
	got, choice := probeCheckerBwrap(system)
	bwrapChoicesMu.Lock()
	bwrapChoices[key] = choice
	bwrapChoicesMu.Unlock()
	return got, nil
}

func probeCheckerBwrap(system string) (string, bwrapChoice) {
	systemErr := nestedProbe(system, system)
	if systemErr == nil {
		return system, choiceSystem
	}
	dir, err := checkerBwrapCopyDir()
	if err == nil {
		var copyPath string
		if copyPath, err = stageBwrapCopy(system, dir); err == nil {
			if err = nestedProbe(copyPath, system); err == nil {
				return copyPath, choiceCopy
			}
		}
	}
	slog.Warn(noNestingWarning, "system", systemErr, "private_copy", err)
	return system, choiceNone
}

// stageBwrapCopy copies the system bubblewrap (its real file, not a link) into dir as
// bwrap-<digest>, unless that exact copy is already there. The name carries the digest, so an
// updated bubblewrap gets a new copy at once and an old one is never run. dir must be a real
// directory owned by this user and closed to others; it is created mode 0700 when missing.
func stageBwrapCopy(system, dir string) (string, error) {
	real, err := filepath.EvalSymlinks(system)
	if err != nil {
		return "", err
	}
	want, err := fileDigest(real)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if err := privateDir(dir); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, "bwrap-"+want[:16])
	if got, err := fileDigest(dst); err == nil && got == want {
		if st, err := os.Lstat(dst); err == nil && st.Mode().IsRegular() {
			return dst, nil
		}
	}
	src, err := os.Open(real)
	if err != nil {
		return "", err
	}
	defer src.Close()
	tmp, err := os.CreateTemp(dir, ".bwrap-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, src); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Chmod(0o500); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	if got, err := fileDigest(tmp.Name()); err != nil || got != want {
		return "", fmt.Errorf("the copy of %s does not match it", real)
	}
	if err := os.Rename(tmp.Name(), dst); err != nil {
		return "", err
	}
	return dst, nil
}

// privateDir refuses a directory that is a link, belongs to someone else, or that others can write.
func privateDir(dir string) error {
	st, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		return fmt.Errorf("%s is not a directory", dir)
	}
	if st.Mode().Perm()&0o022 != 0 {
		return fmt.Errorf("%s can be written by others", dir)
	}
	if !ownedByCaller(st) {
		return fmt.Errorf("%s belongs to another user", dir)
	}
	return nil
}

// CheckerNestCheck runs inner inside the real checker mount (checkerMountArgv: the same
// bubblewrap, seccomp filter and mounts a check gets) on a throwaway workspace, and reports which
// outer bubblewrap carried it. With no inner it runs the system bubblewrap nested, the way the
// checked CLIs do. The release proof calls it through the installed app (`controlrod
// checker-nest-check`), so it sees the app's AppArmor profile.
func CheckerNestCheck(inner []string) (outer string, usedCopy bool, output string, err error) {
	system, err := exec.LookPath("bwrap")
	if err != nil {
		return "", false, "", errors.New("bubblewrap is not installed")
	}
	if len(inner) == 0 {
		inner = []string{system, "--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "true"}
	}
	root, err := os.MkdirTemp("", "controlrod-nest-")
	if err != nil {
		return "", false, "", err
	}
	defer os.RemoveAll(root)
	ws := &Workspace{Dir: filepath.Join(root, "work"), Scratch: filepath.Join(root, "scratch"), Deliverables: filepath.Join(root, "deliverables")}
	for _, d := range []string{ws.Dir, ws.Deliverables} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return "", false, "", err
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	c := exec.CommandContext(ctx, inner[0], inner[1:]...)
	c.WaitDelay = probeWaitDelay
	argv, err := checkerMountArgv(c, ws)
	if ws.Seccomp != nil {
		defer ws.Seccomp.Close()
	}
	if err != nil {
		return "", false, "", err
	}
	outer = argv[0]
	c.Path, c.Args, c.Dir = argv[0], argv, ws.Dir
	out, err := c.CombinedOutput()
	output = strings.TrimSpace(string(out))
	if err != nil {
		return outer, outer != system, output, fmt.Errorf("%s inside the checker sandbox failed: %v", inner[0], err)
	}
	return outer, outer != system, output, nil
}
