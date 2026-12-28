package tui

import (
	"strings"

	"github.com/charmbracelet/x/ansi"
)

// Strip complete control sequences (including OSC 52) before wrapping, then
// reject stray C0/C1 and bidi controls. Raw fragments never reach the terminal.
func chatText(s string) string { return PlainText(ansi.Strip(s)) }
func chatLines(s string, w int) []string {
	var out []string
	for _, line := range strings.Split(ansi.Strip(s), "\n") {
		out = append(out, strings.Split(ansi.Wrap(PlainText(line), w, ""), "\n")...)
	}
	return out
}
func chatRoute(c ChatState) string {
	if c.Demo {
		return "SAMPLE DATA · Offline · no model"
	}
	if !c.Binding.paired() {
		return "Setup · no connected model"
	}
	if !c.canSend() {
		return "TSV only · " + c.Binding.Actor + " / " + c.Binding.Org + " · no connected model"
	}
	b := c.Binding
	if b.subscription() && !c.Table {
		return "Next · Subscription · " + c.nextModel() + " · " + b.Actor + " / " + b.Org
	}
	return c.nextModel() + " · Local · " + b.Actor + " / " + b.Org + " · private"
}
func chatStage(c ChatState) string {
	if c.Stopping {
		return "Stopping · awaiting acknowledgement"
	}
	return ansi.Truncate(chatText(c.Stage), 38, "…")
}
func chatWidth(s AppState) int { return min(max(s.Width, minRenderWidth), maxRenderWidth) - 4 }
func chatHeight(s AppState) int {
	h := s.Height
	if h == 0 {
		h = 24
	}
	return h - 10
}
func chatRows(s AppState) []string { return chatWindow(s, false) }

// At the live edge skip older turns once the visible window is full.
// Paging uses absolute offsets, so incoming deltas do not move a reader.
func chatWindow(s AppState, tail bool) []string {
	var rows []string
	c := s.Chat
	if len(c.Turns) == 0 && !c.Demo && c.Binding.paired() && !c.canSend() {
		rows = append(rows, "Use Tab to choose Sources and paste a TSV for an exact lookup.")
	}
	if len(c.Turns) == 0 && !c.Demo && !c.Binding.paired() {
		rows = append(rows, "Type /pair to enter a one-use code from the signed-in app.", "Your draft stays here. Type /code to open the task composer.")
	}
	for i := len(c.Turns) - 1; i >= 0; i-- {
		t := c.Turns[i]
		rest := rows
		rows = nil
		rows = append(rows, chatLines("You  › "+t.Question, chatWidth(s))...)
		if len(t.Destinations) > 0 {
			rows = append(rows, chatLines("Subscription · "+strings.Join(providerLabels(t.Destinations), ", "), chatWidth(s))...)
		}
		if t.Answer != "" {
			rows = append(rows, chatLines(t.Answer, chatWidth(s))...)
		}
		if t.State != "completed" {
			rows = append(rows, chatText("["+t.State+" · incomplete]"))
		}
		rows = append(rows, "")
		if !tail {
			// Accumulate in reverse then reverse the result once below.
			for j := len(rows) - 1; j >= 0; j-- {
				rest = append(rest, rows[j])
			}
			rows = rest
		} else {
			rows = append(rows, rest...)
			if len(rows) >= chatHeight(s) {
				break
			}
		}
	}
	if !tail && len(c.Turns) > 0 {
		for i, j := 0, len(rows)-1; i < j; i, j = i+1, j-1 {
			rows[i], rows[j] = rows[j], rows[i]
		}
	}
	return rows
}
func renderChatDialog(s AppState, w int) string {
	c := s.Chat
	rows := []string{"  " + c.Dialog}
	details := chatLines(c.Info, w-4)
	offset := min(c.DialogOffset, max(0, len(details)-1))
	limit := max(3, chatHeight(s)+2-min(6, len(c.Options)))
	if len(details) > limit {
		rows = append(rows, details[offset:min(offset+limit-1, len(details))]...)
		rows = append(rows, "Page Up/Down to inspect the full selection")
	} else {
		rows = append(rows, details...)
	}
	if c.Dialog == "Pair terminal" {
		rows = append(rows, "Code › "+strings.Repeat("•", min(len(c.pairCode), 64))+"▏")
	}
	if c.Dialog == "Edit brief" || c.Dialog == "Source text" || c.Dialog == "TSV table" {
		rows = append(rows, ansi.TruncateLeft(chatText(c.Edit), max(0, ansi.StringWidth(c.Edit)-w+8), "…")+"▏")
	}
	start := max(0, c.Selected-5)
	for i := start; i < min(start+6, len(c.Options)); i++ {
		prefix := "  "
		if c.Selected == i {
			prefix = "› "
		}
		label := c.Options[i]
		if c.Dialog == "Next provider" || c.Dialog == "Second provider" {
			label = providerLabel(label)
		}
		rows = append(rows, prefix+ansi.Truncate(chatText(label), w-6, "…"))
	}
	rows = append(rows, "Esc closes · Enter selects")
	return strings.Join(rows, "\n")
}
func commandHint(s AppState, w int) string {
	return ansi.Truncate(" Command › "+chatText(s.CommandLine)+"▏  · /chat or /code · Esc closes", w, "…")
}

const chatHelp = `Chat commands
/pair              Connect a one-use code.
/chat · /code      Switch views. Ctrl+P keeps your draft.
/threads · /new    Open a thread or start fresh.
/depth · /why      Choose effort or inspect the route.
/model · /sources  Select a provider or stage a source.
/cite N            Read a numbered passage.
/brief · /preview · /export   Edit, inspect or save your brief locally.
/hold · /proposals · /withdraw    Manage private holds.
/challenge         Preview a second opinion.
/compare           Inspect the latest second opinion in this branch.
/fork · /refresh   Branch or reload a saved thread.
/council · /research   Choose a panel or use selected text.
/stop · Ctrl+C     Request cancellation.
/scram · F2        Open SCRAM confirmation.
/quit              Review active work before quitting.
//                 Send a literal slash.
Tab moves focus · Page Up/Down scroll · Esc closes`

func renderChat(s AppState) string {
	c := s.Chat
	w, h := chatWidth(s), chatHeight(s)
	line := func(v string) string { return "  " + ansi.Truncate(chatText(v), w, "…") + "\n" }
	var b strings.Builder
	b.WriteString(line("Chat · " + fallbackText(c.Depth, "Auto") + " · " + chatRoute(c)))
	b.WriteString(line(strings.Repeat("─", w)))
	switch {
	case s.ScramConfirm:
		return b.String() + renderScramConfirm(s, w+4) + "\n"
	case s.QuitConfirm:
		return b.String() + renderQuitConfirm(s, w+4) + "\n"
	case s.Help:
		return b.String() + chatHelp + "\n"
	case c.Dialog != "":
		dialog := strings.Split(renderChatDialog(s, w), "\n")
		if len(dialog) > h+5 {
			dialog = append(dialog[:h+4], "… Esc closes")
		}
		for _, r := range dialog {
			b.WriteString(line(r))
		}
		return b.String()
	}
	rows := chatWindow(s, c.Scroll < 0)
	start := max(0, len(rows)-h)
	if c.Scroll >= 0 {
		start = min(c.Scroll, start)
	}
	for _, r := range rows[start:min(len(rows), start+h)] {
		b.WriteString(line(r))
	}
	if len(rows) < h {
		b.WriteString(strings.Repeat("\n", h-len(rows)))
	}
	stage := ""
	if c.Busy {
		stage = chatStage(c) + " · Ctrl+C Stop"
	} else if len(c.Turns) > 0 {
		stage = "Usage unknown"
	}
	if c.Scroll >= 0 && len(rows) > start+h {
		stage += " · Page Down for more"
	}
	b.WriteString(line(stage))
	notice := c.Notice
	if c.Focus != focusMessage {
		notice = c.focusHelp()
	}
	if c.Fork && notice == "" {
		notice = "New branch · Ctrl+U cancels"
	}
	if notice == "" && c.Source != "" {
		notice = "Source selected for next turn · /sources to edit or clear"
	}
	if s.ScramPending != "" {
		notice = s.ScramPending
	}
	if s.Snapshot.ScramActive {
		notice = "SCRAM active · Chat paused"
	}
	b.WriteString(line(notice))
	if s.CommandLine != "" {
		b.WriteString(commandHint(s, w) + "\n")
		return b.String()
	}
	draft := []rune(c.Draft)
	pos := clampCursor(c.Cursor, len(draft))
	before := chatText(string(draft[:pos]))
	cursor := "▏"
	if c.Focus != 0 {
		cursor = ""
	}
	before = ansi.TruncateLeft(before, max(0, ansi.StringWidth(before)-w+8), "…")
	b.WriteString(line("› " + before + cursor + string(draft[pos:])))
	controls := c.controls()
	if c.Focus < len(controls) {
		controls[c.Focus] = "[" + controls[c.Focus] + "]"
	}
	b.WriteString(line(strings.Join(controls, "  ")))
	hint := "Enter sends"
	switch {
	case c.Focus != 0:
		hint = "Enter selects · q quits"
	case IsCommandDraft(c.Draft):
		hint = "Enter runs command"
	case c.Busy || c.Loading:
		hint = "Enter keeps draft"
	case !c.canSend() && !c.Demo:
		hint = "Send disabled"
	case c.Binding.subscription() && !c.Table:
		hint = "Enter reviews send"
	}
	b.WriteString(line(hint + " · Tab menu · /code · /threads · Ctrl+P · F1 help · F2 SCRAM"))
	return b.String()
}

// chatReader emits only changes and complete paragraphs for screen readers.
// No draft, transcript or citation is written outside this terminal.
type chatReader struct {
	route, stage, turn, overlay string
	offset                      int
}

func (a *chatReader) announce(s AppState) string {
	c := s.Chat
	if s.Help || s.ScramConfirm || s.QuitConfirm || s.CommandLine != "" || c.Dialog != "" || tooSmall(s) {
		frame := Render(s)
		if frame == a.overlay {
			return ""
		}
		a.overlay = frame
		return frame
	}
	var b strings.Builder
	if a.overlay != "" {
		a.overlay = ""
		b.WriteString("Back to Chat.\n")
	}
	route := fallbackText(c.Depth, "Auto") + " · " + chatRoute(c)
	if route != a.route {
		a.route = route
		b.WriteString("Chat · " + chatText(route) + "\nTab for depth, sources, second opinion or model.\n/code · /threads · F1 help · Ctrl+C Stop\n")
	}
	status := c.Notice + " " + s.ScramPending
	if c.Busy {
		status += " " + chatStage(c)
	}
	if controls := c.controls(); c.Focus > 0 && c.Focus < len(controls) {
		status += " " + controls[c.Focus] + ". " + c.focusHelp()
	}
	if n := len(c.Turns); n > 0 {
		t := c.Turns[n-1]
		id := c.ThreadID + "/" + t.TurnID
		if a.turn != id {
			a.turn, a.offset = id, 0
			if len(t.Destinations) > 0 {
				b.WriteString("Subscription · " + chatText(strings.Join(providerLabels(t.Destinations), ", ")) + "\n")
			}
		}
		if !c.Busy {
			status += " " + t.State
		}
		end := len(t.Answer)
		if c.Busy {
			end = strings.LastIndex(t.Answer, "\n\n") + 2
			if end == 1 {
				end = 0
			}
		}
		if end > a.offset {
			b.WriteString(strings.Join(chatLines(t.Answer[a.offset:end], chatWidth(s)), "\n") + "\n")
			a.offset = end
		}
	} else {
		a.turn = ""
		a.offset = 0
	}
	if status != a.stage {
		a.stage = status
		if strings.TrimSpace(status) != "" {
			b.WriteString(chatText(status) + "\n")
		}
	}
	return b.String()
}
