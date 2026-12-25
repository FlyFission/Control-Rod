package runner

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// helperSleep, set in a child's environment, makes this test binary a stand-in runtime that sleeps
// for the seconds in its last argument. Tests that verify and launch a runtime copy this binary
// rather than the host's sleep, whose behavior can depend on its own name (a multi-call build picks
// the tool from argv[0], and a descriptor launch names it /proc/self/fd/N), so the process under
// test is sure to keep running while it is checked.
const helperSleep = "CONTROLROD_TEST_HELPER_SLEEP"

// helperFakeGrok, set in a child's environment, makes this test binary a scripted Grok ACP agent
// (fakeGrokAgent); helperBridge makes it the daemon's `grok-bridge` command, as the daemon
// binary would be.
const (
	helperFakeGrok = "CONTROLROD_TEST_FAKE_GROK"
	helperBridge   = "CONTROLROD_TEST_GROK_BRIDGE"
)

// testProbe is the fence probe, set on platforms whose tests have one (grok_fence_linux_test.go).
var testProbe func(args []string) int

// fakeOpencodeMain is the scripted OpenCode, set by opencode_bridge_test.go on unix.
var fakeOpencodeMain func(scenario string) int

// fakeCheckerMain is the scripted checker, set by checker_egress_linux_test.go. A checker gets no
// variable of ours, so it is known by its name.
var fakeCheckerMain func() int

func TestMain(m *testing.M) {
	if fakeCheckerMain != nil && filepath.Base(os.Args[0]) == "claude" {
		os.Exit(fakeCheckerMain())
	}
	// Inside the Linux fence the relay starts first and runs the fake agent below it.
	if len(os.Args) > 1 && os.Args[1] == grokRelayCommand {
		os.Exit(GrokRelayMain(os.Args[2:]))
	}
	if testProbe != nil && os.Getenv("CONTROLROD_TEST_PROBE") == "1" {
		os.Exit(testProbe(os.Args[1:]))
	}
	if s := os.Getenv("CONTROLROD_TEST_FAKE_OPENCODE"); s != "" && fakeOpencodeMain != nil {
		os.Exit(fakeOpencodeMain(s))
	}
	if s := os.Getenv(helperFakeGrok); s != "" {
		os.Exit(fakeGrokAgent(s))
	}
	if os.Getenv(helperBridge) == "1" && len(os.Args) > 2 && os.Args[1] == grokBridgeCommand {
		os.Exit(GrokBridgeMain(os.Args[2:], os.Stdout, os.Stderr))
	}
	if os.Getenv(helperBridge) == "1" && len(os.Args) > 2 && os.Args[1] == opencodeBridgeCommand {
		os.Exit(OpencodeBridgeMain(os.Args[2:], os.Stdout, os.Stderr))
	}
	if os.Getenv(helperSleep) == "1" && len(os.Args) > 1 {
		if n, err := strconv.Atoi(os.Args[len(os.Args)-1]); err == nil {
			time.Sleep(time.Duration(n) * time.Second)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// sleepRuntime is a command that runs a copy of this test binary (see verifiedCopy) as a runtime
// sleeping for secs seconds.
func sleepRuntime(path string, secs int) *exec.Cmd {
	cmd := exec.Command(path, strconv.Itoa(secs))
	cmd.Env = append(os.Environ(), helperSleep+"=1")
	return cmd
}
