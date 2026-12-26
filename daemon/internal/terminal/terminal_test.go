package terminal

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidSize(t *testing.T) {
	for _, c := range []struct {
		cols, rows int
		ok         bool
	}{{80, 24, true}, {2, 2, true}, {1000, 500, true}, {1, 24, false}, {80, 1, false}, {1001, 24, false}, {80, 501, false}, {-5, 24, false}} {
		if got := ValidSize(c.cols, c.rows); got != c.ok {
			t.Errorf("ValidSize(%d,%d)=%v, want %v", c.cols, c.rows, got, c.ok)
		}
	}
}

func TestShellPrefersAbsoluteExecutableShell(t *testing.T) {
	dir := t.TempDir()
	sh := filepath.Join(dir, "myshell")
	if err := os.WriteFile(sh, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	env := func(v string) map[string]string { return map[string]string{"SHELL": v} }
	get := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	if got := Shell(get(env(sh))); got != sh {
		t.Errorf("Shell = %q, want %q", got, sh)
	}
	for _, bad := range []string{"", "zsh", filepath.Join(dir, "missing"), dir} {
		got := Shell(get(env(bad)))
		if got == bad || !filepath.IsAbs(got) {
			t.Errorf("SHELL=%q gave %q; want a fallback absolute shell", bad, got)
		}
	}
	notExec := filepath.Join(dir, "plain")
	if err := os.WriteFile(notExec, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := Shell(get(env(notExec))); got == notExec {
		t.Errorf("a non-executable SHELL was used")
	}
}

func TestCommandRefusesBadFolders(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "f")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "relative/dir", filepath.Join(dir, "missing"), file} {
		if _, err := Command("/bin/sh", bad); err == nil {
			t.Errorf("Command accepted %q", bad)
		}
	}
	cmd, err := Command("/bin/sh", dir)
	if err != nil {
		t.Fatal(err)
	}
	if cmd.Dir != dir || len(cmd.Args) != 2 || cmd.Args[1] != "-l" {
		t.Errorf("unexpected command %v in %q", cmd.Args, cmd.Dir)
	}
	if !strings.Contains(strings.Join(cmd.Env, "\n"), "TERM=xterm-256color") {
		t.Errorf("TERM not set")
	}
}

func TestReadMessages(t *testing.T) {
	in := strings.NewReader("{\"i\":\"ls\\n\"}\nnot json\n{\"r\":[100,30]}\n\n{\"i\":\"\"}\n")
	var got []Message
	if err := ReadMessages(in, func(m Message) { got = append(got, m) }); err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("got %d messages, want 3: %+v", len(got), got)
	}
	if got[0].Input == nil || *got[0].Input != "ls\n" {
		t.Errorf("first message = %+v", got[0])
	}
	if len(got[1].Resize) != 2 || got[1].Resize[0] != 100 || got[1].Resize[1] != 30 {
		t.Errorf("second message = %+v", got[1])
	}
	if got[2].Input == nil || *got[2].Input != "" {
		t.Errorf("third message = %+v", got[2])
	}
}

func TestReadMessagesRefusesHugeLine(t *testing.T) {
	huge := "{\"i\":\"" + strings.Repeat("a", MaxLine+10) + "\"}\n"
	if err := ReadMessages(strings.NewReader(huge), func(Message) {}); err == nil {
		t.Error("a line over MaxLine was accepted")
	}
}
