package tui

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"time"
	"unicode/utf8"
)

// DefaultRefreshInterval controls interactive telemetry polling.
const DefaultRefreshInterval = 10 * time.Second

// Config configures a Control Room TUI session.
type Config struct {
	APIURL          string
	Token           string
	Demo            bool
	Once            bool
	InitialLevel    ViewLevel
	NoColor         bool
	Width           int
	Height          int
	RefreshInterval time.Duration
	DefaultRepo     string
	// AppURL is the address the [o] key opens in the browser (the web app).
	AppURL string
	// Keys, when set, is where the keyboard's bytes come from instead of reading in: the coding
	// session (session_unix.go) owns the keyboard and hands it over while the control room is open.
	Keys <-chan []byte
	// QuitLabel names what [q] does; empty means "Quit". Opened from a coding session, q goes back to the agent.
	QuitLabel string

	// Optional hooks for dependency injection in tests and custom embeds.
	Fetcher    func(ctx context.Context) PlantSnapshot
	Dispatcher func(ctx context.Context, repoPath, text string) (DispatchResult, error)
	Now        func() time.Time
}

// Run executes either a single-shot snapshot (--once or non-TTY file fallback)
// or an interactive ISA-101 Control Room session reading single keystrokes and
// refreshing on a ticker while cleanly restoring terminal state on exit.
func Run(ctx context.Context, cfg Config, in io.Reader, out io.Writer) error {
	if out == nil {
		out = io.Discard
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}
	level := cfg.InitialLevel
	if level < Level1Overview || level > Level4Governance {
		level = Level2Fleet
	}
	width := cfg.Width
	if width <= 0 {
		width = 120
	}
	height := cfg.Height
	if height <= 0 {
		height = 36
	}
	refresh := cfg.RefreshInterval
	if refresh <= 0 {
		refresh = DefaultRefreshInterval
	}

	fetcher := cfg.Fetcher
	if fetcher == nil {
		if cfg.Demo {
			fetcher = func(_ context.Context) PlantSnapshot {
				return DemoSnapshot(nowFn())
			}
		} else {
			apiURL := cfg.APIURL
			if apiURL == "" {
				apiURL = "http://localhost:7300"
			}
			token := cfg.Token
			fetcher = func(fctx context.Context) PlantSnapshot {
				return FetchSnapshot(fctx, apiURL, token)
			}
		}
	}

	dispatcher := cfg.Dispatcher
	if dispatcher == nil {
		apiURL := cfg.APIURL
		if apiURL == "" {
			apiURL = "http://localhost:7300"
		}
		token := cfg.Token
		dispatcher = func(dctx context.Context, repoPath, text string) (DispatchResult, error) {
			if cfg.Demo {
				return DispatchResult{
					CardID:          "DEMO-CARD",
					ProjectID:       "demo-project",
					ExpectedToStart: false,
				}, nil
			}
			return DispatchPrompt(dctx, apiURL, token, repoPath, text)
		}
	}

	inFile, inIsFile := in.(*os.File)
	inTTY := inIsFile && isTTY(inFile)
	outFile, outIsFile := out.(*os.File)
	outTTY := outIsFile && isTTY(outFile)

	// Detect color mode: disable ANSI if --no-color, NO_COLOR, or non-TTY stdout in --once mode unless explicitly requested.
	colorMode := DetectColorMode(cfg.NoColor, os.Getenv)
	if outIsFile && !outTTY && !cfg.NoColor && os.Getenv("CLICOLOR_FORCE") == "" {
		// Keep clean output when stdout is redirected to a file/pipe unless forced.
		if os.Getenv("FORCE_COLOR") == "" {
			colorMode = ColorNone
		}
	}
	pal := NewPalette(colorMode)

	snap := fetcher(ctx)
	state := NewAppState(snap, pal)
	state.Level = level
	state.Width = width
	state.Height = height
	state.PromptRepo = cfg.DefaultRepo
	if cfg.DefaultRepo != "" {
		state.PromptRepoName = repoName(cfg.DefaultRepo)
	}
	state.QuitLabel = cfg.QuitLabel
	state.Now = nowFn()

	// Graceful non-TTY snapshot mode: --once, nil input, or a non-TTY *os.File stdin (e.g. pipe / CI).
	if cfg.Once || in == nil || (inIsFile && !inTTY) {
		_, err := io.WriteString(out, Render(state))
		return err
	}

	// Interactive TTY setup: put terminal into raw single-key mode and always restore on exit.
	if inTTY {
		restore, err := enableRawTTY(inFile)
		if err == nil {
			defer restore()
		}
	}
	// The alternate screen and the clear before each frame are cursor control, not color: with
	// NO_COLOR (or --no-color) every redraw used to print a whole new frame below the last.
	screen := outTTY && os.Getenv("TERM") != "dumb"
	enterScreen := func() {
		if screen {
			// Alternate screen, cursor hidden.
			_, _ = io.WriteString(out, "\x1b[?1049h\x1b[?25l")
		}
	}
	leaveScreen := func() {
		if screen {
			_, _ = io.WriteString(out, "\x1b[?25h\x1b[?1049l")
		}
	}
	enterScreen()
	defer leaveScreen()

	// The terminal's own width when none was asked for, followed as the window is resized.
	fitWidth := func() {
		if cfg.Width <= 0 && outTTY {
			if cols, _, ok := terminalSize(outFile); ok && cols >= 60 {
				state.Width = cols
			}
		}
	}
	fitWidth()

	draw := func(st AppState) error {
		frame := Render(st)
		if screen {
			frame = "\x1b[H\x1b[2J" + frame
		}
		_, err := io.WriteString(out, frame)
		return err
	}

	if err := draw(state); err != nil {
		return err
	}

	// Raw bytes from the keyboard: parsed into keys for the control room, or passed through
	// untouched to the shell while one is open ([s]).
	var rawCh <-chan []byte = cfg.Keys
	if rawCh == nil {
		ch := make(chan []byte, 64)
		stopRead := make(chan struct{})
		defer close(stopRead)
		go readRaw(in, ch, stopRead)
		rawCh = ch
	}

	winch := make(chan os.Signal, 1)
	notifyResize(winch)
	defer stopResize(winch)

	ticker := time.NewTicker(refresh)
	defer ticker.Stop()

	// unread is the rest of the keyboard read that the key being applied came from.
	var unread []byte
	apply := func(key KeyEvent) (bool, error) {
		state.Now = nowFn()
		var act Action
		state, act = Update(state, key)
		switch act.Kind {
		case ActionQuit:
			return true, nil
		case ActionRefresh:
			state.Snapshot = fetcher(ctx)
			state.StatusToast = "Telemetry refreshed"
		case ActionDispatchPrompt:
			res, err := dispatcher(ctx, act.RepoPath, act.PromptText)
			if err != nil {
				state.StatusToast = "The task could not start: " + err.Error()
			} else {
				state.StatusToast = fmt.Sprintf("Started %s (project %s)", res.CardID, res.ProjectID)
				state.Snapshot = fetcher(ctx)
			}
		case ActionShell:
			if !inTTY || !outTTY {
				state.StatusToast = "A shell needs a terminal"
				break
			}
			leaveScreen()
			// Keys that arrived in the same read as s (a paste, fast typing) belong to the shell.
			typed := append([]byte(nil), unread...)
			unread = nil
			err := runShell(ctx, act.RepoPath, inFile, outFile, typed, rawCh, winch)
			if inTTY {
				_ = setKeyMode(inFile)
			}
			enterScreen()
			fitWidth()
			state.Snapshot = fetcher(ctx)
			if err != nil {
				state.StatusToast = "The shell could not start: " + err.Error()
			} else {
				state.StatusToast = "Back from the shell"
			}
		case ActionCode:
			if !inTTY || !outTTY {
				state.StatusToast = "Coding needs a terminal"
				break
			}
			agent, ok := PickAgent(ctx, cfg.APIURL, cfg.Token, act.RepoPath, os.Getenv, exec.LookPath)
			if !ok {
				state.StatusToast = "No coding agent found. Install Claude Code, Codex or another, then press c"
				break
			}
			leaveScreen()
			typed := append([]byte(nil), unread...)
			unread = nil
			err := runInTerminal(ctx, []string{agent.Bin}, gitTop(act.RepoPath), agent.Name, inFile, outFile, typed, rawCh, winch)
			if inTTY {
				_ = setKeyMode(inFile)
			}
			enterScreen()
			fitWidth()
			state.Snapshot = fetcher(ctx)
			if err != nil {
				state.StatusToast = agent.Name + " could not start: " + err.Error()
			} else {
				state.StatusToast = "Back from " + agent.Name
			}
		case ActionOpenApp:
			if err := openBrowser(cfg.AppURL); err != nil {
				state.StatusToast = "Open " + cfg.AppURL + " in your browser"
			} else {
				state.StatusToast = "Opened " + cfg.AppURL
			}
		case ActionDecisionApprove, ActionDecisionReturn:
			// Accepting or returning needs the person's signature, which the app takes: open the card
			// there rather than say something happened here that did not.
			if err := openBrowser(strings.TrimRight(cfg.AppURL, "/") + "/packages/" + act.PackageID); err != nil {
				state.StatusToast = "Open " + act.PackageID + " in the app to accept or return it"
			} else {
				state.StatusToast = "Opened " + act.PackageID + " in the app: accept or return it there"
			}
		case ActionTriggerScram:
			if err := openBrowser(cfg.AppURL); err != nil {
				state.StatusToast = "SCRAM is in the app: open " + cfg.AppURL
			} else {
				state.StatusToast = "Opened the app: press SCRAM there"
			}
		case ActionExportAuditBundle:
			state.StatusToast = "Run controlrod audit export to write the audit bundle"
		case ActionVerifyChain:
			state.StatusToast = "Run controlrod verify to check the record chain"
		}
		return false, nil
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-winch:
			fitWidth()
			if err := draw(state); err != nil {
				return err
			}
		case <-ticker.C:
			state.Now = nowFn()
			state.Snapshot = fetcher(ctx)
			if err := draw(state); err != nil {
				return err
			}
		case chunk, ok := <-rawCh:
			if !ok {
				return nil
			}
			for len(chunk) > 0 {
				ev, consumed := ParseKeySequence(chunk)
				if consumed <= 0 {
					break
				}
				chunk = chunk[consumed:]
				if ev.Kind == KeyNone {
					continue
				}
				unread = chunk
				quit, err := apply(ev)
				chunk, unread = unread, nil
				if quit || err != nil {
					return err
				}
				if err := draw(state); err != nil {
					return err
				}
			}
		}
	}
}

// ParseKeySequence decodes a single KeyEvent from the start of raw terminal bytes,
// returning the event and number of bytes consumed.
func ParseKeySequence(b []byte) (KeyEvent, int) {
	if len(b) == 0 {
		return KeyEvent{Kind: KeyNone}, 0
	}
	switch b[0] {
	case 0x03:
		return KeyEvent{Kind: KeyCtrlC}, 1
	case '\r', '\n':
		return KeyEvent{Kind: KeyEnter}, 1
	case '\t':
		return KeyEvent{Kind: KeyTab}, 1
	case 0x7f, 0x08:
		return KeyEvent{Kind: KeyBackspace}, 1
	case 0x1b:
		if len(b) >= 3 && b[1] == '[' {
			switch b[2] {
			case 'A':
				return KeyEvent{Kind: KeyUp}, 3
			case 'B':
				return KeyEvent{Kind: KeyDown}, 3
			}
			return KeyEvent{Kind: KeyNone}, 3
		}
		return KeyEvent{Kind: KeyEsc}, 1
	}
	r, size := utf8.DecodeRune(b)
	if r == utf8.RuneError && size == 1 {
		return KeyEvent{Kind: KeyNone}, 1
	}
	return KeyEvent{Kind: KeyRune, Rune: r}, size
}

// readRaw hands each read from the keyboard on as it came.
func readRaw(in io.Reader, out chan<- []byte, stop <-chan struct{}) {
	defer close(out)
	for {
		buf := make([]byte, 4096)
		n, err := in.Read(buf)
		if n > 0 {
			select {
			case out <- buf[:n]:
			case <-stop:
				return
			}
		}
		if err != nil {
			return
		}
	}
}

func isTTY(f *os.File) bool {
	if f == nil {
		return false
	}
	info, err := f.Stat()
	if err != nil {
		return false
	}
	return (info.Mode() & os.ModeCharDevice) != 0
}

// enableRawTTY configures single-key, non-echoing input using standard POSIX stty
// with zero external Go dependencies, returning a restore closure.
// setKeyMode is the control room's own mode: one key at a time, no echo, and Ctrl+C, Ctrl+Z and
// Ctrl+\ arrive as keys rather than signals. As signals they reached the `controlrod` launcher too
// (it shares the terminal), and Ctrl+Z stopped both with the terminal still in this mode and on the
// alternate screen; as keys, Ctrl+C quits through the same path as q and the terminal is restored.
func setKeyMode(f *os.File) error {
	cmd := exec.Command("stty", "-echo", "-icanon", "-isig", "min", "1", "time", "0")
	cmd.Stdin = f
	return cmd.Run()
}

func enableRawTTY(f *os.File) (func(), error) {
	saveCmd := exec.Command("stty", "-g")
	saveCmd.Stdin = f
	savedBytes, err := saveCmd.Output()
	if err != nil {
		return nil, err
	}
	saved := strings.TrimSpace(string(savedBytes))
	if saved == "" {
		return nil, fmt.Errorf("empty stty state")
	}

	if err := setKeyMode(f); err != nil {
		return nil, err
	}

	return func() {
		restoreCmd := exec.Command("stty", saved)
		restoreCmd.Stdin = f
		_ = restoreCmd.Run()
	}, nil
}
