//go:build !unix

package runner

import (
	"fmt"
	"io"
)

// GrokBridgeMain: the bridge fences Grok with macOS Seatbelt or Linux bubblewrap only.
func GrokBridgeMain(_ []string, _, stderr io.Writer) int {
	fmt.Fprintln(stderr, "grok-bridge: Grok CLI is fenced with macOS Seatbelt or Linux bubblewrap only")
	return 2
}

// GrokRelayMain exists on Linux only.
func GrokRelayMain(_ []string) int { return 2 }

func grokFenceCheck() error {
	return refuse("Control Rod fences Grok CLI on macOS and Linux only.")
}

// OpencodeBridgeMain: the bridge fences OpenCode with macOS Seatbelt or Linux bubblewrap only.
func OpencodeBridgeMain(_ []string, _, stderr io.Writer) int {
	fmt.Fprintln(stderr, "opencode-bridge: OpenCode is fenced with macOS Seatbelt or Linux bubblewrap only")
	return 2
}
