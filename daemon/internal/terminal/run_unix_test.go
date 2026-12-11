//go:build !windows

package terminal

import (
	"bytes"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

// syncBuffer is a bytes.Buffer safe to read while the terminal writes to it.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func shCommand(t *testing.T) *exec.Cmd {
	t.Helper()
	cmd := exec.Command("/bin/sh")
	cmd.Dir = t.TempDir()
	cmd.Env = []string{"PATH=/usr/bin:/bin", "PS1=$ ", "TERM=dumb"}
	return cmd
}

func send(w io.Writer, input string) {
	fmt.Fprintf(w, "{\"i\":%q}\n", input)
}

func waitFor(t *testing.T, out *syncBuffer, want string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if strings.Contains(out.String(), want) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("output never showed %q; got:\n%s", want, out.String())
}

func TestRunEchoesAndReturnsExitCode(t *testing.T) {
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	done := make(chan int, 1)
	go func() {
		code, err := Run(shCommand(t), 80, 24, inR, out, nil)
		if err != nil {
			t.Error(err)
		}
		done <- code
	}()
	send(inW, "echo marker-$((40+2))\n")
	waitFor(t, out, "marker-42")
	send(inW, "exit 7\n")
	select {
	case code := <-done:
		if code != 7 {
			t.Errorf("exit code %d, want 7", code)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("shell did not exit")
	}
	_ = inW.Close()
}

func TestRunAppliesResize(t *testing.T) {
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	done := make(chan struct{})
	go func() {
		_, _ = Run(shCommand(t), 80, 24, inR, out, nil)
		close(done)
	}()
	fmt.Fprintln(inW, `{"r":[123,45]}`)
	time.Sleep(100 * time.Millisecond)
	send(inW, "stty size\n")
	waitFor(t, out, "45 123")
	_ = inW.Close()
	<-done
}

func TestRunRefusesBadSize(t *testing.T) {
	if _, err := Run(shCommand(t), 0, 0, strings.NewReader(""), io.Discard, nil); err == nil {
		t.Error("a 0x0 terminal was accepted")
	}
}

func TestClosingInputEndsEverythingTheShellStarted(t *testing.T) {
	old := Grace
	Grace = 500 * time.Millisecond
	t.Cleanup(func() { Grace = old })
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	done := make(chan struct{})
	go func() {
		_, _ = Run(shCommand(t), 80, 24, inR, out, nil)
		close(done)
	}()
	// One job ignores the hang-up; the other is an ordinary background job.
	send(inW, "nohup sleep 397 >/dev/null 2>&1 &\n")
	send(inW, "sleep 398 &\n")
	// The quotes keep the terminal's echo of the typed line from matching: only the command's output does.
	send(inW, "echo st''arted\n")
	waitFor(t, out, "started")
	_ = inW.Close()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Run did not return after input closed")
	}
	if b, _ := exec.Command("pgrep", "-f", "sleep 39[78]").Output(); len(bytes.TrimSpace(b)) > 0 {
		t.Errorf("processes outlived the terminal: %s", b)
	}
}

// A shell that is not reading cannot hold up the end of the terminal: after a paste far larger
// than the terminal's buffer, closing input still ends the shell.
func TestClosingInputEndsAShellThatIsNotReading(t *testing.T) {
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = Run(shCommand(t), 80, 24, inR, out, nil)
	}()
	send(inW, "stty -echo; echo re''ady; sleep 30\n")
	waitFor(t, out, "ready")
	chunk := strings.Repeat("x", 64*1024)
	for i := 0; i < 40; i++ {
		send(inW, chunk)
	}
	_ = inW.Close()
	select {
	case <-done:
	case <-time.After(Grace + 5*time.Second):
		t.Fatal("the terminal did not end after its input closed")
	}
}

// A shell that ignores the hang-up is killed once Grace has passed, with what it runs.
func TestAShellIgnoringTheHangUpIsKilledAfterGrace(t *testing.T) {
	old := Grace
	Grace = 500 * time.Millisecond
	t.Cleanup(func() { Grace = old })
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = Run(shCommand(t), 80, 24, inR, out, nil)
	}()
	send(inW, "trap '' HUP; echo tr''apped; sleep 396\n")
	waitFor(t, out, "trapped")
	_ = inW.Close()
	select {
	case <-done:
	case <-time.After(Grace + 5*time.Second):
		t.Fatal("a shell ignoring SIGHUP kept the terminal open")
	}
	if b, _ := exec.Command("pgrep", "-f", "sleep 396").Output(); len(bytes.TrimSpace(b)) > 0 {
		t.Errorf("processes outlived the terminal: %s", b)
	}
}

// Quit ends the terminal even while input is backed up and stdin is not being read.
func TestQuitEndsATerminalWhoseInputIsBackedUp(t *testing.T) {
	inR, inW := io.Pipe()
	out := &syncBuffer{}
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = Run(shCommand(t), 80, 24, inR, out, quit)
	}()
	send(inW, "stty -echo; echo re''ady; sleep 30\n")
	waitFor(t, out, "ready")
	go func() {
		for i := 0; i < writeQueue*4; i++ {
			send(inW, strings.Repeat("y", 4096))
		}
	}()
	time.Sleep(300 * time.Millisecond)
	close(quit)
	select {
	case <-done:
	case <-time.After(Grace + 5*time.Second):
		t.Fatal("quit did not end the terminal")
	}
	_ = inW.Close()
}

// End, then Start again at once: the system may give the new terminal the old one's name, and
// the end of the old shell must not take the new shell for one of its own.
func TestANewShellOnAReusedTerminalOutlivesTheOldOnesEnd(t *testing.T) {
	old := Grace
	Grace = 500 * time.Millisecond
	t.Cleanup(func() { Grace = old })
	for round := 0; round < 3; round++ {
		inA, inAW := io.Pipe()
		outA := &syncBuffer{}
		doneA := make(chan struct{})
		go func() {
			_, _ = Run(shCommand(t), 80, 24, inA, outA, nil)
			close(doneA)
		}()
		send(inAW, "echo fir''st\n")
		waitFor(t, outA, "first")
		_ = inAW.Close()
		// Start the second just after the first's terminal closes, while the first is still ending.
		time.Sleep(50 * time.Millisecond)
		inB, inBW := io.Pipe()
		outB := &syncBuffer{}
		doneB := make(chan struct{})
		go func() {
			_, _ = Run(shCommand(t), 80, 24, inB, outB, nil)
			close(doneB)
		}()
		send(inBW, "echo seco''nd\n")
		waitFor(t, outB, "second")
		select {
		case <-doneA:
		case <-time.After(10 * time.Second):
			t.Fatal("the first terminal did not end")
		}
		// Past the first one's grace, the second still answers.
		time.Sleep(2 * Grace)
		select {
		case <-doneB:
			t.Fatalf("round %d: the second shell ended with the first; output:\n%s", round, outB.String())
		default:
		}
		send(inBW, "echo sti''ll\n")
		waitFor(t, outB, "still")
		_ = inBW.Close()
		<-doneB
	}
}
