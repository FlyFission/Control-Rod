//go:build windows

package tui

import (
	"errors"
	"os"
	"os/exec"
)

func terminalSize(*os.File) (int, int, bool) { return 0, 0, false }
func notifyResize(chan os.Signal)            {}
func stopResize(chan os.Signal)              {}

func openBrowser(url string) error {
	if url == "" {
		return errors.New("no address")
	}
	return exec.Command("cmd", "/c", "start", "", url).Start()
}

// StartSession is not built for Windows yet.
func StartSession([]string, string, string, int, int) (*Session, error) {
	return nil, errors.New("not on Windows yet")
}

func sessionTerminalMode(*os.File) func() { return func() {} }
