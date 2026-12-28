package tui

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/x/term"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// setupPollInterval is how often the room asks whether setup was confirmed, while it is not.
const setupPollInterval = 2 * time.Second

// DefaultRefreshInterval controls interactive telemetry polling.
const DefaultRefreshInterval = 10 * time.Second

// Config configures a Control Room TUI session.
type Config struct {
	InitialView    string // "chat" or "code", empty selects the interactive default
	ChatEnabled    bool
	ChatAccessible bool
	ChatClient     *ChatClient
	APIURL         string
	Token          string
	Demo           bool
	// HistoryPath is where sent tasks are kept for Ctrl+R; empty means
	// CONTROLROD_HOME/task-history (none in demo mode).
	HistoryPath     string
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
	// Repos lists the repositories the app can put a task in; the room picks the one it was
	// started in (repo.go). Empty means ask the app, except in the demo or with a Dispatcher of
	// your own, where tasks go to DefaultRepo as given.
	Repos func(ctx context.Context) ([]LocalRepo, error)
	// Setup reports whether setup is confirmed in the app; until it is, the setup box holds the
	// room (setup.go). SetupLink gives the address that opens the app signed in. Empty means ask
	// the app, except in the demo or with a Dispatcher of your own, where nothing is held.
	Setup     func(ctx context.Context) (bool, error)
	SetupLink func(ctx context.Context) (string, error)
	// OpenURL opens an address in the person's browser; empty means the system's own opener.
	OpenURL func(url string) error
	Now     func() time.Time
	// VerifyRecord checks the flight record on this machine (v on the audit level);
	// ExportAudit writes an audit bundle and returns what happened (e).
	VerifyRecord func() AuditCheck
	ExportAudit  func(ctx context.Context) AuditExport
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
	// Height 0 draws every line (a one-shot print); an interactive room fits its window.
	height := cfg.Height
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
			fetcher = NewLiveFetcher(apiURL, cfg.Token, refresh+10*time.Second)
		}
	}

	listRepos := cfg.Repos
	if listRepos == nil && cfg.Dispatcher == nil && !cfg.Demo {
		apiURL := cfg.APIURL
		if apiURL == "" {
			apiURL = "http://localhost:7300"
		}
		hc := &http.Client{Timeout: DefaultClientTimeout}
		listRepos = func(lctx context.Context) ([]LocalRepo, error) {
			return ListLocalRepos(lctx, hc, apiURL, cfg.Token)
		}
	}

	readSetup, setupLink := cfg.Setup, cfg.SetupLink
	if cfg.Dispatcher == nil && !cfg.Demo {
		apiURL := cfg.APIURL
		if apiURL == "" {
			apiURL = "http://localhost:7300"
		}
		hc := &http.Client{Timeout: DefaultClientTimeout}
		if readSetup == nil {
			readSetup = func(sctx context.Context) (bool, error) {
				return FetchSetupConfirmed(sctx, hc, apiURL, cfg.Token)
			}
		}
		if setupLink == nil {
			setupLink = func(sctx context.Context) (string, error) {
				return SignInLink(sctx, hc, apiURL, cfg.Token)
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
	accessible := cfg.ChatEnabled && cfg.ChatAccessible
	colorMode := DetectColorMode(cfg.NoColor || accessible, os.Getenv)
	if outIsFile && !outTTY && !cfg.NoColor && os.Getenv("CLICOLOR_FORCE") == "" {
		// Keep clean output when stdout is redirected to a file/pipe unless forced.
		if os.Getenv("FORCE_COLOR") == "" {
			colorMode = ColorNone
		}
	}
	pal := NewPalette(colorMode)

	// An interactive room draws at once and reads in the background; a one-shot render
	// (--once, a pipe, CI) reads first so it prints real figures.
	interactive := !cfg.Once && Interactive(in, out)
	enabled := cfg.ChatEnabled
	if cfg.InitialView != "" && cfg.InitialView != "code" && cfg.InitialView != "chat" {
		return errors.New("unknown terminal view")
	}
	if cfg.InitialView == "chat" && cfg.InitialLevel != 0 {
		return errors.New("Chat does not accept a Code level")
	}
	if !enabled && cfg.InitialView == "chat" {
		return errors.New("Chat is disabled")
	}
	startChat := cfg.InitialView == "chat" || (enabled && interactive && cfg.InitialView == "" && cfg.InitialLevel == 0 && cfg.QuitLabel == "")
	var snap PlantSnapshot
	if cfg.Demo && cfg.Fetcher == nil {
		// Demo has no network latency. Mark the first frame even if the
		// input pipe closes before the asynchronous poll can run.
		snap = DemoSnapshot(nowFn())
	} else if interactive || startChat {
		snap = loadingSnapshot(nowFn())
	} else {
		snap = fetcher(ctx)
	}
	state := NewAppState(snap, pal)
	if enabled && interactive && !cfg.Demo {
		state.chatExportHome, _ = runner.Home(os.Getenv)
	}
	state.Level = level
	state.Chat = ChatState{Enabled: enabled, Demo: cfg.Demo, Scroll: -1}
	if startChat {
		state.Destination = Chat
		if !interactive {
			_, err := fmt.Fprintln(out, "Chat · "+chatRoute(state.Chat)+" · read only")
			return err
		}
	}
	state.Width = width
	state.Height = height
	state.PromptRepo = cfg.DefaultRepo
	if cfg.DefaultRepo != "" {
		state.PromptRepoName = repoName(cfg.DefaultRepo)
	}
	state.QuitLabel = cfg.QuitLabel
	state.PromptMode = state.Level == Level2Fleet // the room opens ready to type a task
	histPath := cfg.HistoryPath
	if histPath == "" && !cfg.Demo && interactive {
		histPath = defaultHistoryPath()
	}
	state.History = loadHistory(histPath)
	state.Now = nowFn()

	// Graceful non-TTY snapshot mode: --once, nil input, or a non-TTY *os.File stdin (e.g. pipe / CI).
	if !interactive {
		_, err := io.WriteString(out, Render(state))
		return err
	}

	// Runs after the terminal is restored (registered before the restores, so it runs last).
	var afterRestore func()
	defer func() {
		if afterRestore != nil {
			afterRestore()
		}
	}()

	// Interactive TTY setup: put terminal into raw single-key mode and always restore on exit.
	if inTTY {
		restore, err := enableRawTTY(inFile)
		if err == nil {
			defer restore()
		} else if enabled {
			// Never offer to collect a grant if terminal echo could still be on.
			return errors.New("cannot disable terminal echo for Chat")
		}
	}
	// The alternate screen and the clear before each frame are cursor control, not color: with
	// NO_COLOR (or --no-color) every redraw used to print a whole new frame below the last.
	screen := outTTY && os.Getenv("TERM") != "dumb" && !accessible
	if outTTY && accessible {
		_, _ = io.WriteString(out, "\x1b[?2004h")
		defer io.WriteString(out, "\x1b[?2004l")
	}
	enterScreen := func() {
		if screen {
			// Alternate screen, cursor hidden, bracketed paste on (a paste arrives whole and never sends).
			_, _ = io.WriteString(out, "\x1b[?1049h\x1b[?25l\x1b[?2004h")
		}
	}
	leaveScreen := func() {
		if screen {
			_, _ = io.WriteString(out, "\x1b[?2004l\x1b[?25h\x1b[?1049l")
		}
	}
	enterScreen()
	defer leaveScreen()

	// Signals outside the window: on by default in a real terminal, off with CONTROLROD_SIGNALS=off.
	// The title is saved on the way in and given back on the way out.
	signals := screen && !strings.EqualFold(os.Getenv("CONTROLROD_SIGNALS"), "off")
	var shown Attention
	topAttn := Carry(Attention{}, AttentionOf(state.Snapshot)) // the framed top line's reading
	mark := ProgressMarkSupported(os.Getenv)
	if signals {
		_, _ = io.WriteString(out, "\x1b[22;0t")
		defer func() {
			if mark {
				_, _ = io.WriteString(out, SignalsClear)
			}
			_, _ = io.WriteString(out, TitleRestore)
		}()
	}
	signal := func(force bool) {
		if !signals {
			return
		}
		next := Carry(shown, AttentionOf(state.Snapshot))
		if change := SignalChange(shown, next, state.PromptRepoName, force, mark); change != "" {
			_, _ = io.WriteString(out, change)
		}
		shown = next
	}

	// The terminal's own width when none was asked for, followed as the window is resized.
	fitWidth := func() {
		if !outTTY {
			return
		}
		cols, rows, ok := terminalSize(outFile)
		if !ok {
			return
		}
		if cfg.Width <= 0 && cols > 0 {
			state.Width = cols
		}
		if cfg.Height <= 0 && rows > 0 {
			state.Height = rows
		}
	}
	fitWidth()

	var reader chatReader
	draw := func(st AppState) error {
		if accessible && st.Destination == Chat {
			_, err := io.WriteString(out, reader.announce(st))
			return err
		}
		reader = chatReader{}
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
	// untouched to the shell while one is open (/shell).
	var rawCh <-chan []byte = cfg.Keys
	if rawCh == nil {
		ch := make(chan []byte, 64)
		stopRead := make(chan struct{})
		defer close(stopRead)
		go readRaw(in, ch, stopRead)
		rawCh = ch
	}

	// One background reader polls on its own clock and keeps going while a shell or agent
	// has the terminal; the room only ever takes the latest reading, so keys are never held
	// up by the network and an old result never overwrites a newer one.
	pollCtx, stopPoll := context.WithCancel(ctx)
	defer stopPoll()
	pairCh := make(chan *ChatClient)
	var expiry <-chan time.Time
	var client *ChatClient
	var chatCtx context.Context
	var chatCh chan chatResult
	stopChatReads := func() {}
	defer func() { stopChatReads() }()
	connectChat := func(c *ChatClient) {
		stopChatReads()
		ctx, cancel := context.WithCancel(pollCtx)
		events := make(chan chatResult, 32)
		if !c.expiresAt.IsZero() {
			expiry = time.After(time.Until(c.expiresAt))
		}
		stopChatReads = func() {
			cancel()
			c.http.CloseIdleConnections()
			expiry, client, chatCh = nil, nil, nil
			stopChatReads = func() {}
		}
		client, chatCtx, chatCh = c, ctx, events
		go func() {
			for {
				c.check(ctx, events)
				select {
				case <-ctx.Done():
					return
				case <-time.After(DefaultRefreshInterval):
				}
			}
		}()
	}
	if cfg.ChatClient != nil && cfg.ChatClient.grant != cfg.Token && enabled && !cfg.Demo {
		connectChat(cfg.ChatClient)
	}
	snapCh := make(chan PlantSnapshot, 1)
	refreshNow := make(chan struct{}, 1)
	go func() {
		for {
			s := fetcher(pollCtx)
			if pollCtx.Err() != nil {
				return
			}
			select { // keep only the newest unread reading
			case <-snapCh:
			default:
			}
			snapCh <- s
			select {
			case <-pollCtx.Done():
				return
			case <-time.After(refresh):
			case <-refreshNow:
			}
		}
	}()
	startFetch := func() {
		select {
		case refreshNow <- struct{}{}:
		default:
		}
	}
	receive := func(s PlantSnapshot) {
		state = ApplySnapshot(state, KeepLastGood(state.Snapshot, s))
		state.Now = nowFn()
		topAttn = Carry(topAttn, AttentionOf(state.Snapshot))
		signal(false)
	}
	// Where tasks go is asked of the app off the loop as well, and asked again until a
	// repository is found: a Repo folder added in Setup shows here without restarting the room.
	var finder *repoFinder
	repoCh := make(chan RepoPick)
	if listRepos != nil {
		finder = newRepoFinder()
		go func() {
			var last RepoPick
			told := false
			for {
				repos, err := listRepos(pollCtx)
				if pollCtx.Err() != nil {
					finder.tried(RepoPick{}, false)
					return
				}
				if err != nil {
					finder.tried(RepoPick{}, false)
				} else {
					pick := ChooseRepo(cfg.DefaultRepo, repos)
					finder.tried(pick, true)
					if !told || pick != last {
						select {
						case repoCh <- pick:
						case <-pollCtx.Done():
							return
						}
						last, told = pick, true
					}
					if pick.Note == "" {
						return
					}
				}
				select {
				case <-pollCtx.Done():
					return
				case <-time.After(refresh):
				}
			}
		}()
	}
	// Whether setup is confirmed is asked the same way, and asked again while it is not: the box
	// goes as soon as the person presses "Looks right" in the app. An app that cannot be asked
	// holds nothing, so a failed read never locks anyone out of their own room.
	setupCh := make(chan bool)
	if readSetup != nil {
		go func() {
			told, last := false, false
			for {
				confirmed, err := readSetup(pollCtx)
				if pollCtx.Err() != nil {
					return
				}
				if err == nil && (!told || confirmed != last) {
					select {
					case setupCh <- confirmed:
					case <-pollCtx.Done():
						return
					}
					told, last = true, confirmed
				}
				if err == nil && confirmed {
					return
				}
				select {
				case <-pollCtx.Done():
					return
				case <-time.After(min(refresh, setupPollInterval)):
				}
			}
		}()
	}
	// Sending a task runs off the loop too; its result comes back on dispatchCh.
	type dispatchDone struct {
		res  DispatchResult
		err  error
		text string
	}
	dispatchCh := make(chan dispatchDone, 1)
	type auditDone struct {
		check  AuditCheck
		export *AuditExport
	}
	auditCh := make(chan auditDone, 2)
	// A decision being signed in the frame (plan step 14), and the app's answer once it is sent.
	var signing *pendingSign
	signSending := false // a signature is on its way to the app: one at a time
	signedCh := make(chan signResult, 1)
	verifyRecord, exportAudit := cfg.VerifyRecord, cfg.ExportAudit
	if verifyRecord == nil {
		verifyRecord = func() AuditCheck { return VerifyLocalRecord(nowFn()) }
	}
	if exportAudit == nil {
		exportAudit = func(ctx context.Context) AuditExport {
			return ExportAuditBundle(ctx, cfg.APIURL, cfg.Token, cfg.Demo, nowFn())
		}
	}
	sending := 0
	// finishSending waits for a task still being sent, so quitting never drops one silently.
	// It runs after the terminal is back to normal and prints what did not go.
	afterRestore = func() {
		unsent := append([]string(nil), state.Unsent...)
		if draft := strings.TrimSpace(state.PromptBuffer); draft != "" {
			unsent = append([]string{draft}, unsent...)
		}
		for ; sending > 0; sending-- {
			select {
			case d := <-dispatchCh:
				if d.err != nil {
					unsent = append(unsent, d.text)
				} else {
					_, _ = fmt.Fprintf(out, "Sent: %s (%s)\n", d.text, d.res.CardID)
				}
			case <-time.After(2 * DefaultClientTimeout):
				_, _ = io.WriteString(out, "A task was still being sent when the room closed; check the board in the app.\n")
				sending = 0
			}
		}
		for _, text := range unsent {
			_, _ = fmt.Fprintf(out, "Not sent: %s\n", text)
		}
	}

	winch := make(chan os.Signal, 1)
	notifyResize(winch)
	defer stopResize(winch)

	ticker := time.NewTicker(refresh)
	defer ticker.Stop()

	// A shell or coding agent runs inside the room's frame (design C): the top line stays, the
	// session gets the rest, and Ctrl+] steps back to the room while it keeps running.
	var session *Session
	var roomBacklog []byte // keys after a Ctrl+] that arrived with a resume, for the room
	framed := false
	var leaveMode func()
	defer func() {
		if session != nil {
			if framed {
				// Whatever ended the room, the program's mouse and key modes do not outlive it.
				_, _ = io.WriteString(out, session.Modes(true))
			}
			if leaveMode != nil {
				leaveMode()
			}
			session.End()
		}
		// A signing left open when the room ends leaves no challenge or signature behind.
		if signing != nil {
			removeChallenge(signing.file)
		}
	}()
	drawFramed := func() error {
		_, err := io.WriteString(out, session.Modes(false)+FramedFrame(session, topAttn, state.Width, state.Height))
		return err
	}
	redraw := func() error {
		if framed && session != nil {
			return drawFramed()
		}
		return draw(state)
	}
	enterFramed := func(typed []byte) {
		state.SessionLabel, state.SessionKeeps = session.Label(), session.Keeps
		// Keys typed in the same read after a Ctrl+] go back to the room.
		toSession, toRoom, back := splitAtEscape(typed)
		session.Type(toSession)
		if back {
			state.StatusToast = "Your " + session.Label() + " keeps running · Ctrl+] goes back"
			roomBacklog = append(roomBacklog, toRoom...)
			return
		}
		framed = true
		leaveMode = sessionTerminalMode(inFile)
		// Bracketed paste and the like are the session's own choice (drawFramed passes them on);
		// the room turns its own off meanwhile.
		_, _ = io.WriteString(out, "\x1b[?2004l\x1b[2J")
	}
	leaveFramed := func() {
		_, _ = io.WriteString(out, session.Modes(true))
		framed = false
		if leaveMode != nil {
			leaveMode()
			leaveMode = nil
		}
		_ = setKeyMode(inFile)
		_, _ = io.WriteString(out, "\x1b[?2004h\x1b[?25l\x1b[2J")
	}
	frameTimer := time.NewTimer(time.Hour)
	frameTimer.Stop()
	defer frameTimer.Stop()
	frameArmed := false

	// unread is the rest of the keyboard read that the key being applied came from.
	var unread []byte
	// Keys are decoded across reads; a lone Esc waits 40 ms in case a sequence follows.
	var dec KeyDecoder
	handedOff := false
	apply := func(key KeyEvent) (bool, error) {
		state.Now = nowFn()
		var act Action
		state, act = Update(state, key)
		switch act.Kind {
		case ActionChatPair:
			if c := NewChatClient(cfg.APIURL, act.deviceGrant); c != nil && act.deviceGrant != cfg.Token && enabled && !cfg.Demo {
				stopChatReads()
				state.Chat = ChatState{Enabled: true, Loading: true, Notice: "Verifying device…", Scroll: -1}
				go func() {
					paired := c.exchange(pollCtx, cfg.Token)
					select {
					case pairCh <- paired:
					case <-pollCtx.Done():
						c.http.CloseIdleConnections()
					}
				}()
			} else {
				state.Chat.Notice = "Pairing requires a separate grant and the local API at 127.0.0.1:7300."
			}
		case ActionChatSend, ActionChatThreads, ActionChatRestore, ActionChatStop, ActionChatProposal, ActionChatExport:
			if client != nil {
				go client.perform(chatCtx, chatCh, act, state.Chat.requestCopy())
			}
		case ActionQuit:
			return true, nil
		case ActionRefresh:
			startFetch()
			state.StatusToast = "Refreshing…"
		case ActionDispatchPrompt:
			sending++
			go func(repo, text string) {
				if finder != nil {
					var err error
					if repo, err = finder.repoFor(ctx, repo); err != nil {
						dispatchCh <- dispatchDone{DispatchResult{}, err, text}
						return
					}
				}
				res, err := dispatcher(ctx, repo, text)
				dispatchCh <- dispatchDone{res, err, text}
			}(act.RepoPath, act.PromptText)
		case ActionCardShell:
			switch {
			case !inTTY || !outTTY:
				state.StatusToast = "A card's shell needs a terminal"
			case cfg.Demo:
				state.StatusToast = "The demo has no card shells to open"
			case session != nil:
				state.StatusToast = "Your " + session.Label() + " is still open: Ctrl+] goes back to it, and exit ends it"
			default:
				apiURL := cfg.APIURL
				if apiURL == "" {
					apiURL = "http://localhost:7300"
				}
				cols, rows, ok := terminalSize(outFile)
				if !ok {
					cols, rows = state.Width, state.Height
				}
				s, err := OpenCardShell(ctx, apiURL, cfg.Token, act.PackageID, act.PromptText, cols, max(1, rows-1))
				if err != nil {
					state.StatusToast = "The card's shell did not open: " + err.Error()
					break
				}
				session = s
				typed := append(append([]byte(nil), unread...), dec.Held()...)
				unread, handedOff = nil, true
				enterFramed(typed)
			}
		case ActionSignDecision:
			words := DecisionWords(act.Decision)
			signingBefore := signing
			switch {
			case !inTTY || !outTTY:
				state.StatusToast = "Signing needs a terminal"
			case cfg.Demo:
				state.StatusToast = "The demo signs nothing"
			case session != nil:
				state.StatusToast = "Your " + session.Label() + " is still open: Ctrl+] goes back to it, and exit ends it"
			case signSending:
				state.StatusToast = "Your last signature is still being sent: wait for its answer"
			default:
				apiURL := cfg.APIURL
				if apiURL == "" {
					apiURL = "http://localhost:7300"
				}
				if act.Decision == "return" {
					// A press is enough where the board takes one; the key is only for work that asks for it.
					err := SendReturn(ctx, apiURL, cfg.Token, act.PackageID, act.Revision, act.Reason)
					if err == nil {
						act.Reason = "" // sent: the note does not come back
						state.StatusToast = "Sent back “" + act.PromptText + "” with your note"
						startFetch()
						break
					}
					if !errors.Is(err, errNeedsSignature) {
						state.StatusToast = "Not sent back: " + err.Error()
						break
					}
				}
				key, err := FindSecurityKey(controlRodHome(), sshDir())
				if err != nil && !errors.Is(err, errNoSecurityKey) {
					state.StatusToast = "Not signed: " + err.Error()
					break
				}
				if err != nil {
					// No key is no dead end: the app takes this step, with a press where that is enough.
					page := strings.TrimRight(cfg.AppURL, "/") + "/packages/" + act.PackageID
					if openErr := openBrowser(page); openErr != nil {
						state.StatusToast = "Open " + page + " to " + words + " it there"
					} else {
						state.StatusToast = "Opened " + act.PackageID + " in the app: " + words + " it there"
					}
					break
				}
				prompt, err := AskToDecide(ctx, apiURL, cfg.Token, act.PackageID, act.PromptText, act.Decision, act.Revision)
				if err != nil {
					state.StatusToast = "Not signed: " + err.Error()
					break
				}
				prompt.Reason = act.Reason
				file, err := writeChallenge(prompt.Challenge)
				if err != nil {
					state.StatusToast = "Not signed: " + err.Error()
					break
				}
				cols, rows, ok := terminalSize(outFile)
				if !ok {
					cols, rows = state.Width, state.Height
				}
				s, err := StartSession(SigningArgs(key, prompt.Namespace, file), "", "ssh-keygen", cols, max(1, rows-1))
				if err != nil {
					removeChallenge(file)
					state.StatusToast = "Not signed: ssh-keygen did not start (" + err.Error() + "). Install OpenSSH 8.2 or newer, or decide in the app"
					break
				}
				// The decision and revision come first, so a narrow window cuts the title, not them.
				s.What, s.Where = "signing: "+words+" revision "+strconv.Itoa(act.Revision)+" of “"+act.PromptText+"”", ""
				s.setNote("Touch your security key, and type its PIN if asked · Ctrl+C cancels")
				session, signing = s, &pendingSign{prompt: prompt, key: key, file: file, apiURL: apiURL}
				typed := append(append([]byte(nil), unread...), dec.Held()...)
				unread, handedOff = nil, true
				enterFramed(typed)
			}
			// Nothing started to sign: a typed note comes back to its box, never lost.
			if signing == signingBefore {
				state = keepReturnNote(state, DecisionPrompt{PackageID: act.PackageID, Title: act.PromptText, Kind: act.Decision, Revision: act.Revision, Reason: act.Reason})
			}
		case ActionShell, ActionCode, ActionResumeSession:
			if !inTTY || !outTTY {
				state.StatusToast = "A shell or coding agent needs a terminal"
				break
			}
			if session == nil && act.Kind == ActionResumeSession {
				break
			}
			if session == nil {
				argv, dir, what := []string{os.Getenv("SHELL")}, act.RepoPath, "shell"
				if argv[0] == "" {
					argv[0] = "/bin/sh"
				}
				if act.Kind == ActionCode {
					apiURL := cfg.APIURL
					if cfg.Demo {
						apiURL = ""
					}
					agent, ok := PickAgent(ctx, apiURL, cfg.Token, act.RepoPath, os.Getenv, exec.LookPath)
					if !ok {
						state.StatusToast = "No coding agent found. Install Claude Code, Codex or another, then type /agent"
						break
					}
					argv, dir, what = []string{agent.Bin}, gitTop(act.RepoPath), agent.Name
				}
				cols, rows, ok := terminalSize(outFile)
				if !ok {
					cols, rows = state.Width, state.Height
				}
				s, err := StartSession(argv, dir, what, cols, max(1, rows-1))
				if err != nil {
					state.StatusToast = "The " + what + " could not start: " + err.Error()
					break
				}
				session = s
			}
			// Keys that arrived in the same read (a paste, fast typing) belong to the session.
			typed := append(append([]byte(nil), unread...), dec.Held()...)
			unread, handedOff = nil, true
			enterFramed(typed)
		case ActionOpenApp:
			url := cfg.AppURL
			if act.Path != "" {
				url = strings.TrimRight(cfg.AppURL, "/") + act.Path
			}
			if err := openBrowser(url); err != nil {
				state.StatusToast = "Open " + url + " in your browser"
			} else {
				state.StatusToast = "Opened " + url
			}
		case ActionOpenSetup:
			// Signed in from this terminal where the app gives a link; the link's code is never shown.
			url, shown := "", strings.TrimRight(cfg.AppURL, "/")+"/setup"
			if setupLink != nil {
				lctx, cancel := context.WithTimeout(ctx, DefaultClientTimeout)
				url, _ = setupLink(lctx)
				cancel()
			}
			if url == "" {
				url = shown
			}
			open := cfg.OpenURL
			if open == nil {
				open = openBrowser
			}
			if err := open(url); err != nil {
				state.StatusToast = "Open " + shown + " in your browser"
			} else {
				state.StatusToast = "Opened Setup in your browser: press Looks right there and this box goes"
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
			open := cfg.OpenURL
			if open == nil {
				open = openBrowser
			}
			state.ScramPending = "Complete SCRAM in the app. Waiting for confirmation."
			if err := open(cfg.AppURL); err != nil {
				state.StatusToast = "SCRAM is in the app: open " + cfg.AppURL
			} else {
				state.StatusToast = "Opened the app: press SCRAM there"
			}
		case ActionExportAuditBundle:
			go func() {
				e := exportAudit(ctx)
				auditCh <- auditDone{export: &e}
			}()
		case ActionVerifyChain:
			go func() { auditCh <- auditDone{check: verifyRecord()} }()
		}
		return false, nil
	}

	escTimer := time.NewTimer(time.Hour)
	escTimer.Stop()
	defer escTimer.Stop()
	done := false
	applyAll := func(evs []KeyEvent) error {
		pasted := false
		for i, ev := range evs {
			// A trailing newline in the same paste read cannot confirm a
			// selection or send anything. Wait for a fresh keystroke.
			if pasted && ev.Kind == KeyEnter {
				continue
			}
			if ev.Kind == KeyPaste {
				pasted = true
			}
			// Keys after this one belong to a shell or agent if this one hands off.
			var rest []byte
			for _, later := range evs[i+1:] {
				rest = append(rest, later.Raw...)
			}
			if ev.Kind == KeyNone {
				continue // bytes that mean nothing here (kept in rest for a hand-off)
			}
			unread, handedOff = rest, false
			quit, err := apply(ev)
			consumed := handedOff
			unread = nil
			if quit || err != nil {
				done = true
				return err
			}
			if err := redraw(); err != nil {
				return err
			}
			if consumed {
				// A hand-off took the remaining keys.
				return nil
			}
		}
		return nil
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-expiry:
			stopChatReads()
			state.Chat.revoke()
			if !framed {
				if err := redraw(); err != nil {
					return err
				}
			}
		case paired := <-pairCh:
			if paired == nil || paired.expired() {
				state.Chat.Loading = false
				state.Chat.Notice = "Pairing failed. Get a new code in the app and use /pair."
			} else {
				connectChat(paired)
			}
			if !framed {
				if err := redraw(); err != nil {
					return err
				}
			}
		case r := <-chatCh:
			client.applyChat(chatCtx, chatCh, &state.Chat, r)
			// Coalesce only already-queued events. Never wait for a later
			// fragment or drain indefinitely at the expense of input.
			for n := len(chatCh); n > 0; n-- {
				client.applyChat(chatCtx, chatCh, &state.Chat, <-chatCh)
			}
			if state.Chat.Revoked {
				stopChatReads()
			}
			if !framed {
				if err := redraw(); err != nil {
					return err
				}
			}
		case <-winch:
			fitWidth()
			if session != nil {
				session.Resize(state.Width, max(1, state.Height-1))
			}
			if err := redraw(); err != nil {
				return err
			}
		case <-sessChanged(session):
			if framed && !frameArmed {
				frameArmed = true
				frameTimer.Reset(12 * time.Millisecond) // a burst of output is one frame
			}
		case <-frameTimer.C:
			frameArmed = false
			if framed {
				if err := drawFramed(); err != nil {
					return err
				}
			}
		case <-sessDone(session):
			label := session.Label()
			if framed {
				leaveFramed()
				signal(true)
			}
			session.End()
			session, state.SessionLabel, state.SessionKeeps = nil, "", false
			state.StatusToast = "The " + label + " ended"
			if signing != nil {
				p := signing
				signing = nil
				armored, ok := readSignature(p.file)
				removeChallenge(p.file)
				if !ok {
					state.StatusToast = "Not signed: nothing was sent to the app"
					state = keepReturnNote(state, p.prompt)
				} else {
					state.StatusToast = "Sending your signature to " + DecisionWords(p.prompt.Kind) + " “" + p.prompt.Title + "”…"
					signSending = true
					go func() {
						signedCh <- signResult{prompt: p.prompt, err: SendDecision(ctx, p.apiURL, cfg.Token, p.prompt, p.key, armored)}
					}()
				}
			}
			startFetch()
			if err := redraw(); err != nil {
				return err
			}
		case <-ticker.C:
			state.Now = nowFn()
			state = ApplySnapshot(state, MarkStale(state.Snapshot, state.Now, refresh))
			topAttn = Carry(topAttn, AttentionOf(state.Snapshot))
			signal(false)
			if err := redraw(); err != nil {
				return err
			}
		case r := <-signedCh:
			signSending = false
			if r.err != nil {
				state.StatusToast = "Not " + pastTense(r.prompt.Kind) + ": " + r.err.Error()
				state = keepReturnNote(state, r.prompt)
			} else {
				state.StatusToast = strings.ToUpper(pastTense(r.prompt.Kind)[:1]) + pastTense(r.prompt.Kind)[1:] + " “" + r.prompt.Title + "”, signed with your security key"
			}
			startFetch()
			if err := redraw(); err != nil {
				return err
			}
		case a := <-auditCh:
			if a.export != nil {
				state.Export = *a.export
				state.Export.Running, state.Export.Done = false, true
				switch {
				case state.Export.Err != "" && state.Export.Dir != "":
					state.StatusToast = "Audit bundle written, with a warning"
				case state.Export.Err != "":
					state.StatusToast = "The audit bundle was not written"
				default:
					state.StatusToast = "Audit bundle written"
				}
			} else {
				state.Audit = a.check
				state.StatusToast = "Flight record checked"
			}
			if err := redraw(); err != nil {
				return err
			}
		case d := <-dispatchCh:
			sending--
			state = ApplyDispatch(state, d.text, d.res, d.err)
			if d.err == nil {
				saveHistory(histPath, state.History)
				startFetch()
			}
			if err := redraw(); err != nil {
				return err
			}
		case confirmed := <-setupCh:
			state = ApplySetup(state, confirmed)
			if err := redraw(); err != nil {
				return err
			}
		case pick := <-repoCh:
			state = ApplyRepoPick(state, pick)
			signal(false)
			if err := redraw(); err != nil {
				return err
			}
		case s := <-snapCh:
			receive(s)
			if err := redraw(); err != nil {
				return err
			}
		case <-escTimer.C:
			if err := applyAll(dec.Flush()); err != nil || done {
				return err
			}
		case chunk, ok := <-rawCh:
			if !ok {
				return nil
			}
			if framed {
				toSession, toRoom, back := splitAtEscape(chunk)
				session.Type(toSession)
				if !back {
					continue
				}
				leaveFramed()
				signal(true)
				fitWidth()
				state.StatusToast = "Your " + session.Label() + " keeps running · Ctrl+] goes back"
				if err := redraw(); err != nil {
					return err
				}
				chunk = toRoom
			}
			if err := applyAll(dec.Feed(chunk)); err != nil || done {
				return err
			}
			for len(roomBacklog) > 0 && !framed {
				b := roomBacklog
				roomBacklog = nil
				if err := applyAll(dec.Feed(b)); err != nil || done {
					return err
				}
			}
			if dec.Pending() {
				escTimer.Reset(40 * time.Millisecond)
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

// Interactive reports whether real input and output files are terminals.
// Readers and writers supplied by an embedding host can also drive the room.
func Interactive(in io.Reader, out io.Writer) bool {
	input, hasInputFile := in.(*os.File)
	output, hasOutputFile := out.(*os.File)
	return in != nil && (!hasInputFile || isTTY(input)) && (!hasOutputFile || isTTY(output))
}

func isTTY(f *os.File) bool { return f != nil && term.IsTerminal(f.Fd()) }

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

// sessChanged and sessDone are a session's channels, or nil (never ready) when there is none.
func sessChanged(s *Session) <-chan struct{} {
	if s == nil {
		return nil
	}
	return s.Changed()
}

func sessDone(s *Session) <-chan struct{} {
	if s == nil {
		return nil
	}
	return s.Done()
}
