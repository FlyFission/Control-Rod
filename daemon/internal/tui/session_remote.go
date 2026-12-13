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
	"unicode/utf8"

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
	w := &socketWriter{ctx: ctx, conn: conn, key: "i"}
	// The screen copy's replies go as answers, which never take the typing from the app.
	s := newSessionWith("card shell", title, cols, rows, pr, w, &socketWriter{ctx: ctx, conn: conn, key: "a"})
	s.Keeps = true
	// Sizes are sent from their own goroutine, newest only, so the room's loop never waits on
	// the socket. The server applies the room's size while the room types, else keeps it for
	// when it does (services/api card-terminals.ts resizeFrom).
	sizes := make(chan [2]int, 1)
	s.resize = func(c, r int) {
		select {
		case <-sizes:
		default:
		}
		sizes <- [2]int{c, r}
	}
	s.resize(cols, rows)
	go func() {
		for {
			select {
			case sz := <-sizes:
				_ = w.send(map[string]any{"r": []int{sz[0], sz[1]}})
			case <-ctx.Done():
				return
			}
		}
	}()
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
		// Leaving ends nothing: the card's shell keeps running in the app. The screen lets go at
		// once; the socket gets a short while to close politely, then its I/O is cut.
		closed := make(chan struct{})
		go func() {
			_ = conn.Close(websocket.StatusNormalClosure, "room closed")
			close(closed)
		}()
		finish()
		go func() {
			select {
			case <-closed:
			case <-time.After(time.Second):
			}
			cancel()
		}()
	}
	return s
}

// socketWriter sends text as the socket's messages, {key: text}: "i" for typing, "a" for the
// screen copy's answers.
type socketWriter struct {
	ctx  context.Context
	conn *websocket.Conn
	key  string
	tail []byte // the start of a character whose rest comes in the next write
}

// maxSocketText is the most raw text in one message: well under the server's input limit
// (256 KiB) even when every byte is escaped six-fold as JSON.
const maxSocketText = 32 << 10

func (w *socketWriter) Write(b []byte) (int, error) {
	n := len(b)
	text := append(w.tail, b...)
	text, w.tail = completeRunes(text)
	for _, part := range splitText(text, maxSocketText) {
		if err := w.send(map[string]any{w.key: string(part)}); err != nil {
			return 0, err
		}
	}
	return n, nil
}

// completeRunes splits off a character cut short at the end (its rest arrives in the next read),
// so a paste read in pieces never sends half a character.
func completeRunes(b []byte) (whole, rest []byte) {
	for i := len(b) - 1; i >= 0 && i >= len(b)-utf8.UTFMax; i-- {
		if utf8.RuneStart(b[i]) {
			if !utf8.FullRune(b[i:]) {
				return b[:i], append([]byte(nil), b[i:]...)
			}
			break
		}
	}
	return b, nil
}

// splitText cuts b into parts of at most n bytes, never inside a UTF-8 character.
func splitText(b []byte, n int) [][]byte {
	var parts [][]byte
	for len(b) > n {
		cut := n
		for cut > n-utf8.UTFMax && cut > 0 && !utf8.RuneStart(b[cut]) {
			cut--
		}
		if cut == 0 || !utf8.RuneStart(b[cut]) {
			cut = n
		}
		parts = append(parts, b[:cut])
		b = b[cut:]
	}
	if len(b) > 0 {
		parts = append(parts, b)
	}
	return parts
}

// send writes one message. The socket's writes may run at once (typing, answers and sizes);
// the websocket library keeps each message whole.
func (w *socketWriter) send(v any) error {
	msg, _ := json.Marshal(v)
	ctx, cancel := context.WithTimeout(w.ctx, 10*time.Second)
	defer cancel()
	return w.conn.Write(ctx, websocket.MessageText, msg)
}
