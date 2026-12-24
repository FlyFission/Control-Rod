// Package agentupdate finds agent CLIs with a newer release and, only when the person asks,
// runs the package-manager command that installs it.
//
// The idea (a startup notice listing each agent's installed and latest version, with a per-agent
// and an "update all" action) comes from Orchestrator (agent-orchestrator, Apache-2.0); no code was
// copied. See THIRD_PARTY_NOTICES.md.
//
// Rules this package keeps (change record .nuclear/changes/agent-update-prompt/):
//   - A check runs when the daemon starts or when the person runs `controlrod agents`, never on
//     a timer.
//   - Nothing is installed without the person's yes. The exact command is shown before it runs.
//   - Only a CLI installed by npm, from the package this catalog names, gets an npm command
//     (Status.Command). Any other copy of an agent that has an updater of its own (Agent.SelfUpdate:
//     `claude update`, `codex update`) is offered that updater, as the resolved path followed by
//     the fixed arguments (Status.SelfUpdate). The agent updates the copy it belongs to, so no
//     second copy is left. Any other agent is reported with its path and left to the tool that
//     installed it. Neither command is built from anything the registry says except a strict
//     version (the npm one), and only the npm one carries it.
//   - No command text crosses the wire: the daemon reports only whether npm's command applies, and
//     Status.Command stays nil for everything that is not the npm command.
//   - The latest version is checked against a strict version pattern before it reaches a command.
package agentupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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

// Agent is one built-in agent CLI and the npm package it is published as. Package is empty when
// Control Rod knows no public package for it, so no latest version is looked up.
type Agent struct {
	ID      string
	Name    string
	Binary  string
	Package string
	// SelfUpdate is the arguments of the agent's own update subcommand, run on the resolved
	// executable. Nil when the agent has none.
	SelfUpdate []string
	// Brew is the Homebrew formula or cask names this agent is published as. A copy found inside
	// Homebrew's Cellar or Caskroom under one of these names is updated with `brew upgrade`.
	Brew []string
}

// Catalog lists the built-in agents, in the order Control Rod shows them.
var Catalog = []Agent{
	{ID: "claude", Name: "Claude Code", Binary: "claude", Package: "@anthropic-ai/claude-code", SelfUpdate: []string{"update"}, Brew: []string{"claude-code"}},
	{ID: "codex", Name: "Codex CLI", Binary: "codex", Package: "@openai/codex", SelfUpdate: []string{"update"}, Brew: []string{"codex"}},
	{ID: "agy", Name: "Antigravity CLI", Binary: "agy"},
	// `opencode upgrade` finds how OpenCode was installed (script, npm, bun, Homebrew) and uses it.
	{ID: "opencode", Name: "OpenCode", Binary: "opencode", Package: "opencode-ai", SelfUpdate: []string{"upgrade"}, Brew: []string{"opencode"}},
	// Grok's installer (and its npm package's postinstall) keeps the binary under ~/.grok, never
	// in npm's folder, so `grok update` is the one updater that fits every Grok install.
	{ID: "grok", Name: "Grok CLI", Binary: "grok", Package: "@xai-official/grok", SelfUpdate: []string{"update"}},
}

// OutsideNpmNote begins every note that says an agent was found outside npm's global folder. The
// web card keys on it: it offers an agent's own updater only for an entry whose note starts with
// this text, so a row kept from an earlier check (R-12) without that finding offers no command.
const OutsideNpmNote = "installed outside npm ("

// Status is what a check found for one installed agent.
type Status struct {
	Agent     Agent
	Path      string   // the executable, symlinks resolved
	Installed string   // version from `<binary> --version`, empty if it did not answer
	Latest    string   // latest published version, empty if unknown
	Command   []string // the command that installs Latest; nil when Control Rod will not run one
	// SelfUpdate is the agent's own updater: the resolved executable followed by the agent's
	// SelfUpdate arguments. Set only with a Latest, for a copy that is not npm's global one, of an
	// agent that has one. Command is nil then.
	SelfUpdate []string
	// Brew is `brew upgrade [--cask] <name>`, run with the brew of the Homebrew that holds the
	// copy, when the copy lies in its Cellar or Caskroom under a name the catalog lists. Command
	// is nil then, and SelfUpdate too.
	Brew  []string
	Note  string // why there is no command, or why the check is incomplete
	Stamp string // what the executable on PATH was when the version was read; see Stamp
}

// Updater is the one command an update of this copy runs: npm's for npm's global copy, Homebrew's
// for a Homebrew copy, else the agent's own updater; nil when Control Rod has none to run.
func (s Status) Updater() []string {
	switch {
	case s.Command != nil:
		return s.Command
	case s.Brew != nil:
		return s.Brew
	}
	return s.SelfUpdate
}

// Outdated reports whether a newer version is published than the one installed.
func (s Status) Outdated() bool {
	return s.Installed != "" && s.Latest != "" && Newer(s.Latest, s.Installed)
}

// Incomplete reports whether the check could not compare versions: the CLI gave no version, or a
// package is known but its latest version could not be read. Such a status is neither current nor
// outdated, and is reported as "could not check".
func (s Status) Incomplete() bool {
	return s.Installed == "" || (s.Agent.Package != "" && s.Latest == "")
}

// Env is what a check reads from the host. Tests replace every field.
type Env struct {
	LookPath     func(string) (string, error)
	EvalSymlinks func(string) (string, error)
	// Version runs `<path> --version` and returns its output.
	Version func(ctx context.Context, path string) (string, error)
	// Latest returns the latest published version of an npm package.
	Latest func(ctx context.Context, pkg string) (string, error)
	// NpmRoot returns npm's global node_modules folder (`npm root -g`). nil or an error means no
	// install is offered: only a CLI npm installed globally is updated with npm.
	NpmRoot func(ctx context.Context) (string, error)
	// Stat describes a file (os.Stat). nil means no stamp is taken.
	Stat func(string) (os.FileInfo, error)
}

// Stamp says what the binary on PATH is now: its resolved path, size, mode and modification time.
// An install or update replaces the file, so a different stamp means the version read earlier may
// no longer be the one installed. It runs no process and makes no network call. "" when the binary
// is not found or env.Stat is nil.
func Stamp(env Env, binary string) string {
	p, err := resolve(env, binary)
	if err != nil {
		return ""
	}
	return stampPath(env, p)
}

// resolve finds binary on PATH and resolves its symlinks: the one executable a check reads.
func resolve(env Env, binary string) (string, error) {
	if env.LookPath == nil {
		return "", errors.New("no PATH lookup")
	}
	p, err := env.LookPath(binary)
	if err != nil {
		return "", err
	}
	if env.EvalSymlinks != nil {
		if real, rerr := env.EvalSymlinks(p); rerr == nil {
			p = real
		}
	}
	return p, nil
}

// stampPath stamps an already resolved executable.
func stampPath(env Env, p string) string {
	if env.Stat == nil {
		return ""
	}
	fi, err := env.Stat(p)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%s|%d|%s|%d", p, fi.Size(), fi.Mode(), fi.ModTime().UnixNano())
}

// semverRe finds x.y.z with any prerelease, whole: "1.2.3--" is the prerelease "-", not 1.2.3.
var semverRe = regexp.MustCompile(`\b(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?`)

// strictVersion is the only shape a version may have before it is put into a command: SemVer 2.0
// (no leading zeros, no empty or leading-zero numeric prerelease identifiers) without build
// metadata, which npm does not install by.
var strictVersion = regexp.MustCompile(`^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})` +
	`(-(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(\.(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$`)

// StrictVersion reports whether v may be put into an install command.
func StrictVersion(v string) bool { return len(v) <= 64 && strictVersion.MatchString(v) }

// ParseVersion returns the first version in s, or "" when that version is not strict SemVer
// (64 bytes at most, no build metadata): "1.2.3-" or "1.2.3+build" is not read as 1.2.3. The
// version runs from the first x.y.z to the end of the word.
func ParseVersion(s string) string {
	loc := semverRe.FindStringIndex(s)
	if loc == nil {
		return ""
	}
	end := loc[1]
	for end < len(s) && strings.IndexByte(versionChars, s[end]) >= 0 {
		end++
	}
	if v := s[loc[0]:end]; StrictVersion(v) {
		return v
	}
	return ""
}

const versionChars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.+-"

// Newer reports whether version a has higher SemVer 2.0 precedence than b (section 11): major,
// minor and patch numerically; a prerelease is lower than its release; two prereleases compare
// identifier by identifier, numeric ones numerically and below alphanumeric ones, which compare in
// ASCII order, and a shorter list of equal identifiers is lower.
func Newer(a, b string) bool {
	ma, mb := semverRe.FindStringSubmatch(a), semverRe.FindStringSubmatch(b)
	if ma == nil || mb == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(ma[i])
		y, _ := strconv.Atoi(mb[i])
		if x != y {
			return x > y
		}
	}
	pa, pb := strings.TrimPrefix(ma[4], "-"), strings.TrimPrefix(mb[4], "-")
	switch {
	case pa == pb:
		return false
	case pa == "":
		return true
	case pb == "":
		return false
	}
	ia, ib := strings.Split(pa, "."), strings.Split(pb, ".")
	for i := 0; i < len(ia) && i < len(ib); i++ {
		if c := compareIdent(ia[i], ib[i]); c != 0 {
			return c > 0
		}
	}
	return len(ia) > len(ib)
}

// compareIdent orders two prerelease identifiers: -1, 0 or 1. Numeric identifiers of any length
// compare by length, then digit by digit (SemVer numerics have no leading zeros).
func compareIdent(x, y string) int {
	dx, dy := allDigits(x), allDigits(y)
	switch {
	case dx && dy:
		if len(x) != len(y) {
			if len(x) < len(y) {
				return -1
			}
			return 1
		}
		return strings.Compare(x, y)
	case dx:
		return -1 // numeric identifiers are lower than alphanumeric ones
	case dy:
		return 1
	}
	return strings.Compare(x, y)
}

func allDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// Check looks at every agent in the catalog that is on PATH. Agents not installed are left out.
func Check(ctx context.Context, env Env, agents []Agent) []Status {
	out := []Status{}
	npmRoot := npmRootOf(ctx, env)
	for _, a := range agents {
		// One resolution: the stamp, the version and npm's provenance all describe this path. The
		// stamp is taken before the version is read, so an install in between shows as a change.
		p, err := resolve(env, a.Binary)
		if err != nil {
			continue
		}
		st := Status{Agent: a, Path: p, Stamp: stampPath(env, p)}
		if v, verr := env.Version(ctx, p); verr == nil {
			st.Installed = ParseVersion(v)
		}
		if st.Installed == "" {
			st.Note = fmt.Sprintf("`%s --version` gave no version", a.Binary)
		}
		if a.Package == "" {
			st.Note = "no public package is known, so the latest version is not checked; update it with the tool you installed it with"
			out = append(out, st)
			continue
		}
		latest, lerr := env.Latest(ctx, a.Package)
		switch {
		case lerr != nil:
			st.Note = "latest version unavailable: " + lerr.Error()
		case !StrictVersion(latest):
			st.Note = "the registry answered with something that is not a version"
		default:
			st.Latest = latest
		}
		if st.Latest != "" && npmGlobal(p, npmRoot, a.Package) {
			st.Command = []string{"npm", "install", "--global", a.Package + "@" + st.Latest}
		} else if brew := brewUpgrade(env, p, a.Brew); st.Latest != "" && brew != nil {
			st.Brew = brew
			st.Note = OutsideNpmNote + p + ")"
		} else if st.Latest != "" && a.SelfUpdate != nil {
			st.SelfUpdate = append([]string{p}, a.SelfUpdate...)
			st.Note = OutsideNpmNote + p + ")"
		} else if st.Latest != "" {
			st.Note = fmt.Sprintf(OutsideNpmNote+"%s); update it with the tool you installed it with", p)
		}
		out = append(out, st)
	}
	return out
}

// npmRootOf is npm's global node_modules folder, symlinks resolved, or "" when npm gave none.
func npmRootOf(ctx context.Context, env Env) string {
	if env.NpmRoot == nil {
		return ""
	}
	r, err := env.NpmRoot(ctx)
	r = strings.TrimSpace(r)
	if err != nil || !filepath.IsAbs(r) {
		return ""
	}
	if env.EvalSymlinks != nil {
		if real, rerr := env.EvalSymlinks(r); rerr == nil {
			r = real
		}
	}
	return r
}

// Recheck reads an outdated agent again right before its install: the executable on PATH must
// still be the one checked, still npm's global copy when the command is npm's, and its version
// must still be older than s.Latest. It returns the installed version now, or why the install
// should not run. No registry call is made.
func Recheck(ctx context.Context, env Env, s Status) (installed, why string) {
	p, err := resolve(env, s.Agent.Binary)
	if err != nil {
		return "", fmt.Sprintf("%s is no longer on PATH", s.Agent.Binary)
	}
	if p != s.Path {
		return "", fmt.Sprintf("the %s on PATH is now %s, not the %s that was checked", s.Agent.Binary, p, s.Path)
	}
	if s.Command != nil && !npmGlobal(p, npmRootOf(ctx, env), s.Agent.Package) {
		return "", fmt.Sprintf("%s is no longer npm's global copy", p)
	}
	v, err := env.Version(ctx, p)
	if err == nil {
		installed = ParseVersion(v)
	}
	if installed == "" {
		return "", "the installed version could not be read again"
	}
	if !Newer(s.Latest, installed) {
		return installed, fmt.Sprintf("%s is now installed, which is not older than %s", installed, s.Latest)
	}
	return installed, ""
}

// brewUpgrade is the `brew upgrade` that updates path, when path lies in a Homebrew Cellar
// (formula) or Caskroom (cask) folder named for one of names, and that Homebrew's own brew exists
// beside it. nil otherwise. The brew run is the one of the prefix holding the copy, never another
// on PATH, and the name is the catalog's, never one read from the path alone.
func brewUpgrade(env Env, path string, names []string) []string {
	if len(names) == 0 || env.Stat == nil {
		return nil
	}
	clean := filepath.ToSlash(filepath.Clean(path))
	for _, kind := range []string{"Cellar", "Caskroom"} {
		i := strings.Index(clean, "/"+kind+"/")
		if i <= 0 {
			continue
		}
		rest := clean[i+len(kind)+2:]
		name, _, ok := strings.Cut(rest, "/")
		if !ok || !slices.Contains(names, name) {
			continue
		}
		brew := filepath.FromSlash(clean[:i] + "/bin/brew")
		if fi, err := env.Stat(brew); err != nil || fi.IsDir() {
			continue
		}
		if kind == "Caskroom" {
			return []string{brew, "upgrade", "--cask", name}
		}
		return []string{brew, "upgrade", name}
	}
	return nil
}

// npmGlobal reports whether the resolved executable lies inside npm's global node_modules, in the
// package's own folder, so `npm install --global` replaces exactly it. A project-local, pnpm or
// other-prefix copy, Homebrew or a native installer is not touched.
func npmGlobal(path, npmRoot, pkg string) bool {
	if npmRoot == "" {
		return false
	}
	prefix := filepath.ToSlash(filepath.Clean(npmRoot)) + "/" + pkg + "/"
	return strings.HasPrefix(filepath.ToSlash(filepath.Clean(path)), prefix)
}

// Outdated returns the statuses with a newer version published.
func Outdated(sts []Status) []Status {
	out := []Status{}
	for _, s := range sts {
		if s.Outdated() {
			out = append(out, s)
		}
	}
	return out
}

// DefaultRegistry is npm's public registry. CONTROLROD_NPM_REGISTRY replaces it (a mirror).
const DefaultRegistry = "https://registry.npmjs.org"

// RegistryLatest returns a Latest function that asks an npm registry for a package's latest tag.
func RegistryLatest(client *http.Client, registry string) func(context.Context, string) (string, error) {
	if registry == "" {
		registry = DefaultRegistry
	}
	registry = strings.TrimRight(registry, "/")
	return func(ctx context.Context, pkg string) (string, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, registry+"/"+url.PathEscape(pkg)+"/latest", nil)
		if err != nil {
			return "", err
		}
		req.Header.Set("Accept", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return "", fmt.Errorf("registry answered %s", resp.Status)
		}
		var body struct {
			Version string `json:"version"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
			return "", err
		}
		if body.Version == "" {
			return "", errors.New("registry gave no version")
		}
		return body.Version, nil
	}
}

// CheckTimeout bounds one whole check, so a slow registry never holds up the daemon.
const CheckTimeout = 8 * time.Second

// Summary is the one-line notice the daemon logs at startup, or "" when nothing is outdated.
func Summary(sts []Status) string {
	out := Outdated(sts)
	if len(out) == 0 {
		return ""
	}
	parts := make([]string, 0, len(out))
	for _, s := range out {
		parts = append(parts, fmt.Sprintf("%s %s -> %s", s.Agent.Name, s.Installed, s.Latest))
	}
	noun := "updates"
	if len(out) == 1 {
		noun = "update"
	}
	return fmt.Sprintf("%d agent %s: %s. Update from the app, or run `controlrod agents update`.", len(out), noun, strings.Join(parts, ", "))
}
