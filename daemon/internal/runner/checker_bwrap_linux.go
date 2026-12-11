//go:build linux

package runner

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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
// nested sandbox works with that, otherwise a refusal that says what to do. Only the checker mount uses
// this; the Grok and OpenCode fences do not nest and keep the system bubblewrap.

// errNoNesting is the refusal when neither bubblewrap can start a sandbox inside a sandbox here.
var errNoNesting = errors.New("bubblewrap can start a sandbox here but not a sandbox inside one, which every check needs " +
	"(each agent sandboxes the commands it runs). Run Control Rod from the app installed from the .deb, " +
	"which can start them on Ubuntu 24.04 and later")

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
	return filepath.Join(home, "bin"), nil
}

// checkerBwrap returns the bubblewrap the checker mount runs as its outer sandbox.
func checkerBwrap(system string) (string, error) {
	if err := nestedProbe(system, system); err == nil {
		return system, nil
	}
	dir, err := checkerBwrapCopyDir()
	if err != nil {
		return "", fmt.Errorf("%w (%v)", errNoNesting, err)
	}
	copyPath, err := stageBwrapCopy(system, dir)
	if err != nil {
		return "", fmt.Errorf("%w (the private copy could not be made: %v)", errNoNesting, err)
	}
	if err := nestedProbe(copyPath, system); err != nil {
		return "", fmt.Errorf("%w (%v)", errNoNesting, err)
	}
	return copyPath, nil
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
