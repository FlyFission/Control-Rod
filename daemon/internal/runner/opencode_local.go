package runner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Local models (change record local-model-seat). An OpenCode seat whose model is written
// "local/NAME" runs NAME on the model server the person named: one on this computer that speaks the
// OpenAI chat format (oMLX, LM Studio, llama.cpp, vLLM, Ollama). OpenCode never gets the server's
// address. It talks to the bridge, which passes on chat requests for the chosen model alone, through
// the run's egress filter, whose only allowed destination is that server. Nothing else is reachable,
// so the run works with the internet off.

// opencodeLocalProvider is the provider name of a local model: "local/Qwen3-Coder-30B".
const opencodeLocalProvider = "local"

// localModelURLEnv names the model server for local seats, or "off". Without it the daemon uses the
// server the person already named for Chat (CONTROLROD_CHAT_LOCAL_URL, or "server" in chat.json).
const localModelURLEnv = "CONTROLROD_LOCAL_MODEL_URL"

var errNoModelServer = errors.New("no model server is named")

// modelServer is a model server on this computer: its loopback host:port and the path its API is
// under, without the /v1.
type modelServer struct {
	Addr string `json:"addr"`
	Path string `json:"path,omitempty"`
}

func (s modelServer) url(route string) string { return "http://" + s.Addr + s.Path + "/v1/" + route }

var modelServerPath = regexp.MustCompile(`^(/[A-Za-z0-9._~-]+)*$`)

// valid is checked where the address is read and again where the bridge receives it.
func (s modelServer) valid() bool {
	host, port, err := net.SplitHostPort(s.Addr)
	n, perr := strconv.Atoi(port)
	return err == nil && perr == nil && host == "127.0.0.1" && n > 0 && n < 65536 &&
		modelServerPath.MatchString(s.Path) && !strings.Contains(s.Path, "/.")
}

// parseModelServer reads an address the way Chat does (services/api/src/chat/openai-local.ts): plain
// http, on this computer only, so a wrong setting can never send work to another machine.
func parseModelServer(raw string) (modelServer, error) {
	bad := fmt.Errorf("the model server must be an http address on this computer, like http://127.0.0.1:8000")
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "http" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return modelServer{}, bad
	}
	if h := u.Hostname(); h != "127.0.0.1" && !strings.EqualFold(h, "localhost") {
		return modelServer{}, bad
	}
	port := u.Port()
	if port == "" {
		port = "80"
	}
	s := modelServer{Addr: net.JoinHostPort("127.0.0.1", port), Path: strings.TrimSuffix(strings.TrimRight(u.Path, "/"), "/v1")}
	if !s.valid() {
		return modelServer{}, bad
	}
	return s, nil
}

// namedModelServer is the server the person named for local models, or errNoModelServer.
func namedModelServer(getenv func(string) string) (modelServer, error) {
	for _, name := range []string{localModelURLEnv, "CONTROLROD_CHAT_LOCAL_URL"} {
		if v := strings.TrimSpace(getenv(name)); strings.EqualFold(v, "off") {
			return modelServer{}, errNoModelServer
		} else if v != "" {
			return parseModelServer(v)
		}
	}
	home, err := Home(getenv)
	if err != nil {
		return modelServer{}, errNoModelServer
	}
	raw, err := os.ReadFile(filepath.Join(home, "chat.json"))
	if err != nil || len(raw) > 64<<10 {
		return modelServer{}, errNoModelServer
	}
	var saved struct {
		Server string `json:"server"`
	}
	if json.Unmarshal(raw, &saved) != nil || strings.TrimSpace(saved.Server) == "" {
		return modelServer{}, errNoModelServer
	}
	return parseModelServer(saved.Server)
}

// localVendorModel matches names of hosted models that have their own seats. Open weights from the
// same vendors (gpt-oss, gemma) run on the person's own server, so they are allowed.
func localVendorModel(name string) bool {
	n := strings.ToLower(name[strings.LastIndex(name, "/")+1:])
	return !strings.HasPrefix(n, "gpt-oss") && !strings.HasPrefix(n, "gemma") && opencodeVendorModel(name)
}

// listedModel is one entry of the server's model list. Servers name the context window differently:
// vLLM and oMLX max_model_len, LM Studio and others context_length or max_context_length.
type listedModel struct {
	ID      string `json:"id"`
	Len     int    `json:"max_model_len"`
	Context int    `json:"context_length"`
	Max     int    `json:"max_context_length"`
}

// maxLocalWindow is the most context a local seat uses. Some servers list a million tokens that the
// computer cannot hold; OpenCode shortens its history when it nears this.
const maxLocalWindow = 128 << 10

func (m listedModel) window() int {
	for _, n := range []int{m.Len, m.Context, m.Max} {
		if n >= 1024 {
			return min(n, maxLocalWindow)
		}
	}
	return 0
}

// serverModels asks the server which models it has.
func serverModels(ctx context.Context, c *http.Client, s modelServer) ([]listedModel, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.url("models"), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("it answered %d", resp.StatusCode)
	}
	var list struct {
		Data []listedModel `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&list); err != nil {
		return nil, errors.New("its model list cannot be read")
	}
	return list.Data, nil
}

// noRedirect stops a model server from sending a request anywhere else.
func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// localSeatModels are the models a local seat may pick, as "local/NAME": what the named server lists,
// without the ones that only embed or rank text. Empty when no server is named or it does not answer.
func localSeatModels(ctx context.Context, getenv func(string) string) []string {
	s, err := namedModelServer(getenv)
	if err != nil {
		return nil
	}
	c := &http.Client{Timeout: localInferenceTimeout, CheckRedirect: noRedirect, Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true}}
	listed, err := serverModels(ctx, c, s)
	if err != nil {
		return nil
	}
	var out []string
	for _, m := range listed {
		name := opencodeLocalProvider + "/" + m.ID
		low := strings.ToLower(m.ID)
		if _, ok := opencodeModel(name); !ok || strings.Contains(low, "embed") || strings.Contains(low, "rerank") || slices.Contains(out, name) {
			continue
		}
		if out = append(out, name); len(out) == 50 {
			break
		}
	}
	return out
}

// localModelListWait bounds the bridge's first question to the model server, which may have to start
// a model before it answers.
const localModelListWait = 60 * time.Second
