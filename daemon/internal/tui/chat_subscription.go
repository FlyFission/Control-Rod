package tui

import (
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"
)

var providerID = regexp.MustCompile(`^(codex|claude|opencode-go/[a-z0-9][a-z0-9._-]{0,79})$`)

func (b ChatBinding) same(other ChatBinding) bool {
	return reflect.DeepEqual(b, other)
}

func (b ChatBinding) subscription() bool { return b.Cost == "subscription" }

func validProviders(ids []string) bool {
	if len(ids) < 1 || len(ids) > 3 {
		return false
	}
	seen := map[string]bool{}
	for _, id := range ids {
		family, _, _ := strings.Cut(id, "/")
		if !providerID.MatchString(id) || seen[family] {
			return false
		}
		seen[family] = true
	}
	return true
}

func (b ChatBinding) validSubscription() bool {
	if !b.subscription() || !validProviders(b.Providers) || b.Providers[0] != b.Model {
		return false
	}
	if len(b.Providers) == 1 {
		return !b.Challenge && b.Challenger == ""
	}
	return b.Challenge && b.Challenger == b.Providers[1]
}

func (c ChatState) destinations() []string {
	if len(c.recipients) > 0 {
		return c.recipients
	}
	if c.Depth == "Council" {
		return nil
	}
	return []string{c.Binding.Model}
}

func (b ChatBinding) permits(ids []string, council bool) bool {
	if !b.validSubscription() || !validProviders(ids) || (len(ids) > 1) != council {
		return false
	}
	for _, id := range ids {
		if !slices.Contains(b.Providers, id) {
			return false
		}
	}
	return true
}

func providerLabel(id string) string {
	if id == "codex" {
		return "ChatGPT plan (codex)"
	}
	return id
}
func providerLabels(ids []string) []string {
	labels := make([]string, len(ids))
	for i, id := range ids {
		labels[i] = providerLabel(id)
	}
	return labels
}

const subscriptionWarning = "External · public or sample data only. Uses quota. May incur charges."

func (c ChatState) disclosure(question string, ids []string) string {
	if !c.Binding.permits(ids, c.Depth == "Council") || !visibleScope(question) {
		return ""
	}
	var preview strings.Builder
	fmt.Fprintf(&preview, "%s\nSend to · %s\n", subscriptionWarning, strings.Join(providerLabels(ids), ", "))
	if c.Depth == "Council" {
		preview.WriteString("Council · separate answers across providers. No history or synthesis.\n")
		if c.Source != "" {
			preview.WriteString("Each provider may receive the same selected excerpts.\n")
		}
	} else if c.Source == "" {
		preview.WriteString("Quick · up to 6 completed exchanges with the same provider.\n")
	} else {
		preview.WriteString("No history. Only excerpts from the selection may accompany the question.\n")
	}
	fmt.Fprintf(&preview, "Question · %s", question)
	if c.Source != "" {
		fmt.Fprintf(&preview, "\nServer receives selection · %d bytes\n%s", len(c.Source), c.Source)
	} else if c.Depth != "Council" && !c.writeHistory(&preview, ids[0]) {
		return ""
	}
	return preview.String()
}

func (c ChatState) question() string {
	q := strings.TrimSpace(c.Draft)
	if strings.HasPrefix(c.Draft, "//") {
		q = q[1:]
	}
	return q
}

// Keep tentative edits separate from the next turn until "Use Council".
// Removing a provider and adding it again moves it to the end.
func (c *ChatState) openPanel() {
	if !c.twoModels() {
		c.dialog("Council", "Council needs at least two subscription providers.")
		return
	}
	if c.Table {
		c.dialog("Council", "Clear the TSV table before choosing Council.")
		return
	}
	panel := c.Binding.Providers[:2]
	if c.Depth == "Council" && len(c.recipients) > 1 {
		panel = c.recipients
	}
	c.panelPicker(panel, 0)
}

func (c *ChatState) panelPicker(panel []string, selected int) {
	var options []string
	for _, id := range c.Binding.Providers {
		prefix := "[ ] "
		if n := slices.Index(panel, id); n >= 0 {
			prefix = fmt.Sprintf("[%d] ", n+1)
		}
		options = append(options, prefix+providerLabel(id))
	}
	options = append(options, "Use Council")
	hint := "Enter adds or removes a provider. Choose at least two in send order.\nSeparate answers, no history or synthesis."
	if len(panel) < 2 {
		hint = "Choose at least two providers before using Council."
	}
	c.dialog("Council providers", hint, options...)
	c.panel = panel
	c.Selected = selected
}

func (c *ChatState) choosePanel(index int) {
	providers := c.Binding.Providers
	if index == len(providers) {
		if c.Binding.permits(c.panel, true) {
			c.recipients, c.Depth = c.panel, "Council"
			c.dialog("", "")
			c.Notice = "Council selected. Use /model to edit providers."
		}
		return
	}
	id := providers[index]
	panel := slices.Clone(c.panel)
	if i := slices.Index(panel, id); i >= 0 {
		panel = slices.Delete(panel, i, i+1)
	} else {
		panel = append(panel, id)
	}
	c.panelPicker(panel, index)
}

func (c *ChatState) selectDepth(depth string) {
	if depth == "Council" {
		if c.Binding.subscription() {
			c.openPanel()
			return
		}
		if !c.twoModels() {
			c.Notice = "Council needs two approved local models. Preference unchanged."
			return
		}
	} else if c.Depth == "Council" {
		c.recipients = nil
	}
	c.Depth = depth
	c.Notice = depth + " selected for the next message."
}

func (c *ChatState) pickOpponent() {
	original := c.Turns[len(c.Turns)-1].Model
	var choices []string
	for _, id := range c.Binding.Providers {
		if id != original {
			choices = append(choices, id)
		}
	}
	c.dialog("Second provider", "Original · "+providerLabel(original)+"\nChoose another provider to preview the same question and frozen passages.", choices...)
}

func (c ChatState) opinionDisclosure(id string) string {
	if c.secondOpinionUnavailable() != "" || !c.Binding.permits([]string{id}, false) {
		return ""
	}
	last := c.Turns[len(c.Turns)-1]
	if last.Model == id {
		return ""
	}
	var preview strings.Builder
	fmt.Fprintf(&preview, "%s\nSend to · %s\nOriginal · %s. No history or original answer. Providers can agree in error.\nQuestion · %s", subscriptionWarning, providerLabel(id), providerLabel(last.Model), last.Question)
	writePassages(&preview, last.Citations)
	return preview.String()
}

func (c ChatState) lastTurnID() string {
	for i := len(c.Turns) - 1; i >= 0; i-- {
		if c.Turns[i].TurnID != "" {
			return c.Turns[i].TurnID
		}
	}
	return ""
}

// Match the API's explicit parent walk and UTF-16 answer limit. The server
// constructs history. The terminal posts the parent ID only.
func (c ChatState) writeHistory(preview *strings.Builder, provider string) bool {
	parent := c.lastTurnID()
	if c.Fork {
		parent = c.ForkParent
	}
	path := chatPath(c.Turns, parent)
	// chatPath intentionally tolerates incomplete snapshots for display.
	// A partial path cannot establish what the server might send.
	if parent != "" && (len(path) == 0 || path[0].ParentTurnID != "") {
		return false
	}
	start := len(path)
	for start > 0 && len(path)-start < 6 {
		t := path[start-1]
		// After a dropped stream the same parent could already be
		// completed on the server. Never assume that means zero history.
		if !terminalChatState(t.State) {
			return false
		}
		if t.State != "completed" || t.ChallengeOf != "" || t.Model != provider || t.Destinations == nil {
			break
		}
		if t.Depth == "grounded" || t.Depth == "research" || t.Depth == "council" {
			break
		}
		if t.Depth != "quick" || len(t.Destinations) != 1 || t.Destinations[0] != provider {
			return false
		}
		start--
	}
	fmt.Fprintf(preview, "\nPrevious Quick exchanges · %d", len(path)-start)
	for _, t := range path[start:] {
		answer := utf16.Encode([]rune(t.Answer))
		fmt.Fprintf(preview, "\nYou · %s\n%s · %s", t.Question, provider, string(utf16.Decode(answer[:min(len(answer), 4096)])))
	}
	return true
}
