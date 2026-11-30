package runner

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Read-only local inference probe for oMLX and Ollama (spec/api.tsp LocalInferenceReport).
// Strictly loopback-only (127.0.0.1 / ::1 / localhost), 2s HTTP timeout, 256 KiB cap, zero
// tokens or Authorization headers, and only numeric diagnostics + validated model IDs are kept.

const (
	localInferenceOMLXURLEnv    = "CONTROLROD_OMLX_URL"
	localInferenceOllamaURLEnv  = "CONTROLROD_OLLAMA_URL"
	localInferenceDefaultOMLX   = "http://127.0.0.1:8000"
	localInferenceDefaultOllama = PinnedOllamaHost // http://127.0.0.1:11434

	localInferenceTimeout      = 2 * time.Second
	localInferenceMaxBytes     = 256 << 10 // 256 KiB
	localInferenceInterval     = 30 * time.Second
	localInferenceMaxNodes     = 16
	localInferenceBaselineMin  = 10.0 // tok/s threshold before degradation is flagged
	localInferenceDegradeRatio = 0.5  // < 50% of rolling baseline triggers degraded
	localInferenceBaselineWin  = 12   // rolling samples per engine+model
)

var localModelIDRE = regexp.MustCompile(`^[a-zA-Z0-9._:/@-]{1,120}$`)

// LocalInferenceNode mirrors spec/api.tsp LocalInferenceNode.
type LocalInferenceNode struct {
	Engine          string   `json:"engine"`
	Status          string   `json:"status"`
	ModelID         string   `json:"model_id,omitempty"`
	TGTps           *float64 `json:"tg_tps,omitempty"`
	PPTps           *float64 `json:"pp_tps,omitempty"`
	TTFTMs          *float64 `json:"ttft_ms,omitempty"`
	KVCacheHitRatio *float64 `json:"kv_cache_hit_ratio,omitempty"`
	MemoryMB        *float64 `json:"memory_mb,omitempty"`
	ActiveStreams   *int     `json:"active_streams,omitempty"`
	BaselineTGTps   *float64 `json:"baseline_tg_tps,omitempty"`
	ObservedAt      string   `json:"observed_at,omitempty"`
}

// LocalInferenceReport mirrors spec/api.tsp LocalInferenceReport.
type LocalInferenceReport struct {
	ReadAt string               `json:"read_at"`
	Nodes  []LocalInferenceNode `json:"nodes"`
}

// validateLoopbackURL validates that rawURL is an http/https URL pointing strictly to loopback
// (127.0.0.1, ::1, or localhost). Rejects all non-loopback hosts, userinfo, and invalid schemes.
func validateLoopbackURL(rawURL string) (string, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return "", errors.New("empty url")
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return "", err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", errors.New("unsupported scheme")
	}
	if u.User != nil {
		return "", errors.New("userinfo not allowed")
	}
	host := strings.ToLower(u.Hostname())
	if host == "" {
		return "", errors.New("missing host")
	}
	if host != "localhost" && host != "127.0.0.1" && host != "::1" {
		ip := net.ParseIP(host)
		if ip == nil || !ip.IsLoopback() {
			return "", errors.New("non-loopback host rejected")
		}
	}
	u.RawQuery = ""
	u.Fragment = ""
	return strings.TrimRight(u.String(), "/"), nil
}

func cleanLocalModelID(s string) string {
	s = strings.TrimSpace(s)
	if localModelIDRE.MatchString(s) {
		return s
	}
	return ""
}

func nonNegFloatPtr(v float64) *float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return nil
	}
	n := v
	return &n
}

func clampedUnitFloatPtr(v float64) *float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	if v < 0 {
		v = 0
	} else if v > 1 {
		v = 1
	}
	n := v
	return &n
}

// tgBaselineTracker tracks rolling baseline tg_tps per engine+model so sustained throughput drops
// (<50% of baseline when baseline > 10 tok/s) mark the node status as "degraded".
type tgBaselineTracker struct {
	mu      sync.Mutex
	samples map[string][]float64
}

func newTGBaselineTracker() *tgBaselineTracker {
	return &tgBaselineTracker{samples: map[string][]float64{}}
}

// observe records a valid tg_tps reading for key (engine:model), returns the rolling baseline
// (if one exists) and whether the current reading is degraded relative to that baseline.
func (t *tgBaselineTracker) observe(key string, tgTps float64) (baseline float64, hasBaseline bool, degraded bool) {
	if t == nil || math.IsNaN(tgTps) || math.IsInf(tgTps, 0) || tgTps < 0 {
		return 0, false, false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.samples == nil {
		t.samples = map[string][]float64{}
	}
	hist := t.samples[key]
	if len(hist) > 0 {
		var sum float64
		for _, v := range hist {
			sum += v
		}
		baseline = sum / float64(len(hist))
		hasBaseline = true
		if baseline > localInferenceBaselineMin && tgTps < baseline*localInferenceDegradeRatio {
			degraded = true
		}
	}
	// Do not pollute baseline with degraded readings; keep rolling healthy baseline.
	if !degraded {
		hist = append(hist, tgTps)
		if len(hist) > localInferenceBaselineWin {
			hist = hist[len(hist)-localInferenceBaselineWin:]
		}
		t.samples[key] = hist
	}
	return baseline, hasBaseline, degraded
}

type localInferenceProber struct {
	getenv   func(string) string
	client   *http.Client
	now      func() time.Time
	interval time.Duration
	tracker  *tgBaselineTracker

	mu     sync.Mutex
	report *LocalInferenceReport
	once   sync.Once
}

func newLocalInferenceProber() *localInferenceProber {
	return &localInferenceProber{
		getenv:   os.Getenv,
		client:   &http.Client{Timeout: localInferenceTimeout},
		now:      time.Now,
		interval: localInferenceInterval,
		tracker:  newTGBaselineTracker(),
	}
}

func (p *localInferenceProber) start(ctx context.Context) {
	p.once.Do(func() {
		go func() {
			t := time.NewTimer(0)
			defer t.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-t.C:
				}
				p.refresh(ctx)
				t.Reset(p.interval)
			}
		}()
	})
}

func (p *localInferenceProber) snapshot() *LocalInferenceReport {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.report == nil {
		return nil
	}
	cp := LocalInferenceReport{
		ReadAt: p.report.ReadAt,
		Nodes:  make([]LocalInferenceNode, len(p.report.Nodes)),
	}
	copy(cp.Nodes, p.report.Nodes)
	return &cp
}

func (p *localInferenceProber) refresh(ctx context.Context) {
	rep := p.probeOnce(ctx)
	if ctx.Err() != nil {
		return
	}
	p.mu.Lock()
	p.report = rep
	p.mu.Unlock()
}

func (p *localInferenceProber) probeOnce(ctx context.Context) *LocalInferenceReport {
	now := p.now().UTC()
	var nodes []LocalInferenceNode

	omlxRaw := strings.TrimSpace(p.getenv(localInferenceOMLXURLEnv))
	if omlxRaw == "" {
		omlxRaw = localInferenceDefaultOMLX
	}
	if !strings.EqualFold(omlxRaw, "off") {
		if base, err := validateLoopbackURL(omlxRaw); err == nil {
			if n, ok := p.probeOMLX(ctx, base, now); ok {
				nodes = append(nodes, n...)
			}
		}
	}

	ollamaRaw := strings.TrimSpace(p.getenv(localInferenceOllamaURLEnv))
	if ollamaRaw == "" {
		ollamaRaw = localInferenceDefaultOllama
	}
	if !strings.EqualFold(ollamaRaw, "off") {
		if base, err := validateLoopbackURL(ollamaRaw); err == nil {
			if n, ok := p.probeOllama(ctx, base, now); ok {
				nodes = append(nodes, n...)
			}
		}
	}

	if len(nodes) == 0 {
		return nil
	}
	if len(nodes) > localInferenceMaxNodes {
		nodes = nodes[:localInferenceMaxNodes]
	}
	return &LocalInferenceReport{
		ReadAt: now.Format(time.RFC3339),
		Nodes:  nodes,
	}
}

func (p *localInferenceProber) fetchJSON(ctx context.Context, endpoint string) ([]byte, int, error) {
	if _, err := validateLoopbackURL(endpoint); err != nil {
		return nil, 0, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, localInferenceTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, err
	}
	// Never attach Authorization, Cookie, or token headers.
	req.Header.Set("Accept", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, localInferenceMaxBytes+1))
	if err != nil {
		return nil, resp.StatusCode, err
	}
	if len(body) > localInferenceMaxBytes {
		return nil, resp.StatusCode, errors.New("local inference response exceeded 256 KiB cap")
	}
	return body, resp.StatusCode, nil
}

// omlxModelsResp decodes only model IDs from /v1/models.
type omlxModelsResp struct {
	Data []struct {
		ID string `json:"id"`
	} `json:"data"`
}

// omlxMetricsResp decodes only safe numeric throughput and cache fields from /v1/metrics or /api/stats.
type omlxMetricsResp struct {
	ModelID         string   `json:"model_id"`
	Model           string   `json:"model"`
	TGTps           *float64 `json:"tg_tps"`
	TokensPerSec    *float64 `json:"tokens_per_sec"`
	GenerationTps   *float64 `json:"generation_tps"`
	PPTps           *float64 `json:"pp_tps"`
	PromptTps       *float64 `json:"prompt_tps"`
	TTFTMs          *float64 `json:"ttft_ms"`
	KVCacheHitRatio *float64 `json:"kv_cache_hit_ratio"`
	PrefixCacheHit  *float64 `json:"prefix_cache_hit_ratio"`
	MemoryMB        *float64 `json:"memory_mb"`
	ActiveStreams   *int     `json:"active_streams"`
	ActiveRequests  *int     `json:"active_requests"`
}

func (p *localInferenceProber) probeOMLX(ctx context.Context, base string, now time.Time) ([]LocalInferenceNode, bool) {
	body, code, err := p.fetchJSON(ctx, base+"/v1/models")
	if err != nil || code < 200 || code >= 300 {
		return nil, false
	}
	var models omlxModelsResp
	if json.Unmarshal(body, &models) != nil {
		return nil, false
	}
	node := LocalInferenceNode{
		Engine:     "omlx",
		Status:     "online",
		ObservedAt: now.Format(time.RFC3339),
	}
	if len(models.Data) > 0 {
		node.ModelID = cleanLocalModelID(models.Data[0].ID)
	}

	// Optional /v1/metrics or /api/stats if exposed.
	for _, path := range []string{"/v1/metrics", "/api/stats"} {
		mBody, mCode, mErr := p.fetchJSON(ctx, base+path)
		if mErr != nil || mCode < 200 || mCode >= 300 {
			continue
		}
		var m omlxMetricsResp
		if json.Unmarshal(mBody, &m) != nil {
			continue
		}
		if node.ModelID == "" {
			if id := cleanLocalModelID(m.ModelID); id != "" {
				node.ModelID = id
			} else if id := cleanLocalModelID(m.Model); id != "" {
				node.ModelID = id
			}
		}
		node.TGTps = firstNonNegFloat(m.TGTps, m.TokensPerSec, m.GenerationTps)
		node.PPTps = firstNonNegFloat(m.PPTps, m.PromptTps)
		node.TTFTMs = firstNonNegFloat(m.TTFTMs)
		node.KVCacheHitRatio = firstClampedRatio(m.KVCacheHitRatio, m.PrefixCacheHit)
		node.MemoryMB = firstNonNegFloat(m.MemoryMB)
		for _, a := range []*int{m.ActiveStreams, m.ActiveRequests} {
			if a != nil && *a >= 0 {
				v := *a
				node.ActiveStreams = &v
				break
			}
		}
		break
	}

	p.applyBaseline(&node)
	return []LocalInferenceNode{node}, true
}

// ollamaPSResp decodes only model name and numeric VRAM/size fields from Ollama /api/ps.
type ollamaPSResp struct {
	Models []struct {
		Name       string   `json:"name"`
		Model      string   `json:"model"`
		Size       float64  `json:"size"`
		SizeVRAM   float64  `json:"size_vram"`
		EvalRate   *float64 `json:"tg_tps"`
		PromptRate *float64 `json:"pp_tps"`
	} `json:"models"`
}

func (p *localInferenceProber) probeOllama(ctx context.Context, base string, now time.Time) ([]LocalInferenceNode, bool) {
	body, code, err := p.fetchJSON(ctx, base+"/api/ps")
	if err != nil || code < 200 || code >= 300 {
		return nil, false
	}
	var ps ollamaPSResp
	if json.Unmarshal(body, &ps) != nil {
		return nil, false
	}
	if len(ps.Models) == 0 {
		return []LocalInferenceNode{{
			Engine:     "ollama",
			Status:     "online",
			ObservedAt: now.Format(time.RFC3339),
		}}, true
	}
	var nodes []LocalInferenceNode
	for _, m := range ps.Models {
		if len(nodes) >= localInferenceMaxNodes {
			break
		}
		node := LocalInferenceNode{
			Engine:     "ollama",
			Status:     "online",
			ObservedAt: now.Format(time.RFC3339),
		}
		if id := cleanLocalModelID(m.Name); id != "" {
			node.ModelID = id
		} else if id := cleanLocalModelID(m.Model); id != "" {
			node.ModelID = id
		}
		memBytes := m.SizeVRAM
		if memBytes <= 0 {
			memBytes = m.Size
		}
		if memBytes > 0 && !math.IsNaN(memBytes) && !math.IsInf(memBytes, 0) {
			node.MemoryMB = nonNegFloatPtr(memBytes / (1024 * 1024))
		}
		node.TGTps = firstNonNegFloat(m.EvalRate)
		node.PPTps = firstNonNegFloat(m.PromptRate)
		p.applyBaseline(&node)
		nodes = append(nodes, node)
	}
	return nodes, true
}

func (p *localInferenceProber) applyBaseline(node *LocalInferenceNode) {
	if p.tracker == nil || node == nil || node.TGTps == nil {
		return
	}
	key := node.Engine + ":" + node.ModelID
	baseline, hasBaseline, degraded := p.tracker.observe(key, *node.TGTps)
	if hasBaseline {
		node.BaselineTGTps = nonNegFloatPtr(baseline)
	}
	if degraded {
		node.Status = "degraded"
	}
}

// startLocalInference starts the background local inference prober once.
func (u *usageSources) startLocalInference(ctx context.Context) {
	u.localOnce.Do(func() {
		p := newLocalInferenceProber()
		u.local.Store(p)
		p.start(ctx)
	})
}

func mergeLocalInference(u *usageSources) *LocalInferenceReport {
	if p := u.local.Load(); p != nil {
		return p.snapshot()
	}
	return nil
}

// ensure atomic.Pointer is referenced cleanly even if split
var _ = (*atomic.Pointer[localInferenceProber])(nil)
