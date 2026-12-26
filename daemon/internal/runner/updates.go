package runner

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/agentupdate"
)

// AgentUpdate is an agent CLI with a newer version, as the daemon reports it (spec
// Runner.AgentUpdate). No command text is reported: NpmGlobal says the npm command applies, and the
// app builds it from a fixed package per agent and Latest. CanUpdate says this daemon has an
// updater it can run for the copy it found (npm's, Homebrew's or the agent's own), so the app
// offers an Update button; the daemon runs it only when the person asks.
type AgentUpdate struct {
	Agent     string `json:"agent"`
	Name      string `json:"name"`
	Installed string `json:"installed,omitempty"`
	Latest    string `json:"latest"`
	NpmGlobal bool   `json:"npm_global,omitempty"`
	CanUpdate bool   `json:"can_update,omitempty"`
	Note      string `json:"note,omitempty"`
}

// AgentReport is what a claim carries after the check: the outdated agents and the agents whose
// check could not finish, for which the control plane keeps what it knew.
type AgentReport struct {
	List      []AgentUpdate
	Unchecked []UncheckedAgent
}

// UncheckedAgent is an agent whose check could not finish, with the installed version read
// (strict SemVer, or left out).
type UncheckedAgent struct {
	Agent     string `json:"agent"`
	Installed string `json:"installed,omitempty"`
}

// agentUpdates holds what the startup check found.
type agentUpdates struct {
	mu        sync.Mutex
	checked   bool
	list      []AgentUpdate
	unchecked []UncheckedAgent
	// seen is, per agent ID, its binary and the stamp taken when its version was read.
	seen map[string][2]string
	// changed says report found an agent's binary changed since its version was read.
	changed bool
}

// takeChanged reports, once, whether a binary changed since the last check read it.
func (u *agentUpdates) takeChanged() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	c := u.changed
	u.changed = false
	return c
}

// set replaces the report with what a check found. An agent the check could not finish (no answer
// from the registry, or no strict SemVer version from the CLI or the registry) is listed as
// unchecked and keeps an entry this daemon already had only while that entry's installed version is
// the one read now; the control plane applies the same rule to its own row. An update is never
// kept for a CLI updated since, so no older version is offered.
func (u *agentUpdates) set(sts []agentupdate.Status) {
	u.mu.Lock()
	defer u.mu.Unlock()
	prev := u.list
	u.checked = true
	u.changed = false
	next, unchecked := []AgentUpdate{}, []UncheckedAgent{}
	seen := u.seen
	u.seen = map[string][2]string{}
	// An agent seen before and gone now stays watched, so it is noticed when it comes back (npm
	// removes the old copy before it puts the new one in place).
	for id, was := range seen {
		u.seen[id] = [2]string{was[0], ""}
	}
	for _, s := range sts {
		u.seen[s.Agent.ID] = [2]string{s.Agent.Binary, s.Stamp}
		switch {
		case s.Agent.Package == "":
			// Not checked at all (no known package): nothing to report.
		case s.Incomplete() || !agentupdate.StrictVersion(s.Installed) || !agentupdate.StrictVersion(s.Latest):
			installed := ""
			if agentupdate.StrictVersion(s.Installed) {
				installed = s.Installed
			}
			unchecked = append(unchecked, UncheckedAgent{Agent: s.Agent.ID, Installed: installed})
			for _, p := range prev {
				if p.Agent == s.Agent.ID && installed != "" && p.Installed == installed {
					// This check did not verify npm's provenance, so no command is offered for it.
					p.NpmGlobal, p.CanUpdate = false, false
					next = append(next, p)
				}
			}
		case s.Outdated():
			next = append(next, AgentUpdate{Agent: s.Agent.ID, Name: s.Agent.Name, Installed: s.Installed, Latest: s.Latest,
				NpmGlobal: s.Command != nil, CanUpdate: s.Updater() != nil, Note: clipTo(s.Note, 300)})
		}
	}
	u.list, u.unchecked = next, unchecked
}

// report is what the next claim carries: none until the startup check has finished, so the control
// plane keeps what it had; then the list (possibly empty, sent as []) and the unchecked agents.
//
// stamp, when set, says what each agent's binary on PATH is now (agentupdate.Stamp: a file stat, no
// process and no network). An agent whose binary changed since its version was read, because it
// was installed, updated or removed while the daemon ran, loses its update and the installed
// version on its unchecked entry, for good: the version read at startup may no longer be the one
// installed, so the update could offer the same version or an older one. The next startup check
// reads it again.
func (u *agentUpdates) report(stamp func(binary string) string) []AgentReport {
	u.mu.Lock()
	defer u.mu.Unlock()
	if !u.checked {
		return nil
	}
	if stamp != nil {
		changed := func(id string) bool {
			s := u.seen[id] // every reported agent was seen by the check that reported it
			return stamp(s[0]) != s[1]
		}
		for id := range u.seen {
			if changed(id) {
				u.changed = true
			}
		}
		kept := u.list[:0:0]
		for _, e := range u.list {
			if !changed(e.Agent) {
				kept = append(kept, e)
			}
		}
		u.list = kept
		for i := range u.unchecked {
			if u.unchecked[i].Installed != "" && changed(u.unchecked[i].Agent) {
				u.unchecked[i].Installed = ""
			}
		}
	}
	return []AgentReport{{List: append([]AgentUpdate{}, u.list...), Unchecked: append([]UncheckedAgent(nil), u.unchecked...)}}
}

func clipTo(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) > n {
		return s[:n]
	}
	return s
}

// runAgentUpdate takes the agent update the person asked for in the app and runs it. The caller
// holds no run and claims nothing until this returns. Each command is the daemon's own choice for
// the copy it finds (agentupdate.Update); the request names agents only. Afterwards the result is
// reported and every agent is probed and checked again.
func (d *Daemon) runAgentUpdate(ctx context.Context) {
	if d.cfg.UpdateRun == nil {
		return
	}
	task, err := d.client.TakeAgentUpdate(ctx)
	if err != nil {
		d.log.Warn("could not take the agent update", "err", err)
		sleepCtx(ctx, d.cfg.PollInterval)
		return
	}
	if task == nil {
		return
	}
	d.log.Info("updating agents the person asked for", "agents", strings.Join(task.Agents, ","))
	results := []AgentUpdateResult{}
	was := ReadyRuntimes(d.runtimeStatus())
	for _, r := range d.cfg.UpdateRun(ctx, task.Agents) {
		results = append(results, AgentUpdateResult{Agent: r.Agent, Outcome: r.Outcome, Installed: strictOrEmpty(r.Installed), Message: clipTo(r.Message, 300)})
		d.log.Info(r.Message, "agent", r.Agent, "outcome", r.Outcome)
	}
	// The new builds are probed before the result is sent, so the app's re-read already shows
	// whether each agent is ready for work.
	if ctx.Err() == nil {
		d.recheckAgents(ctx)
		d.settle.watch(was, ReadyRuntimes(d.runtimeStatus()))
	}
	// Reported even when Control Rod is stopping: the control plane stops after this daemon.
	for i := 0; i < 3; i++ {
		rc, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		err = d.client.ReportAgentUpdate(rc, task.ID, results)
		cancel()
		if err == nil || ctx.Err() != nil {
			break
		}
		d.log.Warn("could not report the agent update", "err", err)
		sleepCtx(ctx, d.cfg.PollInterval)
	}
}

// recheckAgents probes every runtime and runs the update check again, after an agent CLI changed.
func (d *Daemon) recheckAgents(ctx context.Context) {
	d.probe(ctx)
	if d.cfg.UpdateCheck != nil {
		d.checkAgentUpdates(ctx)
	}
}

// settling holds the runtimes that stopped being ready when an agent CLI changed. An install still
// under way looks like a missing or broken agent, so these are probed again soon, a bounded number
// of times, rather than left out of work until the next scheduled probe. Only the claim loop uses it.
type settling struct {
	runtimes []string
	left     int
	next     time.Time
}

// settleProbes and settleEvery bound the extra probes: about a minute in all.
const settleProbes = 12

var settleEvery = 5 * time.Second

// watch adds the runtimes that were ready before a change and are not now.
func (s *settling) watch(before, now []string) {
	for _, rt := range before {
		if !slices.Contains(now, rt) && !slices.Contains(s.runtimes, rt) {
			s.runtimes = append(s.runtimes, rt)
			s.left, s.next = settleProbes, time.Now().Add(settleEvery)
		}
	}
	s.runtimes = slices.DeleteFunc(s.runtimes, func(rt string) bool { return slices.Contains(now, rt) })
}

// due reports whether it is time to probe the watched runtimes again, and counts that probe.
func (s *settling) due() bool {
	if len(s.runtimes) == 0 || time.Now().Before(s.next) {
		return false
	}
	if s.left == 0 {
		s.runtimes = nil
		return false
	}
	s.left--
	s.next = time.Now().Add(settleEvery)
	return true
}

func strictOrEmpty(v string) string {
	if agentupdate.StrictVersion(v) {
		return v
	}
	return ""
}

// checkAgentUpdates runs the update check and logs any agent with a newer version. It installs
// nothing: the person asks for an update in the app, or runs `controlrod agents update`.
func (d *Daemon) checkAgentUpdates(ctx context.Context) {
	c, cancel := context.WithTimeout(ctx, agentupdate.CheckTimeout)
	defer cancel()
	sts := d.cfg.UpdateCheck(c)
	d.updates.set(sts)
	if msg := agentupdate.Summary(sts); msg != "" {
		d.log.Info(msg)
	}
}
