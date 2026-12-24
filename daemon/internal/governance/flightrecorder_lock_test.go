package governance

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// The child holds the OS lock with half a valid new record on disk and waits
// for the parent to release it. A separate-process verifier must wait rather
// than falsely report truncation or silently accept an incomplete tail.
func TestFlightRecorderVerifyAcrossProcesses(t *testing.T) {
	if path := os.Getenv("CONTROLROD_TEST_FLIGHT_LOCK_CHILD"); path != "" {
		f, info, err := openLockedFlightLog(path, true)
		if err != nil {
			t.Fatal(err)
		}
		defer closeLockedFlightLog(f)
		source := path + ".source"
		data, err := os.ReadFile(source)
		if err != nil {
			t.Fatal(err)
		}
		tail := data[info.Size():]
		if len(tail) < 2 {
			t.Fatal("missing fixture event")
		}
		if _, err := f.Seek(0, io.SeekEnd); err != nil {
			t.Fatal(err)
		}
		split := len(tail) / 2
		if _, err := f.Write(tail[:split]); err != nil {
			t.Fatal(err)
		}
		fmt.Println("partial")
		var release [1]byte
		if _, err := io.ReadFull(os.Stdin, release[:]); err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write(tail[split:]); err != nil {
			t.Fatal(err)
		}
		if err := f.Sync(); err != nil {
			t.Fatal(err)
		}
		anchor, err := readAnchor(source)
		if err != nil || anchor == nil {
			t.Fatalf("fixture anchor: %v", err)
		}
		if err := writeAnchor(path, *anchor); err != nil {
			t.Fatal(err)
		}
		return
	}

	path := filepath.Join(t.TempDir(), "flight.jsonl")
	source := path + ".source"
	fr, err := OpenFlightRecorder(FlightRecorderConfig{Path: source})
	if err != nil {
		t.Fatal(err)
	}
	ev := FlightEvent{SessionID: "s", Actor: "a", Kind: EventToolCall}
	if _, err := fr.Append(ev); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"", ".head"} {
		data, err := os.ReadFile(source + suffix)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path+suffix, data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := fr.Append(ev); err != nil {
		t.Fatal(err)
	}

	cmd := exec.Command(os.Args[0], "-test.run=^TestFlightRecorderVerifyAcrossProcesses$")
	cmd.Env = append(os.Environ(), "CONTROLROD_TEST_FLIGHT_LOCK_CHILD="+path)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = stdin.Close(); _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	scanner := bufio.NewScanner(stdout)
	if !scanner.Scan() || scanner.Text() != "partial" {
		t.Fatalf("child did not write partial fixture: %q, %v", scanner.Text(), scanner.Err())
	}

	done := make(chan error, 1)
	started := make(chan struct{})
	go func() {
		close(started)
		ver, err := VerifyChain(path)
		if err == nil && (!ver.Valid || !ver.Anchored || ver.EventCount != 2) {
			err = fmt.Errorf("expected complete anchored 2-event chain, got %+v", ver)
		}
		done <- err
	}()
	<-started
	select {
	case err := <-done:
		t.Errorf("verifier returned while another process held a partial write: %v", err)
		return
	case <-time.After(50 * time.Millisecond):
	}
	if _, err := stdin.Write([]byte{1}); err != nil {
		t.Fatal(err)
	}
	if err := stdin.Close(); err != nil {
		t.Fatal(err)
	}
	// Drain test output before Wait; this also reports child failures.
	output, err := io.ReadAll(stdout)
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatalf("writer child: %v %s", err, output)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("verifier did not return after writer completed")
	}
}
