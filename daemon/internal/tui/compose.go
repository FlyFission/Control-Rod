package tui

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Compose is the room's first focus (spec §3.8): you type a task and press Enter. This file
// holds what sits around that prompt: the / command menu, task history (Ctrl+R), the
// receipt for a task you sent, the quit summary and the work-list filter.

// Command is one entry of the / menu.
type Command struct {
	Name string
	Doc  string
}

// Commands is the / menu, in the order it is shown.
var Commands = []Command{
	{"/chat", "switch to Chat"},
	{"/code", "stay in Code"},
	{"/agent", "start your coding agent here"},
	{"/ask-card", "inspect the selected revision before Chat"},
	{"/shell", "open your own shell here"},
	{"/open", "open Control Rod in your browser"},
	{"/retry", "restore the next unsent task (does not send)"},
	{"/help", "the keys that work now"},
	{"/scram", "open the SCRAM confirmation"},
	{"/quit", "leave the room (work keeps running)"},
}

// IsCommandDraft reports whether the draft is a / command. `//` types a literal slash.
func IsCommandDraft(draft string) bool {
	return strings.HasPrefix(draft, "/") && !strings.HasPrefix(draft, "//")
}

// MatchCommands lists the commands the typed word could still become.
func MatchCommands(draft string) []Command {
	if !IsCommandDraft(draft) {
		return nil
	}
	word := strings.ToLower(strings.TrimSpace(draft))
	if i := strings.IndexByte(word, ' '); i >= 0 {
		word = word[:i]
	}
	var out []Command
	for _, c := range Commands {
		if strings.HasPrefix(c.Name, word) {
			out = append(out, c)
		}
	}
	return out
}

// Receipt follows the last task you sent: sending, then accepted with its card, then
// listed once it shows in the work list. A failure keeps your text.
type Receipt struct {
	Text     string
	Stage    string // "sending", "accepted", "listed", "failed"
	CardID   string
	Starts   bool // the server expects it to start on its own
	Err      string
	Deferred bool // another draft is in the prompt; this failed task is queued behind it
}

// MaxHistory is how many sent tasks Ctrl+R keeps.
const MaxHistory = 200

// HistoryView is the Ctrl+R overlay: a filtered list of tasks you sent before.
type HistoryView struct {
	Open  bool
	Query string
	Index int    // position in Matches(), 0 = newest
	Draft string // the draft to restore on Esc
}

// HistoryMatches returns sent tasks containing the query, newest first.
func (s AppState) HistoryMatches() []string {
	q := strings.ToLower(s.Hist.Query)
	var out []string
	for i := len(s.History) - 1; i >= 0; i-- {
		if q == "" || strings.Contains(strings.ToLower(s.History[i]), q) {
			out = append(out, s.History[i])
		}
	}
	return out
}

// AddHistory records a sent task (most recent last, no repeats of the latest).
func AddHistory(hist []string, text string) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return hist
	}
	out := make([]string, 0, len(hist)+1)
	for _, h := range hist {
		if h != text {
			out = append(out, h)
		}
	}
	out = append(out, text)
	if len(out) > MaxHistory {
		out = out[len(out)-MaxHistory:]
	}
	return out
}

// ApplyDispatch takes the answer to a task you sent.
// DraftOf turns a sent task back into prompt text that sends the same task: a task that
// starts with a slash gets its second slash back, so Enter never runs it as a command.
func DraftOf(task string) string {
	if strings.HasPrefix(task, "/") {
		return "/" + task
	}
	return task
}

func ApplyDispatch(state AppState, text string, res DispatchResult, err error) AppState {
	if err != nil {
		state.Receipt = Receipt{Text: text, Stage: "failed", Err: err.Error()}
		// Never lose what was typed: it goes back in the prompt, or, when a new draft is
		// there, it comes back after that draft is sent.
		if strings.TrimSpace(state.PromptBuffer) == "" {
			state.PromptBuffer = DraftOf(text)
			state.PromptCursor = len([]rune(state.PromptBuffer))
		} else {
			state.Unsent = append(state.Unsent, text)
			state.Receipt.Deferred = true
		}
		return state
	}
	state.Receipt = Receipt{Text: text, Stage: "accepted", CardID: res.CardID, Starts: res.ExpectedToStart}
	state.History = AddHistory(state.History, text)
	return noteListed(state)
}

// noteListed moves the receipt on once its card is in the work list, and puts the cursor on it
// while you are still at the prompt (the receipt links to the new work).
func noteListed(state AppState) AppState {
	if state.Receipt.Stage != "accepted" || state.Receipt.CardID == "" {
		return state
	}
	if _, ok := findItem(state.Snapshot.Fleet, state.Receipt.CardID); !ok {
		return state
	}
	state.Receipt.Stage = "listed"
	if state.PromptMode {
		state.SelectedID = state.Receipt.CardID
	}
	return state
}

// ReceiptLine is the one line under the work list about the last task you sent.
func (r Receipt) Line() string {
	short := TruncatePlain(r.Text, 48)
	switch r.Stage {
	case "sending":
		return "Sending “" + short + "”…"
	case "accepted":
		if r.Starts {
			return "Sent “" + short + "” as " + r.CardID + ": it starts on its own and shows here soon"
		}
		return "Sent “" + short + "” as " + r.CardID + ": it does not start on its own; the list says what it waits for"
	case "listed":
		return "Sent “" + short + "” as " + r.CardID + ": it is in the list"
	case "failed":
		if r.Deferred {
			return "Not sent: saved behind your current draft (" + r.Err + ")"
		}
		return "Not sent (" + r.Err + "). Press Enter to try again"
	}
	return ""
}

// matchesFilter reports whether a row shows under the work-list filter.
func matchesFilter(it FleetItem, filter string) bool {
	f := strings.ToLower(strings.TrimSpace(filter))
	if f == "" {
		return true
	}
	return strings.Contains(strings.ToLower(it.Summary), f) || strings.Contains(strings.ToLower(it.ID), f) ||
		strings.Contains(strings.ToLower(it.Repo), f)
}

// quitSummary says what keeps running and what ends when you quit.
func quitSummary(state AppState) string {
	n := 0
	for _, it := range state.Snapshot.Fleet {
		if it.State == "working" {
			n++
		}
	}
	keeps := "Your work keeps running in Control Rod."
	if n == 1 {
		keeps = "1 running task keeps running in Control Rod."
	} else if n > 1 {
		keeps = strconv.Itoa(n) + " running tasks keep running in Control Rod."
	}
	if state.Receipt.Stage == "sending" {
		keeps += " The task being sent finishes sending first."
	}
	if state.Chat.Busy {
		keeps += " Chat detaches. Its answer may continue."
	}
	unsent := len(state.Unsent)
	if state.Chat.Draft != "" {
		unsent++
	}
	if strings.TrimSpace(state.PromptBuffer) != "" {
		unsent++
	}
	if unsent > 0 {
		keeps += " Quitting discards " + strconv.Itoa(unsent) + " unsent draft(s)."
	}
	if state.SessionLabel != "" && state.SessionKeeps {
		return keeps + " The " + state.SessionLabel + " keeps running in the app."
	}
	if state.SessionLabel != "" {
		return keeps + " Your " + state.SessionLabel + " ends with this screen."
	}
	return keeps + " Only this screen closes."
}

// runCommand runs a / command typed in the prompt: an exact name or a unique start of one.
func runCommand(state AppState, draft string) (AppState, Action) {
	none := Action{Kind: ActionNone}
	matches := MatchCommands(draft)
	word := strings.Fields(draft)[0]
	if word == "/c" {
		state.StatusToast = "Choose /chat or /code"
		return state, none
	}
	var cmd Command
	for _, c := range matches {
		if c.Name == strings.ToLower(word) {
			cmd = c
		}
	}
	if cmd.Name == "" && len(matches) == 1 {
		cmd = matches[0]
	}
	if cmd.Name == "" {
		if len(matches) > 1 {
			state.StatusToast = "Which one? Keep typing the command"
		} else {
			state.StatusToast = "No command " + word + ". Type / to see them, or // to start a task with a slash"
		}
		return state, none
	}
	switch cmd.Name {
	case "/chat", "/code", "/agent", "/ask-card":
		if draft != cmd.Name {
			state.StatusToast = "Usage: " + cmd.Name + " (exact command, no arguments)"
			return state, none
		}
	}
	state.PromptBuffer, state.PromptCursor = "", 0
	switch cmd.Name {
	case "/code":
		state.StatusToast = "Code · type a task or /agent"
	case "/chat":
		return enterChat(state), none
	case "/ask-card":
		return askCard(state), none
	case "/agent":
		return state, Action{Kind: ActionCode, RepoPath: state.PromptRepo}
	case "/shell":
		return state, Action{Kind: ActionShell, RepoPath: state.PromptRepo}
	case "/open":
		return state, Action{Kind: ActionOpenApp}
	case "/retry":
		if len(state.Unsent) == 0 {
			state.StatusToast = "No queued unsent tasks"
			break
		}
		state.PromptBuffer = DraftOf(state.Unsent[0])
		state.PromptCursor = len([]rune(state.PromptBuffer))
		state.Unsent = state.Unsent[1:]
		state.StatusToast = "Unsent task restored. Review it, then Enter sends."
	case "/help":
		state.Help = true
	case "/scram":
		state = openScramConfirm(state)
	case "/quit":
		return askQuit(state)
	}
	return state, none
}

// defaultHistoryPath is CONTROLROD_HOME/task-history, or ~/.controlrod/task-history.
func defaultHistoryPath() string {
	if home := os.Getenv("CONTROLROD_HOME"); home != "" {
		return filepath.Join(home, "task-history")
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".controlrod", "task-history")
	}
	return ""
}

// loadHistory reads sent tasks, one per line, oldest first.
func loadHistory(path string) []string {
	if path == "" {
		return nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var out []string
	for _, line := range strings.Split(string(raw), "\n") {
		out = AddHistory(out, line)
	}
	return out
}

// saveHistory writes sent tasks, private to you (0600). Failing to save never stops the room.
func saveHistory(path string, hist []string) {
	if path == "" {
		return
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	// A fresh private file each time (CreateTemp makes it 0600 and never reuses or follows
	// an existing name), then renamed over the history.
	f, err := os.CreateTemp(filepath.Dir(path), ".task-history-*")
	if err != nil {
		return
	}
	tmp := f.Name()
	_, werr := f.WriteString(strings.Join(hist, "\n") + "\n")
	cerr := f.Close()
	if werr != nil || cerr != nil || os.Rename(tmp, path) != nil {
		_ = os.Remove(tmp)
	}
}
