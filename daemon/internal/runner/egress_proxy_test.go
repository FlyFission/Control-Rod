package runner

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestEgressFilterBlocksAndAllowsConnect(t *testing.T) {
	// Spin up a local echo TCP server as the allowlisted target.
	targetLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer targetLn.Close()
	go func() {
		conn, err := targetLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.Copy(conn, conn)
	}()

	targetAddr := targetLn.Addr().String()
	ef, err := StartEgressFilter([]string{targetAddr})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()

	// 1. Blocked host returns 403 Forbidden.
	connBlocked, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer connBlocked.Close()
	_, _ = fmt.Fprintf(connBlocked, "CONNECT evil.example.com:443 HTTP/1.1\r\nHost: evil.example.com:443\r\n\r\n")
	respBlocked, err := http.ReadResponse(bufio.NewReader(connBlocked), nil)
	if err != nil {
		t.Fatal(err)
	}
	if respBlocked.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden for blocked host, got %d", respBlocked.StatusCode)
	}
	if respBlocked.Header.Get("X-ControlRod-Egress") != "blocked" {
		t.Fatalf("expected X-ControlRod-Egress=blocked header")
	}

	// 2. Allowlisted host tunnels cleanly without TLS MITM.
	connAllowed, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer connAllowed.Close()
	_, _ = fmt.Fprintf(connAllowed, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", targetAddr, targetAddr)
	br := bufio.NewReader(connAllowed)
	statusLine, err := br.ReadString('\n')
	if err != nil || !strings.Contains(statusLine, "200") {
		t.Fatalf("expected 200 Connection Established, got %q (err=%v)", statusLine, err)
	}
	// Drain blank line
	for {
		line, err := br.ReadString('\n')
		if err != nil || line == "\r\n" {
			break
		}
	}
	_, _ = connAllowed.Write([]byte("ping"))
	buf := make([]byte, 4)
	if _, err := io.ReadFull(br, buf); err != nil || string(buf) != "ping" {
		t.Fatalf("expected echoed 'ping', got %q (err=%v)", string(buf), err)
	}
}

func TestEgressFilterForwardsReplyAfterClientHalfCloses(t *testing.T) {
	targetLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer targetLn.Close()
	go func() {
		conn, err := targetLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		if msg, err := io.ReadAll(conn); err == nil {
			_, _ = fmt.Fprintf(conn, "reply:%s", msg)
		}
	}()

	target := targetLn.Addr().String()
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()
	conn, err := net.DialTimeout("tcp", ef.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target); err != nil {
		t.Fatal(err)
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("CONNECT response: %v, %v", resp, err)
	}
	if _, err := io.WriteString(conn, "hello"); err != nil {
		t.Fatal(err)
	}
	if err := conn.(*net.TCPConn).CloseWrite(); err != nil {
		t.Fatal(err)
	}
	if reply, err := io.ReadAll(br); err != nil || string(reply) != "reply:hello" {
		t.Fatalf("reply %q: %v", reply, err)
	}
}

// Closing the filter ends a tunnel that is already open, so no traffic outlives it.
func TestEgressFilterCloseEndsOpenTunnels(t *testing.T) {
	targetLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer targetLn.Close()
	go func() {
		conn, err := targetLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.Copy(conn, conn)
	}()
	target := targetLn.Addr().String()
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, _ = fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target)
	br := bufio.NewReader(conn)
	if line, err := br.ReadString('\n'); err != nil || !strings.Contains(line, "200") {
		t.Fatalf("tunnel not opened: %q %v", line, err)
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil || line == "\r\n" {
			break
		}
	}
	if err := ef.Close(); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _ = conn.Write([]byte("x"))
	if _, err := br.ReadByte(); err == nil {
		t.Fatal("tunnel still carried traffic after Close")
	} else if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatal("tunnel was left open after Close")
	}
}

// Bytes the client sends in the same write as the CONNECT headers still reach the target.
func TestEgressFilterForwardsBytesSentWithTheConnect(t *testing.T) {
	targetLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer targetLn.Close()
	go func() {
		conn, err := targetLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.Copy(conn, conn)
	}()
	target := targetLn.Addr().String()
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()
	conn, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, _ = fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\nping", target, target)
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	br := bufio.NewReader(conn)
	if line, err := br.ReadString('\n'); err != nil || !strings.Contains(line, "200") {
		t.Fatalf("tunnel not opened: %q %v", line, err)
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil || line == "\r\n" {
			break
		}
	}
	buf := make([]byte, 4)
	if _, err := io.ReadFull(br, buf); err != nil || string(buf) != "ping" {
		t.Fatalf("bytes sent with the CONNECT were lost: %q %v", buf, err)
	}
}

func TestEgressFilterPlainHTTPForwardingAllowsAndBlocks(t *testing.T) {
	allowedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Upstream", "ok")
		_, _ = fmt.Fprintf(w, "hello %s", r.URL.Path)
	}))
	defer allowedSrv.Close()

	blockedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatal("blocked upstream was contacted")
	}))
	defer blockedSrv.Close()

	allowedURL, err := url.Parse(allowedSrv.URL)
	if err != nil {
		t.Fatal(err)
	}
	ef, err := StartEgressFilter([]string{allowedURL.Host})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()

	proxyURL, err := url.Parse("http://" + ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{
		Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)},
		Timeout:   3 * time.Second,
	}

	resp, err := client.Get(allowedSrv.URL + "/api/tags")
	if err != nil {
		t.Fatalf("allowlisted plain HTTP request failed: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != "hello /api/tags" || resp.Header.Get("X-Upstream") != "ok" {
		t.Fatalf("unexpected allowed response: status=%d body=%q headers=%v", resp.StatusCode, string(body), resp.Header)
	}

	blockedResp, err := client.Get(blockedSrv.URL + "/secret")
	if err != nil {
		t.Fatalf("blocked plain HTTP request errored: %v", err)
	}
	_ = blockedResp.Body.Close()
	if blockedResp.StatusCode != http.StatusForbidden || blockedResp.Header.Get("X-ControlRod-Egress") != "blocked" {
		t.Fatalf("expected 403 X-ControlRod-Egress=blocked, got %d (%q)", blockedResp.StatusCode, blockedResp.Header.Get("X-ControlRod-Egress"))
	}
}

// openTunnel starts an echo target and a filter that allows it, and returns a CONNECT tunnel to it.
func openTunnel(t *testing.T) net.Conn {
	t.Helper()
	targetLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = targetLn.Close() })
	go func() {
		for {
			conn, err := targetLn.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				_, _ = io.Copy(conn, conn)
			}()
		}
	}()
	ef, err := StartEgressFilter([]string{targetLn.Addr().String()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ef.Close() })
	conn, err := net.DialTimeout("tcp", ef.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	target := targetLn.Addr().String()
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target); err != nil {
		t.Fatal(err)
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("CONNECT: %v %v", resp, err)
	}
	if br.Buffered() != 0 {
		t.Fatalf("unexpected bytes after the CONNECT reply")
	}
	return conn
}

func echoOnce(t *testing.T, conn net.Conn) {
	t.Helper()
	_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
	if _, err := conn.Write([]byte("x")); err != nil {
		t.Fatalf("write: %v", err)
	}
	buf := make([]byte, 1)
	if _, err := io.ReadFull(conn, buf); err != nil {
		t.Fatalf("echo: %v", err)
	}
}

func TestEgressFilterClosesAnIdleTunnel(t *testing.T) {
	old := tunnelIdleTimeout
	tunnelIdleTimeout = 200 * time.Millisecond
	t.Cleanup(func() { tunnelIdleTimeout = old })

	conn := openTunnel(t)
	echoOnce(t, conn)
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	start := time.Now()
	n, err := conn.Read(make([]byte, 1))
	if err == nil || n != 0 {
		t.Fatalf("idle tunnel stayed open: n=%d err=%v", n, err)
	}
	if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatalf("idle tunnel was not closed within 3s")
	}
	if waited := time.Since(start); waited < 100*time.Millisecond {
		t.Fatalf("tunnel closed after %v, before it was idle", waited)
	}
}

func TestEgressFilterKeepsABusyTunnelOpen(t *testing.T) {
	old := tunnelIdleTimeout
	tunnelIdleTimeout = 300 * time.Millisecond
	t.Cleanup(func() { tunnelIdleTimeout = old })

	conn := openTunnel(t)
	// Traffic every 50ms for well past the idle limit keeps the tunnel.
	deadline := time.Now().Add(1200 * time.Millisecond)
	for time.Now().Before(deadline) {
		echoOnce(t, conn)
		time.Sleep(50 * time.Millisecond)
	}
}

// startSink starts a TCP target that reads until the client half-closes, then replies with
// reply and closes. It returns the target's address.
func startSink(t *testing.T, reply string) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				_, _ = io.Copy(io.Discard, conn)
				_, _ = io.WriteString(conn, reply)
			}()
		}
	}()
	return ln.Addr().String()
}

// tunnelOnce opens a CONNECT tunnel through ef to target, sends payload, half-closes, reads
// the reply to the end and returns it.
func tunnelOnce(t *testing.T, ef *EgressFilter, target, payload string) string {
	t.Helper()
	conn, err := net.DialTimeout("tcp", ef.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target); err != nil {
		t.Fatal(err)
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("CONNECT: %v %v", resp, err)
	}
	if _, err := io.WriteString(conn, payload); err != nil {
		t.Fatal(err)
	}
	_ = conn.(*net.TCPConn).CloseWrite()
	out, err := io.ReadAll(br)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

func splitAddr(t *testing.T, addr string) (string, int) {
	t.Helper()
	h, p, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatal(err)
	}
	n, err := strconv.Atoi(p)
	if err != nil {
		t.Fatal(err)
	}
	return h, n
}

func TestEgressLedgerCountsBytesBothWaysForAnAllowedConnect(t *testing.T) {
	target := startSink(t, "0123456789")
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	if got := tunnelOnce(t, ef, target, "hello"); got != "0123456789" {
		t.Fatalf("reply = %q", got)
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 1 || ledger.NotItemised != 0 {
		t.Fatalf("ledger = %+v", ledger)
	}
	r := ledger.Records[0]
	host, port := splitAddr(t, target)
	if r.Host != host || r.Port != port || r.Decision != EgressAllowed {
		t.Fatalf("record = %+v, want %s:%d allowed", r, host, port)
	}
	if r.BytesSent != 5 || r.BytesReceived != 10 {
		t.Fatalf("bytes = sent %d received %d, want 5 and 10", r.BytesSent, r.BytesReceived)
	}
	if r.End != EgressEndCompleted {
		t.Fatalf("end = %q, want %q", r.End, EgressEndCompleted)
	}
	if r.StartedAt.IsZero() || time.Since(r.StartedAt) > time.Minute {
		t.Fatalf("started at = %v", r.StartedAt)
	}
}

func TestEgressLedgerRecordsARefusedHostWithZeroBytes(t *testing.T) {
	ef, err := StartEgressFilter([]string{"127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fmt.Fprintf(conn, "CONNECT Evil.Example.com:443 HTTP/1.1\r\nHost: Evil.Example.com:443\r\n\r\n")
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil || resp.StatusCode != http.StatusForbidden || resp.Header.Get("X-ControlRod-Egress") != "blocked" {
		t.Fatalf("block response changed: %v %v", resp, err)
	}
	_ = conn.Close()
	ledger := ef.Stop()
	if len(ledger.Records) != 1 {
		t.Fatalf("ledger = %+v", ledger)
	}
	r := ledger.Records[0]
	if r.Host != "evil.example.com" || r.Port != 443 || r.Decision != EgressRefused || r.End != EgressEndRefused {
		t.Fatalf("record = %+v", r)
	}
	if r.BytesSent != 0 || r.BytesReceived != 0 {
		t.Fatalf("refused record has bytes: %+v", r)
	}
}

func TestEgressLedgerRecordsAPlainHTTPRequest(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		_, _ = io.WriteString(w, "twelve bytes")
	}))
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	ef, err := StartEgressFilter([]string{u.Host})
	if err != nil {
		t.Fatal(err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 3 * time.Second}
	resp, err := client.Post(srv.URL+"/x", "text/plain", strings.NewReader("abcdefg"))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if string(body) != "twelve bytes" {
		t.Fatalf("body = %q", body)
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 1 {
		t.Fatalf("ledger = %+v", ledger)
	}
	r := ledger.Records[0]
	host, port := splitAddr(t, u.Host)
	if r.Host != host || r.Port != port || r.Decision != EgressAllowed || r.End != EgressEndCompleted {
		t.Fatalf("record = %+v", r)
	}
	if r.BytesSent != 7 || r.BytesReceived != 12 {
		t.Fatalf("bytes = sent %d received %d, want 7 and 12", r.BytesSent, r.BytesReceived)
	}
}

func TestEgressLedgerRecordsRefusedPlainHTTPWithoutThePath(t *testing.T) {
	ef, err := StartEgressFilter([]string{"127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 3 * time.Second}
	resp, err := client.Get("http://blocked.example.com:8080/secret?token=abc")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 1 {
		t.Fatalf("ledger = %+v", ledger)
	}
	r := ledger.Records[0]
	if r.Host != "blocked.example.com" || r.Port != 8080 || r.Decision != EgressRefused || r.BytesSent != 0 || r.BytesReceived != 0 {
		t.Fatalf("record = %+v", r)
	}
}

func TestEgressLedgerKeepsEveryConcurrentConnection(t *testing.T) {
	target := startSink(t, "ok")
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	const n = 20
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tunnelOnce(t, ef, target, "abc")
		}()
	}
	wg.Wait()
	ledger := ef.Stop()
	if len(ledger.Records) != n || ledger.NotItemised != 0 {
		t.Fatalf("got %d records, %d not itemised; want %d and 0", len(ledger.Records), ledger.NotItemised, n)
	}
	for _, r := range ledger.Records {
		if r.BytesSent != 3 || r.BytesReceived != 2 || r.Decision != EgressAllowed {
			t.Fatalf("record = %+v", r)
		}
	}
}

func TestEgressLedgerCountsConnectionsPastTheLimitWithoutItemisingThem(t *testing.T) {
	target := startSink(t, "ok")
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	ef.maxRecords = 3
	for i := 0; i < 5; i++ {
		if got := tunnelOnce(t, ef, target, "a"); got != "ok" {
			t.Fatalf("connection %d was not allowed through: %q", i, got)
		}
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 3 || ledger.NotItemised != 2 {
		t.Fatalf("got %d records, %d not itemised; want 3 and 2", len(ledger.Records), ledger.NotItemised)
	}
}

func TestEgressLedgerHoldsNoRequestContent(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "RESPONSE-BODY-MARKER")
	}))
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	sink := startSink(t, "TUNNEL-REPLY-MARKER")
	ef, err := StartEgressFilter([]string{u.Host, sink})
	if err != nil {
		t.Fatal(err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 3 * time.Second}
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/PATH-MARKER/deep?query=QUERY-MARKER", strings.NewReader("REQUEST-BODY-MARKER"))
	req.Header.Set("X-Probe", "HEADER-MARKER")
	req.Header.Set("Authorization", "Bearer TOKEN-MARKER")
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	// A refused plain request and a tunnel carrying a marker too.
	resp, err = client.Get("http://refused.example.com/REFUSED-PATH-MARKER?q=REFUSED-QUERY-MARKER")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	tunnelOnce(t, ef, sink, "TUNNEL-BODY-MARKER")

	ledger := ef.Stop()
	if len(ledger.Records) != 3 {
		t.Fatalf("ledger = %+v", ledger)
	}
	raw, err := json.Marshal(ledger)
	if err != nil {
		t.Fatal(err)
	}
	for _, marker := range []string{"PATH-MARKER", "QUERY-MARKER", "HEADER-MARKER", "TOKEN-MARKER", "REQUEST-BODY-MARKER", "RESPONSE-BODY-MARKER", "TUNNEL-BODY-MARKER", "TUNNEL-REPLY-MARKER", "/deep"} {
		if strings.Contains(string(raw), marker) {
			t.Fatalf("ledger holds request content %q: %s", marker, raw)
		}
	}
}

func TestEgressLedgerRecordsHowATunnelEnded(t *testing.T) {
	// Idle timeout.
	old := tunnelIdleTimeout
	tunnelIdleTimeout = 150 * time.Millisecond
	defer func() { tunnelIdleTimeout = old }()
	idleTarget := startSink(t, "")
	ef, err := StartEgressFilter([]string{idleTarget})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.DialTimeout("tcp", ef.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	_, _ = fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", idleTarget, idleTarget)
	br := bufio.NewReader(conn)
	if _, err := http.ReadResponse(br, nil); err != nil {
		t.Fatal(err)
	}
	_, _ = io.ReadAll(br) // returns when the idle limit closes the tunnel
	ledger := ef.Stop()
	if len(ledger.Records) != 1 || ledger.Records[0].End != EgressEndIdleTimeout {
		t.Fatalf("idle ledger = %+v", ledger)
	}

	// Stopped while open, and a target that is not listening.
	tunnelIdleTimeout = old
	openTarget := startSink(t, "")
	deadTarget := func() string {
		ln, _ := net.Listen("tcp", "127.0.0.1:0")
		a := ln.Addr().String()
		_ = ln.Close()
		return a
	}()
	ef2, err := StartEgressFilter([]string{openTarget, deadTarget})
	if err != nil {
		t.Fatal(err)
	}
	conn2, err := net.DialTimeout("tcp", ef2.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn2.Close()
	_, _ = fmt.Fprintf(conn2, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", openTarget, openTarget)
	if _, err := http.ReadResponse(bufio.NewReader(conn2), nil); err != nil {
		t.Fatal(err)
	}
	conn3, err := net.DialTimeout("tcp", ef2.Addr(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn3.Close()
	_, _ = fmt.Fprintf(conn3, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", deadTarget, deadTarget)
	if resp, err := http.ReadResponse(bufio.NewReader(conn3), nil); err != nil || resp.StatusCode != http.StatusBadGateway {
		t.Fatalf("dead target: %v %v", resp, err)
	}
	ledger2 := ef2.Stop()
	ends := map[string]int{}
	for _, r := range ledger2.Records {
		ends[r.End]++
	}
	if len(ledger2.Records) != 2 || ends[EgressEndFilterStopped] != 1 || ends[EgressEndUpstreamFailed] != 1 {
		t.Fatalf("stop ledger = %+v", ledger2)
	}
}

func TestEgressLedgerBoundsAnOverLongHost(t *testing.T) {
	long := strings.Repeat("a", 3000) + ".example.com"
	ef, err := StartEgressFilter([]string{"127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("tcp", ef.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, _ = fmt.Fprintf(conn, "CONNECT %s:443 HTTP/1.1\r\nHost: %s:443\r\n\r\n", long, long)
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil || resp.StatusCode != http.StatusForbidden || resp.Header.Get("X-ControlRod-Egress") != "blocked" {
		t.Fatalf("decision changed: %v %v", resp, err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 3 * time.Second}
	hresp, err := client.Get("http://" + long + ":8080/p")
	if err != nil {
		t.Fatal(err)
	}
	_ = hresp.Body.Close()
	if hresp.StatusCode != http.StatusForbidden {
		t.Fatalf("plain HTTP decision changed: %d", hresp.StatusCode)
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 2 {
		t.Fatalf("ledger = %d records", len(ledger.Records))
	}
	for _, r := range ledger.Records {
		if len(r.Host) > maxEgressHostLen || !strings.HasSuffix(r.Host, egressHostTruncated) || r.Decision != EgressRefused {
			t.Fatalf("record = %q (len %d) %+v", r.Host, len(r.Host), r)
		}
	}
	if ledger.Records[0].Port != 443 || ledger.Records[1].Port != 8080 {
		t.Fatalf("ports = %d, %d", ledger.Records[0].Port, ledger.Records[1].Port)
	}
}

func TestEgressLedgerKeepsAShortHostWhole(t *testing.T) {
	host, port := splitDestination("Api.Example.com:443")
	if host != "api.example.com" || port != 443 {
		t.Fatalf("got %q %d", host, port)
	}
}

func TestEgressLedgerSaysFilterStoppedWhenCloseCutsAPlainHTTPTransfer(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// More than the proxy's write buffer, so the proxy has to pass part of it on at once.
		_, _ = io.WriteString(w, strings.Repeat("x", 64<<10))
		w.(http.Flusher).Flush()
		<-release
	}))
	defer srv.Close()
	defer close(release)
	u, _ := url.Parse(srv.URL)
	ef, err := StartEgressFilter([]string{u.Host})
	if err != nil {
		t.Fatal(err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}}
	resp, err := client.Get(srv.URL + "/slow")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	// Bytes of the body reached this client, so the proxy is past its request and inside its
	// copy of the reply. No sleep: the read returns when the proxy has written them.
	if _, err := io.ReadFull(resp.Body, make([]byte, 1024)); err != nil {
		t.Fatal(err)
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 1 || ledger.Records[0].End != EgressEndFilterStopped {
		t.Fatalf("ledger = %+v", ledger)
	}
}

func TestEgressLedgerSaysFilterStoppedWhenCloseCutsAPlainHTTPRequestBeforeTheReply(t *testing.T) {
	release := make(chan struct{})
	arrived := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		once.Do(func() { close(arrived) })
		<-release // never answers: the proxy waits in RoundTrip
	}))
	defer srv.Close()
	defer close(release)
	u, _ := url.Parse(srv.URL)
	ef, err := StartEgressFilter([]string{u.Host})
	if err != nil {
		t.Fatal(err)
	}
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}}
	go func() {
		if resp, err := client.Get(srv.URL + "/never"); err == nil {
			_ = resp.Body.Close()
		}
	}()
	select {
	case <-arrived: // the upstream has the request, so the proxy is inside RoundTrip
	case <-time.After(5 * time.Second):
		t.Fatal("the request never reached the upstream")
	}
	ledger := ef.Stop()
	if len(ledger.Records) != 1 || ledger.Records[0].End != EgressEndFilterStopped || ledger.Records[0].Decision != EgressAllowed {
		t.Fatalf("ledger = %+v", ledger)
	}
}

// A plain HTTP request the destination received and then dropped was real traffic; one whose
// destination could not be dialled was not. The ledger must tell them apart.
func TestEgressLedgerTellsAPlainHTTPDialFailureFromAFailureAfterConnecting(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		panic(http.ErrAbortHandler) // cuts the connection without an answer
	}))
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dead := ln.Addr().String()
	_ = ln.Close()
	ef, err := StartEgressFilter([]string{u.Host, dead})
	if err != nil {
		t.Fatal(err)
	}
	defer ef.Close()
	proxyURL, _ := url.Parse("http://" + ef.Addr())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 5 * time.Second}
	for _, target := range []string{u.Host, dead} {
		resp, err := client.Post("http://"+target+"/x", "text/plain", strings.NewReader("hello"))
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusBadGateway {
			t.Fatalf("%s answered %d", target, resp.StatusCode)
		}
	}
	got := ef.Stop().Records
	if len(got) != 2 || got[0].End != EgressEndError || got[0].BytesSent != 5 || got[1].End != EgressEndUpstreamFailed {
		t.Fatalf("ledger = %+v", got)
	}
}

// hijackClosesFilter is a response writer whose Hijack closes the filter first, so the
// handler's tracking of the tunnel fails the way it does when Close races a new tunnel.
type hijackClosesFilter struct {
	http.ResponseWriter
	ef *EgressFilter
}

func (h hijackClosesFilter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	_ = h.ef.Close()
	a, _ := net.Pipe()
	return a, bufio.NewReadWriter(bufio.NewReader(strings.NewReader("")), bufio.NewWriter(io.Discard)), nil
}

func TestEgressLedgerSaysFilterStoppedWhenTrackingFailsAfterClose(t *testing.T) {
	target := startSink(t, "")
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodConnect, "http://"+target, nil)
	req.Host = target
	ef.ServeHTTP(hijackClosesFilter{httptest.NewRecorder(), ef}, req)
	ledger := ef.Stop()
	if len(ledger.Records) != 1 || ledger.Records[0].End != EgressEndFilterStopped || ledger.Records[0].Decision != EgressAllowed {
		t.Fatalf("ledger = %+v", ledger)
	}
}

func TestEgressStopTwiceAndAlongsideCloseIsSafe(t *testing.T) {
	target := startSink(t, "ok")
	ef, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	tunnelOnce(t, ef, target, "a")
	first := ef.Stop()
	second := ef.Stop()
	if len(first.Records) != 1 || !reflect.DeepEqual(first, second) {
		t.Fatalf("first = %+v, second = %+v", first, second)
	}

	ef2, err := StartEgressFilter([]string{target})
	if err != nil {
		t.Fatal(err)
	}
	tunnelOnce(t, ef2, target, "a")
	var wg sync.WaitGroup
	results := make([]EgressLedger, 3)
	for i := 0; i < 3; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); _ = ef2.Close() }()
		go func() { defer wg.Done(); results[i] = ef2.Stop() }()
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Stop and Close deadlocked")
	}
	for _, r := range results {
		if len(r.Records) != 1 {
			t.Fatalf("ledger = %+v", r)
		}
	}
}
