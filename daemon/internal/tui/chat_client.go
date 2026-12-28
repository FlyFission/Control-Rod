package tui

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

// ChatClient is independent of the room socket, CLI token and cookie jar.
// Only the pilot's pinned local endpoint is eligible for a device grant.
type ChatClient struct {
	base, grant string
	expiresAt   time.Time
	http        *http.Client
}

const defaultChatEndpoint = "http://127.0.0.1:7300"

var deviceGrantPattern = regexp.MustCompile(`^[a-fA-F0-9]{64}$`)

func NewChatClient(base, grant string) *ChatClient {
	if base != defaultChatEndpoint || !deviceGrantPattern.MatchString(grant) {
		return nil
	}
	return &ChatClient{base: base, grant: grant, http: &http.Client{
		Transport:     &http.Transport{DisableCompression: true, IdleConnTimeout: 30 * time.Second, ResponseHeaderTimeout: 10 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// exchange redeems the one-use code exactly once, on the pinned transport.
// Never try capabilities with that code, retry it or persist either secret.
// Measure expiry from the beginning of the exchange to avoid extending it
// by the response latency.
func (c *ChatClient) exchange(ctx context.Context, cliToken string) *ChatClient {
	if c.grant == cliToken || !deviceGrantPattern.MatchString(c.grant) {
		return nil
	}
	started := time.Now()
	var result struct {
		Token     string
		ExpiresIn int
	}
	if err := c.json(ctx, "devices/exchange", struct{}{}, &result); err != nil ||
		!deviceGrantPattern.MatchString(result.Token) || result.Token == c.grant || result.Token == cliToken ||
		result.ExpiresIn <= 0 || result.ExpiresIn > 600 {
		c.http.CloseIdleConnections()
		return nil
	}
	return &ChatClient{base: c.base, http: c.http, grant: result.Token, expiresAt: started.Add(time.Duration(result.ExpiresIn) * time.Second)}
}

func (c *ChatClient) expired() bool {
	return !c.expiresAt.IsZero() && !time.Now().Before(c.expiresAt)
}

type chatStatus int

func (s chatStatus) Error() string { return fmt.Sprintf("Chat HTTP %d", s) }

var chatID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var badChatResponse = errors.New("invalid Chat response")

func (c *ChatClient) request(ctx context.Context, path string, body any) (io.ReadCloser, error) {
	if c.expired() {
		return nil, chatStatus(401)
	}
	var buf bytes.Buffer
	method := "GET"
	if body != nil {
		method = "POST"
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return nil, err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+"/chat/"+path, &buf)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.grant)
	req.Header.Set("Sec-Fetch-Site", "none")
	req.Header.Set("Accept", "application/json")
	if strings.Contains(path, "/events?") {
		req.Header.Set("Accept", "text/event-stream")
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode/100 != 2 {
		res.Body.Close()
		return nil, chatStatus(res.StatusCode)
	}
	return res.Body, nil
}

func (c *ChatClient) json(ctx context.Context, path string, body, result any) error {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	r, err := c.request(ctx, path, body)
	if err != nil {
		return err
	}
	defer r.Close()
	if result == nil {
		return nil
	}
	b, err := io.ReadAll(io.LimitReader(r, 8<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(b, result)
}

type chatEvent struct {
	Kind, TurnID, State, Text string
	Seq                       int
	Citation                  *ChatCitation
}
type chatResult struct {
	savedPath    string
	purpose      string
	proposals    []ChatProposal
	proposal     ChatProposal
	binding      ChatBinding
	op           string
	thread, turn string
	event        chatEvent
	threads      []ChatThread
	turns        []ChatTurn
	err          error
}

func emitChat(ctx context.Context, out chan<- chatResult, r chatResult) bool {
	select {
	case <-ctx.Done():
		return false
	case out <- r:
		return true
	}
}

func (c *ChatClient) check(ctx context.Context, out chan<- chatResult) {
	var b ChatBinding
	err := c.json(ctx, "capabilities", nil, &b)
	emitChat(ctx, out, chatResult{binding: b, op: "capabilities", err: err})
}

func (c *ChatClient) snapshot(ctx context.Context, id string) ([]ChatTurn, error) {
	if !chatID.MatchString(id) {
		return nil, badChatResponse
	}
	var res struct {
		ID    string
		Turns []ChatTurn
	}
	err := c.json(ctx, "threads/"+id, nil, &res)
	if err != nil {
		return nil, err
	}
	if res.ID != id || res.Turns == nil || len(res.Turns) > 200 {
		return nil, badChatResponse
	}
	// Resolve only earlier records in this scoped snapshot. An original
	// travels with the alternate for inspection, never as a history parent.
	seen := make(map[string]ChatTurn, len(res.Turns))
	for i := range res.Turns {
		t := &res.Turns[i]
		if !chatID.MatchString(t.TurnID) || t.Seq < 0 || seen[t.TurnID].TurnID != "" ||
			(t.ParentTurnID != "" && seen[t.ParentTurnID].TurnID == "") ||
			(!terminalChatState(t.State) && t.State != "running") {
			return nil, badChatResponse
		}
		if original, ok := seen[t.ChallengeOf]; ok && original.ChallengeOf == "" {
			t.original, t.opinionThread = &original, id
		}
		seen[t.TurnID] = *t
	}
	return res.Turns, nil
}

func (c *ChatClient) perform(ctx context.Context, out chan<- chatResult, act Action, st ChatState) {
	r := chatResult{binding: st.Binding, thread: st.ThreadID}
	switch act.Kind {
	case ActionChatExport:
		r.op = "export"
		r.err = c.exportBrief(ctx, st)
		if r.err == nil {
			r.savedPath = st.exportPlan.path()
		}
	case ActionChatProposal:
		r.op, r.purpose = "proposal", act.Reason
		if !chatID.MatchString(st.ThreadID) {
			r.err = badChatResponse
			break
		}
		switch act.Reason {
		case "/hold":
			msg := map[string]string{"turnId": st.Turns[len(st.Turns)-1].TurnID, "title": "Chat brief", "body": st.Brief}
			r.err = c.json(ctx, "briefs/"+st.ThreadID+"/proposals", msg, &r.proposal)
		case "/revoke":
			if !chatID.MatchString(act.Path) {
				r.err = badChatResponse
				break
			}
			r.err = c.json(ctx, "proposals/"+act.Path+"/withdraw", struct{}{}, &r.proposal)
		default:
			var res struct{ Proposals []ChatProposal }
			r.err = c.json(ctx, "threads/"+st.ThreadID, nil, &res)
			r.proposals = res.Proposals
		}
	case ActionChatThreads:
		r.op = "threads"
		var res struct{ Threads []ChatThread }
		r.err = c.json(ctx, "threads", nil, &res)
		r.threads = res.Threads
	case ActionChatRestore:
		r.op, r.thread, r.purpose = "restore", act.Path, act.Reason
		r.turns, r.err = c.snapshot(ctx, act.Path)
	case ActionChatStop:
		r.op = "stop"
		r.turn = st.Turns[len(st.Turns)-1].TurnID
		if !chatID.MatchString(r.turn) {
			return
		}
		r.err = c.json(ctx, "turns/"+r.turn+"/cancel", struct{}{}, nil)
	case ActionChatSend:
		r.op = "accepted"
		if !st.Binding.paired() || len(st.Turns) == 0 {
			r.err = badChatResponse
			break
		}
		last := st.Turns[len(st.Turns)-1]
		if st.Binding.subscription() && !last.Lookup && !st.Binding.permits(last.Destinations, act.Reason == "council") {
			r.err = badChatResponse
			break
		}
		if r.thread == "" {
			var thread ChatThread
			r.err = c.json(ctx, "threads", struct{}{}, &thread)
			if r.err != nil {
				break
			}
			r.thread = thread.ID
		}
		if !chatID.MatchString(r.thread) {
			r.err = badChatResponse
			break
		}
		var uuid [16]byte
		rand.Read(uuid[:])
		uuid[6] = (uuid[6] & 15) | 64
		uuid[8] = (uuid[8] & 63) | 128
		key := fmt.Sprintf("%x-%x-%x-%x-%x", uuid[:4], uuid[4:6], uuid[6:8], uuid[8:10], uuid[10:])
		msg := map[string]any{"question": act.PromptText, "depth": act.Reason, "requestKey": key}
		if st.Binding.subscription() {
			if !last.Lookup {
				msg["destinations"] = last.Destinations
			}
		} else if last.useChallenger && st.ChallengeOf == "" && !st.Table && act.Reason != "council" {
			msg["seat"] = "challenger"
		}
		if parent := last.ParentTurnID; parent != "" {
			msg["parentTurnId"] = parent
		} else {
			msg["parentTurnId"] = nil
		}
		if st.ChallengeOf != "" {
			msg["challengeOf"] = st.ChallengeOf
		} else if st.Source != "" {
			title := "Selected text"
			if st.Table {
				title = "Selected table.tsv"
			}
			msg["sources"] = []map[string]string{{"title": title, "text": st.Source}}
		}
		var res struct{ TurnID string }
		prefix := "threads/" + r.thread
		r.err = c.json(ctx, prefix+"/turns", msg, &res)
		var status chatStatus
		if r.err != nil && (!errors.As(r.err, &status) || status >= 500) {
			// Delivery is uncertain. Read by the original key, never repeat POST.
			r.err = c.json(ctx, prefix+"/attempts/"+key, nil, &res)
		}
		if r.err == nil && !chatID.MatchString(res.TurnID) {
			r.err = badChatResponse
		}
		r.turn = res.TurnID
	}
	emitChat(ctx, out, r)
}

func terminalChatState(s string) bool {
	switch s {
	case "completed", "cancelled", "failed", "interrupted":
		return true
	}
	return false
}

// Process complete SSE frames incrementally, checking the contiguous watermark
// before any output reaches the reducer. A slow renderer applies backpressure.
func (c *ChatClient) read(ctx context.Context, r chatResult, cursor *int, out chan<- chatResult) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	body, err := c.request(ctx, fmt.Sprintf("turns/%s/events?after=%d", r.turn, *cursor), nil)
	if err != nil {
		return err
	}
	defer body.Close()
	scan := bufio.NewScanner(body)
	scan.Buffer(make([]byte, 4096), 256<<10)
	var data strings.Builder
	for scan.Scan() {
		line := scan.Text()
		if strings.HasPrefix(line, "data:") {
			if data.Len() > 256<<10 {
				return badChatResponse
			}
			data.WriteString(strings.TrimPrefix(line, "data:"))
			data.WriteByte('\n')
		}
		if line != "" || data.Len() == 0 {
			continue
		}
		var e chatEvent
		err = json.Unmarshal([]byte(data.String()), &e)
		data.Reset()
		if err != nil || e.TurnID != r.turn {
			return badChatResponse
		}
		if e.Seq <= *cursor {
			continue
		}
		if e.Seq != *cursor+1 {
			return badChatResponse
		}
		switch e.Kind {
		case "stage", "delta", "source":
		case "finished":
			if !terminalChatState(e.State) {
				return badChatResponse
			}
		default:
			return badChatResponse
		}
		r.op, r.event = "event", e
		if !emitChat(ctx, out, r) {
			return ctx.Err()
		}
		*cursor = e.Seq
		if e.Kind == "finished" {
			// The acknowledgement and SSE frames omit the resolved Auto depth
			// and rationale. Publish completion first, then read metadata only.
			if e.State == "completed" {
				var saved ChatTurn
				r.op = "route"
				r.err = c.json(ctx, "turns/"+r.turn, nil, &saved)
				r.turns = []ChatTurn{saved}
				emitChat(ctx, out, r)
			}
			return nil
		}
	}
	return io.ErrUnexpectedEOF
}

func (c *ChatClient) follow(ctx context.Context, out chan<- chatResult, b ChatBinding, thread string, t ChatTurn) {
	r := chatResult{binding: b, thread: thread, turn: t.TurnID}
	cursor := t.Seq
	for attempt := 0; attempt < 4; attempt++ {
		err := c.read(ctx, r, &cursor, out)
		if err == nil || ctx.Err() != nil {
			return
		}
		if err == chatStatus(410) {
			var turns []ChatTurn
			turns, err = c.snapshot(ctx, thread)
			if err == nil {
				for _, snap := range turns {
					if snap.TurnID == t.TurnID && snap.Seq >= cursor {
						cursor = snap.Seq
						r.op, r.turns = "replace", []ChatTurn{snap}
						if !emitChat(ctx, out, r) || terminalChatState(snap.State) {
							return
						}
						break
					}
				}
			}
		}
		r.err = err
		if err == chatStatus(401) || err == chatStatus(403) {
			break
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(attempt+1) * 150 * time.Millisecond):
		}
		r.err = nil
	}
	r.op = "lost"
	emitChat(ctx, out, r)
}

// applyChat is called only by the input loop. A stop requested while waiting
// for acknowledgement is delivered as soon as the server reveals the turn ID.
func (c *ChatClient) applyChat(ctx context.Context, out chan<- chatResult, s *ChatState, r chatResult) {
	if c.expired() {
		s.revoke()
		return
	}
	if s.Revoked {
		return
	}
	if r.op != "capabilities" && !r.binding.same(s.Binding) {
		return
	}
	if r.err == chatStatus(401) || r.err == chatStatus(403) {
		s.revoke()
		return
	}
	if r.op == "capabilities" {
		if !s.Binding.paired() {
			s.Loading = false
		}
		if r.err != nil {
			if !s.Binding.paired() {
				s.Notice = "Cannot verify the Chat device."
			}
			return
		}
		if s.Binding.paired() && !r.binding.same(s.Binding) {
			s.revoke()
			return
		}
		if !s.Binding.paired() {
			s.Notice = ""
		}
		s.Binding = r.binding
		return
	}
	if r.op == "export" {
		s.Loading = false
		s.Notice = ""
		if r.err != nil {
			s.dialog("Export failed", "Check the private folder and current access. Existing files are never overwritten.")
		} else {
			s.dialog("Local brief saved", r.savedPath)
		}
		s.exportPlan = chatExportPlan{}
		return
	}
	if r.op == "proposal" {
		s.Loading = false
		if r.err != nil {
			s.Notice = "Cannot confirm proposal state. Check /proposals."
			return
		}
		if r.purpose == "/hold" || r.purpose == "/revoke" {
			s.Notice = "Proposal " + r.proposal.State + " · " + r.proposal.ID
			return
		}
		s.proposalList(r.purpose, r.proposals)
		return
	}
	if r.op == "threads" || r.op == "restore" {
		if !s.Loading || (r.op == "restore" && (r.thread != s.opening.thread || (r.purpose == "refresh" && r.thread != s.ThreadID))) {
			return
		}
		opening := s.opening
		s.opening = pendingRestore{}
		s.Loading = false
		s.Notice = ""
		// A delayed reply must never move private work to a new thread or branch.
		if s.Dialog != "" || s.Draft != "" || s.Source != "" || (r.op == "restore" && (opening.depth != s.Depth || opening.alternate != s.UseChallenger || !slices.Equal(opening.recipients, s.recipients))) {
			s.Notice = "Thread unchanged. Finish editing before switching."
			return
		}
		if r.err != nil {
			s.Notice = "Unable to read this thread."
			return
		}
		if r.op == "threads" {
			s.Threads = r.threads
			s.threadList()
			return
		}
		if r.purpose != "refresh" {
			s.fresh()
		}
		s.ThreadID, s.Turns, s.Scroll = r.thread, r.turns, -1
		if len(s.Turns) > 0 {
			last := s.Turns[len(s.Turns)-1]
			s.Turns = chatPath(r.turns, last.TurnID)
			if terminalChatState(last.State) && len(s.Turns) < len(r.turns) {
				var options []string
				parents := map[string]bool{}
				for _, t := range r.turns {
					parents[t.ParentTurnID] = true
				}
				s.Branches = nil
				for i := len(r.turns) - 1; i >= 0; i-- {
					t := r.turns[i]
					if !parents[t.TurnID] {
						s.Branches = append(s.Branches, t.TurnID)
						label := t.Model
						if t.ChallengeOf != "" {
							label = "Second opinion · " + label
						}
						options = append(options, label+" · "+t.TurnID+" · "+t.Question)
					}
				}
				s.Turns = r.turns
				s.dialog("Branches", "Choose a branch. Esc opens the latest.", options...)
			}
			if !terminalChatState(last.State) {
				s.Busy, s.Stage = true, "Reconnecting"
				go c.follow(ctx, out, s.Binding, s.ThreadID, last)
			}
		}
		return
	}
	if r.op == "route" {
		if r.err != nil || r.thread != s.ThreadID || len(s.Turns) == 0 || len(r.turns) != 1 {
			return
		}
		saved, last := r.turns[0], &s.Turns[len(s.Turns)-1]
		if last.TurnID == r.turn && saved.TurnID == r.turn && last.Seq == saved.Seq && last.State == "completed" && saved.State == last.State {
			// A delayed receipt must not turn a different record into a
			// completed comparison. Keep the live text and unresolved route.
			if !slices.Equal(last.Destinations, saved.Destinations) {
				// A source check with no matches stays on the host. Only
				// drop the proposed recipient for that exact saved turn.
				if len(last.Destinations) != 1 || saved.Destinations != nil || saved.Model != "Source check" ||
					(saved.Depth != "grounded" && saved.Depth != "research") || len(saved.Citations) != 0 || len(last.Citations) != 0 ||
					last.ChallengeOf != "" || saved.ChallengeOf != "" || last.ParentTurnID != saved.ParentTurnID ||
					saved.Question != last.Question || saved.Answer != last.Answer {
					return
				}
				last.Destinations = nil
			}
			if last.ChallengeOf != "" && (saved.ChallengeOf != last.ChallengeOf || saved.ParentTurnID != last.ParentTurnID ||
				saved.Question != last.Question || saved.Model != last.Model || saved.Answer != last.Answer ||
				saved.Lookup || saved.Seats != nil || !samePassages(saved.Citations, last.Citations)) {
				return
			}
			last.Depth, last.Reason, last.Model = saved.Depth, saved.Reason, saved.Model
		}
		return
	}
	if !s.Busy || len(s.Turns) == 0 {
		return
	}
	last := &s.Turns[len(s.Turns)-1]
	if r.op == "accepted" {
		if last.TurnID != "" {
			return
		}
		scope := s.submitted
		s.submitted = submittedScope{}
		sameSource := s.Source == scope.source && s.Table == scope.table
		if last.ChallengeOf == "" && sameSource && r.err == nil {
			s.Source = ""
			s.Table = false
		}
		s.ChallengeOf = ""
		if r.err != nil {
			last.State = "unconfirmed"
			if r.err == chatStatus(400) || r.err == chatStatus(409) || r.err == chatStatus(429) {
				last.State = "declined"
				if last.ChallengeOf != "" {
					// A challenge is never an ordinary question. Keep any staged
					// draft separate, including its sources and model.
					s.Turns = s.Turns[:len(s.Turns)-1]
				} else if s.Draft == "" && s.Depth == "" && !s.UseChallenger && len(s.recipients) == 0 && sameSource && s.Dialog == "" {
					s.Depth, s.UseChallenger, s.recipients = scope.depth, scope.alternate, scope.recipients
					s.Fork, s.ForkParent = scope.fork, scope.forkParent
					s.Draft = DraftOf(last.Question)
					s.Cursor = len([]rune(s.Draft))
					s.Turns = s.Turns[:len(s.Turns)-1]
				} else if sameSource {
					// Do not attach the prior selection to a newer draft.
					s.Source, s.Table = "", false
				}
				s.Busy, s.Stopping = false, false
				s.Notice = "Request declined. Check depth, selected text and model readiness."
				return
			}
			s.Busy, s.Stopping = false, false
			s.Notice = "Could not confirm acceptance. Check /threads before sending again."
			return
		}
		s.ThreadID, last.TurnID, last.State, s.Stage = r.thread, r.turn, "running", "Accepted"
		if s.ForkParent != "" || last.ChallengeOf != "" || len(s.Turns) > 1 {
			s.Turns = chatPath(s.Turns, last.TurnID)
			last = &s.Turns[len(s.Turns)-1]
		}
		if s.Stopping {
			go c.perform(ctx, out, Action{Kind: ActionChatStop}, s.requestCopy())
		}
		go c.follow(ctx, out, s.Binding, s.ThreadID, *last)
		return
	}
	if last.TurnID != r.turn || s.ThreadID != r.thread {
		return
	}
	switch r.op {
	case "stop":
		if r.err != nil {
			s.Stopping = false
			s.Notice = "Stop unconfirmed. Try /stop again."
		}
	case "lost":
		s.Busy, s.Stopping = false, false
		s.Notice = "Stream interrupted. Reopen with /threads to check the result."
	case "replace":
		*last = r.turns[0]
		s.Busy = !terminalChatState(last.State)
	case "event":
		e := r.event
		if e.Seq != last.Seq+1 {
			return
		}
		last.Seq = e.Seq
		switch e.Kind {
		case "stage":
			s.Stage = e.Text
		case "delta":
			last.Answer += e.Text
		case "source":
			if e.Citation != nil {
				last.Citations = append(last.Citations, *e.Citation)
			}
		case "finished":
			last.State = e.State
			s.Busy = false
		}
	}
	if !s.Busy {
		s.Stopping = false
		if s.Focus == focusStop {
			s.Focus = 0
		}
	}
}
