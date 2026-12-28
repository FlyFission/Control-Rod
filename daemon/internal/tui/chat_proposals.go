package tui

import (
	"fmt"
	"strings"
)

type ChatProposal struct{ ID, Title, Body, TurnID, State string }

// Only the edited text and its turn reference can be held. There is no Code
// intake action on a Chat device. The full selection must fit the preview.
func previewBrief(s AppState, cmd string) (AppState, Action) {
	c := &s.Chat
	preview := fmt.Sprintf("Revision %d · %s\n%s", c.BriefRevision, chatRoute(*c), fallbackText(c.Brief, "Use /brief to edit the selection."))
	n := len(c.Turns)
	if n == 0 || c.Busy || c.Loading || c.Turns[n-1].State != "completed" || c.Brief == "" || c.ThreadID == "" || !c.Binding.ready() {
		c.dialog("Brief preview", preview+"\nA completed answer and an edited brief are required to save a hold.")
		return s, Action{}
	}
	preview += "\nLinked answer · " + c.Turns[n-1].TurnID + "\nPrivate hold only · no attachments, tasks, imports or agent starts."
	if cmd == "/hold" && len(chatLines(preview, chatWidth(s)-4)) <= chatHeight(s) {
		c.dialog("Hold brief", preview, "Cancel", "Save private hold")
	} else {
		c.dialog("Brief preview", preview+"\nUse /hold to save a short selection that fits on screen.")
	}
	return s, Action{}
}

func (c *ChatState) proposalList(cmd string, proposals []ChatProposal) {
	var rows []string
	c.Proposals = nil
	for _, p := range proposals {
		if cmd == "/withdraw" && p.State != "held" {
			continue
		}
		c.Proposals = append(c.Proposals, p)
		rows = append(rows, p.State+" · "+p.Title+" · "+p.ID)
	}
	if len(rows) == 0 {
		c.dialog("Private holds", "No matching proposals.")
		return
	}
	c.dialog(cmd, "Choose a proposal to inspect.", rows...)
}

func (c *ChatState) proposalAction(title string, index int) Action {
	switch title {
	case "/proposals", "/withdraw":
		p := c.Proposals[index]
		description := p.Title + " · " + p.ID + "\nLinked answer · " + p.TurnID + "\n" + p.Body
		if title == "/withdraw" {
			c.WithdrawID = p.ID
			c.dialog("Withdraw hold", description, "Cancel", "Withdraw this hold")
		} else {
			c.dialog("Private hold", description)
		}
	case "Hold brief":
		if index == 1 {
			c.Loading = true
			return Action{Kind: ActionChatProposal, Reason: "/hold"}
		}
	case "Withdraw hold":
		if index == 1 {
			c.Loading = true
			return Action{Kind: ActionChatProposal, Reason: "/revoke", Path: c.WithdrawID}
		}
	}
	return Action{}
}

func (c *ChatState) editDocument(k KeyEvent) {
	switch k.Kind {
	case KeyRune:
		if plainRune(k.Rune) {
			c.Edit += string(k.Rune)
		}
	case KeyBackspace:
		c.Edit = dropLast(c.Edit)
	case KeyCtrl:
		if k.Rune == 'u' {
			c.Edit = ""
		}
	case KeyPaste:
		if c.Dialog == "Source text" || c.Dialog == "TSV table" {
			lines := strings.Split(strings.ReplaceAll(k.Text, "\r\n", "\n"), "\n")
			for i, line := range lines {
				fields := strings.Split(line, "\t")
				for j := range fields {
					fields[j] = chatText(fields[j])
				}
				lines[i] = strings.Join(fields, "\t")
			}
			c.Edit += strings.Join(lines, "\n")
		} else {
			c.Edit += chatText(cleanPaste(k.Text))
		}
	case KeyEnter:
		if c.Dialog == "Source text" || c.Dialog == "TSV table" {
			if len(c.Edit) > 32768 {
				c.Info = "Source too long. Limit 32768 bytes. Ctrl+U clears."
				return
			}
			c.Source = c.Edit
			c.Table = c.Dialog == "TSV table" && c.Source != ""
		} else if c.Brief != c.Edit {
			c.Brief, c.BriefRevision = c.Edit, c.BriefRevision+1
		}
		c.Edit = ""
		c.dialog("", "")
	}
}
