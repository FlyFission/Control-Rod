//go:build !windows

package tui

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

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

// runShell opens the person's own shell ($SHELL, else /bin/sh) in dir on a terminal of its own and
// passes the keyboard through to it untouched, Ctrl+C included, until it exits. The control room's
// keyboard reader keeps reading (it cannot be paused mid-read), so its bytes arrive on keys.
func runShell(ctx context.Context, dir string, in, out *os.File, typed []byte, keys <-chan []byte, winch <-chan os.Signal) error {
	sh := os.Getenv("SHELL")
	if sh == "" {
		sh = "/bin/sh"
	}
	return runInTerminal(ctx, []string{sh}, dir, "shell", in, out, typed, keys, winch)
}

// runInTerminal runs argv in dir on a terminal of its own, with the keyboard passed through
// untouched until it exits. what names it on the banner and in the window title ("shell", or the
// agent's name), so it is never mistaken for the terminal on its own.
func runInTerminal(ctx context.Context, argv []string, dir, what string, in, out *os.File, typed []byte, keys <-chan []byte, winch <-chan os.Signal) error {
	cmd := exec.CommandContext(ctx, argv[0], argv[1:]...)
	if dir != "" {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			cmd.Dir = dir
		}
	}
	cmd.Env = append(os.Environ(), "CONTROLROD_SESSION=1")
	size := &pty.Winsize{Cols: 80, Rows: 24}
	if rows, cols, err := pty.Getsize(out); err == nil && cols > 0 {
		size = &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}
	}
	// Every key goes to the shell as typed: no echo, no line editing, no signals of our own.
	// The terminal's whole mode is saved first and put back when the shell ends (or fails to
	// start): raw also turns off output processing and signal keys, which the control room's own
	// key mode does not set again.
	if saved, err := sttyOutput(in, "-g"); err == nil && saved != "" {
		defer func() { _, _ = sttyOutput(in, saved) }()
	}
	_, _ = sttyOutput(in, "raw", "-echo")
	where := cmd.Dir
	if where == "" {
		where, _ = os.Getwd()
	}
	// The window title and a banner say this is inside Control Rod, and how to get back.
	back := "type exit"
	if what != "shell" {
		back = "quit " + what
	}
	fmt.Fprintf(out, "\x1b]0;Control Rod · %s · %s to return\x07", what, back)
	fmt.Fprintf(out, "\r\n\x1b[7m Control Rod \x1b[0m %s in %s. When you %s, the control room comes back.\r\n\r\n", what, where, back)
	defer fmt.Fprint(out, "\x1b]0;Control Rod\x07")
	f, err := pty.StartWithSize(cmd, size)
	if err != nil {
		return err
	}
	if len(typed) > 0 {
		_, _ = f.Write(typed)
	}
	// The shell's output goes to the screen until the shell ends and its last output is drained;
	// after that nothing more is written, so a late write cannot land on the redrawn control room.
	var mu sync.Mutex
	stopped := false
	copied := make(chan struct{})
	go func() {
		defer close(copied)
		buf := make([]byte, 32*1024)
		for {
			n, err := f.Read(buf)
			if n > 0 {
				mu.Lock()
				if !stopped {
					_, _ = out.Write(buf[:n])
				}
				mu.Unlock()
			}
			if err != nil {
				return
			}
		}
	}()
	finish := func() {
		// The read ends once the shell's side closes and its output is read. A child left running
		// in the background can hold it open, so the wait is short.
		select {
		case <-copied:
		case <-time.After(500 * time.Millisecond):
		}
		mu.Lock()
		stopped = true
		mu.Unlock()
		_ = f.Close()
	}
	done := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(done)
	}()
	for {
		select {
		case <-done:
			finish()
			return nil
		case b, ok := <-keys:
			if !ok {
				_ = cmd.Process.Signal(syscall.SIGHUP)
				<-done
				finish()
				return nil
			}
			_, _ = f.Write(b)
		case <-winch:
			if rows, cols, err := pty.Getsize(out); err == nil && cols > 0 {
				_ = pty.Setsize(f, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
			}
		}
	}
}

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
