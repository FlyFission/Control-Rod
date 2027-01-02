//go:build darwin

package runner

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// seatbeltFence fences Grok on macOS with the two Seatbelt profiles in grok_bridge.go (measured
// with Grok CLI 1.0.92, change record grok-seat).
type seatbeltFence struct{ cmdProf string }

func platformGrokFence(c *grokBridgeConfig) (grokFence, error) {
	if _, err := os.Stat(grokSeatbeltPath); err != nil {
		return nil, errors.New("Seatbelt (sandbox-exec) is not available, so commands cannot be fenced")
	}
	return &seatbeltFence{cmdProf: grokCommandProfile(c)}, nil
}

const grokSeatbeltPath = "/usr/bin/sandbox-exec"

func seatbeltCmd(profile string, argv []string) *exec.Cmd {
	return exec.Command(grokSeatbeltPath, append([]string{"-p", profile}, argv...)...)
}

func (f *seatbeltFence) Process(c *grokBridgeConfig, argv []string, proxyAddr string) (*exec.Cmd, string, func(), error) {
	_, portS, _ := strings.Cut(proxyAddr, ":")
	port, err := strconv.Atoi(portS)
	if err != nil {
		return nil, "", nil, fmt.Errorf("proxy address %q", proxyAddr)
	}
	return seatbeltCmd(grokProcessProfile(c, argv[0], port), argv), "http://" + proxyAddr, func() {}, nil
}

func (f *seatbeltFence) Command(_ *grokBridgeConfig, argv []string, dir string) *exec.Cmd {
	cmd := seatbeltCmd(f.cmdProf, argv)
	cmd.Dir = dir
	return cmd
}

// grokFenceCheck is what PreflightCLI asks of this platform before a Grok run.
func grokFenceCheck() error {
	if _, err := os.Stat(grokSeatbeltPath); err != nil {
		return refuse("Seatbelt (sandbox-exec) is not available, so Grok CLI cannot be fenced.")
	}
	return nil
}

// GrokRelayMain exists on Linux only.
func GrokRelayMain(_ []string) int { return 2 }

// PrivateLoopback: Seatbelt shares this computer's loopback, so OpenCode's own server gets one port.
func (f *seatbeltFence) PrivateLoopback() bool { return false }

func (f *seatbeltFence) OpencodeProcess(c *opencodeBridgeConfig, argv []string, proxyAddr, mcpAddr string) (*exec.Cmd, string, string, func(), error) {
	port := func(addr string) (int, error) {
		_, s, _ := strings.Cut(addr, ":")
		return strconv.Atoi(s)
	}
	pp, err := port(proxyAddr)
	if err != nil {
		return nil, "", "", nil, fmt.Errorf("proxy address %q", proxyAddr)
	}
	mp, err := port(mcpAddr)
	if err != nil {
		return nil, "", "", nil, fmt.Errorf("tool server address %q", mcpAddr)
	}
	for _, d := range []string{c.DataDir, c.CacheDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, "", "", nil, err
		}
	}
	return seatbeltCmd(opencodeProcessProfile(c, argv[0], pp, mp), argv), "http://" + proxyAddr, "http://" + mcpAddr + "/mcp", func() {}, nil
}
