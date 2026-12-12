//go:build windows

package tui

import (
	"context"
	"errors"
	"os"
	"os/exec"
)

func terminalSize(*os.File) (int, int, bool) { return 0, 0, false }
func notifyResize(chan os.Signal)            {}
func stopResize(chan os.Signal)              {}

func runShell(context.Context, string, *os.File, *os.File, []byte, <-chan []byte, <-chan os.Signal) error {
	return errors.New("not on Windows yet")
}

func openBrowser(url string) error {
	if url == "" {
		return errors.New("no address")
	}
	return exec.Command("cmd", "/c", "start", "", url).Start()
}

func runInTerminal(context.Context, []string, string, string, *os.File, *os.File, []byte, <-chan []byte, <-chan os.Signal) error {
	return errors.New("not on Windows yet")
}
