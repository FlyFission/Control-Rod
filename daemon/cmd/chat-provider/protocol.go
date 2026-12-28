package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"unicode/utf8"

	"github.com/flyfission/control-rod/daemon/internal/digest"
	"github.com/flyfission/control-rod/daemon/internal/runner"
)

// The API supplies the system message and at most six turns of history.
// Keep roles and quoted evidence in one JSON document on stdin. In
// particular, neither slash commands nor @file references are expanded.
func readPrompt(in io.Reader) []byte {
	const limit = 512 << 10
	b, err := io.ReadAll(io.LimitReader(in, limit+1))
	if err != nil || len(b) > limit {
		return nil
	}
	// Reject duplicate keys, invalid Unicode and trailing objects.
	if _, err := digest.CanonicalSHA256(b); err != nil {
		return nil
	}
	var req map[string][]map[string]string
	if json.Unmarshal(b, &req) != nil || len(req) != 1 {
		return nil
	}
	messages := req["messages"]
	if len(messages) == 0 || len(messages) > 14 {
		return nil
	}
	role := "user"
	for i, m := range messages {
		if len(m) != 2 || strings.TrimSpace(m["content"]) == "" || strings.ContainsRune(m["content"], 0) {
			return nil
		}
		if i == 0 && m["role"] == "system" {
			continue
		}
		if m["role"] != role {
			return nil
		}
		if role == "user" {
			role = "assistant"
		} else {
			role = "user"
		}
	}
	if role != "assistant" {
		return nil
	}
	data, err := json.Marshal(req)
	if err != nil {
		return nil
	}
	return bytes.ReplaceAll(data, []byte("@"), []byte(`\u0040`))
}

// CLI records can contain fractional usage values. Check envelope fields
// separately from the integer-only canonical request schema.
func decodeRecord(data []byte, v any) bool {
	if !utf8.Valid(data) || json.Unmarshal(data, v) != nil {
		return false
	}
	d := json.NewDecoder(bytes.NewReader(data))
	if tok, err := d.Token(); err != nil || tok != json.Delim('{') {
		return false
	}
	seen := make(map[string]bool)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		name = strings.ToLower(name)
		var value json.RawMessage
		if err != nil || !ok || seen[name] || d.Decode(&value) != nil {
			return false
		}
		seen[name] = true
	}
	return true
}

type event struct {
	Denials      []json.RawMessage `json:"permission_denials"`
	Type         string            `json:"type"`
	Subtype      string            `json:"subtype"`
	APIKeySource string            `json:"apiKeySource"`
	Tools        []string          `json:"tools"`
	MCP          []json.RawMessage `json:"mcp_servers"`
	Plugins      []json.RawMessage `json:"plugins"`
	Error        json.RawMessage   `json:"error"`
	Event        struct {
		Type    string `json:"type"`
		Delta   block  `json:"delta"`
		Content block  `json:"content_block"`
	} `json:"event"`
	Message struct {
		Content []block `json:"content"`
	} `json:"message"`
	IsError    *bool  `json:"is_error"`
	StopReason string `json:"stop_reason"`
	Result     string `json:"result"`
}

type block struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func stream(ctx context.Context, a runner.Adapter, in io.Reader, out io.Writer) error {
	r := &io.LimitedReader{R: in, N: 4 << 20}
	sc := bufio.NewScanner(r)
	sc.Buffer(nil, 512<<10)
	enc := json.NewEncoder(out)
	var answer strings.Builder
	emit := func(text string) error {
		if len(text)+answer.Len() > 256<<10 || strings.ContainsRune(text, 0) {
			return refused
		}
		answer.WriteString(text)
		return enc.Encode(map[string]string{"text": text})
	}
	init, done := false, false
	for sc.Scan() {
		var e event
		if ctx.Err() != nil || done || !decodeRecord(sc.Bytes(), &e) || len(e.Error) > 0 || len(e.Denials) > 0 {
			return refused
		}
		if !init {
			if e.Type != "system" || e.Subtype != "init" || e.APIKeySource != "none" ||
				e.Tools == nil || len(e.Tools)+len(e.MCP)+len(e.Plugins) != 0 {
				return refused
			}
			init = true
			continue
		}
		switch e.Type {
		case "rate_limit_event":
		case "stream_event":
			switch e.Event.Type {
			case "content_block_delta":
				switch e.Event.Delta.Type {
				case "text_delta":
					if e.Event.Delta.Text != "" && emit(e.Event.Delta.Text) != nil {
						return refused
					}
				case "thinking_delta", "signature_delta":
				default:
					return refused
				}
			case "content_block_start":
				if !contentType(e.Event.Content.Type) {
					return refused
				}
			case "content_block_stop", "message_start", "message_delta", "message_stop":
			default:
				return refused
			}
		case "assistant":
			// This is a snapshot. Deltas and the confirmed result supply text.
			for _, b := range e.Message.Content {
				if !contentType(b.Type) {
					return refused
				}
			}
		case "result":
			ended, failed := a.TurnEnd(sc.Text())
			if !ended || failed || e.IsError == nil || *e.IsError || e.Subtype != "success" ||
				e.StopReason != "end_turn" || strings.TrimSpace(e.Result) == "" {
				return refused
			}
			if answer.Len() == 0 && emit(e.Result) != nil {
				return refused
			}
			if answer.String() != e.Result {
				return refused
			}
			done = true
		default:
			return refused
		}
	}
	if r.N <= 0 || sc.Err() != nil || !done {
		return refused
	}
	return nil
}

func contentType(kind string) bool {
	return kind == "text" || kind == "thinking" || kind == "redacted_thinking"
}
