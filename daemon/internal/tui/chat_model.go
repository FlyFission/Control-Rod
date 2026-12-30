package tui

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

type Destination string

const (
	Code Destination = "code"
	Chat Destination = "chat"
)

type chatRecipient struct {
	ID, Name string
	Ready    bool
}

type ChatBinding struct {
	// Fixed size matches ChatCapabilities and keeps bindings comparable.
	Seats                   [12]chatRecipient
	Challenger              string
	Enabled                 bool
	Actor, Org, Model, Cost string
	Challenge               bool
}

// Resolve the exact names shown at compose time, before readiness can change.
func (b ChatBinding) recipients(model string, council bool) ([]string, error) {
	if b.Seats[0].ID == "" && b.local() {
		return nil, nil // Older local-only server.
	}
	names := []string{model}
	if council {
		names = []string{b.Model, b.Challenger}
	}
	var ids []string
	for _, name := range names {
		found := ""
		for _, seat := range b.Seats {
			if seat.Ready && seat.Name == name {
				found = seat.ID
				break
			}
		}
		if found == "" {
			return nil, badChatResponse
		}
		ids = append(ids, found)
	}
	return ids, nil
}

func (b ChatBinding) paired() bool {
	return b.Enabled && b.Actor != "" && b.Org != "" && (b.Cost == "local" || b.Cost == "subscription")
}
func (b ChatBinding) ready() bool {
	return b.paired() && strings.TrimSpace(b.Model) != ""
}
func (c ChatState) canSend() bool {
	return c.Binding.ready() || (c.Binding.paired() && c.Table && c.Source != "")
}

type ChatCitation struct {
	ID, SourceID, ExcerptDigest, Authority  string
	Title, Quote, Locator, Revision, Digest string
	Date                                    json.RawMessage // distinguish explicit null from missing metadata
	Historical                              *bool
}
type ChatTurn struct {
	opinionThread                      string
	original                           *ChatTurn
	Seats                              []string
	Replies                            []ChatReply
	Lookup                             bool
	useChallenger                      bool
	ChallengeOf                        string
	ParentTurnID, Model, Depth, Reason string
	TurnID, Question, Answer, State    string
	Seq                                int
	Citations                          []ChatCitation
}

// ChatReply is one assistant's own answer in a council, or one track's notes in a report.
type ChatReply struct{ Seat, Name, State, Text, Challenge, Reason string }

func (t *ChatTurn) reply(seat string) *ChatReply {
	for i := range t.Replies {
		if t.Replies[i].Seat == seat {
			return &t.Replies[i]
		}
	}
	return nil
}

// full is the turn's answer followed by what each assistant said for itself.
func (t ChatTurn) full() string {
	var b strings.Builder
	b.WriteString(t.Answer)
	for _, r := range t.Replies {
		fmt.Fprintf(&b, "\n\n%s\n", r.Name)
		switch {
		case r.Text != "":
			b.WriteString(r.Text)
			if r.State == "failed" {
				b.WriteString("\n[" + r.Reason + "]")
			}
		case r.State == "failed":
			b.WriteString(r.Reason)
		default:
			b.WriteString("Working")
		}
		if r.Challenge != "" {
			b.WriteString("\nAfter reading the others: " + r.Challenge)
		}
	}
	return strings.TrimLeft(b.String(), "\n")
}

type ChatThread struct{ ID, Title string }

// Keep the submitted scope only until acknowledgement. The user may already
// be drafting a different question by the time a refusal arrives.
type submittedScope struct {
	depth, source, forkParent string
	alternate, table, fork    bool
}

type pendingRestore struct {
	thread, depth string
	alternate     bool
}

type ChatState struct {
	opening                                         pendingRestore
	submitted                                       submittedScope
	Table, UseChallenger                            bool
	exportPlan                                      chatExportPlan
	pairCode                                        string
	Branches                                        []string
	Fork                                            bool
	ForkParent                                      string
	DialogOffset                                    int
	Source, WithdrawID                              string
	Proposals                                       []ChatProposal
	Enabled, Demo, Revoked, Busy, Stopping, Loading bool
	Binding                                         ChatBinding
	ThreadID, Draft, Depth, Stage, Notice           string
	Cursor, Focus, Scroll                           int
	Dialog, Info                                    string
	Options                                         []string
	Selected                                        int
	Threads                                         []ChatThread
	Turns                                           []ChatTurn
	Brief, Edit                                     string
	BriefRevision                                   int
	ChallengeOf                                     string
}

func (b ChatBinding) local() bool { return b.Cost != "subscription" }

// place says where a question goes.
func (b ChatBinding) place() string {
	if b.local() {
		return "Local"
	}
	return "On your plans"
}

func (c ChatState) councilRoute() string {
	b := c.Binding
	if b.Seats[0].ID != "" || !b.local() {
		return b.Model + " and " + b.Challenger + " receive the question and available history. Each answers separately, then one compares them."
	}
	return "Two local answers · " + c.Binding.Model + " and " + c.Binding.Challenger + ". No history or synthesis."
}

func (c *ChatState) revoke() {
	if c.Enabled && !c.Demo {
		*c = ChatState{Enabled: true, Revoked: true, Notice: "Chat signed out. Pair this device again."}
	}
}

// A late response (including an export path) stays private to Chat.
func (s AppState) chatDialogVisible() bool {
	return s.Chat.Dialog != "" && (s.Destination == Chat || s.Chat.Dialog == "Card scope")
}

func enterChat(s AppState) AppState {
	if !s.Chat.Enabled {
		s.StatusToast = "Chat is disabled. No task sent."
		return s
	}
	s.Destination = Chat
	return s
}

func askCard(s AppState) AppState {
	item, ok := s.SelectedFleetItem()
	if !s.Chat.Enabled || !ok || !item.RevisionKnown || s.Snapshot.Unavailable || s.Snapshot.Stale || s.Snapshot.SignedOut {
		s.StatusToast = "No live card revision available to preview"
		return s
	}
	// A Code read does not authorize sending card data into a chat.
	s.Chat.dialog("Card scope", fmt.Sprintf("%s · revision %d\nCard sharing is unavailable. No content will be transferred.", item.ID, item.Revision))
	return s
}

func (c *ChatState) dialog(title, body string, choices ...string) {
	c.Dialog, c.Info, c.Options, c.Selected = title, body, choices, 0
	c.DialogOffset = 0
}

func stopChat(s AppState) (AppState, Action) {
	if !s.Chat.Busy {
		s.Chat.Notice = "No active answer"
		return s, Action{}
	}
	if s.Chat.Stopping {
		return s, Action{}
	}
	s.Chat.Stopping = true
	return s, Action{Kind: ActionChatStop}
}

// Ctrl+P is deliberately separate from both drafts. In Code this line
// accepts only view switches, never task text or a launcher.
func updateCommandLine(s AppState, k KeyEvent) (AppState, Action) {
	switch k.Kind {
	case KeyEsc, KeyCtrlC:
		s.CommandLine = ""
	case KeyBackspace:
		s.CommandLine = dropLast(s.CommandLine)
	case KeyRune:
		if plainRune(k.Rune) && len(s.CommandLine) < 100 {
			s.CommandLine += string(k.Rune)
		}
	case KeyPaste:
		// Never let pasted suffixes turn typed prefixes into commands.
		s.CommandLine = ""
	case KeyEnter:
		cmd := s.CommandLine
		if s.Destination == Chat {
			s.CommandLine = ""
			return chatCommand(s, cmd, true)
		}
		switch cmd {
		case "/chat":
			s.CommandLine = ""
			s = enterChat(s)
		case "/code":
			s.CommandLine = ""
		default:
			s.StatusToast = "Choose /chat or /code"
		}
	}
	return s, Action{}
}

func dropLast(s string) string { _, n := utf8.DecodeLastRuneInString(s); return s[:len(s)-n] }

var depths = []string{"Auto", "Quick", "Grounded", "Research", "Council"}

func chatCommand(s AppState, cmd string, separate bool) (AppState, Action) {
	c := &s.Chat
	old, cursor := c.Draft, c.Cursor
	if !separate {
		c.Draft, c.Cursor = "", 0
	}
	c.Notice = ""
	invalid := func(msg string) (AppState, Action) {
		if separate {
			s.CommandLine = cmd
		} else {
			c.Draft, c.Cursor = old, cursor
		}
		c.Notice = msg
		return s, Action{}
	}
	switch cmd {
	case "/pair":
		if c.Demo || c.Binding.paired() || c.Busy || c.Loading || c.Draft != "" || c.Brief != "" || c.Source != "" {
			c.Notice = "Pair from an empty, disconnected Chat."
			break
		}
		c.pairCode = ""
		c.dialog("Pair terminal", "Enter the one-use code from the signed-in app. Input is hidden. Enter connects to 127.0.0.1:7300. Esc cancels.")
	case "/chat":
	case "/code":
		s.Destination = Code
		if s.SetupSkipped {
			s.SetupSkipped = false
			s.SetupHold = true
		}
	case "/c":
		return invalid("Choose /chat or /code")
	case "/stop":
		return stopChat(s)
	case "/help":
		s.Help = true
	case "/scram":
		s = openScramConfirm(s)
	case "/quit":
		return askQuit(s)
	case "/threads", "/new":
		if c.Busy || c.Loading || c.Draft != "" || c.Source != "" {
			return invalid("Finish the answer and clear the draft before changing threads.")
		}
		if cmd == "/new" {
			c.fresh()
		} else if c.Demo {
			c.threadList()
		} else if c.Binding.paired() {
			c.Loading = true
			c.Notice = "Reading your threads…"
			return s, Action{Kind: ActionChatThreads}
		} else {
			c.Notice = "Pair this device to read your threads."
		}
	case "/depth":
		c.openDepthPicker()
	case "/model":
		c.openModelPicker()
	case "/why":
		why := c.Stage
		if n := len(c.Turns); n > 0 {
			last := c.Turns[n-1]
			if last.Depth != "" {
				why = last.Depth + " · " + last.Reason + " · " + last.Model
			}
		}
		c.dialog("Route", chatRoute(*c)+"\nPrivate thread · "+strings.ToLower(c.Binding.place()[:1])+c.Binding.place()[1:]+" only · no web or tools.\n"+why)
	case "/sources":
		var lines []string
		if n := len(c.Turns); n > 0 {
			for i, x := range c.Turns[n-1].Citations {
				lines = append(lines, fmt.Sprintf("/cite %d  %s · %s", i+1, x.Title, x.Revision))
			}
		}
		c.dialog("Sources", fallbackText(strings.Join(lines, "\n"), "No citations yet. No files will be read."), "Close", "Edit source text for the next turn", "Paste a TSV table for a direct lookup")
	case "/export":
		return previewChatExport(s)
	case "/brief":
		if c.Loading {
			c.Notice = "Wait for the pending request before editing."
			break
		}
		c.Edit = c.Brief
		c.dialog("Edit brief", "Session only · type to edit · Ctrl+U clears · Enter saves a revision")
	case "/preview", "/hold":
		return previewBrief(s, cmd)
	case "/withdraw", "/proposals":
		if c.Loading || c.ThreadID == "" || !c.Binding.paired() {
			c.dialog("Private holds", "Open a paired thread first.")
			break
		}
		c.Loading = true
		return s, Action{Kind: ActionChatProposal, Reason: cmd}
	case "/compare":
		c.compare()
	case "/challenge":
		if reason := c.secondOpinionUnavailable(); reason != "" {
			c.dialog("Second opinion", reason)
		} else {
			last := c.Turns[len(c.Turns)-1]
			var preview strings.Builder
			fmt.Fprintf(&preview, "%s · %s\n", c.Binding.place(), c.alternateModel())
			if len(last.Citations) == 0 {
				preview.WriteString("No sources. ")
			}
			fmt.Fprintf(&preview, "No answer history. Same runtime, mistakes can overlap.\nQuestion · %s", last.Question)
			writePassages(&preview, last.Citations)
			c.dialog("Second opinion", preview.String(), "Cancel", "Request second opinion")
		}
	case "/research":
		c.dialog("Research", "Next turn uses selected text only. No web search.", "Cancel", "Use Research")
	case "/council":
		if c.twoModels() {
			c.dialog("Council", c.councilRoute(), "Cancel", "Use Council")
		} else {
			c.dialog("Council", "Two distinct available models are required.")
		}
	case "/fork", "/refresh":
		if c.Busy || c.Loading || len(c.Turns) == 0 || c.Draft != "" || c.Source != "" || !c.Binding.paired() {
			c.dialog("Branch", "Open a saved answer and clear the draft before continuing.")
		} else if cmd == "/fork" {
			c.dialog("Fork", "Edit the last question as a new branch. The original will remain. No sources are copied.", "Cancel", "Edit question")
		} else {
			c.dialog("Refresh", "Reload saved answers from this thread. No generation or new evidence. The current brief stays local.", "Cancel", "Reload thread")
		}
	case "/join":
		c.dialog("Scope · "+cmd, "No approved scope available. Nothing sent.")
	default:
		if strings.HasPrefix(cmd, "/cite ") {
			arg := strings.TrimPrefix(cmd, "/cite ")
			i, err := strconv.Atoi(arg)
			if err != nil || i <= 0 || strconv.Itoa(i) != arg {
				return invalid("Usage: /cite N · positive decimal number")
			}
			n := len(c.Turns)
			if n == 0 || i > len(c.Turns[n-1].Citations) {
				return invalid("No such citation. Use /sources.")
			}
			x := c.Turns[n-1].Citations[i-1]
			c.dialog("Citation "+arg, x.Title+" · "+x.Locator+"\nRevision "+x.Revision+" · "+x.Digest+"\n"+x.Quote)
		} else {
			return invalid("Use an exact /help command, /cite N or // for a literal slash.")
		}
	}
	return s, Action{}
}

func (c *ChatState) fresh() {
	*c = ChatState{Enabled: c.Enabled, Demo: c.Demo, Binding: c.Binding, Revoked: c.Revoked, Threads: c.Threads}
}
func (c *ChatState) threadList() {
	options := make([]string, len(c.Threads))
	for i, t := range c.Threads {
		options[i] = fallbackText(t.Title, "Untitled thread")
	}
	if len(options) == 0 {
		c.dialog("Threads", "No saved threads.")
		return
	}
	c.dialog("Threads", "Choose a private thread.", options...)
}

func updateChatDialog(s AppState, k KeyEvent) (AppState, Action) {
	c := &s.Chat
	if k.Kind == KeyEsc || k.Kind == KeyCtrlC {
		if c.Dialog == "Branches" && len(c.Branches) > 0 {
			c.Turns = chatPath(c.Turns, c.Branches[0])
		}
		c.dialog("", "")
		c.Edit = ""
		c.pairCode = ""
		c.exportPlan = chatExportPlan{}
		return s, Action{}
	}
	if c.Dialog == "Pair terminal" {
		switch k.Kind {
		case KeyBackspace:
			c.pairCode = dropLast(c.pairCode)
		case KeyCtrl:
			if k.Rune == 'u' {
				c.pairCode = ""
			}
		case KeyRune:
			if len(c.pairCode) < 65 {
				c.pairCode += string(k.Rune)
			}
		case KeyPaste:
			c.pairCode = strings.TrimSpace(k.Text)
			if len(c.pairCode) > 64 {
				c.pairCode = ""
			}
		case KeyEnter:
			grant := c.pairCode
			c.pairCode = ""
			if !deviceGrantPattern.MatchString(grant) {
				c.Info = "Expected a 64-digit hexadecimal code. Try again or Esc."
				break
			}
			c.dialog("", "")
			return s, Action{Kind: ActionChatPair, deviceGrant: grant}
		}
		return s, Action{}
	}
	if c.Dialog == "Edit brief" || c.Dialog == "Source text" || c.Dialog == "TSV table" {
		c.editDocument(k)
		return s, Action{}
	}
	switch k.Kind {
	case KeyPageUp:
		c.DialogOffset = max(0, c.DialogOffset-6)
	case KeyPageDown:
		c.DialogOffset = min(max(0, len(chatLines(c.Info, chatWidth(s)-4))-1), c.DialogOffset+6)
	case KeyUp, KeyBackTab:
		c.Selected = max(0, c.Selected-1)
	case KeyDown, KeyTab:
		c.Selected = min(max(0, len(c.Options)-1), c.Selected+1)
	case KeyEnter:
		title, index := c.Dialog, c.Selected
		c.dialog("", "")
		switch title {
		case "Save local brief":
			if index == 1 && !c.Loading && c.exportPlan.valid(*c) && c.exportPlan.home == s.chatExportHome {
				c.Loading = true
				c.Notice = "Checking access before saving…"
				return s, Action{Kind: ActionChatExport}
			}
			c.exportPlan = chatExportPlan{}
		case "Next model":
			c.UseChallenger = index == 1
			c.Notice = "Next solo answer · " + c.nextModel()
		case "Sources":
			if index == 1 || index == 2 {
				c.Edit = ""
				if (index == 2) == c.Table {
					c.Edit = c.Source
				}
				if index == 2 {
					c.dialog("TSV table", "Paste headers and unique row keys. Ask for one exact key. No model call. Ctrl+U clears.")
					break
				}
				c.dialog("Source text", "Paste text for the next turn only. Ctrl+U clears. Enter stages it locally.")
			}
		case "Confirm scope":
			if index == 1 {
				q := strings.TrimSpace(c.Draft)
				if strings.HasPrefix(c.Draft, "//") {
					q = q[1:]
				}
				return sendChat(s, q)
			}
		case "Hold brief", "Withdraw hold", "/proposals", "/withdraw":
			a := c.proposalAction(title, index)
			return s, a
		case "Branches":
			if index < len(c.Branches) {
				c.Turns = chatPath(c.Turns, c.Branches[index])
			}
		case "Fork":
			if index == 1 && len(c.Turns) > 0 {
				last := c.Turns[len(c.Turns)-1]
				c.Fork, c.ForkParent = true, last.ParentTurnID
				c.Draft = DraftOf(last.Question)
				c.Cursor = utf8.RuneCountInString(c.Draft)
			}
		case "Refresh":
			if index == 1 {
				c.Loading = true
				c.opening = pendingRestore{c.ThreadID, c.Depth, c.UseChallenger}
				return s, Action{Kind: ActionChatRestore, Path: c.ThreadID, Reason: "refresh"}
			}
		case "Council", "Research":
			if index == 1 {
				c.Depth = title
			}
		case "Next turn":
			if depths[index] == "Council" && !c.twoModels() {
				c.Notice = "Council needs two available models. Preference unchanged."
			} else {
				c.Depth = depths[index]
				c.Notice = c.Depth + " selected for the next message."
			}
		case "Threads":
			if index < len(c.Threads) && c.Draft == "" && c.Source == "" && !c.Busy && !c.Loading {
				id := c.Threads[index].ID
				c.Loading = true
				c.opening = pendingRestore{id, c.Depth, c.UseChallenger}
				c.Notice = "Opening thread…"
				return s, Action{Kind: ActionChatRestore, Path: id}
			}
		case "Second opinion":
			if index == 1 && c.secondOpinionUnavailable() == "" {
				prev := c.Turns[len(c.Turns)-1]
				c.ChallengeOf = prev.TurnID
				depth, alternate := c.Depth, c.UseChallenger
				c.Depth = "Auto"
				next, a := sendChat(s, prev.Question)
				next.Chat.Depth, next.Chat.UseChallenger = depth, alternate
				if a.Kind != ActionChatSend {
					next.Chat.ChallengeOf = ""
				}
				return next, a
			}
		}
	}
	return s, Action{}
}

func sendChat(s AppState, text string) (AppState, Action) {
	c := &s.Chat
	switch {
	case len(text) > 8192:
		c.Notice = "Question exceeds 8192 bytes. Shorten the draft."
	case c.Busy || c.Loading:
		c.Notice = "Draft kept. Wait for the current request or use /stop."
	case s.Snapshot.ScramActive || s.ScramPending != "":
		c.Notice = "Chat paused for SCRAM."
	case c.Demo:
		c.Turns = append(c.Turns, ChatTurn{Question: text, Answer: "Offline sample. This message stays in memory. No model is connected.", State: "completed"})
		c.Draft, c.Cursor, c.Depth = "", 0, ""
	case !c.canSend():
		c.Notice = "Pair a model or select a TSV table in Sources. Draft kept."
	case c.Depth == "Council" && c.Table:
		c.dialog("Council", "A TSV lookup cannot run Council. Choose Auto or clear the table.")
	case c.Depth == "Council" && !c.twoModels():
		c.dialog("Council", "Two distinct available models are required.")
	case (c.Depth == "Research" || c.Depth == "Grounded") && c.Source == "":
		c.dialog(c.Depth, "Choose text with Ctrl+P then sources. Web search is unavailable.")
	case c.Depth == "Quick" && c.Source != "":
		c.dialog("Quick", "Switch to Auto or remove the selected text.")
	default:
		if c.ChallengeOf == "" {
			c.submitted = submittedScope{depth: c.Depth, source: c.Source, table: c.Table, alternate: c.UseChallenger, fork: c.Fork, forkParent: c.ForkParent}
			c.Fork, c.ForkParent = false, ""
			c.Draft, c.Cursor = "", 0
		}
		parent := ""
		for i := len(c.Turns) - 1; i >= 0; i-- {
			if c.Turns[i].TurnID != "" {
				parent = c.Turns[i].TurnID
				break
			}
		}
		if c.submitted.fork {
			parent = c.submitted.forkParent
		}
		if c.ChallengeOf != "" {
			parent = c.Turns[len(c.Turns)-1].ParentTurnID
		}
		depth := strings.ToLower(fallbackText(c.Depth, "auto"))
		model := c.nextModel()
		if c.ChallengeOf != "" {
			model = c.alternateModel()
		}
		solo := c.UseChallenger && c.twoModels() && c.ChallengeOf == "" && !c.Table && depth != "council"
		turn := ChatTurn{Question: text, State: "pending", ParentTurnID: parent, Depth: depth, ChallengeOf: c.ChallengeOf, Model: model, Lookup: c.Table && c.ChallengeOf == "", useChallenger: solo}
		if c.ChallengeOf != "" {
			original := c.Turns[len(c.Turns)-1]
			turn.original, turn.opinionThread = &original, c.ThreadID
		}
		c.Turns = append(c.Turns, turn)
		c.UseChallenger = false
		c.Busy, c.Stopping, c.Scroll, c.Stage, c.Notice = true, false, -1, "Waiting for acceptance", ""

		c.Depth = ""
		return s, Action{Kind: ActionChatSend, PromptText: text, Reason: depth}
	}
	return s, Action{}
}

func updateChat(s AppState, k KeyEvent) (AppState, Action) {
	c := &s.Chat
	c.Notice = ""
	controls := len(c.controls())
	switch k.Kind {
	case KeyEsc:
		if c.Focus == 0 {
			c.Focus = 1
		} else {
			c.Focus = 0
		}
		return s, Action{}
	case KeyTab, KeyBackTab:
		step := 1
		if k.Kind == KeyBackTab {
			step = -1
		}
		c.Focus = (c.Focus + controls + step) % controls
		return s, Action{}
	case KeyCtrlC:
		return stopChat(s)
	case KeyPageUp, KeyPageDown:
		last := max(0, len(chatRows(s))-chatHeight(s))
		if c.Scroll < 0 {
			c.Scroll = last
		}
		if k.Kind == KeyPageUp {
			c.Scroll = max(0, c.Scroll-chatHeight(s))
		} else {
			c.Scroll += chatHeight(s)
			if c.Scroll >= last {
				c.Scroll = -1
			}
		}
		return s, Action{}
	}
	if c.Focus != 0 {
		switch {
		case k.Kind == KeyRune && k.Rune == 'q':
			return askQuit(s)
		case k.Kind == KeyUp || k.Kind == KeyLeft:
			c.Focus = max(0, c.Focus-1)
		case k.Kind == KeyDown || k.Kind == KeyRight:
			c.Focus = min(controls-1, c.Focus+1)
		case k.Kind == KeyEnter:
			return selectChatControl(s)
		}
		return s, Action{}
	}
	r := []rune(c.Draft)
	at := clampCursor(c.Cursor, len(r))
	insert := func(text string) {
		c.Draft = string(r[:at]) + text + string(r[at:])
		c.Cursor = at + utf8.RuneCountInString(text)
	}
	switch k.Kind {
	case KeyEnter:
		if IsCommandDraft(c.Draft) {
			return chatCommand(s, c.Draft, false)
		}
		if text := strings.TrimSpace(c.Draft); text != "" {
			if strings.HasPrefix(c.Draft, "//") {
				text = text[1:]
			}
			if (c.Source != "" || c.Depth == "Council" || c.UseChallenger) && !c.Busy && c.canSend() && !c.Loading {
				route := chatRoute(*c)
				if c.Depth == "Council" {
					route = c.councilRoute()
				} else if c.UseChallenger && c.Source == "" {
					route += "\nThe challenger may use recent conversation in this branch."
				}
				c.dialog("Confirm scope", fmt.Sprintf("%s\n%d selected bytes for this question only.\n%s", route, len(c.Source), c.Source), "Cancel", "Send with this scope")
				return s, Action{}
			}
			return sendChat(s, text)
		}
	case KeyRune:
		if plainRune(k.Rune) {
			insert(string(k.Rune))
		}
	case KeyPaste:
		insert(PlainText(cleanPaste(k.Text)))
		if strings.HasPrefix(c.Draft, "/") {
			c.Draft = "/" + c.Draft
			c.Cursor++
		}
	case KeyLeft:
		c.Cursor = max(0, at-1)
	case KeyRight:
		c.Cursor = min(len(r), at+1)
	case KeyHome:
		c.Cursor = 0
	case KeyEnd:
		c.Cursor = len(r)
	case KeyCtrl:
		switch k.Rune {
		case 'u':
			c.Draft, c.Cursor = "", 0
			c.Fork = false
		case 'a':
			c.Cursor = 0
		case 'e':
			c.Cursor = len(r)
		case 'p':
			s.CommandLine = "/"
		}
	case KeyBackspace:
		if at > 0 {
			c.Draft = string(r[:at-1]) + string(r[at:])
			c.Cursor = at - 1
		}
	case KeyDelete:
		if at < len(r) {
			c.Draft = string(r[:at]) + string(r[at+1:])
		}
	}
	return s, Action{}
}

// A reader must not race the loop updating a turn or its replay snapshot.
func (c ChatState) requestCopy() ChatState {
	c.Turns = append([]ChatTurn(nil), c.Turns[max(0, len(c.Turns)-2):]...)
	return c
}

// chatPath follows only explicit parent links. Sibling answers are not history.
func chatPath(turns []ChatTurn, head string) []ChatTurn {
	byID := make(map[string]ChatTurn, len(turns))
	for _, t := range turns {
		byID[t.TurnID] = t
	}
	var path []ChatTurn
	for head != "" {
		t, ok := byID[head]
		if !ok {
			break
		}
		delete(byID, head)
		path = append(path, t)
		head = t.ParentTurnID
	}
	for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
		path[i], path[j] = path[j], path[i]
	}
	return path
}
