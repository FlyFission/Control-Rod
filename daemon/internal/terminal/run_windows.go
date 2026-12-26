//go:build windows

package terminal

import (
	"errors"
	"io"
	"os/exec"
)

// Run is not available on Windows yet: Control Rod's daemon runs on macOS and Linux.
func Run(cmd *exec.Cmd, cols, rows int, in io.Reader, out io.Writer, quit <-chan struct{}) (int, error) {
	return 1, errors.New("the card terminal runs on macOS and Linux only for now")
}

// Supported reports whether this system can run a card terminal.
func Supported() bool { return false }
