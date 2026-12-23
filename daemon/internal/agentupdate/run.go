package agentupdate

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Outcomes of one agent's update, as the app shows them.
const (
	OutcomeUpdated = "updated" // the agent now reports a newer version than before
	OutcomeCurrent = "current" // nothing to do: already at or past the latest version
	OutcomeFailed  = "failed"  // the updater ran and did not finish, or the version did not move
	OutcomeManual  = "manual"  // Control Rod has no updater it can run for this copy
)

// Result is what updating one agent did.
type Result struct {
	Agent     string
	Outcome   string
	Installed string // the version installed afterwards, strict SemVer, or ""
	Message   string // one plain sentence, at most 300 bytes
}

// RunTimeout bounds one agent's updater. npm and Homebrew downloads finish well inside it.
const RunTimeout = 10 * time.Minute

// Exec runs argv with no input and returns its combined output. Tests replace it.
type Exec func(ctx context.Context, argv []string) (string, error)

// Update updates each named agent that a fresh check finds outdated, one at a time, with the one
// command Status.Updater gives for the copy on PATH: npm's for npm's global copy, Homebrew's for a
// Homebrew copy, else the agent's own updater. Nothing else runs: the command comes from the
// catalog and the resolved path, never from the request, which names agents only. Right before
// each command the agent is read again (Recheck), and right after it the version is read again,
// so the result says what is installed now. Unknown or repeated names are left out.
//
// An update never leaves an agent that worked not working, as far as Control Rod can help it: once
// an updater has started it is not stopped because Control Rod stops (npm stopped part way leaves
// no agent at all), and an npm copy that does not start afterwards gets its old version back.
func Update(ctx context.Context, env Env, agents []Agent, names []string, run Exec) []Result {
	var chosen []Agent
	for _, n := range names {
		for _, a := range agents {
			if a.ID == n && !slices.ContainsFunc(chosen, func(c Agent) bool { return c.ID == n }) {
				chosen = append(chosen, a)
			}
		}
	}
	out := []Result{}
	if len(chosen) == 0 {
		return out
	}
	check, cancel := context.WithTimeout(ctx, CheckTimeout)
	sts := Check(check, env, chosen)
	cancel()
	for _, a := range chosen {
		if ctx.Err() != nil {
			out = append(out, Result{Agent: a.ID, Outcome: OutcomeFailed, Message: fmt.Sprintf("%s was not updated: Control Rod was stopping. Press Update again.", a.Name)})
			continue
		}
		i := slices.IndexFunc(sts, func(s Status) bool { return s.Agent.ID == a.ID })
		if i < 0 {
			out = append(out, Result{Agent: a.ID, Outcome: OutcomeManual, Message: fmt.Sprintf("%s was not found on this computer.", a.Name)})
			continue
		}
		out = append(out, updateOne(ctx, env, sts[i], run))
	}
	return out
}

func updateOne(ctx context.Context, env Env, s Status, run Exec) Result {
	r := Result{Agent: s.Agent.ID, Installed: s.Installed}
	switch {
	case s.Agent.Package == "":
		r.Outcome, r.Message = OutcomeManual, fmt.Sprintf("Control Rod cannot look up %s's newest version. Update it with the tool you installed it with.", s.Agent.Name)
		return r
	case s.Incomplete():
		r.Outcome, r.Message = OutcomeFailed, clip(fmt.Sprintf("Could not check %s: %s.", s.Agent.Name, strings.TrimSuffix(s.Note, ".")))
		return r
	case !s.Outdated():
		r.Outcome, r.Message = OutcomeCurrent, fmt.Sprintf("%s is up to date.", s.Agent.Name)
		return r
	case s.Updater() == nil:
		r.Outcome, r.Message = OutcomeManual, clip(fmt.Sprintf("Update %s with the tool you installed it with (found at %s).", s.Agent.Name, s.Path))
		return r
	}
	rc, cancel := context.WithTimeout(ctx, CheckTimeout)
	before, why := Recheck(rc, env, s)
	cancel()
	if why != "" {
		r.Outcome, r.Message = OutcomeFailed, clip("Not updated: "+why+".")
		return r
	}
	// The version read just before the updater runs is the one it is measured against.
	r.Installed = before
	// From here the update runs to its end, or to its own time limit, even when Control Rod stops.
	ctx = context.WithoutCancel(ctx)
	c, cancel := context.WithTimeout(ctx, RunTimeout)
	output, err := run(c, s.Updater())
	timedOut := c.Err() != nil
	cancel()
	// The version is read again whatever the updater said: some updaters exit non-zero after a
	// good install, and some exit zero having changed nothing.
	now, restored := Settle(ctx, env, s, before, run)
	r.Installed = now
	switch {
	case restored:
		r.Outcome, r.Message = OutcomeFailed, RestoredMessage(s, now)
	case now != "" && Newer(now, before):
		r.Outcome, r.Message = OutcomeUpdated, fmt.Sprintf("%s updated to %s.", s.Agent.Name, now)
	case now == "":
		r.Outcome, r.Message = OutcomeFailed, clip(BrokenMessage(s, before))
	case timedOut:
		r.Outcome, r.Message = OutcomeFailed, fmt.Sprintf("%s's update took longer than %d minutes and was stopped.", s.Agent.Name, int(RunTimeout.Minutes()))
	case err != nil:
		r.Outcome, r.Message = OutcomeFailed, clip(failure(s, output, err))
	default:
		r.Outcome, r.Message = OutcomeFailed, clip(fmt.Sprintf("The updater finished, but %s still reports %s.", s.Agent.Name, now))
	}
	return r
}

// settleReads is how often an updated agent is asked for its version before it counts as not
// starting, and settleWait the pause between: a new build's first start can be slow.
const settleReads = 3

var settleWait = 2 * time.Second

// Settle reads the version of an agent whose updater has just run. When the agent does not answer
// and npm installed it, the version it had before is installed again, so a failed or unfinished
// update leaves the person with the agent they had. now is the version that answers at the end, ""
// when none does; restored says the old version was put back.
func Settle(ctx context.Context, env Env, s Status, before string, run Exec) (now string, restored bool) {
	if now = readBack(ctx, env, s.Agent.Binary); now != "" {
		return now, false
	}
	argv := restoreCommand(s, before)
	if argv == nil {
		return "", false
	}
	c, cancel := context.WithTimeout(ctx, RunTimeout)
	_, _ = run(c, argv) // what answers afterwards decides, not the exit code
	cancel()
	now = readBack(ctx, env, s.Agent.Binary)
	return now, now != ""
}

// readBack is the version the agent on PATH reports, "" when it does not start.
func readBack(ctx context.Context, env Env, binary string) string {
	for i := range settleReads {
		if i > 0 {
			time.Sleep(settleWait)
		}
		c, cancel := context.WithTimeout(ctx, CheckTimeout)
		p, err := resolve(env, binary)
		v := ""
		if err == nil {
			v, err = env.Version(c, p)
		}
		cancel()
		if err == nil {
			if v = ParseVersion(v); v != "" {
				return v
			}
		}
	}
	return ""
}

// restoreCommand installs the version npm's global copy had before; nil for any other copy, whose
// own updater keeps or replaces its versions itself.
func restoreCommand(s Status, before string) []string {
	if s.Command == nil || !StrictVersion(before) {
		return nil
	}
	return []string{"npm", "install", "--global", s.Agent.Package + "@" + before}
}

// RestoredMessage says the update was undone.
func RestoredMessage(s Status, now string) string {
	return clip(fmt.Sprintf("%s %s did not start on this computer, so Control Rod put %s back. It works as before.", s.Agent.Name, s.Latest, now))
}

// BrokenMessage says the agent does not start after its update, and the one command to repair it.
func BrokenMessage(s Status, before string) string {
	if argv := restoreCommand(s, before); argv != nil {
		return fmt.Sprintf("%s does not start after its update, and Control Rod could not put %s back. Run this in a terminal: %s", s.Agent.Name, before, strings.Join(argv, " "))
	}
	return fmt.Sprintf("%s does not start after its update. Run `%s --version` in a terminal to see why.", s.Agent.Name, s.Agent.Binary)
}

// failure says in one sentence why an updater failed, from the last line it printed.
func failure(s Status, output string, err error) string {
	if s.Command != nil && (strings.Contains(output, "EACCES") || strings.Contains(output, "permission denied")) {
		return "npm needs administrator rights for its global folder on this computer. Run the command in a terminal with sudo."
	}
	if line := lastLine(output); line != "" {
		return fmt.Sprintf("%s's update failed: %s", s.Agent.Name, line)
	}
	return fmt.Sprintf("%s's update failed: %v", s.Agent.Name, err)
}

// ansi matches terminal colour and cursor codes.
var ansi = regexp.MustCompile(`\x1b\[[0-9;?]*[A-Za-z]`)

// lastLine is the last line of output that says something, with terminal colour codes removed.
func lastLine(output string) string {
	lines := strings.Split(ansi.ReplaceAllString(output, ""), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if l := strings.TrimSpace(lines[i]); l != "" && strings.Trim(l, "-=*~ ") != "" {
			return l
		}
	}
	return ""
}

func clip(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) <= 300 {
		return s
	}
	// Cut on a rune boundary.
	cut := 297
	for cut > 0 && (s[cut]&0xC0) == 0x80 {
		cut--
	}
	return s[:cut] + "..."
}
