package runner

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Egress decisions and how a connection ended, as recorded in the ledger.
const (
	EgressAllowed = "allowed"
	EgressRefused = "refused"

	EgressEndCompleted      = "completed"       // both directions finished cleanly
	EgressEndRefused        = "refused"         // the filter blocked it; nothing was dialled
	EgressEndUpstreamFailed = "upstream_failed" // allowed, but no connection to the destination was made
	EgressEndIdleTimeout    = "idle_timeout"    // the idle limit closed the tunnel
	EgressEndFilterStopped  = "filter_stopped"  // the filter was stopped while the connection was open
	EgressEndError          = "error"           // a transport error ended it
)

// maxEgressRecords bounds the ledger so a run that opens connections without end cannot grow
// the daemon's memory without limit. 1000 itemised connections is well above what an agent
// run opens (model API calls reuse tunnels); beyond it only NotItemised grows.
const maxEgressRecords = 1000

// egressDialTimeout limits every dial to a destination. Close cannot cancel a dial in
// progress, so Stop waits for longer than this.
const egressDialTimeout = 10 * time.Second

// egressStopWait bounds how long Stop waits for in-flight connections to write their records:
// one full dial timeout plus a second for the handler to finish after the dial gives up.
const egressStopWait = egressDialTimeout + time.Second

// maxEgressHostLen bounds the host kept in a record. The host comes from the sandboxed agent
// and may be as long as the header limit allows; 253 bytes is the longest legal DNS name, so
// no real host is cut. A longer one is cut and ends with egressHostTruncated so it cannot be
// mistaken for a real name. The allow or refuse decision always uses the full host.
const maxEgressHostLen = 253

const egressHostTruncated = "...[truncated]"

// EgressRecord is one connection through the filter. It holds where the connection went and
// how much moved, never what moved: no path, query, header or body.
//
// For plain HTTP the byte fields count request and response bodies only, not headers. A
// request with no usable destination is answered 400 and not recorded, because nothing was
// sent anywhere.
type EgressRecord struct {
	Host          string    `json:"host"`
	Port          int       `json:"port"`
	Decision      string    `json:"decision"`
	BytesSent     int64     `json:"bytesSent"`     // client to destination
	BytesReceived int64     `json:"bytesReceived"` // destination to client
	StartedAt     time.Time `json:"startedAt"`
	End           string    `json:"end"`
}

// EgressLedger is the filter's record of every connection it handled. Records past
// maxEgressRecords are counted in NotItemised instead of listed.
type EgressLedger struct {
	Records     []EgressRecord `json:"records"`
	NotItemised int64          `json:"notItemised"`
}

// tunnelIdleTimeout ends a CONNECT tunnel when no byte has moved in either direction for this
// long. Model APIs stream (server-sent events carry pings), so a live call keeps its tunnel;
// a tunnel left open by a stuck or exited client is closed instead of lasting for the run.
// A variable so tests can shorten it.
var tunnelIdleTimeout = 10 * time.Minute

// EgressFilter is a local HTTP and TCP/CONNECT domain-allowlist proxy (ADR 0021 compliant:
// zero TLS MITM, zero credential injection or relaying). It binds on 127.0.0.1:0
// and permits CONNECT tunnels and plain http:// forward requests only to exact
// host:port entries in its allowlist.
//
// The allowlist is the caller's: the daemon builds it from the run's verified sandbox policy
// and runtime provider catalog, so this file holds no provider list of its own.
type EgressFilter struct {
	allowlist map[string]bool
	listener  net.Listener
	server    *http.Server
	transport *http.Transport
	idle      time.Duration // tunnelIdleTimeout when the filter started

	mu      sync.Mutex
	closed  bool
	tunnels map[net.Conn]struct{}

	inflight sync.WaitGroup // handlers that have not yet written their record

	ledgerMu    sync.Mutex
	maxRecords  int
	records     []EgressRecord
	notItemised int64
}

// StartEgressFilter starts a 127.0.0.1 HTTP/CONNECT proxy allowing only allowedHosts.
func StartEgressFilter(allowedHosts []string) (*EgressFilter, error) {
	allow := make(map[string]bool, len(allowedHosts))
	for _, h := range allowedHosts {
		norm := strings.ToLower(strings.TrimSpace(h))
		if norm != "" {
			allow[norm] = true
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen egress filter: %w", err)
	}
	ef := &EgressFilter{
		allowlist: allow,
		listener:  ln,
		transport: &http.Transport{
			Proxy:       nil,
			DialContext: (&net.Dialer{Timeout: egressDialTimeout}).DialContext,
		},
		tunnels: map[net.Conn]struct{}{},
		idle:    tunnelIdleTimeout,

		maxRecords: maxEgressRecords,
	}
	ef.server = &http.Server{
		Handler:           ef,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		_ = ef.server.Serve(ln)
	}()
	return ef, nil
}

// bridgeProxy is the proxy a bridge command gives its program. When the daemon started the run's
// filter (egressProxyEnv) it is that one, whose allowlist and record are the run's. Otherwise (the
// filter is switched off, or the bridge was started by hand) the bridge starts a filter of its own
// for hosts, as defence in depth; that one keeps no record. An address that is not a loopback port is
// refused, never replaced, so a broken hand-over cannot widen what the program reaches.
func bridgeProxy(env, hosts []string) (addr string, stop func(), err error) {
	for _, kv := range env {
		v, ok := strings.CutPrefix(kv, egressProxyEnv+"=")
		if !ok {
			continue
		}
		host, port, serr := net.SplitHostPort(v)
		n, perr := strconv.Atoi(port)
		if serr != nil || perr != nil || host != "127.0.0.1" || n < 1 || n > 65535 {
			return "", nil, fmt.Errorf("the run's egress filter address %q is not a port on this computer", v)
		}
		return v, func() {}, nil
	}
	ef, err := StartEgressFilter(hosts)
	if err != nil {
		return "", nil, err
	}
	return ef.Addr(), func() { _ = ef.Close() }, nil
}

// Addr returns the proxy's 127.0.0.1:port address.
func (ef *EgressFilter) Addr() string {
	return ef.listener.Addr().String()
}

// Close shuts down the listener and every open tunnel. http.Server.Close does not reach a
// hijacked connection, so the filter tracks each tunnel's two ends and closes them itself.
func (ef *EgressFilter) Close() error {
	// Mark the filter closed before cutting any connection, so a handler that sees its
	// connection fail already sees closed and records filter_stopped.
	ef.mu.Lock()
	ef.closed = true
	ef.mu.Unlock()
	err := ef.server.Close()
	if ef.transport != nil {
		ef.transport.CloseIdleConnections()
	}
	ef.mu.Lock()
	for c := range ef.tunnels {
		_ = c.Close()
	}
	ef.tunnels = map[net.Conn]struct{}{}
	ef.mu.Unlock()
	return err
}

// Stop closes the filter like Close, waits for open connections to write their records, and
// returns the ledger. It is safe to call more than once and alongside Close.
//
// Guaranteed: every connection that ends within egressStopWait (a dial in progress cannot be
// cancelled, so that is longer than the dial timeout) is in the returned ledger. Not
// guaranteed: a connection still unfinished after that wait is missing from this ledger; a
// later Ledger call shows it if it has finished by then.
func (ef *EgressFilter) Stop() EgressLedger {
	_ = ef.Close()
	done := make(chan struct{})
	go func() {
		ef.inflight.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(egressStopWait):
	}
	return ef.Ledger()
}

// Ledger returns a copy of the connections recorded so far. A connection is recorded when it
// ends, so one still open is not in it.
func (ef *EgressFilter) Ledger() EgressLedger {
	ef.ledgerMu.Lock()
	defer ef.ledgerMu.Unlock()
	return EgressLedger{Records: append([]EgressRecord{}, ef.records...), NotItemised: ef.notItemised}
}

func (ef *EgressFilter) record(rec EgressRecord) {
	ef.ledgerMu.Lock()
	defer ef.ledgerMu.Unlock()
	if len(ef.records) >= ef.maxRecords {
		ef.notItemised++
		return
	}
	ef.records = append(ef.records, rec)
}

// begin registers a handler, or reports false once the filter is closed.
func (ef *EgressFilter) begin() bool {
	ef.mu.Lock()
	defer ef.mu.Unlock()
	if ef.closed {
		return false
	}
	ef.inflight.Add(1)
	return true
}

func (ef *EgressFilter) isClosed() bool {
	ef.mu.Lock()
	defer ef.mu.Unlock()
	return ef.closed
}

// splitDestination reads host and port from a host:port string. Only these two parts of a
// request are ever kept. A missing or unreadable port is 0.
func splitDestination(hostPort string) (string, int) {
	norm := strings.ToLower(strings.TrimSpace(hostPort))
	host, portStr, err := net.SplitHostPort(norm)
	if err != nil {
		return boundHost(strings.Trim(norm, "[]")), 0
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		port = 0
	}
	return boundHost(host), port
}

// boundHost cuts a host to maxEgressHostLen bytes, ending it with egressHostTruncated.
func boundHost(host string) string {
	if len(host) <= maxEgressHostLen {
		return host
	}
	cut := strings.ToValidUTF8(host[:maxEgressHostLen-len(egressHostTruncated)], "")
	return cut + egressHostTruncated
}

// countingReader counts the bytes read through it and passes them on untouched.
type countingReader struct {
	r io.ReadCloser
	n atomic.Int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n.Add(int64(n))
	return n, err
}

func (c *countingReader) Close() error { return c.r.Close() }

// track records a tunnel end, or reports false once the filter is closed.
func (ef *EgressFilter) track(conns ...net.Conn) bool {
	ef.mu.Lock()
	defer ef.mu.Unlock()
	if ef.closed {
		return false
	}
	for _, c := range conns {
		ef.tunnels[c] = struct{}{}
	}
	return true
}

func (ef *EgressFilter) untrack(conns ...net.Conn) {
	ef.mu.Lock()
	defer ef.mu.Unlock()
	for _, c := range conns {
		delete(ef.tunnels, c)
	}
}

func (ef *EgressFilter) isAllowed(hostPort string) bool {
	norm := strings.ToLower(strings.TrimSpace(hostPort))
	return ef.allowlist[norm]
}

func (ef *EgressFilter) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !ef.begin() {
		http.Error(w, "Egress filter stopped", http.StatusServiceUnavailable)
		return
	}
	defer ef.inflight.Done()
	if r.Method != http.MethodConnect {
		ef.serveHTTPForward(w, r)
		return
	}
	host, port := splitDestination(r.Host)
	rec := EgressRecord{Host: host, Port: port, Decision: EgressAllowed, StartedAt: time.Now().UTC(), End: EgressEndError}
	defer func() { ef.record(rec) }()
	if !ef.isAllowed(r.Host) {
		rec.Decision, rec.End = EgressRefused, EgressEndRefused
		w.Header().Set("X-ControlRod-Egress", "blocked")
		http.Error(w, fmt.Sprintf("Egress blocked for %s", r.Host), http.StatusForbidden)
		return
	}
	targetConn, err := net.DialTimeout("tcp", r.Host, egressDialTimeout)
	if err != nil {
		rec.End = EgressEndUpstreamFailed
		http.Error(w, fmt.Sprintf("Upstream dial failed: %v", err), http.StatusBadGateway)
		return
	}
	hijacker, ok := w.(http.Hijacker)
	if !ok {
		_ = targetConn.Close()
		http.Error(w, "Hijacking not supported", http.StatusInternalServerError)
		return
	}
	clientConn, buffered, err := hijacker.Hijack()
	if err != nil {
		_ = targetConn.Close()
		return
	}
	if !ef.track(clientConn, targetConn) {
		rec.End = EgressEndFilterStopped
		_ = clientConn.Close()
		_ = targetConn.Close()
		return
	}
	defer func() {
		_ = targetConn.Close()
		_ = clientConn.Close()
		ef.untrack(clientConn, targetConn)
	}()
	if _, err := clientConn.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n")); err != nil {
		return
	}
	var last atomic.Int64
	last.Store(time.Now().UnixNano())
	var idled, failed atomic.Bool
	stop := make(chan struct{})
	defer close(stop)
	go ef.closeWhenIdle(&last, &idled, stop, clientConn, targetConn)
	// Each half counts the bytes it moves; the count is never inspected or kept as content.
	var sent, received atomic.Int64
	defer func() {
		rec.BytesSent, rec.BytesReceived = sent.Load(), received.Load()
		switch {
		case idled.Load():
			rec.End = EgressEndIdleTimeout
		case ef.isClosed():
			rec.End = EgressEndFilterStopped
		case failed.Load():
			rec.End = EgressEndError
		default:
			rec.End = EgressEndCompleted
		}
	}()
	copyHalf := func(dst net.Conn, src io.Reader, count *atomic.Int64) {
		n, err := io.Copy(dst, activityReader{src, &last})
		count.Add(n)
		if err != nil {
			failed.Store(true)
		}
		if err == nil {
			if half, ok := dst.(interface{ CloseWrite() error }); ok && half.CloseWrite() == nil {
				return
			}
		}
		// A transport error or an unsupported half-close ends the entire tunnel.
		_ = targetConn.Close()
		_ = clientConn.Close()
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		// Read through the server's buffer: bytes sent with the CONNECT headers are already in it.
		copyHalf(targetConn, buffered.Reader, &sent)
	}()
	copyHalf(clientConn, targetConn, &received)
	<-done
}

// activityReader records the time of every read that returned bytes.
type activityReader struct {
	r    io.Reader
	last *atomic.Int64
}

func (a activityReader) Read(p []byte) (int, error) {
	n, err := a.r.Read(p)
	if n > 0 {
		a.last.Store(time.Now().UnixNano())
	}
	return n, err
}

// closeWhenIdle closes both tunnel ends once no byte has moved for the filter's idle limit.
func (ef *EgressFilter) closeWhenIdle(last *atomic.Int64, idled *atomic.Bool, stop <-chan struct{}, conns ...net.Conn) {
	idle := ef.idle
	tick := time.NewTicker(max(idle/8, time.Millisecond))
	defer tick.Stop()
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
			if time.Since(time.Unix(0, last.Load())) >= idle {
				idled.Store(true)
				for _, c := range conns {
					_ = c.Close()
				}
				return
			}
		}
	}
}

var hopByHopHeaders = map[string]bool{
	"Connection":          true,
	"Proxy-Connection":    true,
	"Keep-Alive":          true,
	"Proxy-Authenticate":  true,
	"Proxy-Authorization": true,
	"Te":                  true,
	"Trailers":            true,
	"Transfer-Encoding":   true,
	"Upgrade":             true,
}

func stripHopByHop(h http.Header) {
	for _, conn := range h.Values("Connection") {
		for _, field := range strings.Split(conn, ",") {
			if name := strings.TrimSpace(field); name != "" {
				h.Del(name)
			}
		}
	}
	for name := range hopByHopHeaders {
		h.Del(name)
	}
}

func (ef *EgressFilter) serveHTTPForward(w http.ResponseWriter, r *http.Request) {
	if !r.URL.IsAbs() || strings.ToLower(r.URL.Scheme) != "http" {
		http.Error(w, "Only CONNECT and absolute http:// proxy requests are permitted", http.StatusBadRequest)
		return
	}
	hostPort := r.URL.Host
	if hostPort == "" {
		hostPort = r.Host
	}
	if hostPort == "" {
		http.Error(w, "Missing target host", http.StatusBadRequest)
		return
	}
	if host, port, err := net.SplitHostPort(hostPort); err != nil {
		hostPort = net.JoinHostPort(strings.Trim(hostPort, "[]"), "80")
	} else if port == "" {
		hostPort = net.JoinHostPort(host, "80")
	}
	// The request line was parsed to find the destination; only host and port are kept.
	// A request with no usable destination (the 400s above) reached nowhere and is not recorded.
	host, port := splitDestination(hostPort)
	rec := EgressRecord{Host: host, Port: port, Decision: EgressAllowed, StartedAt: time.Now().UTC(), End: EgressEndError}
	defer func() { ef.record(rec) }()
	if !ef.isAllowed(hostPort) {
		rec.Decision, rec.End = EgressRefused, EgressEndRefused
		w.Header().Set("X-ControlRod-Egress", "blocked")
		http.Error(w, fmt.Sprintf("Egress blocked for %s", hostPort), http.StatusForbidden)
		return
	}
	// Set once the request has a connection to the destination. From then on the destination may
	// have received it, so a failure is not "could not be reached". It is never unset: when the
	// transport tries again on a new connection, the first one still counts as contact.
	var connected atomic.Bool
	outReq := r.Clone(httptrace.WithClientTrace(r.Context(), &httptrace.ClientTrace{
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	}))
	outReq.RequestURI = ""
	outReq.URL.Scheme = "http"
	outReq.URL.Host = hostPort
	stripHopByHop(outReq.Header)
	var sent *countingReader
	if outReq.Body != nil && outReq.Body != http.NoBody {
		sent = &countingReader{r: outReq.Body}
		outReq.Body = sent
	}
	defer func() {
		if sent != nil {
			rec.BytesSent = sent.n.Load()
		}
	}()

	resp, err := ef.transport.RoundTrip(outReq)
	if err != nil {
		switch {
		case !connected.Load():
			rec.End = EgressEndUpstreamFailed
		case ef.isClosed():
			rec.End = EgressEndFilterStopped
		default:
			rec.End = EgressEndError
		}
		http.Error(w, fmt.Sprintf("Upstream request failed: %v", err), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	dst := w.Header()
	for k, vals := range resp.Header {
		for _, v := range vals {
			dst.Add(k, v)
		}
	}
	stripHopByHop(dst)
	w.WriteHeader(resp.StatusCode)
	n, err := io.Copy(w, resp.Body)
	rec.BytesReceived = n
	switch {
	case ef.isClosed():
		rec.End = EgressEndFilterStopped
	case err != nil:
		rec.End = EgressEndError
	default:
		rec.End = EgressEndCompleted
	}
}

// What the egress record says it covers (RunEgress.coverage in the contract).
const (
	EgressCoverageProxyHonouring = "only-proxy-honouring-programs"
	EgressCoverageFilterOff      = "filter-off"
)

// egressUnreadableHost stands in for a host the contract's host pattern would refuse. The control
// plane refuses a whole record when one host breaks the pattern, so one odd host must not cost the
// run its record. The connection's decision, bytes and end are kept.
const egressUnreadableHost = "unreadable-host"

// maxEgressWireNumber is the largest count the contract accepts (2^53 - 1).
const maxEgressWireNumber = 9007199254740991

// egressHostPattern is the contract's host pattern (EgressConnection.json), compiled for the daemon.
var egressHostPattern = regexp.MustCompile(`^[a-z0-9._:%-]+(\.\.\.\[truncated\])?$`)

// RunEgressWire is the egress record as the control plane's contract (RunEgress.json) has it.
type RunEgressWire struct {
	Coverage    string                 `json:"coverage"`
	Lane        string                 `json:"lane"`
	Connections []EgressConnectionWire `json:"connections"`
	NotItemised int64                  `json:"not_itemised"`
}

// EgressConnectionWire is one connection of the record (EgressConnection.json).
type EgressConnectionWire struct {
	Host          string `json:"host"`
	Port          int    `json:"port"`
	Decision      string `json:"decision"`
	BytesSent     int64  `json:"bytes_sent"`
	BytesReceived int64  `json:"bytes_received"`
	StartedAt     string `json:"started_at"`
	End           string `json:"end"`
}

// wireEgressHost returns host when the contract accepts it, else egressUnreadableHost.
func wireEgressHost(host string) string {
	if len(host) > maxEgressHostLen || !egressHostPattern.MatchString(host) {
		return egressUnreadableHost
	}
	return host
}

// WireRecord maps a ledger to the record the control plane takes. A host or port the contract
// would refuse is replaced, never sent, so the record as a whole is always one it accepts.
func (l EgressLedger) WireRecord(coverage, lane string) RunEgressWire {
	out := RunEgressWire{Coverage: coverage, Lane: lane, Connections: make([]EgressConnectionWire, 0, len(l.Records)),
		NotItemised: min(max(l.NotItemised, 0), maxEgressWireNumber)}
	for _, r := range l.Records {
		port := r.Port
		if port < 0 || port > 65535 {
			// 0 is also a legal port: the true value is lost here, and the record is kept.
			port = 0
		}
		out.Connections = append(out.Connections, EgressConnectionWire{
			Host: wireEgressHost(r.Host), Port: port, Decision: r.Decision,
			BytesSent:     min(max(r.BytesSent, 0), maxEgressWireNumber),
			BytesReceived: min(max(r.BytesReceived, 0), maxEgressWireNumber),
			StartedAt:     r.StartedAt.UTC().Format(time.RFC3339Nano), End: r.End,
		})
	}
	return out
}
