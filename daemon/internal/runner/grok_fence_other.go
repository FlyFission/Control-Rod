//go:build unix && !darwin && !linux

package runner

import "errors"

func platformGrokFence(*grokBridgeConfig) (grokFence, error) {
	return nil, errors.New("Grok CLI is fenced with macOS Seatbelt or Linux bubblewrap only")
}

// GrokRelayMain exists on Linux only.
func GrokRelayMain(_ []string) int { return 2 }

func grokFenceCheck() error {
	return refuse("Control Rod fences Grok CLI on macOS and Linux only.")
}
