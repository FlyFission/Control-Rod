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
	tuiUsage         = "usage: controlrod tui [--api URL] [--token TOKEN] [--demo] [--once] [--level 1|2|3|4] [--no-color] [--width N]"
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
	fs.SetOutput(errOut)
	apiFlag := fs.String("api", "", "Control Rod API base URL (default CONTROLROD_API_URL or http://127.0.0.1:7300)")
	tokenFlag := fs.String("token", "", "API bearer token (default ~/.controlrod/cli.token or CONTROLROD_HOME/cli.token)")
	demo := fs.Bool("demo", false, "render [SAMPLE DATA] across all four ISA-101 views without calling the live API")
	once := fs.Bool("once", false, "render a single non-interactive frame and exit")
	levelNum := fs.Int("level", int(tui.Level2Fleet), "initial ISA-101 view level (1=Overview, 2=Fleet, 3=Decision, 4=Governance)")
	noColor := fs.Bool("no-color", false, "disable ANSI colors")
	width := fs.Int("width", 0, "terminal width in columns (0 fits the terminal, else 120)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(errOut, "unexpected arguments: %s\n%s\n", strings.Join(fs.Args(), " "), tuiUsage)
		return 2
	}
	if *levelNum < int(tui.Level1Overview) || *levelNum > int(tui.Level4Governance) {
		fmt.Fprintf(errOut, "invalid --level %d: must be 1, 2, 3, or 4\n", *levelNum)
		return 2
	}
	if *width < 0 {
		fmt.Fprintf(errOut, "invalid --width %d: must be >= 0\n", *width)
		return 2
	}

	apiURL := resolveTUIAPIURL(*apiFlag, getenv)
	token := strings.TrimSpace(*tokenFlag)
	if token == "" {
		token = readCLIToken(getenv)
	}

	defaultRepo, _ := os.Getwd()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer stop()

	cfg := tui.Config{
		APIURL:       apiURL,
		Token:        token,
		Demo:         *demo,
		Once:         *once,
		InitialLevel: tui.ViewLevel(*levelNum),
		NoColor:      *noColor,
		Width:        *width,
		DefaultRepo:  defaultRepo,
		AppURL:       appURL(apiURL, getenv),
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
