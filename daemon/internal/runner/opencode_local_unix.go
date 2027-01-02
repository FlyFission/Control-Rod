//go:build unix

package runner

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
)

// The bridge's model endpoint for local seats. It sits on the bridge's own tool server, behind the
// same bearer token, so the fence needs no further opening.

// opencodeModelRoute is where OpenCode sends its chat requests.
const opencodeModelRoute = "/model/v1"

// filterTransport reaches addr, and nothing else, by a CONNECT tunnel through the egress filter at
// proxyAddr. The filter decides and records it; a tunnel, unlike a forwarded request, passes a
// streamed answer on as it comes.
func filterTransport(proxyAddr, addr string) *http.Transport {
	return &http.Transport{Proxy: nil, DisableCompression: true, MaxIdleConnsPerHost: 2,
		DialContext: func(ctx context.Context, _, want string) (net.Conn, error) {
			if want != addr {
				return nil, fmt.Errorf("%s is not the model server", want)
			}
			c, err := (&net.Dialer{Timeout: egressDialTimeout}).DialContext(ctx, "tcp", proxyAddr)
			if err != nil {
				return nil, err
			}
			stop := context.AfterFunc(ctx, func() { c.Close() })
			defer stop()
			if _, err := fmt.Fprintf(c, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", addr, addr); err != nil {
				c.Close()
				return nil, err
			}
			br := bufio.NewReader(c)
			resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
			if err != nil {
				c.Close()
				return nil, err
			}
			if resp.StatusCode != http.StatusOK {
				c.Close()
				return nil, fmt.Errorf("the run's egress filter answered %d for %s", resp.StatusCode, addr)
			}
			return &tunnelConn{Conn: c, r: br}, nil
		}}
}

// tunnelConn reads through the buffer that read the filter's answer.
type tunnelConn struct {
	net.Conn
	r *bufio.Reader
}

func (t *tunnelConn) Read(p []byte) (int, error) { return t.r.Read(p) }

// startModel connects the bridge to the run's model server and checks that it lists the chosen model:
// some servers answer an unknown name with whichever model is loaded.
func (b *opencodeBridge) startModel(ctx context.Context, proxyAddr string) error {
	s := b.cfg.Server
	if s == nil {
		return nil
	}
	b.model = &http.Client{Transport: filterTransport(proxyAddr, s.Addr), CheckRedirect: noRedirect}
	ctx, cancel := context.WithTimeout(ctx, localModelListWait)
	defer cancel()
	listed, err := serverModels(ctx, b.model, *s)
	if err != nil {
		return fmt.Errorf("the model server at %s did not answer (%v). Start it, then run this card again", s.Addr, err)
	}
	name := strings.TrimPrefix(b.cfg.Model, opencodeLocalProvider+"/")
	for _, m := range listed {
		if m.ID == name {
			b.cfg.window = m.window()
			return nil
		}
	}
	return fmt.Errorf("the model server at %s does not list %s. Load it there, or pick a model it lists", s.Addr, name)
}

// serveModel passes one chat request on to the model server. Only the chosen model is ever asked for,
// and only the body goes on: no header OpenCode set reaches the server.
func (b *opencodeBridge) serveModel(w http.ResponseWriter, r *http.Request) {
	if b.model == nil || b.cfg.Server == nil || r.URL.Path != opencodeModelRoute+"/chat/completions" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, grokMaxLine))
	var body map[string]json.RawMessage
	if err != nil || json.Unmarshal(raw, &body) != nil || body == nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	body["model"], _ = json.Marshal(strings.TrimPrefix(b.cfg.Model, opencodeLocalProvider+"/"))
	raw, err = json.Marshal(body)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, b.cfg.Server.url("chat/completions"), bytes.NewReader(raw))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := b.model.Do(req)
	if err != nil {
		http.Error(w, "the model server did not answer", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	if t := resp.Header.Get("Content-Type"); t != "" {
		w.Header().Set("Content-Type", t)
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(flushWriter{w, http.NewResponseController(w)}, resp.Body)
}

// flushWriter sends each piece of a streamed answer on at once.
type flushWriter struct {
	w  io.Writer
	rc *http.ResponseController
}

func (f flushWriter) Write(p []byte) (int, error) {
	n, err := f.w.Write(p)
	if err == nil {
		err = f.rc.Flush()
	}
	return n, err
}
