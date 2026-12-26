// Package terminal runs one interactive shell on a pseudo-terminal for the card terminal.
//
// The control plane starts `controlrod pty` and talks to it over pipes: it writes one JSON message per
// line to stdin, and reads the terminal's raw output from stdout. The shell is the person's own login
// shell, started in the folder the control plane names; it is not an agent run and is not sandboxed.
//
// Messages on stdin:
//
//	{"i":"text"}        keystrokes or a paste, written to the terminal as they are
//	{"r":[cols,rows]}   the terminal was resized
//
// When stdin closes (the control plane closed the terminal or stopped), the whole process group is
// hung up, then killed after a short grace, so no shell or job it started is left running.
package terminal

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
)

// Message is one line the control plane writes to the helper's stdin.
type Message struct {
	Input  *string `json:"i,omitempty"`
	Resize []int   `json:"r,omitempty"`
}

// MaxLine is the longest message line read from stdin. The API caps one input at 256 KB, which
// JSON escaping can grow to about 1.5 MB, so this leaves room; a longer line ends the read rather
// than being buffered without end.
const MaxLine = 8 << 20

// Size bounds what a resize may ask for.
const (
	MinSize = 2
	MaxCols = 1000
	MaxRows = 500
)

// ValidSize reports whether cols and rows are a terminal size the helper accepts.
func ValidSize(cols, rows int) bool {
	return cols >= MinSize && rows >= MinSize && cols <= MaxCols && rows <= MaxRows
}

// Shell picks the person's login shell: $SHELL when it is an absolute path to an executable file,
// otherwise the first of zsh, bash and sh that exists.
func Shell(env func(string) string) string {
	if s := env("SHELL"); filepath.IsAbs(s) && executable(s) {
		return s
	}
	for _, s := range []string{"/bin/zsh", "/bin/bash", "/bin/sh"} {
		if executable(s) {
			return s
		}
	}
	return "/bin/sh"
}

func executable(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode()&0o111 != 0
}

// Command builds the shell command for dir: a login shell, so the person's PATH and profile apply.
func Command(shell, dir string) (*exec.Cmd, error) {
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("the folder must be an absolute path: %q", dir)
	}
	info, err := os.Stat(dir)
	if err != nil {
		return nil, fmt.Errorf("the folder cannot be opened: %w", err)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("not a folder: %s", dir)
	}
	cmd := exec.Command(shell, "-l")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	return cmd, nil
}

// ReadMessages reads stdin messages and hands each to handle until stdin ends. A line that is not a
// message is skipped; a line longer than MaxLine ends the read with an error.
func ReadMessages(r io.Reader, handle func(Message)) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), MaxLine)
	for sc.Scan() {
		var m Message
		if err := json.Unmarshal(sc.Bytes(), &m); err != nil {
			continue
		}
		handle(m)
	}
	if err := sc.Err(); err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}
