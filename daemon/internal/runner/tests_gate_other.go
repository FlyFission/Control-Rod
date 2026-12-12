//go:build !unix

package runner

import (
	"context"
	"io"
	"os/exec"
)

func newTestFence(string, *SandboxPolicy, SandboxPaths) (TestFence, error) {
	return nil, errNoTestFence
}

func runFenced(context.Context, *exec.Cmd, io.Writer) (int, error) { return -1, errNoTestFence }
