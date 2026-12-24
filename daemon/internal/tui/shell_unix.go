//go:build !windows

package tui

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"

	"github.com/creack/pty"
)

// terminalSize is the terminal's columns and rows.
func terminalSize(f *os.File) (int, int, bool) {
	rows, cols, err := pty.Getsize(f)
	if err != nil || cols <= 0 {
		return 0, 0, false
	}
	return cols, rows, true
}

func notifyResize(ch chan os.Signal) { signal.Notify(ch, syscall.SIGWINCH) }
func stopResize(ch chan os.Signal)   { signal.Stop(ch) }

// openBrowser opens url with the system's own opener.
func openBrowser(url string) error {
	if url == "" {
		return fmt.Errorf("no address")
	}
	// The launcher's own choice (scripts/cr.mjs openUrl): open on a Mac, wslview on WSL (xdg-open
	// there often opens nothing), else xdg-open. Its exit status says whether it opened.
	name := ""
	switch {
	case runtime.GOOS == "darwin":
		name = "open"
	default:
		for _, n := range []string{"wslview", "xdg-open"} {
			if _, err := exec.LookPath(n); err == nil {
				name = n
				break
			}
		}
	}
	if name == "" {
		return fmt.Errorf("no browser opener here")
	}
	return exec.Command(name, url).Run()
}

// sttyOutput runs stty on the terminal in and returns what it printed, trimmed.
func sttyOutput(in *os.File, args ...string) (string, error) {
	c := exec.Command("stty", args...)
	c.Stdin = in
	b, err := c.Output()
	return strings.TrimSpace(string(b)), err
}
