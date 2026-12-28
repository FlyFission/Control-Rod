package tui

import (
	"slices"
	"strings"
)

// The composer and the keyboard menu share the same actions as slash
// commands. Opening a control never consumes the message draft.
const (
	focusMessage = iota
	focusDepth
	focusSources
	focusOpinion
	focusModel
	focusCommands
	focusCode
	focusStop
)

func (c ChatState) controls() []string {
	labels := []string{"Message", "Depth", "Sources", "Second opinion", "Model", "Commands", "Code"}
	if c.Binding.subscription() {
		labels[focusModel] = "Provider"
	}
	if c.onOpinion() {
		labels[focusOpinion] = "Compare"
	}
	if c.Busy {
		labels = append(labels, "Stop")
	}
	return labels
}

func (c ChatState) secondOpinionUnavailable() string {
	switch {
	case c.Demo:
		return "Offline demo. No second model is connected."
	case !c.Binding.ready():
		return "Pair a device to request a second opinion."
	case c.Binding.subscription() && !c.twoModels():
		return "A second subscription provider is required."
	case !c.twoModels():
		return "A different approved local model is required."
	case c.Busy || c.Loading:
		return "Wait for the current request to finish."
	case len(c.Turns) == 0:
		return "Ask a question first."
	}
	last := c.Turns[len(c.Turns)-1]
	switch {
	case last.State != "completed" || !chatID.MatchString(last.TurnID) || !chatID.MatchString(c.ThreadID) || last.Question == "":
		return "Only a completed answer can be checked."
	case last.Lookup:
		return "A table lookup has no model answer to recheck."
	case last.Depth == "council" || last.Seats != nil || last.ChallengeOf != "":
		return "This turn already has a second opinion."
	case c.Binding.subscription() && (!c.Binding.permits(last.Destinations, false) || last.Model != last.Destinations[0]):
		return "The original subscription provider could not be verified."
	case !c.Binding.subscription() && (last.Destinations != nil || (last.Model != c.Binding.Model && last.Model != c.Binding.Challenger)):
		return "The original model is no longer configured."
	case last.Depth == "auto":
		return "Route unconfirmed. Use /refresh before requesting a second opinion."
	case !last.soloAnswer() || !visibleScope(last.Question) || !last.frozenScope():
		return "The saved question or evidence cannot be previewed safely. Use /refresh."
	}
	return ""
}

func (c ChatState) focusHelp() string {
	switch c.Focus {
	case focusDepth:
		return "Choose effort for the next message. It resets to Auto after sending."
	case focusSources:
		return "Inspect citations or stage text for the next message."
	case focusOpinion:
		if c.onOpinion() {
			return "Compare the two saved answers locally. No model call."
		}
		if reason := c.secondOpinionUnavailable(); reason != "" {
			return reason
		}
		if c.Binding.subscription() {
			return "Choose another provider. No history or original answer."
		}
		return "Preview a second local answer without conversation history."
	case focusModel:
		if c.Binding.subscription() {
			return "Choose a subscription provider for the next message."
		}
		return "Choose a local model for one solo answer."
	case focusCommands:
		return "Open a command line without changing the draft."
	case focusCode:
		return "Switch to Code. Your draft stays in Chat."
	case focusStop:
		return "Request cancellation of the active answer."
	}
	return ""
}

func (c *ChatState) openDepthPicker() {
	hint := "Next message only. A selection never sends your draft."
	if c.Demo {
		hint = "Offline demo. You can try the choices without running models."
	} else if !c.Binding.ready() {
		hint = "Choose a preference now. Sending requires a paired model."
	}
	entries := []string{
		"Auto      Choose from the question and selected text",
		"Quick     Conversation without attached text",
		"Grounded  Answer from selected text with citations",
		"Research  Examine selected passages only, no web search",
		"Council   Two separate local answers, no synthesis",
	}
	if c.Source == "" {
		entries[2] = "Grounded  Add text in Sources before sending"
		entries[3] = "Research  Requires selected text, no web search"
	} else {
		entries[1] = "Quick     Remove selected text before sending"
	}
	if c.Binding.subscription() {
		entries[4] = "Council   Choose subscription providers in order"
		if !c.twoModels() {
			entries[4] = "Council   Unavailable without two subscription providers"
		}
	} else if !c.twoModels() {
		entries[4] = "Council   Unavailable without two approved local models"
	}
	c.dialog("Next turn", hint, entries...)
	for i, d := range depths {
		if c.Depth == d {
			c.Selected = i
			break
		}
	}
}

func selectChatControl(s AppState) (AppState, Action) {
	focus := s.Chat.Focus
	s.Chat.Focus = focusMessage
	switch focus {
	case focusDepth:
		return chatCommand(s, "/depth", true)
	case focusSources:
		return chatCommand(s, "/sources", true)
	case focusOpinion:
		if s.Chat.onOpinion() {
			return chatCommand(s, "/compare", true)
		}
		return chatCommand(s, "/challenge", true)
	case focusModel:
		return chatCommand(s, "/model", true)
	case focusCommands:
		s.CommandLine = "/"
	case focusCode:
		return chatCommand(s, "/code", true)
	case focusStop:
		return stopChat(s)
	}
	return s, Action{}
}

func (c ChatState) alternateModel() string {
	if n := len(c.Turns); n > 0 && c.Turns[n-1].Model == c.Binding.Challenger {
		return c.Binding.Model
	}
	return c.Binding.Challenger
}

func (c ChatState) twoModels() bool {
	return c.Binding.ready() && c.Binding.Challenge && chatModelTag(c.Binding.Challenger) != "" && chatModelTag(c.Binding.Challenger) != chatModelTag(c.Binding.Model)
}

func (c ChatState) nextModel() string {
	switch {
	case c.Table:
		return "TSV lookup · no model"
	case c.Binding.subscription():
		return strings.Join(providerLabels(c.destinations()), " + ")
	case c.Depth == "Council" && c.twoModels():
		return c.Binding.Model + " + " + c.Binding.Challenger
	case c.UseChallenger && c.twoModels():
		return c.Binding.Challenger
	default:
		return c.Binding.Model
	}
}

func (c *ChatState) openModelPicker() {
	switch {
	case c.Demo:
		c.dialog("Model", "Offline demo. No model is connected.")
	case c.Table && c.Binding.paired():
		c.dialog("Model", "A TSV lookup reads recorded values without a model.")
	case !c.Binding.ready():
		c.dialog("Model", "A paired, configured provider is required for a generated answer.")
	case c.Binding.subscription() && c.Depth == "Council":
		c.openPanel()
	case c.Binding.subscription():
		c.dialog("Next provider", "One solo answer. The next message returns to "+providerLabel(c.Binding.Model)+".", c.Binding.Providers...)
		c.Selected = max(0, slices.Index(c.Options, c.destinations()[0]))
	case c.Depth == "Council":
		c.dialog("Model", c.councilRoute()+" Choose another depth for a solo reply.")
	case !c.twoModels():
		c.dialog("Model", "Primary · "+c.Binding.Model+"\nA second approved local model is unavailable.")
	default:
		c.dialog("Next model", "One solo answer on this device. The next message returns to Primary.", "Primary · "+c.Binding.Model, "Challenger · "+c.Binding.Challenger)
		if c.UseChallenger {
			c.Selected = 1
		}
	}
}
