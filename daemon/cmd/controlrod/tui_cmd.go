package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/flyfission/control-rod/daemon/internal/tui"
)

const (
	defaultTUIAPIURL = "http://127.0.0.1:7300"
	tuiUsage         = "usage: controlrod tui [--api URL] [--token TOKEN] [--demo] [--once] [--view chat|code] [--level 1|2|3|4] [--no-color] [--width N]"
)

// runTUICLI runs `controlrod tui`: the ISA-101 Control Room terminal HMI.
func runTUICLI(args []string, in io.Reader, out, errOut io.Writer) int {
	return runTUICLIWithEnv(args, os.Getenv, in, out, errOut)
}

func runTUICLIWithEnv(args []string, getenv func(string) string, in io.Reader, out, errOut io.Writer) int {
	if getenv == nil {
		getenv = os.Getenv
	}
	fs := flag.NewFlagSet("tui", flag.ContinueOnError)
	// Flag's built-in errors repeat raw argument values. Keep secrets and
	// accidental prompt text out of diagnostics and redirected output.
	fs.SetOutput(io.Discard)
	fs.Usage = func() {}
	apiFlag := fs.String("api", "", "Control Rod API base URL (default CONTROLROD_API_URL or http://127.0.0.1:7300)")
	tokenFlag := fs.String("token", "", "Code API bearer token (never used to pair Chat)")
	demo := fs.Bool("demo", false, "render [SAMPLE DATA] across all four ISA-101 views without calling the live API")
	once := fs.Bool("once", false, "render a single non-interactive frame and exit")
	var view string
	var level tui.ViewLevel // Zero means no explicit Code level, including on bare launch.
	fs.Func("view", "initial view: chat or code", func(v string) error {
		if view != "" || (v != "chat" && v != "code") {
			return fmt.Errorf("expected one view")
		}
		view = v
		return nil
	})
	fs.Func("level", "open Code at 1=Overview, 2=Fleet, 3=Decision or 4=Governance", func(v string) error {
		if level != 0 || len(v) != 1 || v[0] < '1' || v[0] > '4' {
			return fmt.Errorf("expected one level")
		}
		level = tui.ViewLevel(v[0] - '0')
		return nil
	})
	noColor := fs.Bool("no-color", false, "disable ANSI colors")
	width := fs.Int("width", 0, "terminal width in columns (0 fits the terminal, else 120)")
	if err := fs.Parse(args); err != nil {
		if err == flag.ErrHelp {
			fmt.Fprintln(out, tuiUsage)
			fmt.Fprintln(out, "Interactive sessions open Chat when CONTROLROD_CHAT=1. Otherwise they open Code.")
			fmt.Fprintln(out, "Use /pair in Chat to enter a one-use code. /chat and /code switch views. /agent starts an agent in Code.")
			fmt.Fprintln(out, "--level selects Code. Piped and --once output stays in Code unless --view chat requests read-only status.")
			fs.SetOutput(out)
			fs.PrintDefaults()
			return 0
		}
		fmt.Fprintln(errOut, "Invalid terminal options. Supply --view chat|code and --level 1..4 at most once each.")
		fmt.Fprintln(errOut, tuiUsage)
		return 2
	}
	if fs.NArg() != 0 {
		fmt.Fprintln(errOut, "unexpected arguments")
		fmt.Fprintln(errOut, tuiUsage)
		return 2
	}
	if level != 0 {
		if view == "chat" {
			fmt.Fprintln(errOut, "--view chat cannot be combined with --level")
			return 2
		}
		view = "code"
	}
	if *width < 0 {
		fmt.Fprintln(errOut, "invalid --width: must be >= 0")
		return 2
	}
	chatEnabled := getenv("CONTROLROD_CHAT") == "1"
	if view == "chat" && !chatEnabled {
		fmt.Fprintln(errOut, "Chat is disabled. Enable the pilot or choose --view code.")
		return 1
	}

	apiURL := resolveTUIAPIURL(*apiFlag, getenv)
	token := ""
	// Explicit read-only Chat has no need to open even the CLI token file.
	if !*demo && !(view == "chat" && (*once || !tui.Interactive(in, out))) {
		token = strings.TrimSpace(*tokenFlag)
		if token == "" {
			token = readCLIToken(getenv)
		}
	}

	defaultRepo, _ := os.Getwd()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer stop()

	cfg := tui.Config{
		APIURL:         apiURL,
		Token:          token,
		Demo:           *demo,
		Once:           *once,
		InitialLevel:   level,
		InitialView:    view,
		ChatEnabled:    chatEnabled,
		ChatAccessible: chatEnabled && getenv("CONTROLROD_CHAT_ACCESSIBLE") == "1",
		NoColor:        *noColor,
		Width:          *width,
		DefaultRepo:    defaultRepo,
		AppURL:         appURL(apiURL, getenv),
	}

	if err := tui.Run(ctx, cfg, in, out); err != nil {
		fmt.Fprintln(errOut, err.Error())
		return 1
	}
	return 0
}

func resolveTUIAPIURL(flagVal string, getenv func(string) string) string {
	if v := strings.TrimSpace(flagVal); v != "" {
		return v
	}
	if v := strings.TrimSpace(getenv("CONTROLROD_API_URL")); v != "" {
		return v
	}
	if v := strings.TrimSpace(getenv("CONTROLROD_API")); v != "" {
		return v
	}
	return defaultTUIAPIURL
}

// appURL is the web app's address for the [o] key: CONTROLROD_APP_URL, else the API's own address
// with 127.0.0.1 written as localhost (a passkey is bound to the name localhost).
func appURL(apiURL string, getenv func(string) string) string {
	if v := strings.TrimSpace(getenv("CONTROLROD_APP_URL")); v != "" {
		return v
	}
	return strings.Replace(apiURL, "://127.0.0.1", "://localhost", 1)
}

func readCLIToken(getenv func(string) string) string {
	home := strings.TrimSpace(getenv("CONTROLROD_HOME"))
	if home == "" {
		userHome, err := os.UserHomeDir()
		if err != nil || strings.TrimSpace(userHome) == "" {
			return ""
		}
		home = filepath.Join(userHome, ".controlrod")
	}
	raw, err := os.ReadFile(filepath.Join(home, "cli.token"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}
