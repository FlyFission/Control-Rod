package tui

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// Setup comes before the first task. The app's Setup page is where a person says which agents do
// the work and which check it, when Control Rod checks with them, what needs their passkey and
// where their repositories are; its "Looks right" confirms it. Until that is confirmed the room
// holds the task line behind a box that says what Control Rod is and opens Setup, so nobody's
// first minute is a task sent into an installation on defaults they never saw. Nothing is set up
// from here: the room only reads whether it was confirmed (GET /setup).

// FetchSetupConfirmed reports whether the person has confirmed setup in the app.
func FetchSetupConfirmed(ctx context.Context, hc *http.Client, baseURL, token string) (bool, error) {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if hc == nil {
		hc = &http.Client{Timeout: DefaultClientTimeout}
	}
	var view struct {
		Confirmed *bool `json:"confirmed"`
	}
	if err := getJSON(ctx, hc, base+"/setup", token, &view); err != nil {
		return false, err
	}
	if view.Confirmed == nil {
		return false, errors.New("GET /setup: no answer about setup")
	}
	return *view.Confirmed, nil
}

// SignInLink asks the app for a one-time link that opens it in this computer's browser, signed in
// (the link `controlrod open` uses). The link carries a code: it is opened, never shown.
func SignInLink(ctx context.Context, hc *http.Client, baseURL, token string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if hc == nil {
		hc = &http.Client{Timeout: DefaultClientTimeout}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/auth/cli/sign-in-link", bytes.NewReader(nil))
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := hc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("POST /auth/cli/sign-in-link: HTTP %d", resp.StatusCode)
	}
	var link struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(raw, &link); err != nil || !strings.HasPrefix(link.URL, "http") {
		return "", errors.New("POST /auth/cli/sign-in-link: no link in the answer")
	}
	return link.URL, nil
}

// ApplySetup records whether setup is confirmed. Unconfirmed, the setup box holds the room until
// it is confirmed or the person skips it for this session.
func ApplySetup(state AppState, confirmed bool) AppState {
	was := state.SetupHold
	state.SetupHold = !confirmed && !state.SetupSkipped
	if was && confirmed {
		state.StatusToast = "Setup is confirmed: type your first task"
	}
	return state
}

// updateSetupHold takes every key while the setup box is up: Enter opens Setup in the app, s goes
// on without it for this session, q leaves.
func updateSetupHold(state AppState, key KeyEvent) (AppState, Action) {
	switch {
	case key.Kind == KeyEnter, key.Kind == KeyRune && (key.Rune == 'o' || key.Rune == 'O'):
		state.StatusToast = "Opening Setup in your browser…"
		return state, Action{Kind: ActionOpenSetup}
	case key.Kind == KeyRune && (key.Rune == 's' || key.Rune == 'S'):
		state.SetupHold, state.SetupSkipped = false, true
		state.StatusToast = "Skipped for now: agents and check-ins are on their defaults until you confirm Setup in the app"
	case key.Kind == KeyCtrlC, key.Kind == KeyRune && (key.Rune == 'q' || key.Rune == 'Q'):
		return state, Action{Kind: ActionQuit}
	}
	return state, Action{Kind: ActionNone}
}

// setupLines is what the setup box says, wrapped by its renderer.
func setupLines(state AppState) []string {
	where := "Tasks you type here will go to " + fallbackText(state.PromptRepoName, "the repository you start controlrod in") + "."
	if state.NoRepo != "" {
		where = state.NoRepo + "."
	}
	return []string{
		"Control Rod gives a task to one coding agent, has a second agent check the work, and asks you before anything lands.",
		"",
		"Setup has not been confirmed on this computer yet. It takes about a minute, in the app:",
		"  · which agents do the work, and which check it",
		"  · when Control Rod checks with you, and what needs your passkey",
		"  · the folders your repositories are in",
		"",
		where,
	}
}

func renderSetupHold(state AppState, w int) string {
	p := state.Palette
	inner := w - 2
	lines := []string{buildTopBorder("┌", "┐", "─", "[ SET UP CONTROL ROD FIRST ]", "[s] Skip for now", w, p.Linework, p.BoldSlate)}
	for _, para := range setupLines(state) {
		if para == "" {
			lines = append(lines, frameRow("│", p.Linework, "", inner))
			continue
		}
		for _, l := range wrapText(para, inner-2) {
			lines = append(lines, frameRow("│", p.Linework, " "+p.Slate(l), inner))
		}
	}
	lines = append(lines,
		frameRow("│", p.Linework, "", inner),
		frameRow("│", p.Linework, " "+p.Muted("Enter opens Setup in the app · s skips for now · q quits"), inner),
		p.Linework("└"+strings.Repeat("─", inner)+"┘"),
	)
	return strings.Join(lines, "\n")
}
