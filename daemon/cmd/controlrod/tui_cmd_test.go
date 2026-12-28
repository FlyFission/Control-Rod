package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// An in-memory terminal drives the interactive path without launching an
// agent, reading the developer's credentials, or depending on a real TTY.
func TestTUIViewSelection(t *testing.T) {
	t.Setenv("CONTROLROD_CHAT", "1") // injected environment must take priority
	for _, tc := range []struct {
		name, flags             string
		enabled, chat, readonly bool
		exit                    int
	}{
		{"gate off", "", false, false, false, 0},
		{"gated chat", "--view chat", false, false, false, 1},
		{"gated snapshot", "--view chat --once", false, false, false, 1},
		{"default", "", true, true, false, 0},
		{"explicit chat", "--view chat", true, true, false, 0},
		{"explicit code", "--view code", true, false, false, 0},
		{"default snapshot", "--once", true, false, false, 0},
		{"chat snapshot", "--view=chat --once", true, true, true, 0},
		{"code snapshot", "--view=code --once", true, false, false, 0},
		{"overview", "--level 1", true, false, false, 0},
		{"fleet even when default", "--level=2", true, false, false, 0},
		{"decision", "--level 3", true, false, false, 0},
		{"governance", "--level 4", true, false, false, 0},
		{"level with code", "--view code --level 2", true, false, false, 0},
		{"conflict", "--level 2 --view chat", true, false, false, 2},
		{"conflict regardless of gate", "--view=chat --level=1", false, false, false, 2},
		{"unknown", "--view private-input", true, false, false, 2},
		{"empty", "--view=", true, false, false, 2},
		{"missing", "--view", true, false, false, 2},
		{"extra", "--view chat private-input", true, false, false, 2},
		{"duplicate", "--view code --view chat", true, false, false, 2},
		{"duplicate level", "--level 1 --level 2", true, false, false, 2},
		{"invalid level", "--level 0", true, false, false, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			env := func(k string) string {
				if k == "CONTROLROD_CHAT" && tc.enabled {
					return "1"
				}
				return ""
			}
			args := append([]string{"--no-color", "--demo"}, strings.Fields(tc.flags)...)
			exit := runTUICLIWithEnv(args, env, strings.NewReader(""), &stdout, &stderr)
			frame := stdout.String()
			if exit != tc.exit || strings.Contains(stderr.String(), "private-input") {
				t.Fatalf("exit %d stderr %q", exit, stderr.String())
			}
			if exit != 0 {
				if frame != "" || stderr.Len() == 0 {
					t.Fatal("syntax or gate failure entered the room")
				}
				return
			}
			if strings.HasPrefix(strings.TrimSpace(frame), "Chat ·") != tc.chat || strings.Contains(frame, "read only") != tc.readonly || !strings.Contains(frame, "SAMPLE DATA") || strings.Contains(frame, "\x1b") {
				t.Fatalf("wrong initial frame: %q", frame)
			}
			if tc.readonly && strings.Count(frame, "\n") != 1 {
				t.Fatal("read-only output included conversation")
			}
		})
	}
}

func TestTUIReadOnlyChatNeverTouchesCredentials(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("unexpected server call") }))
	defer srv.Close()
	env := func(k string) string {
		switch k {
		case "CONTROLROD_CHAT":
			return "1"
		case "CONTROLROD_API_URL":
			return srv.URL
		case "CONTROLROD_HOME":
			t.Fatal("read CLI home for Chat snapshot")
		}
		return ""
	}
	pipe, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer pipe.Close()
	if _, err = io.WriteString(writer, "private-input\n"); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	for _, in := range []io.Reader{nil, pipe} {
		var out, diagnostic bytes.Buffer
		code := runTUICLIWithEnv([]string{"--view", "chat"}, env, in, &out, &diagnostic)
		if code != 0 || !strings.Contains(out.String(), "read only") || strings.Contains(out.String(), "private-input") || diagnostic.Len() != 0 {
			t.Fatalf("unsafe read-only result %q %q", out.String(), diagnostic.String())
		}
	}
	var diagnostic bytes.Buffer
	output, err := os.CreateTemp(t.TempDir(), "redirect")
	if err != nil {
		t.Fatal(err)
	}
	defer output.Close()
	src := strings.NewReader("private-input\r")
	if code := runTUICLIWithEnv([]string{"--view", "chat"}, env, src, output, &diagnostic); code != 0 || int64(src.Len()) != src.Size() {
		t.Fatal("redirected output entered interactive mode")
	}
}

func TestTUIHelpDescribesDestinations(t *testing.T) {
	var out, stderr bytes.Buffer
	if code := runTUICLI([]string{"--help"}, nil, &out, &stderr); code != 0 {
		t.Fatalf("help exit %d", code)
	}
	for _, word := range []string{"--view chat|code", "--level", "/pair", "/agent", "/chat", "/code", "CONTROLROD_CHAT=1"} {
		if !strings.Contains(out.String(), word) {
			t.Errorf("missing %q", word)
		}
	}
	if !strings.Contains(usage, "--view chat|code") {
		t.Fatal("top-level help is missing view flags")
	}
}
