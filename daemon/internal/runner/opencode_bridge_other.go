//go:build !unix

package runner

import (
	"fmt"
	"io"
)

// OpenCodeBridgeMain: the bridge fences OpenCode Go with macOS Seatbelt only.
func OpenCodeBridgeMain(_ []string, _, stderr io.Writer) int {
	fmt.Fprintln(stderr, "opencode-bridge: OpenCode Go is fenced with macOS Seatbelt only")
	return 2
}
