package tui

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// A card's shell is the one the app's card drawer shows: the person's own shell in the card's
// folder, kept by Control Rod (services/api card-terminals.ts). The room joins it over its own
// socket with the command line's sign-in (plan steps 11 and 12). Leaving the room leaves the shell
// running; one view types at a time, and the server tells the other where the typing went.

// OpenCardShell opens (or joins) a card's shell at cols × rows and shows it inside the room's frame.
func OpenCardShell(ctx context.Context, apiURL, token, packageID, title string, cols, rows int) (*Session, error) {
	base := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if base == "" || token == "" {
		return nil, errors.New("the room is not signed in to Control Rod")
	}
	body, _ := json.Marshal(map[string]int{"cols": cols, "rows": rows})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/packages/"+url.PathEscape(packageID)+"/terminal", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := (&http.Client{Timeout: DefaultClientTimeout}).Do(req)
	if err != nil {
		return nil, err
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
	var view struct {
		ID      string `json:"id"`
		Message string `json:"message"`
		Error   string `json:"error"`
	}
	_ = json.Unmarshal(raw, &view)
	if resp.StatusCode != http.StatusCreated || view.ID == "" {
		if m := strings.TrimSpace(view.Message); m != "" {
			return nil, errors.New(m)
		}
		return nil, fmt.Errorf("the app answered %d", resp.StatusCode)
	}
	wsURL := "ws" + strings.TrimPrefix(base, "http") + "/terminals/" + url.PathEscape(view.ID) + "/room-socket"
	dctx, cancel := context.WithTimeout(ctx, DefaultClientTimeout)
	defer cancel()
	conn, _, err := websocket.Dial(dctx, wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(4 << 20)
	return joinCardShell(conn, title, cols, rows), nil
}

// joinCardShell shows a card shell's socket inside the frame.
func joinCardShell(conn *websocket.Conn, title string, cols, rows int) *Session {
	ctx, cancel := context.WithCancel(context.Background())
	pr, pw := io.Pipe()
	w := &socketWriter{ctx: ctx, conn: conn}
	s := newSession("card shell", title, cols, rows, pr, w)
	s.Keeps = true
	s.resize = func(c, r int) { w.send(map[string]any{"r": []int{c, r}}) }
	// The room's size applies at once: the server takes it from the view that types, and the room
	// sends it again when it first types (services/api card-terminals.ts resizeFrom).
	w.send(map[string]any{"r": []int{cols, rows}})
	var once sync.Once
	finish := func() { once.Do(func() { _ = pw.Close(); close(s.done) }) }
	go func() {
		defer finish()
		for {
			typ, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			if typ == websocket.MessageBinary {
				if _, err := pw.Write(data); err != nil {
					return
				}
				continue
			}
			var msg struct {
				Exit     *int   `json:"exit"`
				Note     string `json:"note"`
				Stopping bool   `json:"stopping"`
			}
			if json.Unmarshal(data, &msg) != nil {
				continue
			}
			switch {
			case msg.Note != "":
				s.setNote(msg.Note)
			case msg.Stopping:
				s.setNote("Control Rod is restarting; this shell will end")
			}
		}
	}()
	s.stop = func() {
		// Leaving joins nothing up: the card's shell keeps running in the app.
		_ = conn.Close(websocket.StatusNormalClosure, "room closed")
		cancel()
		select {
		case <-s.done:
		case <-time.After(2 * time.Second):
			finish()
		}
	}
	return s
}

// socketWriter sends typing as the socket's text messages, {"i": text}.
type socketWriter struct {
	ctx  context.Context
	conn *websocket.Conn
	mu   sync.Mutex
}

func (w *socketWriter) Write(b []byte) (int, error) {
	if err := w.send(map[string]any{"i": string(b)}); err != nil {
		return 0, err
	}
	return len(b), nil
}

func (w *socketWriter) send(v any) error {
	msg, _ := json.Marshal(v)
	w.mu.Lock()
	defer w.mu.Unlock()
	ctx, cancel := context.WithTimeout(w.ctx, 10*time.Second)
	defer cancel()
	return w.conn.Write(ctx, websocket.MessageText, msg)
}
