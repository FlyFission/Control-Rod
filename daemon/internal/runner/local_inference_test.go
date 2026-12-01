package runner

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestValidateLoopbackURL(t *testing.T) {
	good := []string{
		"http://127.0.0.1:8000",
		"http://localhost:11434/",
		"http://[::1]:8000",
		"https://127.0.0.1:8443",
	}
	for _, raw := range good {
		if _, err := validateLoopbackURL(raw); err != nil {
			t.Fatalf("expected loopback URL %q to be accepted, got %v", raw, err)
		}
	}

	bad := []string{
		"",
		"ftp://127.0.0.1:8000",
		"http://example.com:8000",
		"http://192.168.1.10:11434",
		"http://10.0.0.5:8000",
		"http://169.254.169.254/latest",
		"http://user:pass@127.0.0.1:8000",
		"http://[::2]:8000",
		"not-a-url",
	}
	for _, raw := range bad {
		if got, err := validateLoopbackURL(raw); err == nil {
			t.Fatalf("expected non-loopback/unsafe URL %q to be rejected, got %q", raw, got)
		}
	}
}

func TestLocalInferenceProbesOMLXAndOllama(t *testing.T) {
	omlxSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatalf("unexpected auth/cookie header sent to local probe: %+v", r.Header)
		}
		switch r.URL.Path {
		case "/v1/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"mlx-community/Qwen2.5-Coder-32B-4bit","secret_prompt":"PLANTED-PROMPT"}]}`))
		case "/v1/metrics":
			_, _ = w.Write([]byte(`{"tg_tps":68.4,"pp_tps":412.5,"ttft_ms":42.1,"kv_cache_hit_ratio":0.89,"memory_mb":18432,"active_streams":2,"prompt":"PLANTED-PROMPT"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer omlxSrv.Close()

	ollamaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatalf("unexpected auth/cookie header sent to ollama probe: %+v", r.Header)
		}
		if r.URL.Path == "/api/ps" {
			_, _ = w.Write([]byte(`{"models":[{"name":"qwen2.5-coder:32b","size":20000000000,"size_vram":16777216000,"prompt":"PLANTED-OLLAMA-TEXT"}]}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer ollamaSrv.Close()

	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	p := newLocalInferenceProber()
	p.getenv = func(k string) string {
		switch k {
		case localInferenceOMLXURLEnv:
			return omlxSrv.URL
		case localInferenceOllamaURLEnv:
			return ollamaSrv.URL
		}
		return ""
	}
	p.now = func() time.Time { return now }

	p.refresh(context.Background())
	rep := p.snapshot()
	if rep == nil || rep.ReadAt != "2026-11-28T10:00:00Z" || len(rep.Nodes) != 2 {
		t.Fatalf("unexpected report: %+v", rep)
	}

	omlx := rep.Nodes[0]
	if omlx.Engine != "omlx" || omlx.Status != "online" || omlx.ModelID != "mlx-community/Qwen2.5-Coder-32B-4bit" {
		t.Fatalf("unexpected omlx node: %+v", omlx)
	}
	if omlx.TGTps == nil || *omlx.TGTps != 68.4 || omlx.PPTps == nil || *omlx.PPTps != 412.5 || omlx.TTFTMs == nil || *omlx.TTFTMs != 42.1 {
		t.Fatalf("unexpected omlx throughput metrics: %+v", omlx)
	}
	if omlx.KVCacheHitRatio == nil || *omlx.KVCacheHitRatio != 0.89 || omlx.MemoryMB == nil || *omlx.MemoryMB != 18432 || omlx.ActiveStreams == nil || *omlx.ActiveStreams != 2 {
		t.Fatalf("unexpected omlx cache/memory metrics: %+v", omlx)
	}

	ollama := rep.Nodes[1]
	if ollama.Engine != "ollama" || ollama.Status != "online" || ollama.ModelID != "qwen2.5-coder:32b" {
		t.Fatalf("unexpected ollama node: %+v", ollama)
	}
	if ollama.MemoryMB == nil || *ollama.MemoryMB != 16000 {
		t.Fatalf("unexpected ollama memory_mb: %v", ollama.MemoryMB)
	}

	b, _ := json.Marshal(rep)
	if strings.Contains(string(b), "PLANTED") {
		t.Fatalf("prompt text leaked into local inference report: %s", b)
	}
}

func TestLocalInferenceDegradedBaselineTracking(t *testing.T) {
	currentTps := 80.0
	omlxSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"qwen3-coder"}]}`))
		case "/api/stats":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tg_tps": currentTps,
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer omlxSrv.Close()

	p := newLocalInferenceProber()
	p.getenv = func(k string) string {
		switch k {
		case localInferenceOMLXURLEnv:
			return omlxSrv.URL
		case localInferenceOllamaURLEnv:
			return "off"
		}
		return ""
	}

	// Build baseline around 80 tok/s.
	p.refresh(context.Background())
	rep1 := p.snapshot()
	if rep1 == nil || len(rep1.Nodes) != 1 || rep1.Nodes[0].Status != "online" {
		t.Fatalf("expected online on first reading, got %+v", rep1)
	}

	// Still healthy at 60 tok/s (>= 50% of 80).
	currentTps = 60.0
	p.refresh(context.Background())
	rep2 := p.snapshot()
	if rep2.Nodes[0].Status != "online" || rep2.Nodes[0].BaselineTGTps == nil || *rep2.Nodes[0].BaselineTGTps != 80.0 {
		t.Fatalf("expected online with 80 baseline, got %+v", rep2.Nodes[0])
	}

	// Drop to 20 tok/s (< 50% of 70 baseline, baseline > 10) -> degraded.
	currentTps = 20.0
	p.refresh(context.Background())
	rep3 := p.snapshot()
	if rep3.Nodes[0].Status != "degraded" || rep3.Nodes[0].BaselineTGTps == nil || *rep3.Nodes[0].BaselineTGTps != 70.0 {
		t.Fatalf("expected degraded with 70 baseline, got %+v", rep3.Nodes[0])
	}
}

func TestLocalInferenceRejectsNonLoopbackAndOversizedResponses(t *testing.T) {
	// Non-loopback URLs must never even be dialed.
	p := newLocalInferenceProber()
	p.getenv = func(k string) string {
		switch k {
		case localInferenceOMLXURLEnv:
			return "http://192.168.1.99:8000"
		case localInferenceOllamaURLEnv:
			return "http://evil.example.com:11434"
		}
		return ""
	}
	if rep := p.probeOnce(context.Background()); rep != nil {
		t.Fatalf("expected nil report for non-loopback URLs, got %+v", rep)
	}

	// Response over 256 KiB cap is rejected.
	bigSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"data":[{"id":"` + strings.Repeat("a", localInferenceMaxBytes+100) + `"}]}`))
	}))
	defer bigSrv.Close()

	p2 := newLocalInferenceProber()
	p2.getenv = func(k string) string {
		switch k {
		case localInferenceOMLXURLEnv:
			return bigSrv.URL
		case localInferenceOllamaURLEnv:
			return "off"
		}
		return ""
	}
	if rep := p2.probeOnce(context.Background()); rep != nil {
		t.Fatalf("expected oversized response to be rejected, got %+v", rep)
	}
}

func TestLocalInferenceLowBaselineNeverMarksDegraded(t *testing.T) {
	tracker := newTGBaselineTracker()
	// Baseline <= 10 tok/s should not mark degraded even if tg_tps drops > 50%.
	_, hasBase, deg := tracker.observe("ollama:tiny", 8.0)
	if hasBase || deg {
		t.Fatalf("unexpected initial state: hasBase=%v deg=%v", hasBase, deg)
	}
	base, hasBase, deg := tracker.observe("ollama:tiny", 2.0)
	if !hasBase || base != 8.0 || deg {
		t.Fatalf("low baseline should not degrade: base=%v hasBase=%v deg=%v", base, hasBase, deg)
	}
}
