package runner

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/flyfission/control-rod/daemon/internal/agentupdate"
)

// Config is everything the daemon needs. The token is held here and in the client only.
type Config struct {
	API   string
	Token string
	// TokenFile is set when Token was read from a file; the client re-reads it after a 401.
	TokenFile    string
	Home         string
	Parallel     int
	Timeout      time.Duration
	Grace        time.Duration
	PollInterval time.Duration
	LogInterval  time.Duration
	Runtimes     []string
	Version      string
	Logger       *slog.Logger

	// Heartbeat overrides the control plane's heartbeat interval (tests only).
	Heartbeat time.Duration
	// CompleteRetries is how many times a completion is tried before it waits in the outbox.
	CompleteRetries int
	// RetryBase is the first wait between completion attempts; it doubles up to 30 seconds.
	RetryBase time.Duration
	// OutboxInterval is how often the outbox and the orphan sweep run. A completion or evidence
	// report that keeps failing waits twice as long after each failure, up to RetryLimit.
	OutboxInterval time.Duration
	// RetryLimit caps that wait. Default 15 minutes.
	RetryLimit time.Duration
	// SettleAfter is how long a runtime may keep running after it reported the end of its turn
	// (Claude Code's final result, Codex's turn.completed or turn.failed). After it, the daemon ends
	// the run's processes and completes the run on what the runtime reported. Default 30 seconds.
	SettleAfter time.Duration
	// ProbeInterval is how often each runtime is probed again. Default 5 minutes.
	ProbeInterval time.Duration
	// Probe runs the probe commands; nil means ExecRunner.
	Probe CommandRunner
	// LookPath finds a program the way an agent CLI would (ADR 0021 preflight); nil means
	// LookPathAgent.
	LookPath func(string) (string, error)
	// CodexFeatures lists Codex's effective features for a run; nil means CodexEffectiveFeatures.
	CodexFeatures CodexFeatureLister
	// ManagedCodexConfig are files where an administrator can set sandbox_mode; nil means
	// ManagedCodexConfig.
	ManagedCodexConfig []string
	// StopAfterHangup and StopGrace are the waits of the graceful stop ladder (SIGHUP, then
	// SIGTERM, then SIGKILL). Defaults 2 seconds and 10 seconds.
	StopAfterHangup time.Duration
	StopGrace       time.Duration
	// Container is how runs are contained; nil detects it (cgroup scopes where a systemd user
	// manager can start them, the process group otherwise).
	Container *Container
	// Breaker sets the runaway breaker's thresholds; nil means DefaultBreakerPolicy.
	Breaker *BreakerPolicy
	// UpdateCheck finds agent CLIs with a newer version. It runs once when the daemon starts, never
	// on a timer; nil turns the check off. The daemon only reports what it finds: it never installs.
	UpdateCheck func(ctx context.Context) []agentupdate.Status
	// UpdateCheckOff says the person turned the check off. The daemon then reports an empty list on
	// its claims, so an update an earlier daemon reported is cleared rather than shown forever.
	UpdateCheckOff bool
	// UpdateStamp says what an agent's binary on PATH is now (agentupdate.Stamp). Before each claim
	// the cached report drops any agent whose binary changed since the check read its version, so an
	// update installed while the daemon runs is never offered again. nil skips that.
	UpdateStamp func(binary string) string
	// UpdateRun updates the named agents (agentupdate.Update) when the person asks for it in the
	// app. It runs only between runs: the daemon takes the request when it holds no run, and
	// claims nothing until the update is done. Afterwards every runtime is probed again and the
	// update check runs again, so a new build is offered for work at once. nil turns it off.
	UpdateRun func(ctx context.Context, agents []string) []agentupdate.Result
	// SigningKey returns the daemon's signing key, creating it when the keychain has none
	// (InitSigningKey). When set, the daemon offers its public key to the control plane at start,
	// which enrolls it only while the organization has never had a key. nil skips that.
	SigningKey func() (ed25519.PrivateKey, error)
}

// RunCeiling is the longest a run lasts in this daemon: its timeout, then the graceful stop ladder
// (hangup, then stop grace) that ends it.
func (d *Daemon) RunCeiling() time.Duration {
	return d.cfg.Timeout + d.cfg.StopAfterHangup + d.cfg.StopGrace
}

// Home returns CONTROLROD_HOME, or ~/.controlrod.
func Home(getenv func(string) string) (string, error) {
	if h := getenv("CONTROLROD_HOME"); h != "" {
		return h, nil
	}
	dir, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("find home directory: %w", err)
	}
	return filepath.Join(dir, ".controlrod"), nil
}

// TokenFile is the file Token read, or "" when the token came from CONTROLROD_DAEMON_TOKEN.
func TokenFile(getenv func(string) string, home string) string {
	if strings.TrimSpace(getenv("CONTROLROD_DAEMON_TOKEN")) != "" {
		return ""
	}
	return filepath.Join(home, "daemon.token")
}

// Token returns CONTROLROD_DAEMON_TOKEN, or the contents of <home>/daemon.token.
func Token(getenv func(string) string, home string) (string, error) {
	if t := strings.TrimSpace(getenv("CONTROLROD_DAEMON_TOKEN")); t != "" {
		return t, nil
	}
	b, err := os.ReadFile(filepath.Join(home, "daemon.token"))
	if err != nil {
		return "", errors.New("no daemon token: set CONTROLROD_DAEMON_TOKEN or write it to daemon.token in the Control Rod home directory")
	}
	t := strings.TrimSpace(string(b))
	if t == "" {
		return "", errors.New("daemon.token is empty")
	}
	return t, nil
}

// Daemon claims and runs jobs.
type Daemon struct {
	cfg Config
	// setup runs one checkout setup step; nil runs the real tool (tests replace it).
	setup SetupRunner
	// tests runs the project's tests after an author run in a checkout; nil runs them in the
	// author's command sandbox (runTests). Tests replace it.
	tests func(ctx context.Context, ws *Workspace, p *SandboxPolicy, limit time.Duration) TestRun
	// baseTests runs the project's tests on the unchanged base before an author starts; nil runs
	// them in the author's command sandbox. Tests replace it.
	baseTests func(ctx context.Context, ws *Workspace, p *SandboxPolicy, limit time.Duration) TestRun
	// baselines keeps base test results per environment (tests_baseline.go).
	baselines *baselineStore
	client    *Client
	log       *slog.Logger
	outbox    *Outbox
	// receipts are the spawn receipts of runs whose process exit is not yet observed.
	receipts *Receipts
	// quit ends when Run is asked to stop; completion retries stop waiting then.
	quit context.Context

	// probePass keeps probe passes one at a time.
	probePass sync.Mutex
	probeMu   sync.Mutex
	status    []RuntimeStatus
	// probeTimeouts counts, per runtime, the probe passes in a row it was held ready through a
	// timeout (holdThroughTimeout).
	probeTimeouts map[string]int
	subscriptions *SubscriptionReport

	usageOnce sync.Once
	usage     *usageSources

	activeMu    sync.Mutex
	active      map[string]bool
	activeUnits map[string]bool
	container   Container
	// ns names this daemon's home in its scope names (Namespace).
	ns string
	// retry spaces out outbox deliveries and evidence reports that keep failing.
	retry *retryGate
	// updates is what the startup agent-update check found.
	updates agentUpdates
	settle  settling
	// workspaces maps a run id to the run folder to remove once its completion is in the outbox.
	workspaces sync.Map
	// flightLog is the governance flight recorder (flight.go), opened on first use.
	flightLog flightLog
}

// New returns a daemon for cfg, filling defaults.
func New(cfg Config) *Daemon {
	if cfg.Parallel < 1 {
		cfg.Parallel = 1
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = 45 * time.Minute
	}
	if cfg.Grace <= 0 {
		cfg.Grace = 30 * time.Second
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = 2 * time.Second
	}
	if cfg.LogInterval <= 0 {
		cfg.LogInterval = time.Second
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.New(slog.NewTextHandler(os.Stderr, nil))
	}
	if cfg.CompleteRetries < 1 {
		cfg.CompleteRetries = 6
	}
	if cfg.RetryBase <= 0 {
		cfg.RetryBase = time.Second
	}
	if cfg.OutboxInterval <= 0 {
		cfg.OutboxInterval = 30 * time.Second
	}
	if cfg.RetryLimit <= 0 {
		cfg.RetryLimit = 15 * time.Minute
	}
	if cfg.SettleAfter <= 0 {
		cfg.SettleAfter = 30 * time.Second
	}
	if cfg.ProbeInterval <= 0 {
		cfg.ProbeInterval = 5 * time.Minute
	}
	if cfg.Probe == nil {
		cfg.Probe = ExecRunner
	}
	if cfg.LookPath == nil {
		cfg.LookPath = LookPathAgent
	}
	if cfg.CodexFeatures == nil {
		cfg.CodexFeatures = CodexEffectiveFeatures
	}
	if cfg.ManagedCodexConfig == nil {
		cfg.ManagedCodexConfig = ManagedCodexConfig()
	}
	if cfg.StopAfterHangup <= 0 {
		cfg.StopAfterHangup = 2 * time.Second
	}
	if cfg.StopGrace <= 0 {
		cfg.StopGrace = 10 * time.Second
	}
	if cfg.Container == nil {
		k := DetectContainer(os.Getenv)
		cfg.Container = &k
	}
	ns := Namespace(cfg.Home)
	k := *cfg.Container
	k.NS = ns
	client := NewClient(cfg.API, cfg.Token)
	if cfg.TokenFile != "" {
		client.WithTokenFile(cfg.TokenFile)
	}
	if cfg.UpdateRun != nil {
		client.WithAgentUpdates()
	}
	return &Daemon{cfg: cfg, client: client, log: cfg.Logger, outbox: NewOutbox(cfg.Home), baselines: newBaselineStore(cfg.Home),
		receipts: NewReceipts(cfg.Home), container: k, ns: ns, quit: context.Background(),
		retry: newRetryGate(cfg.OutboxInterval, max(cfg.RetryLimit, cfg.OutboxInterval))}
}

// errBreaker is a run stopped by the breaker, with the reason.
type errBreaker struct{ reason string }

func (e errBreaker) Error() string { return "breaker: " + e.reason }

var (
	errShutdown = errors.New("daemon shutdown")
	errLost     = errors.New("the control plane no longer holds this run for this daemon")
	// errOutOfContact stops a run whose daemon could not reach the control plane for a whole lease
	// (specification 22a): the control plane may have pulled SCRAM or given the run up.
	errOutOfContact = errors.New("stopped: no contact with the control plane for a whole lease")
	errStopped      = errors.New("stopped by the owner")
	// errSettled ends a run whose runtime reported the end of its turn but did not exit within
	// SettleAfter. It is not a failure in itself: the run completes on what the runtime reported.
	errSettled = errors.New("the runtime reported the end of its turn but did not exit")
)

func sleepCtx(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

// Run claims jobs until ctx ends, then lets running jobs finish for the grace period before
// killing them. Every claimed job is reported as complete, even on shutdown.
func (d *Daemon) Run(ctx context.Context) error {
	if len(d.cfg.Runtimes) == 0 {
		return errors.New(NoRuntimeMessage(runtime.GOOS))
	}
	d.log.Info("daemon started", "api", d.cfg.API, "runtimes", strings.Join(d.cfg.Runtimes, ","), "parallel", d.cfg.Parallel, "containment", d.container.Mode)
	if d.container.Mode != ContainCgroup {
		if runtime.GOOS == "linux" {
			d.log.Warn("runs are contained by process group only: a process that leaves its group is not tracked. Cgroup containment needs Linux with a systemd user manager.")
		} else {
			// Cgroups are Linux only: on macOS the process group is the containment, as qualified.
			d.log.Info("runs are tracked by process group on this platform (cgroup containment is Linux only)")
		}
	}
	d.quit = ctx
	// One daemon per home: two would each treat the other's runs as orphans.
	unlock, err := LockHome(d.cfg.Home)
	if err != nil {
		return err
	}
	defer unlock()
	d.sweepOrphans(ctx)
	d.sweepStaleWorkspaces(time.Now())
	d.probe(ctx)
	go d.probeLoop(ctx)
	if d.cfg.UpdateCheck != nil {
		go d.checkAgentUpdates(ctx)
	} else if d.cfg.UpdateCheckOff {
		d.updates.set(nil)
	}
	if d.cfg.SigningKey != nil {
		go d.enrollSigningKey(ctx)
	}
	outboxDone := make(chan struct{})
	go func() { d.outboxLoop(ctx); close(outboxDone) }()
	jobsCtx, cancelJobs := context.WithCancelCause(context.Background())
	defer cancelJobs(nil)
	slots := make(chan struct{}, d.cfg.Parallel)
	var wg sync.WaitGroup
	backoff := d.cfg.PollInterval
claim:
	for {
		select {
		case <-ctx.Done():
			break claim
		case slots <- struct{}{}:
		}
		status := d.runtimeStatus()
		claimSent := time.Now()
		job, err := d.client.ClaimWithUsage(ctx, ReadyRuntimes(status), status, d.RunCeiling(), d.subscriptionReport(), d.usageReport(), d.updates.report(d.cfg.UpdateStamp)...)
		if job != nil {
			job.claimSent = claimSent
		}
		if err != nil {
			<-slots
			if ctx.Err() != nil {
				break claim
			}
			if errors.Is(err, ErrNoWork) {
				backoff = d.cfg.PollInterval
				// An agent update the person asked for runs only between runs: this claim's own
				// slot is the only one held, and no run process outlived its run (a run whose
				// processes would not stop keeps its receipt until they are gone). Claims wait
				// until it is done.
				if errors.Is(err, ErrAgentUpdatePending) && len(slots) == 0 && !d.runProcessesLeft() {
					d.runAgentUpdate(ctx)
					continue
				}
				// An agent CLI replaced while the daemon runs (updated in a terminal, say) is
				// probed and checked again now, so it is offered for work without waiting for
				// the next probe.
				if changed := d.updates.takeChanged(); changed || d.settle.due() {
					// A runtime that stopped being ready may only be part way through an install, so
					// it is probed again soon (settling).
					was := ReadyRuntimes(d.runtimeStatus())
					if changed {
						d.recheckAgents(ctx)
					} else {
						d.probe(ctx)
					}
					d.settle.watch(was, ReadyRuntimes(d.runtimeStatus()))
					continue
				}
				sleepCtx(ctx, d.cfg.PollInterval)
				continue
			}
			var bad *UndecodableJobError
			var outdated *OutdatedError
			switch {
			case errors.As(err, &bad) && bad.RunID != "" && bad.ClaimToken != "" && safeSegment.MatchString(bad.RunID):
				// The run is this daemon's now: fail it with the reason, so it does not wait out its lease.
				d.log.Error("this daemon could not read a job the control plane sent; the run fails with the reason", "run", bad.RunID, "err", bad.Err)
				wg.Add(1)
				go func() { defer wg.Done(); d.report(bad.RunID, bad.ClaimToken, undecodableCompletion(bad.Err)) }()
			case errors.As(err, &outdated):
				// Said once per backoff step at most; the claim waits until the daemon is updated.
				d.log.Error(outdated.Message)
			default:
				d.log.Warn("claim failed", "err", err)
			}
			sleepCtx(ctx, backoff)
			backoff = min(backoff*2, 30*time.Second)
			continue
		}
		backoff = d.cfg.PollInterval
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			d.Handle(jobsCtx, job)
		}()
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(d.cfg.Grace):
		d.log.Warn("grace period over, stopping running jobs")
		cancelJobs(errShutdown)
		<-done
	}
	<-outboxDone
	drainCtx, drainCancel := context.WithTimeout(context.Background(), 15*time.Second)
	d.drainOutbox(drainCtx)
	drainCancel()
	d.log.Info("daemon stopped")
	return nil
}

// undecodableCompletion fails a run whose job this daemon could not read. Nothing was started.
func undecodableCompletion(err error) Completion {
	why := oneLine(err.Error())
	return Completion{Status: "failed", Outputs: []NamedFile{}, Containment: "none",
		Error: "The daemon could not read this run's job, so nothing was started. The daemon is likely older than Control Rod: restart Control Rod so its daemon is the same version, then run the card again. What the daemon found: " + why}
}

// preflightedArtifact refuses a launch of an artifact other than the one the last probe found
// ready, preflight included: a pinned version installed after the probe is checked before it runs.
// It also refuses one whose command was built with other Codex switches than that preflight found
// (switchedOff, read from the status before the command was built), so a probe that lands between
// the two cannot leave a feature on.
func (d *Daemon) preflightedArtifact(runtime string, launched Digest, switchedOff []string) error {
	for _, s := range d.runtimeStatus() {
		if s.Runtime != runtime {
			continue
		}
		if s.Ready && s.Artifact != nil && s.Artifact.Digest.Value == launched.Value {
			if !slices.Equal(s.SwitchedOff, switchedOff) {
				return fmt.Errorf("%s was checked again while this run was starting; it starts at the next try", displayName(runtime))
			}
			return nil
		}
		return fmt.Errorf("%s %s has not passed the sandbox preflight on this host yet; it is checked at the next probe before it runs", runtime, short(launched.Value))
	}
	return fmt.Errorf("%s has not been probed on this host", runtime)
}

// sandboxPaths are the paths a run's policy names on this host.
func (d *Daemon) sandboxPaths(ws *Workspace) SandboxPaths {
	home, _ := os.UserHomeDir() // never empty here: the launch refuses first (homeKnown)
	return d.sandboxPathsFor(home, ws.Dir)
}

// sandboxPathsFor is sandboxPaths for a known home folder and workspace directory.
func (d *Daemon) sandboxPathsFor(home, workspace string) SandboxPaths {
	dh, err := filepath.Abs(d.cfg.Home)
	if err != nil {
		dh = d.cfg.Home
	}
	// The deny list names the daemon home as it really resolves, so an alias cannot dodge it.
	dh = resolveOrClean(dh)
	return SandboxPaths{Home: home, DaemonHome: dh, Workspace: workspace, Logins: LoginLocations(os.Getenv, home), LoginCopies: LoginCopyLocations()}
}

// preflight checks that this host can run rt under its sandbox (plan task 6.3), and returns the
// Codex features every launch must switch off.
func (d *Daemon) preflight(ctx context.Context, rt string) ([]string, error) {
	return PreflightSwitches(ctx, rt, d.cfg.Probe, d.cfg.LookPath, d.cfg.CodexFeatures, d.cfg.ManagedCodexConfig)
}

// switchedOff is the Codex switches of the last probe's status for runtime.
func (d *Daemon) switchedOff(runtime string) []string {
	for _, s := range d.runtimeStatus() {
		if s.Runtime == runtime {
			return slices.Clone(s.SwitchedOff)
		}
	}
	return nil
}

// probe checks every runtime found on PATH and logs, in one plain sentence each, any that is
// not ready or has become ready again. Only ready runtimes are offered for work.
func (d *Daemon) probe(ctx context.Context) {
	// One pass at a time: the probe loop and a re-probe after an agent update never interleave.
	d.probePass.Lock()
	defer d.probePass.Unlock()
	d.probeMu.Lock()
	last := map[string]RuntimeStatus{}
	for _, s := range d.status {
		last[s.Runtime] = s
	}
	d.probeMu.Unlock()
	next := make([]RuntimeStatus, 0, len(d.cfg.Runtimes))
	held := map[string]bool{}
	for _, rt := range d.cfg.Runtimes {
		st := Probe(ctx, rt, d.cfg.Version, d.cfg.Probe)
		if h, ok := d.holdThroughTimeout(rt, st, last[rt]); ok {
			next = append(next, h)
			held[rt] = true
			continue
		}
		// A runtime whose sandbox this host cannot hold is not offered: the reason says what to fix.
		if st.Ready {
			off, err := d.preflight(preflightContext(ctx, st), rt)
			if err != nil {
				st.Ready, st.Reason = false, err.Error()
			} else if st.SwitchedOff = off; len(off) > 0 && !slices.Equal(off, last[rt].SwitchedOff) {
				d.log.Info(displayName(rt)+" "+st.Version+" turns on features Control Rod has not qualified yet; they are switched off for every run.", "runtime", rt, "switched_off", strings.Join(off, ","))
			}
			if st.Ready && st.Note != "" && st.Note != last[rt].Note {
				d.log.Info(st.Note, "runtime", rt, "version", st.Version)
			}
		}
		next = append(next, st)
	}
	d.probeMu.Lock()
	prev := map[string]bool{}
	for _, s := range d.status {
		prev[s.Runtime] = s.Ready
		// A held status is the one read before this pass. If a launch withdrew the runtime since
		// (markNotReady), the withdrawal stands until a probe answers.
		if held[s.Runtime] && !s.Ready {
			for i := range next {
				if next[i].Runtime == s.Runtime {
					next[i] = s
				}
			}
		}
	}
	d.status = next
	for _, s := range next {
		// Logged only after a withdrawal during the pass has been kept, so the line is true.
		if held[s.Runtime] && s.Ready {
			d.log.Info(displayName(s.Runtime)+" did not answer its probe in time; it stays offered until the next probe, which must answer.", "runtime", s.Runtime)
		}
	}
	report := SubscriptionFromStatuses(next, CurrentPlatform())
	d.subscriptions = &report
	d.probeMu.Unlock()
	var notYet []string
	for _, s := range next {
		was, seen := prev[s.Runtime]
		switch {
		case !s.Ready && !seen && awaitingConfinement(s.Runtime):
			// Expected: detected, never started until its sandbox exists. One line for all of them.
			notYet = append(notYet, displayName(s.Runtime))
		case !s.Ready && (!seen || was):
			d.log.Warn(strings.TrimRight(s.Reason, ".")+". It is not offered for work.", "runtime", s.Runtime)
		case s.Ready && seen && !was:
			d.log.Info(s.Runtime+" is ready again and offered for work.", "runtime", s.Runtime, "version", s.Version)
		}
	}
	if len(notYet) > 0 {
		d.log.Info("found " + strings.Join(notYet, ", ") + ": not supported yet, so never started until Control Rod can sandbox them")
	}
}

// probeTimeoutGrace is how many probe passes in a row a ready runtime may time out and still be
// offered for work. One slow pass (a host under load, a CLI updating itself) does not take a
// runtime away; a second one does. Any answer that says the runtime is not ready, a sign-out
// included, takes it away at once.
const probeTimeoutGrace = 1

// holdThroughTimeout returns the runtime's last ready status when this pass only timed out and the
// grace is not used up. It reports false, and resets the count, in every other case.
func (d *Daemon) holdThroughTimeout(rt string, st, last RuntimeStatus) (RuntimeStatus, bool) {
	d.probeMu.Lock()
	defer d.probeMu.Unlock()
	if d.probeTimeouts == nil {
		d.probeTimeouts = map[string]int{}
	}
	// A new executable (a different digest from the one that was ready) is not the runtime that was
	// offered; it must answer before it is offered.
	changed := st.Artifact != nil && last.Artifact != nil && st.Artifact.Digest.Value != last.Artifact.Digest.Value
	if st.Ready || !st.timedOut || !last.Ready || changed || d.probeTimeouts[rt] >= probeTimeoutGrace {
		if st.Ready || !st.timedOut {
			delete(d.probeTimeouts, rt)
		}
		return RuntimeStatus{}, false
	}
	d.probeTimeouts[rt]++
	return last, true
}

// awaitingConfinement reports whether a runtime is detected but never started (AwaitingConfinement).
func awaitingConfinement(rt string) bool {
	a, ok := AdapterFor(rt)
	if !ok {
		return false
	}
	// A runtime confined on this platform (an empty gap) is not waiting: a refusal for it, such as
	// an old version, is reported in its own words, not as "not supported yet".
	w, waiting := a.(AwaitingConfinement)
	return waiting && w.ConfinementGap() != ""
}

func displayName(rt string) string {
	if a, ok := AdapterFor(rt); ok {
		return a.DisplayName()
	}
	return rt
}

// markNotReady withdraws a runtime from offers without running anything, until the next probe.
func (d *Daemon) markNotReady(runtime, reason string) {
	d.probeMu.Lock()
	defer d.probeMu.Unlock()
	for i := range d.status {
		if d.status[i].Runtime == runtime {
			d.status[i].Ready, d.status[i].Reason, d.status[i].Artifact = false, reason, nil
		}
	}
	d.log.Warn(reason+". It is not offered for work until it is probed again.", "runtime", runtime)
}

func (d *Daemon) probeLoop(ctx context.Context) {
	t := time.NewTicker(d.cfg.ProbeInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			d.probe(ctx)
		}
	}
}

// probedArtifact is the executable the last probe checked for a runtime, if any.
func (d *Daemon) probedArtifact(runtime string) *RuntimeArtifact {
	for _, s := range d.runtimeStatus() {
		if s.Runtime == runtime && s.Artifact != nil {
			a := *s.Artifact
			return &a
		}
	}
	return nil
}

// verifiedVersion is the version recorded for the artifact a run launched: the probe's, when the
// probe saw that same digest, otherwise the pin's. Empty when neither names it.
func (d *Daemon) verifiedVersion(runtime string, launched *Digest, pin *RuntimePin) string {
	if launched == nil {
		return ""
	}
	for _, s := range d.runtimeStatus() {
		if s.Runtime == runtime && s.Artifact != nil && s.Artifact.Digest.Value == launched.Value {
			return s.Version
		}
	}
	if pin != nil && pin.Digest.Value == launched.Value {
		return pin.Version
	}
	return ""
}

func (d *Daemon) runtimeStatus() []RuntimeStatus {
	d.probeMu.Lock()
	defer d.probeMu.Unlock()
	return append([]RuntimeStatus(nil), d.status...)
}

// subscriptionReport is the last subscription probe, or nil before the first probe.
func (d *Daemon) subscriptionReport() *SubscriptionReport {
	d.probeMu.Lock()
	defer d.probeMu.Unlock()
	if d.subscriptions == nil {
		return nil
	}
	cp := *d.subscriptions
	cp.Probes = append([]SubscriptionProbe(nil), d.subscriptions.Probes...)
	cp.Checkers = append([]SubscriptionChecker(nil), d.subscriptions.Checkers...)
	return &cp
}

// usageReport is the usage_limits body for a claim. It reads no token: see usage.go.
func (d *Daemon) usageReport() *UsageLimitsReport {
	d.usageOnce.Do(func() { d.usage = newUsageSources(d.cfg.Home) })
	ctx := d.quit
	if ctx == nil {
		ctx = context.Background()
	}
	d.usage.startStore() // reads the Claude cache file in the background; Report reads memory only
	d.usage.startEngine(ctx)
	d.usage.startLocalInference(ctx)
	home, _ := os.UserHomeDir()
	d.usage.startLogs(ctx, home, os.Getenv) // reads the CLI logs in the background; Report reads the last snapshot
	return d.usage.Report(time.Now(), home, os.Getenv)
}

// outboxLoop sends completions left from an earlier run at once, then retries any still
// waiting every OutboxInterval until ctx ends.
// enrollSigningKey makes sure the daemon has a signing key and offers its public half to the
// control plane, so a check it attests can count without a separate enrollment step. It retries
// with a growing wait while the keychain or the control plane is not ready, and stops once the
// control plane says the key is enrolled or that an administrator must enroll it.
func (d *Daemon) enrollSigningKey(ctx context.Context) {
	wait := enrollFirstWait
	for {
		status, err := d.offerSigningKey(ctx)
		switch {
		case err == nil && (status == "enrolled" || status == "already"):
			d.log.Info("daemon signing key ready", "status", status)
			return
		case err == nil && status == "needs-admin":
			d.log.Warn("this daemon's signing key is not enrolled: another key already is. An administrator can enroll it with `controlrod attestation-public` and the admin page.")
			return
		case err != nil:
			d.log.Warn("signing key not ready yet", "err", err, "next try in", wait)
		default:
			d.log.Info("signing key waits for setup", "status", status, "next try in", wait)
		}
		if sleepCtx(ctx, wait); ctx.Err() != nil {
			return
		}
		wait = min(wait*2, 5*time.Minute)
	}
}

// enrollFirstWait is the wait after the first failed offer; it doubles up to five minutes.
var enrollFirstWait = 5 * time.Second

func (d *Daemon) offerSigningKey(ctx context.Context) (string, error) {
	priv, err := d.cfg.SigningKey()
	if err != nil {
		return "", err
	}
	pub, ok := priv.Public().(ed25519.PublicKey)
	if !ok {
		return "", errors.New("signing key has no Ed25519 public key")
	}
	return d.client.EnrollSigningKey(ctx, PublicKeyBase64(pub))
}

func (d *Daemon) outboxLoop(ctx context.Context) {
	t := time.NewTicker(d.cfg.OutboxInterval)
	defer t.Stop()
	for {
		d.drainOutbox(ctx)
		d.sweepOrphans(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// drainOutbox tries each waiting completion that is due. One the control plane keeps failing
// waits longer after each failure (retryGate); it stays in the outbox until recorded or refused.
func (d *Daemon) drainOutbox(ctx context.Context) {
	entries, err := d.outbox.List()
	if err != nil {
		d.log.Warn("outbox", "err", err)
	}
	for _, e := range entries {
		if ctx.Err() != nil {
			return
		}
		key := "outbox:" + e.RunID
		if !d.retry.due(key, time.Now()) {
			continue
		}
		// A send under way is not cut off the moment the daemon stops: it gets shutdownCompleteWait,
		// so a completion the control plane already recorded also leaves the outbox.
		// The final drain's own deadline still bounds it.
		sendCtx, cancel := d.completionContext()
		if deadline, ok := ctx.Deadline(); ok {
			var cancelSend context.CancelFunc
			sendCtx, cancelSend = context.WithDeadline(sendCtx, deadline)
			cancel = func(stop context.CancelFunc) context.CancelFunc {
				return func() { cancelSend(); stop() }
			}(cancel)
		}
		done, err := d.deliver(sendCtx, e, true)
		cancel()
		switch {
		case done:
			d.retry.forget(key)
		case err != nil:
			n, wait := d.retry.failed(key, time.Now())
			d.log.Warn("completion upload failed; kept in the outbox", "run", e.RunID, "attempts", n, "next try in", wait, "err", err)
		}
	}
}

// deliver sends one completion. It returns true when the control plane recorded it or refused
// it for good; either way the entry leaves the outbox. A transient failure returns its error; an
// entry another goroutine is sending returns false with no error. A persisted entry may
// already have been settled since the caller read it.
func (d *Daemon) deliver(parent context.Context, e OutboxEntry, persisted bool) (bool, error) {
	if !d.outbox.take(e.RunID) {
		return false, nil
	}
	defer d.outbox.release(e.RunID)
	if persisted {
		path, err := d.outbox.path(e.RunID)
		if err != nil {
			return false, err
		}
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			return true, nil
		} else if err != nil {
			return false, err
		}
	}
	ctx, cancel := context.WithTimeout(parent, completeWait)
	defer cancel()
	receipt, err := d.client.Complete(ctx, e.RunID, e.Completion)
	var refused *RefusedError
	switch {
	case err == nil:
		d.outbox.Remove(e.RunID)
		if receipt.Refusal != nil {
			d.log.Warn("run recorded failed: completion refused", "run", e.RunID, "code", receipt.Refusal.Code, "reason", receipt.Refusal.Message)
		} else {
			d.log.Info("run finished", "run", e.RunID, "status", receipt.Status)
		}
		return true, nil
	case errors.As(err, &refused):
		d.outbox.Refused(e.RunID)
		d.log.Error("completion refused", "run", e.RunID, "err", err)
		return true, nil
	default:
		return false, err
	}
}

// timings is the graceful stop ladder this daemon uses.
func (d *Daemon) timings() StopTimings {
	return StopTimings{AfterHangup: d.cfg.StopAfterHangup, Grace: d.cfg.StopGrace}
}

// standaloneCheckRun reports whether a run id is one RunCheck made ("chk-<nanoseconds>").
func standaloneCheckRun(id string) bool { return strings.HasPrefix(id, "chk-") }

// sweepOrphans settles runs whose spawn receipts outlived the daemon that made them. A run whose
// completion is already in the outbox needs nothing more: its exit was observed. Otherwise every
// process left in the run's unit is stopped, and once the unit is empty the control plane is told
// the process is gone. Scopes named for runs that have no receipt (the daemon died between spawn
// and receipt) are ended too: the name proves they are this daemon's. Runs active now are left alone.
func (d *Daemon) sweepOrphans(ctx context.Context) {
	list, err := d.receipts.List()
	if err != nil {
		d.log.Warn("receipts", "err", err)
		return
	}
	known := map[string]bool{}
	for _, r := range list {
		known[r.Unit] = true
		if ctx.Err() != nil {
			return
		}
		if d.isActive(r.RunID) {
			continue
		}
		if standaloneCheckRun(r.RunID) {
			// A `controlrod check` (RunCheck) run shares this home's receipts but is not this
			// daemon's: it is never stopped here and the control plane has never heard of it. Its
			// receipt is only removed once its process has gone.
			if !r.Alive() {
				d.receipts.Remove(r.RunID)
			}
			continue
		}
		if d.outbox.HasDurable(r.RunID) {
			d.receipts.Remove(r.RunID)
			continue
		}
		if r.Alive() {
			// A run that would not stop is tried again less and less often, so it does not fill the
			// log every pass (review DMN-10, issue #178); after uncontainedAfter tries the control
			// plane is told its processes remain, so a person sees it.
			stopKey := "stop:" + r.RunID
			if !d.retry.due(stopKey, time.Now()) {
				continue
			}
			d.log.Warn("stopping a run left by an earlier daemon", "run", r.RunID, "pid", r.PID, "containment", r.Containment)
			if !StopGracefully(r, d.timings(), nil) {
				n, wait := d.retry.failed(stopKey, time.Now())
				d.log.Error("a run left by an earlier daemon would not stop; keeping its receipt", "run", r.RunID, "pid", r.PID, "pgid", r.PGID, "attempts", n, "next try in", wait)
				if n == uncontainedAfter {
					d.reportUncontained(ctx, r)
				}
				continue
			}
			d.retry.forget(stopKey)
		}
		key := "evidence:" + r.RunID
		if !d.retry.due(key, time.Now()) {
			continue
		}
		reply, err := d.client.Evidence(ctx, r)
		var refused *RefusedError
		switch {
		case err == nil:
			d.log.Info("reported a run process gone after restart", "run", r.RunID, "reconciled", reply.Reconciled)
		case errors.As(err, &refused):
			d.log.Info("control plane no longer needs evidence for this run", "run", r.RunID, "err", err)
		default:
			n, wait := d.retry.failed(key, time.Now())
			d.log.Warn("could not report a run process gone; receipt kept", "run", r.RunID, "attempts", n, "next try in", wait, "err", err)
			continue
		}
		d.retry.forget(key)
		d.receipts.Remove(r.RunID)
	}
	for _, u := range d.container.OrphanScopes() {
		if known[u.Name] || d.isActiveUnit(u.Name) {
			continue
		}
		d.log.Warn("ending a run scope that has no receipt", "unit", u.Name)
		StopGracefully(SpawnReceipt{Containment: ContainCgroup, Unit: u.Name, Cgroup: u.Cgroup}, d.timings(), nil)
	}
}

// uncontainedAfter is how many failed stops of a run left by an earlier daemon come before the
// control plane is told its processes remain.
var uncontainedAfter = 3

// reportUncontained tells the control plane that processes of a run left by an earlier daemon are
// still running and could not be stopped, so the run shows it to a person. Its receipt stays, and
// the sweep keeps trying to stop it. A failure to report is logged; the next pass does not resend.
func (d *Daemon) reportUncontained(ctx context.Context, r SpawnReceipt) {
	reply, err := d.client.EvidenceOf(ctx, r, ObservationProcessesRemain)
	var refused *RefusedError
	switch {
	case err == nil:
		d.log.Warn("told the control plane that processes of this run remain", "run", r.RunID, "reconciled", reply.Reconciled)
	case errors.As(err, &refused):
		d.log.Info("control plane no longer needs word of this run", "run", r.RunID, "err", err)
	default:
		d.log.Warn("could not tell the control plane that processes of this run remain", "run", r.RunID, "err", err)
	}
}

// runProcessesLeft reports whether any spawn receipt names a run whose processes still run, or
// whether the receipts could not be read (so it is not known that none do).
func (d *Daemon) runProcessesLeft() bool {
	list, err := d.receipts.List()
	if err != nil {
		d.log.Warn("receipts", "err", err)
		return true
	}
	for _, r := range list {
		if r.Alive() {
			return true
		}
	}
	return false
}

func (d *Daemon) isActive(runID string) bool {
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	return d.active[runID]
}

func (d *Daemon) setActive(runID, unit string, on bool) {
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	if d.active == nil {
		d.active, d.activeUnits = map[string]bool{}, map[string]bool{}
	}
	if on {
		d.active[runID], d.activeUnits[unit] = true, true
	} else {
		delete(d.active, runID)
		delete(d.activeUnits, unit)
	}
}

func (d *Daemon) isActiveUnit(unit string) bool {
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	return d.activeUnits[unit]
}

// logBuffer collects raw lines, normalized events and the latest label between flushes, and the
// spawn receipt until the control plane has recorded it. Events pass the breaker, which sees all
// of them, and then admission (bounded telemetry) on the way in.
type logBuffer struct {
	mu      sync.Mutex
	lines   []string
	events  []Event
	label   string
	model   string
	models  map[string]struct{}
	dirty   bool
	receipt *OwnershipReceipt

	// nextIdx is the index the next kept event gets (Event.idx).
	nextIdx int

	admit   *Admission
	breaker *Breaker
	// onTrip stops the run when the breaker trips; called outside the lock.
	onTrip func(reason string)
	now    func() time.Time

	// turnOver is set by the runtime's own end-of-turn report (TurnEnd), and endCh is closed then.
	turnOver, turnFailed bool
	endCh                chan struct{}
	// turnErr is what the CLI's failed end-of-turn report said, lastErr its latest error event, and
	// stderrErr the latest stderr line naming a known reason (turnerror.go). They only explain a
	// failure the daemon already found.
	turnErr, lastErr, stderrErr *TurnError

	// adapt parses this run's stream. execute sets it to the runtime's adapter. A nil value uses
	// the shared Normalize and TurnEnd, which is what those adapters call.
	adapt Adapter
	// onUsage receives a rate-limit window the adapter's stream reported. Called outside the lock.
	onUsage func(UsageWindow)
}

// ended returns a channel closed once the runtime has reported the end of its turn.
func (b *logBuffer) ended() <-chan struct{} {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.endCh == nil {
		b.endCh = make(chan struct{})
	}
	return b.endCh
}

// exitStatusUntrusted is a runtime whose exit status does not say whether its turn failed:
// Antigravity exits 0 when it ends a run at a refused tool (measured with agy 1.5.16), so only its
// own result line can say the turn succeeded.
type exitStatusUntrusted interface{ ExitStatusUntrusted() bool }

// uncontainedLocks holds the release of every run lock kept because its run's processes were not
// confirmed gone, for the daemon's lifetime: an unreachable lock file would be closed by its
// finalizer, which releases the lock.
var (
	uncontainedMu    sync.Mutex
	uncontainedLocks []func()
)

func keepUncontained(release func()) {
	uncontainedMu.Lock()
	defer uncontainedMu.Unlock()
	uncontainedLocks = append(uncontainedLocks, release)
}

// modelFilter is a runtime that may run only some of the models it offers: a run its stream
// reports on any other model fails.
type modelFilter interface{ ModelAllowed(model string) bool }

// errTurnFailed is a run whose process exited cleanly but whose runtime reported a failed turn,
// or, for a runtime whose exit status is untrusted, reported no result at all.
var errTurnFailed = errors.New("the runtime reported that its turn failed")

// turnFailure is checked after a clean exit: a turn the runtime itself reported as failed is a
// failed run, whatever the exit status, and so is a turn with no result from a runtime whose exit
// status cannot be trusted.
func turnFailure(a Adapter, buf *logBuffer) error {
	buf.mu.Lock()
	over, failed := buf.turnOver, buf.turnFailed
	models := make([]string, 0, len(buf.models))
	for m := range buf.models {
		models = append(models, m)
	}
	buf.mu.Unlock()
	if failed {
		return errTurnFailed
	}
	if f, ok := a.(modelFilter); ok {
		for _, m := range models {
			if !f.ModelAllowed(m) {
				return fmt.Errorf("%w: it ran on %s, a model this runtime may not run here", errTurnFailed, m)
			}
		}
	}
	if u, ok := a.(exitStatusUntrusted); ok && u.ExitStatusUntrusted() && !over {
		return fmt.Errorf("%w: it ended without a result", errTurnFailed)
	}
	return nil
}

// turnError is what the agent CLI itself said about why its turn failed, best source first: its
// failed end-of-turn report, then its latest error event, then (after an error exit only) a stderr
// line that names a known reason. ok is false when it said nothing usable.
func (b *logBuffer) turnError(exited bool) (TurnError, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, te := range []*TurnError{b.turnErr, b.lastErr} {
		if te != nil && (te.Reason != "" || te.Said != "") {
			return *te, true
		}
	}
	if exited && b.stderrErr != nil {
		return *b.stderrErr, true
	}
	return TurnError{}, false
}

// endedFailed reports whether the runtime's end-of-turn report said the turn failed.
func (b *logBuffer) endedFailed() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.turnFailed
}

func (b *logBuffer) clock() time.Time {
	if b.now != nil {
		return b.now()
	}
	return time.Now()
}

func (b *logBuffer) setReceipt(r OwnershipReceipt) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.receipt = &r
	b.dirty = true
}

// receiptSent forgets the receipt once a log post carrying it succeeded.
func (b *logBuffer) receiptSent(r *OwnershipReceipt) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if r != nil && b.receipt == r {
		b.receipt = nil
	}
}

// copyRunOutputs fills out/ when Command returned no process: a practice runtime does its role
// here, and the fake runtime copies. Any other runtime with no process is an error.
func copyRunOutputs(ctx context.Context, a Adapter, run Run, ws *Workspace, buf *logBuffer) error {
	if p, ok := a.(PracticeRunner); ok {
		err := p.RunPractice(ctx, run, ws, buf.addEvents)
		buf.add(`{"type":"result","subtype":"practice"}`)
		return err
	}
	copier, ok := a.(OutputCopier)
	if !ok {
		return fmt.Errorf("runtime %q returned no process and has no output copier", a.ID())
	}
	buf.add(`{"type":"result","subtype":"fake-copy"}`)
	return copier.CopyOutputs(ws)
}

var startEgressFilter = StartEgressFilter

// runtimeProviderHosts returns the model-provider endpoint hosts for runtime
// from the embedded model registry (models.json), without mutating any policy.
func runtimeProviderHosts(runtime string) []string {
	if runtime == "" {
		return nil
	}
	reg, err := DefaultModels()
	if err != nil {
		return nil
	}
	var hosts []string
	for _, m := range reg.Models {
		if m.Harness == runtime {
			hosts = append(hosts, m.Hosts...)
		}
	}
	return hosts
}

// runEgressHosts returns the host:port allowlist for a run's egress filter.
// When a sandbox policy is present, its AllowedHosts are combined with the
// runtime's own model-provider endpoint hosts (without mutating the policy).
// When sandbox is nil, only the provider and sign-in hosts are allowed.
func runEgressHosts(runtime string, sandbox *SandboxPolicy) []string {
	seen := map[string]bool{}
	var hosts []string
	add := func(raw string) {
		h := strings.TrimSpace(raw)
		if h == "" {
			return
		}
		if _, _, err := net.SplitHostPort(h); err != nil {
			h = net.JoinHostPort(strings.Trim(h, "[]"), "443")
		}
		key := strings.ToLower(h)
		if !seen[key] {
			seen[key] = true
			hosts = append(hosts, h)
		}
	}
	if sandbox != nil {
		for _, h := range sandbox.AllowedHosts {
			add(h)
		}
	}
	for _, h := range runtimeProviderHosts(runtime) {
		add(h)
	}
	for _, h := range harnessSignInHosts[runtime] {
		add(h)
	}
	return hosts
}

// harnessSignInHosts are the hosts a harness reaches when it runs on the person's
// subscription sign-in instead of an API key. Codex signed in with ChatGPT sends model
// traffic to chatgpt.com (backend-api/codex) and refreshes its token at auth.openai.com,
// neither of which is a model endpoint in models.json. Without them the default-on egress
// filter blocks a ChatGPT-signed-in Codex on its first run.
//
// Claude Code signed in with a Claude subscription refreshes its OAuth token at
// platform.claude.com/v1/oauth/token: the Claude Code 2.1.332 binary names it as its
// TOKEN_URL. Older builds used console.anthropic.com/v1/oauth/token, so that host stays
// too. Without them a signed-in Claude run fails once its access token expires.
// Antigravity signs in with a Google account and refreshes at oauth2.googleapis.com,
// Google's documented OAuth 2.0 token endpoint. That host was not read from an
// Antigravity binary, because none was available here.
var harnessSignInHosts = map[string][]string{
	RuntimeCodex:  {"chatgpt.com", "auth.openai.com"},
	RuntimeClaude: {"platform.claude.com", "console.anthropic.com"},
	RuntimeAgy:    {"oauth2.googleapis.com"},
}

// setProxyEnv removes any case-insensitive HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, and NO_PROXY
// entries so parent environment variables cannot bypass the egress filter, then
// injects both uppercase and lowercase HTTP_PROXY/HTTPS_PROXY.
func setProxyEnv(env []string, proxyURL string) []string {
	out := make([]string, 0, len(env)+4)
	for _, kv := range env {
		k, _, ok := strings.Cut(kv, "=")
		if ok && (strings.EqualFold(k, "HTTP_PROXY") || strings.EqualFold(k, "HTTPS_PROXY") || strings.EqualFold(k, "ALL_PROXY") || strings.EqualFold(k, "NO_PROXY")) {
			continue
		}
		out = append(out, kv)
	}
	return append(out,
		"HTTP_PROXY="+proxyURL,
		"http_proxy="+proxyURL,
		"HTTPS_PROXY="+proxyURL,
		"https_proxy="+proxyURL,
	)
}

func egressFilterEnabled(runtime string) bool {
	v := strings.TrimSpace(os.Getenv("CONTROLROD_EGRESS_FILTER"))
	a, ok := AdapterFor(runtime)
	if !ok || !a.SandboxRequired() {
		return v == "1" || strings.EqualFold(v, "true")
	}
	return v != "0" && !strings.EqualFold(v, "false")
}

// laneLocalOnly is the data lane whose work stays on this computer: the control plane admits it
// only to runtimes that make no outbound connection (disclosure.ts, LANE_RUNTIMES).
//
// By decision this is the restricted lane only. services/api/src/disclosure.ts admits the
// proprietary and client-confidential lanes to local runtimes too; they are not refused outright
// here. A package with no readable lane is read as restricted.
const laneLocalOnly = "restricted"

// packageLane reads the data lane the claim carried for the package. A package with no readable
// lane is treated as the local-only lane, as the control plane's own figures treat one: the
// contract has no "not stated" lane, so the daemon takes the safe reading and refuses everything.
func packageLane(pkg json.RawMessage) string {
	var body struct {
		DataLane string `json:"data_lane"`
	}
	_ = json.Unmarshal(pkg, &body)
	switch body.DataLane {
	case "public", "internal", "proprietary", "client-confidential", "restricted":
		return body.DataLane
	}
	return laneLocalOnly
}

// recordsEgress reports whether a run of this role has an egress record: author runs and checker
// (pre-check) runs. The control plane refuses a record from any other role (egress-record.ts).
func recordsEgress(role string) bool { return role == "author" || role == "pre-check" }

// runEgressLane is the lane the egress rules read for a run. Only a run that has an egress record
// has one: the control plane gives an intake run no package, so reading one from it would take every
// intake run for restricted work and empty its allowlist. Every other role gets "", which keeps the
// filter's behaviour as it was before lanes were read: the sandbox and provider hosts.
func runEgressLane(role string, pkg json.RawMessage) string {
	if !recordsEgress(role) {
		return ""
	}
	return packageLane(pkg)
}

// egressProxyEnv gives the filter's address (127.0.0.1:port) to the daemon's own bridge commands
// (Grok, OpenCode), which drop HTTP_PROXY and hand their program a proxy of their choosing. With it
// set they use this filter and start none of their own, so the run has one allowlist and one record.
// Only the daemon sets it, and only for a bridge: AgentEnv drops the name from the person's
// environment, and cleanEnv drops it from what the bridge's program and its commands get.
const egressProxyEnv = "CONTROLROD_EGRESS_PROXY"

// wireEgressFilter starts the local HTTP/CONNECT egress proxy and injects proxy env vars into
// cmd.Env. Real runtimes enable it by default (unless CONTROLROD_EGRESS_FILTER=0/false); fake
// runtime stays opt-in (=1). A nil command is skipped.
//
// A checker is wired after its admission check and its mount: admission refuses any proxy variable
// it finds, so one that did not come from here still voids the check.
//
// A run on the local-only lane gets a filter with an empty allowlist: every connection is
// refused and recorded, and a run that tried one fails. If that filter cannot start, or is switched off for a runtime that
// reaches the network, the run does not start.
func wireEgressFilter(runtime, lane string, cmd *exec.Cmd, ws *Workspace, sandbox *SandboxPolicy) (*EgressFilter, error) {
	if cmd == nil || ws == nil {
		return nil, nil
	}
	if !egressFilterEnabled(runtime) {
		if a, ok := AdapterFor(runtime); ok && a.SandboxRequired() && lane == laneLocalOnly {
			return nil, errors.New("this run's data lane keeps its work on this computer, and the egress filter that would refuse every outbound connection is switched off, so the run does not start")
		}
		return nil, nil
	}
	hosts := append(runEgressHosts(runtime, sandbox), ws.EgressHosts...)
	if lane == laneLocalOnly {
		hosts = nil
	}
	ef, err := startEgressFilter(hosts)
	if err != nil {
		return nil, fmt.Errorf("start egress filter: %w", err)
	}
	cmd.Env = setProxyEnv(cmd.Env, "http://"+ef.Addr())
	if bridgeExeIndex(cmd.Args) > 0 {
		cmd.Env = append(cmd.Env, egressProxyEnv+"="+ef.Addr())
	}
	return ef, nil
}

// egressSendWaits are the pauses between the tries of sending the egress record: three tries.
// A variable so tests can shorten it.
var egressSendWaits = []time.Duration{time.Second, 3 * time.Second}

// sendEgress puts the run's egress record on the control plane's event chain, once, before the
// run is completed. Only a refusal for good (the run is gone, the record was refused or differs
// from one already kept) or the end of the tries stops it. There is no outbox: a record that is
// not delivered is lost, so the caller fails the run.
func (d *Daemon) sendEgress(ctx context.Context, job *Job, rec RunEgressWire) error {
	body := struct {
		LogBatch
		Egress RunEgressWire `json:"egress"`
	}{LogBatch: LogBatch{ClaimToken: job.Claim.Token, Lines: []string{}}, Egress: rec}
	path := "/runner/runs/" + job.Run.ID + "/log"
	var err error
	for try := 0; ; try++ {
		var permanent bool
		if permanent, err = d.postEgress(ctx, path, body); err == nil || permanent || try >= len(egressSendWaits) {
			break
		}
		d.log.Warn("could not send the run's egress record; trying again", "run", job.Run.ID, "attempt", try+1, "err", err)
		sleepCtx(ctx, egressSendWaits[try])
		if ctx.Err() != nil {
			break
		}
	}
	if err != nil {
		d.log.Error("the run's egress record was not delivered and is lost", "run", job.Run.ID, "err", err)
	}
	return err
}

// postEgress makes one try. permanent is true when trying again cannot help.
func (d *Daemon) postEgress(ctx context.Context, path string, body any) (permanent bool, err error) {
	resp, err := d.client.post(ctx, path, body, 30*time.Second)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 == 2 {
		return false, nil
	}
	err = statusError(path, resp)
	// A server error, a timeout or a rate limit may pass; every other answer is the control
	// plane's final word.
	retryable := resp.StatusCode >= 500 || resp.StatusCode == 408 || resp.StatusCode == 429
	return !retryable, err
}

func (b *logBuffer) normalize(line string, now time.Time) []Event {
	if b.adapt != nil {
		return b.adapt.Normalize(line, now)
	}
	return Normalize(line, now)
}

func (b *logBuffer) turnEnd(line string) (bool, bool) {
	if b.adapt != nil {
		return b.adapt.TurnEnd(line)
	}
	return TurnEnd(line)
}

func (b *logBuffer) streamLabel(line string) string {
	if m, ok := b.adapt.(StreamMetadataParser); ok {
		return m.StreamLabel(line)
	}
	return LabelFor(line)
}

func (b *logBuffer) streamModel(line string) string {
	if m, ok := b.adapt.(StreamMetadataParser); ok {
		return m.StreamModel(line)
	}
	return ReportedModel(line)
}

func (b *logBuffer) add(line string) {
	now := b.clock()
	events := b.normalize(line, now)
	if b.onUsage != nil {
		if p, ok := b.adapt.(usageStreamParser); ok {
			if w, ok := p.ParseUsageLine(line); ok {
				b.onUsage(w)
			}
		}
	}
	b.mu.Lock()
	b.lines = append(b.lines, line)
	if l := b.streamLabel(line); l != "" {
		b.label = l
	}
	if m := b.streamModel(line); m != "" {
		if b.model == "" {
			b.model = m
		}
		if b.models == nil {
			b.models = map[string]struct{}{}
		}
		b.models[m] = struct{}{}
	}
	if !b.turnOver {
		if over, failed := b.turnEnd(line); over {
			b.turnOver, b.turnFailed = true, failed
			if failed {
				if te, ok := TurnErrorOf(line); ok {
					b.turnErr = &te
				}
			}
			if b.endCh == nil {
				b.endCh = make(chan struct{})
			}
			close(b.endCh)
		}
	}
	if strings.HasPrefix(line, "[stderr] ") {
		if te, ok := stderrTurnError(line); ok {
			b.stderrErr = &te
		}
	} else if strings.Contains(line, `"error`) || strings.Contains(line, `"is_error"`) {
		if te, ok := TurnErrorOf(line); ok {
			b.lastErr = &te
		}
	}
	b.dirty = true
	b.mu.Unlock()
	b.addEvents(events)
}

// finalFlushWait bounds the last log uploads after a run ends.
var finalFlushWait = 10 * time.Second

// maxHeldEvents bounds unsent events while uploads fail; the oldest go first, counted.
const maxHeldEvents = 5000

// addEvents admits events, lets the breaker see them, and keeps them for the next post.
func (b *logBuffer) addEvents(events []Event) {
	if len(events) == 0 {
		return
	}
	now := b.clock()
	// The breaker sees everything the run did; admission only bounds what is kept as telemetry.
	var verdict Verdict
	if b.breaker != nil {
		verdict = b.breaker.Observe(events, now)
	}
	at := now.UTC().Format(time.RFC3339Nano)
	// Admission and indexing use the same order across both output streams.
	b.mu.Lock()
	if b.admit != nil {
		events = b.admit.Admit(events, now)
	}
	for _, w := range verdict.Warnings {
		events = append(events, Event{Kind: EvNotice, At: at, Text: "Breaker warning: " + w})
	}
	if verdict.Trip != "" {
		events = append(events, Event{Kind: EvNotice, At: at, Text: "Breaker tripped: " + verdict.Trip + ". The run is being stopped."})
	}
	b.appendEventsLocked(events)
	b.mu.Unlock()
	if verdict.Trip != "" && b.onTrip != nil {
		b.onTrip(verdict.Trip)
	}
}

// appendEventsLocked assigns indexes to events already admitted, including final verdicts.
func (b *logBuffer) appendEventsLocked(events []Event) {
	for i := range events {
		events[i].idx = b.nextIdx
		b.nextIdx++
	}
	b.events = append(b.events, events...)
	// The oldest go first. The gap they leave in the indexes is how the control plane learns of
	// them: it records a dropped event in their place.
	if over := len(b.events) - maxHeldEvents; over > 0 {
		b.events = b.events[over:]
	}
	b.dirty = true
}

func (b *logBuffer) reportedModel() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.model
}

// observedModels is every model name the stream reported, in sorted order.
func (b *logBuffer) observedModels() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]string, 0, len(b.models))
	for m := range b.models {
		out = append(out, m)
	}
	sort.Strings(out)
	return out
}

// The API records at most 500 lines per request. Keep a byte budget as well so a
// retry cannot accumulate an upload too large for the request body limit.
// MaxLogBatch is the API limit on the number of lines accepted per upload.
const MaxLogBatch = 500
const maxLogBatchBytes = 1 << 20

func (b *logBuffer) take() (LogBatch, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.dirty {
		return LogBatch{}, false
	}
	n, size := 0, 0
	for n < len(b.lines) && n < MaxLogBatch {
		// Always allow one line: Execute already limits a runtime line to 16 MiB,
		// below the API's 150 MiB body limit even after JSON escaping.
		if n > 0 && size+len(b.lines[n]) > maxLogBatchBytes {
			break
		}
		size += len(b.lines[n])
		n++
	}
	batch := LogBatch{Lines: append([]string(nil), b.lines[:n]...), Label: b.label, Receipt: b.receipt}
	// A batch carries consecutive events only, so events_from places every one of them.
	if len(b.events) > 0 {
		k := 1
		for k < len(b.events) && k < MaxEventBatch && b.events[k].idx == b.events[0].idx+k {
			k++
		}
		batch.Events = append([]Event(nil), b.events[:k]...)
		batch.EventsFrom = b.events[0].idx
		b.events = b.events[k:]
	}
	if batch.Lines == nil {
		batch.Lines = []string{}
	}
	b.lines = b.lines[n:]
	b.dirty = len(b.lines) > 0 || len(b.events) > 0 || b.receipt != nil
	if !b.dirty {
		b.lines = nil
	}
	return batch, true
}

// maxHeldLines bounds how many unsent lines the daemon keeps while uploads fail.
const maxHeldLines = 20000

// MaxEventBatch is the most events one log post carries.
const MaxEventBatch = 500

// sent records that the control plane accepted a batch.
func (b *logBuffer) sent(batch LogBatch) {
	b.receiptSent(batch.Receipt)
}

// leftEvents takes the events no post delivered, for the completion: the newest consecutive run
// of at most MaxEventBatch, including any checker notices and verdicts appended at completion.
// Older events left out show as a gap, which the control plane records as dropped.
func (b *logBuffer) leftEvents(final ...Event) ([]Event, int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(final) > 0 {
		b.appendEventsLocked(final)
	}
	events := b.events
	b.events = nil
	if len(events) == 0 {
		return nil, b.nextIdx
	}
	start := len(events) - 1
	for start > 0 && len(events)-start < MaxEventBatch && events[start-1].idx == events[start].idx-1 {
		start--
	}
	return events[start:], events[start].idx
}

// putBackEvents returns a failed batch's events to the front of the buffer, capped at maxHeldEvents.
func (b *logBuffer) putBackEvents(events []Event) {
	if len(events) == 0 {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	merged := append(append(make([]Event, 0, len(events)+len(b.events)), events...), b.events...)
	if len(merged) > maxHeldEvents {
		merged = merged[len(merged)-maxHeldEvents:]
	}
	b.events = merged
	b.dirty = true
}

// putBack returns a batch whose upload failed to the front of the buffer, so it is sent again
// with the next upload. After an ambiguous failure the server may see a line twice; a missing line
// is worse. The oldest lines are dropped only past maxHeldLines.
func (b *logBuffer) putBack(lines []string) {
	if len(lines) == 0 {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	merged := append(append(make([]string, 0, len(lines)+len(b.lines)), lines...), b.lines...)
	if len(merged) > maxHeldLines {
		merged = merged[len(merged)-maxHeldLines:]
	}
	b.lines, b.dirty = merged, true
}

// flushLoop posts log batches about once a LogInterval. With nothing to send it still posts an
// empty batch every heartbeat, which renews the run's lease. If the control plane no longer holds
// the run, it ends the run through stop.
func (d *Daemon) flushLoop(ctx context.Context, job *Job, buf *logBuffer, stop context.CancelCauseFunc, hooks *hookTail, lease *leaseClock) {
	t := time.NewTicker(d.cfg.LogInterval)
	defer t.Stop()
	hb := d.heartbeat(job)
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			buf.addEvents(hooks.next(time.Now()))
			batch, ok := buf.take()
			if !ok {
				if time.Since(last) < hb {
					continue
				}
				batch = LogBatch{Lines: []string{}}
			}
			batch.ClaimToken = job.Claim.Token
			// A request cannot outlast the lease, and stopping this loop abandons one in flight (its
			// batch goes back for the final flush).
			sent := time.Now()
			end := lease.deadline()
			if !sent.Before(end) {
				buf.putBack(batch.Lines)
				buf.putBackEvents(batch.Events)
				stop(errOutOfContact)
				return
			}
			postCtx, cancelPost := context.WithDeadline(ctx, end)
			reply, err := d.client.Log(postCtx, job.Run.ID, batch)
			cancelPost()
			switch {
			case errors.Is(err, ErrRunGone):
				d.log.Warn("run no longer held; stopping it", "run", job.Run.ID, "err", err)
				stop(errLost)
			case err != nil:
				d.log.Warn("log upload failed; keeping the lines for the next upload", "run", job.Run.ID, "err", err)
				buf.putBack(batch.Lines)
				buf.putBackEvents(batch.Events)
			case reply.Stop:
				last = time.Now()
				lease.renew(sent, reply.LeaseExpiresAt)
				buf.sent(batch)
				d.log.Info("owner asked to stop the run", "run", job.Run.ID)
				stop(errStopped)
			default:
				last = time.Now()
				lease.renew(sent, reply.LeaseExpiresAt)
				buf.sent(batch)
			}
		}
	}
}

// heartbeatWhile keeps a run's lease with empty log posts, labelled, until the returned stop is
// called, for a wait before the run's log buffer exists. It stops the run as flushLoop does when
// the control plane no longer holds it, the owner asked to stop, or the lease ran out. The stop
// returns once no post is in flight.
func (d *Daemon) heartbeatWhile(job *Job, lease *leaseClock, stop context.CancelCauseFunc, label string) func() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		hb := d.heartbeat(job)
		t := time.NewTicker(min(d.cfg.LogInterval, hb))
		defer t.Stop()
		last := time.Now()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			if time.Since(last) < hb {
				continue
			}
			sent := time.Now()
			end := lease.deadline()
			if !sent.Before(end) {
				stop(errOutOfContact)
				return
			}
			postCtx, cancelPost := context.WithDeadline(ctx, end)
			reply, err := d.client.Log(postCtx, job.Run.ID, LogBatch{ClaimToken: job.Claim.Token, Lines: []string{}, Label: label})
			cancelPost()
			switch {
			case ctx.Err() != nil:
				return
			case errors.Is(err, ErrRunGone):
				d.log.Warn("run no longer held; stopping it", "run", job.Run.ID, "err", err)
				stop(errLost)
				return
			case err != nil:
				d.log.Warn("heartbeat failed while the run waits", "run", job.Run.ID, "err", err)
			case reply.Stop:
				lease.renew(sent, reply.LeaseExpiresAt)
				d.log.Info("owner asked to stop the run", "run", job.Run.ID)
				stop(errStopped)
				return
			default:
				last = time.Now()
				lease.renew(sent, reply.LeaseExpiresAt)
			}
		}
	}()
	return func() { cancel(); <-done }
}

// heartbeat is how often a run's daemon must post; the lease is three of them.
func (d *Daemon) heartbeat(job *Job) time.Duration {
	hb := time.Duration(job.Claim.HeartbeatSeconds) * time.Second
	if d.cfg.Heartbeat > 0 {
		hb = d.cfg.Heartbeat
	}
	if hb <= 0 {
		hb = 30 * time.Second
	}
	return hb
}

func failText(err error) string {
	var exit *exec.ExitError
	switch {
	case errors.Is(err, ErrTimeout):
		return "timeout"
	case errors.Is(err, errShutdown):
		return "daemon shutdown"
	case errors.Is(err, errLost):
		return "run lost: " + errLost.Error()
	case errors.Is(err, errStopped):
		return errStopped.Error()
	case errors.Is(err, errOutOfContact):
		return errOutOfContact.Error()
	case errors.Is(err, errSettled):
		// Only a failed report reaches here; a successful one completes the run normally.
		return "the runtime reported a failed result and then did not exit; the daemon ended its processes"
	case errors.As(err, new(errBreaker)):
		return err.Error()
	case errors.As(err, &exit):
		return fmt.Sprintf("agent exited with status %d", exit.ExitCode())
	}
	return err.Error()
}

// turnErrorFor is what the agent CLI said about a run that failed in its own turn: a failed result,
// an error exit, or a failed result it did not exit after. Failures the daemon made itself (a
// timeout, a stop, the breaker, lost contact) are not the agent's to explain.
func turnErrorFor(err error, buf *logBuffer) (TurnError, bool) {
	var exit *exec.ExitError
	switch {
	case errors.Is(err, errTurnFailed), errors.Is(err, errSettled):
		return buf.turnError(false)
	case errors.Is(err, ErrTimeout), errors.Is(err, errShutdown), errors.Is(err, errLost), errors.Is(err, errStopped),
		errors.Is(err, errOutOfContact), errors.As(err, new(errBreaker)):
		return TurnError{}, false
	case errors.As(err, &exit):
		return buf.turnError(true)
	}
	return TurnError{}, false
}

// failKind places a run's error in the fixed list the control plane knows (spec FailureKind), from
// the daemon's own error values only. An error it cannot place has no kind.
func failKind(err error) string {
	var exit *exec.ExitError
	switch {
	case err == nil:
		return ""
	case errors.Is(err, ErrTimeout):
		return "timeout"
	case errors.Is(err, errShutdown):
		return "shutdown"
	case errors.Is(err, errLost):
		return "lost"
	case errors.Is(err, errStopped):
		return "stopped"
	case errors.Is(err, errOutOfContact):
		return "out-of-contact"
	case errors.Is(err, errSettled):
		return "unfinished-turn"
	case errors.As(err, new(errBreaker)):
		return "breaker"
	case errors.As(err, new(errBaseline)):
		return "env-baseline"
	case errors.As(err, &exit):
		return "exited"
	}
	return ""
}

// runFailKind is failKind, except that a run the agent's service cut short is a service outage: the
// CLI's own failed report (never a stderr line, never the model's text) named an outage on the
// vendor's side. It is the one failure that waiting usually fixes (change record outage-retry). A run
// the agent's usage limit cut short is a usage limit when the report says when it resets, so the card
// can wait for that (change record agent-usage-limits).
func runFailKind(err error, buf *logBuffer) string {
	kind := failKind(err)
	if kind != "exited" && !errors.Is(err, errTurnFailed) {
		return kind
	}
	if why, ok := turnErrorFor(err, buf); ok {
		switch {
		case why.Outage:
			return "service-outage"
		case why.ResetKnown:
			return "usage-limit"
		}
	}
	return kind
}

// Handle runs one job and reports its completion. It never returns an error: every failure
// becomes a failed completion. The completion is written to the outbox first and kept there
// until the control plane confirms or refuses it.
func (d *Daemon) Handle(ctx context.Context, job *Job) {
	// Active until the completion is in durable custody, so an orphan sweep never reports a run this
	// daemon is still finishing.
	unit := UnitName(d.ns, job.Run.ID, job.Run.Generation)
	d.setActive(job.Run.ID, unit, true)
	defer d.setActive(job.Run.ID, unit, false)
	comp, err := d.execute(ctx, job)
	if errors.Is(err, ErrUncontained) {
		// Not over: keep the receipt and send nothing. The lease lapses, the control plane holds the
		// outcome as unknown, and the orphan sweep keeps trying until the unit is confirmed empty.
		d.log.Error("run completion withheld because its processes could not be confirmed stopped", "run", job.Run.ID, "err", err)
		return
	}
	d.report(job.Run.ID, job.Claim.Token, comp)
}

// report puts a run's completion in the outbox and sends it, retrying a few times. What is not
// delivered by then stays in the outbox for the outbox loop, or, when the outbox could not keep it,
// is left to the spawn receipt, which a restart reports.
func (d *Daemon) report(runID, token string, comp Completion) {
	comp.ClaimToken = token
	comp.IdempotencyKey = newKey()
	e := OutboxEntry{RunID: runID, Completion: comp}
	putErr := d.outbox.Put(e)
	if putErr != nil {
		d.log.Warn("outbox write failed; sending without it", "run", runID, "err", putErr)
		// Kept: the completion is not in durable custody. The startup sweep removes it later.
		d.forgetWorkspace(runID)
	} else {
		// The completion is now in durable custody; the spawn receipt has done its job. If the outbox
		// write failed the receipt stays, so a restart can still report the exit.
		d.receipts.Remove(runID)
		// The completion carries the outputs, so the run folder is no longer needed.
		d.removeWorkspace(runID)
	}
	wait := d.cfg.RetryBase
	for attempt := 1; ; attempt++ {
		ctx, cancel := d.completionContext()
		done, err := d.deliver(ctx, e, putErr == nil)
		cancel()
		if done {
			return
		}
		if attempt >= d.cfg.CompleteRetries || d.quit.Err() != nil {
			if putErr != nil {
				// Nothing on disk holds it (review DMN-12): only the spawn receipt, if the run had one.
				d.log.Error("completion not delivered, and the outbox could not keep it; a restart reports the run from its spawn receipt, if it has one", "run", runID, "attempts", attempt, "err", err, "outbox_err", putErr)
			} else {
				d.log.Warn("completion kept in the outbox for a later retry", "run", runID, "attempts", attempt, "err", err)
			}
			return
		}
		sleepCtx(d.quit, wait)
		wait = min(wait*2, 30*time.Second)
	}
}

// completeWait bounds one completion upload; shutdownCompleteWait bounds it once the daemon is
// shutting down, so a slow control plane cannot hold a shutdown for minutes (review DMN-11). A
// completion cut short stays in the outbox.
var (
	completeWait         = 5 * time.Minute
	shutdownCompleteWait = 10 * time.Second
)

// completionContext is the context of one completion upload: completeWait, cut to
// shutdownCompleteWait from the moment the daemon starts to shut down.
func (d *Daemon) completionContext() (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.Background(), completeWait)
	quit := d.quit
	go func() {
		select {
		case <-ctx.Done():
			return
		case <-quit.Done():
		}
		t := time.NewTimer(shutdownCompleteWait)
		defer t.Stop()
		select {
		case <-ctx.Done():
		case <-t.C:
			cancel()
		}
	}()
	return ctx, cancel
}

func newKey() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Execute runs one job and returns its completion without sending it. The run folder is left
// in place for the caller to read.
func (d *Daemon) Execute(ctx context.Context, job *Job) Completion {
	comp, _ := d.execute(ctx, job)
	d.forgetWorkspace(job.Run.ID)
	return comp
}

// execute runs one job. ErrUncontained means processes of the run could not be confirmed gone,
// so the completion must not be sent.
func (d *Daemon) execute(ctx context.Context, job *Job) (result Completion, resultErr error) {
	started := time.Now().UTC()
	// Every run, on every path (Handle and Execute), goes in the flight recorder (flight.go).
	d.recordRunStart(job)
	defer func() { d.recordRunEnd(job, result, started) }()
	// Every early refusal comes before any process exists, so it says that nothing was started.
	fail := func(msg string) Completion {
		return Completion{Status: "failed", Error: msg, Outputs: []NamedFile{}, Containment: "none"}
	}
	runtime := RuntimeFor(job.Run.Runtime.Provider)
	if runtime == "" || !slices.Contains(d.cfg.Runtimes, runtime) {
		return fail(fmt.Sprintf("runtime %q is not available on this machine", job.Run.Runtime.Provider)), nil
	}
	a, ok := AdapterFor(runtime)
	if !ok {
		return fail(fmt.Sprintf("runtime %q is not available on this machine", job.Run.Runtime.Provider)), nil
	}
	if job.Run.Role == "pre-check" && a.SandboxRequired() && resolvedModel(job.Run, job.RuntimePin) == "" {
		return fail("the control plane did not bind a concrete checker model, so the check cannot start"), nil
	}
	// The sandbox (ADR 0021; plan tasks 6.1 and 6.3): an agent CLI starts only under the run's
	// verified policy, on a host that can hold it, checked again now without running the CLI (its
	// login and features are checked by the scheduled probe). A failure ends the run with its
	// fix and stops the runtime being offered until the next probe; nothing starts unsandboxed.
	var sandbox *SandboxPolicy
	if a.SandboxRequired() {
		if home, herr := os.UserHomeDir(); herr != nil || home == "" || !filepath.IsAbs(home) {
			return fail("the home folder cannot be resolved, so the sandbox cannot deny it; set HOME"), nil
		}
		p, perr := VerifyPolicy(*job)
		if perr != nil {
			return fail(perr.Error()), nil
		}
		if perr := PreflightHost(runtime, d.cfg.LookPath, d.cfg.ManagedCodexConfig); perr != nil {
			d.markNotReady(runtime, perr.Error())
			return fail(perr.Error()), nil
		}
		sandbox = p
	}
	// The lease runs from the claim, through preparation and launch: a watchdog stops the run when
	// it ends without a renewal.
	held, release := context.WithCancelCause(ctx)
	defer release(nil)
	sent := job.claimSent
	if sent.IsZero() {
		sent = time.Now()
	}
	lease := newLeaseClock(sent, job.Claim.LeaseExpiresAt, d.heartbeat(job))
	watchDone := make(chan struct{})
	defer close(watchDone)
	go lease.watch(watchDone, func() {
		d.log.Warn("no contact with the control plane for a whole lease; stopping the run", "run", job.Run.ID)
		release(errOutOfContact)
	})
	if job.Run.Checkout != nil {
		// The daemon's own containment rule, before anything is written in the checkout.
		home, _ := os.UserHomeDir()
		if err := validateCheckoutHost(job.Run.Checkout, d.sandboxPathsFor(home, ""), sandbox); err != nil {
			return fail("checkout refused: " + err.Error()), nil
		}
	}
	if s, ok := a.(runSerializer); ok {
		// The wait for this runtime's other run can be longer than a lease, so the run keeps its
		// lease with heartbeats while it waits (review DMN-8).
		stopWaiting := d.heartbeatWhile(job, lease, release, "Waiting for this agent's other run on this machine")
		unlock, lerr := s.SerializeRuns(held)
		stopWaiting()
		if lerr != nil {
			return fail("wait for this runtime's other run on this machine: " + lerr.Error()), nil
		}
		// Kept while the run's processes are not confirmed gone (ErrUncontained): a surviving agent
		// must not see another run's folder made after its fence was computed.
		defer func() {
			if errors.Is(resultErr, ErrUncontained) {
				keepUncontained(unlock)
				return
			}
			unlock()
		}()
	}
	ws, err := prepareWorkspace(d.cfg.Home, job, a)
	if err != nil {
		return fail(err.Error()), nil
	}
	defer func() {
		// Removed by Handle once the completion is in the outbox; kept while the run's processes
		// are not confirmed gone.
		if !errors.Is(resultErr, ErrUncontained) {
			d.rememberWorkspace(job.Run.ID, ws)
		}
	}()
	if ws.RunRoot != "" {
		// The outputs are read into the completion before this returns. Deferred after the lock,
		// so the folder is gone before the next run of this runtime starts, and kept, like the
		// lock, while the run's processes are not confirmed gone.
		root := ws.RunRoot
		defer func() {
			if !errors.Is(resultErr, ErrUncontained) {
				removeRunRoot(root)
			}
		}()
	}
	if ws.releaseCheckout != nil {
		// Custody ends when the run's processes are confirmed gone. When they could not be
		// confirmed (ErrUncontained) the lock stays held for the daemon's lifetime, so no other run
		// can start in a checkout something may still be writing to.
		defer func() {
			if !errors.Is(resultErr, ErrUncontained) {
				ws.releaseCheckout()
			}
		}()
	}
	inCap, err := ws.CaptureRun(ws.Inputs, MaxOutputTotal, 1<<40)
	var inArts []Artifact
	if inCap != nil {
		inArts = inCap.Arts
	}
	if err != nil {
		return fail("read inputs: " + err.Error()), nil
	}
	if ws.Checker {
		inArts, err = checkerInputArts(inArts, ws)
		if err != nil {
			return fail("the deliverable tree could not be hashed, so the check cannot count: " + err.Error()), nil
		}
	}
	d.log.Info("run started", "run", job.Run.ID, "role", job.Run.Role, "runtime", runtime, "workspace", ws.Dir)

	policy := DefaultBreakerPolicy
	if d.cfg.Breaker != nil {
		policy = *d.cfg.Breaker
	} else if runtime == RuntimeOpenCode && strings.HasPrefix(RequestedModel(job.Run), opencodeLocalProvider+"/") {
		policy = policy.localStall()
	}
	d.usageOnce.Do(func() { d.usage = newUsageSources(d.cfg.Home) })
	buf := &logBuffer{adapt: a, onUsage: func(w UsageWindow) { d.usage.store.record(a.ID(), w, time.Now()) }, admit: NewAdmission(20, 200), breaker: NewBreaker(policy, time.Now()), onTrip: func(reason string) {
		d.log.Warn("breaker tripped; stopping the run", "run", job.Run.ID, "reason", reason)
		release(errBreaker{reason})
	}}
	// A checker's permission hook would write outside scratch, and the mount
	// would block it. Checkers do not use the hook.
	if h, ok := a.(HookProvider); ok && !ws.Checker && h.PrepareHook(ws, d.cfg.Home, job.Run.ID) {
		defer os.Remove(ws.HookFile)
	}
	if n, ok := a.(LaunchNotifier); ok {
		buf.addEvents(n.LaunchNotice(time.Now()))
	}
	runCtx, cancel := context.WithTimeoutCause(held, d.cfg.Timeout, ErrTimeout)
	defer cancel()
	flushCtx, stopFlush := context.WithCancel(context.Background())
	flushed := make(chan struct{})
	hooks := &hookTail{path: ws.HookFile}
	go func() { d.flushLoop(flushCtx, job, buf, release, hooks, lease); close(flushed) }()
	// A runtime that has reported the end of its turn is done. If its process is still there after
	// SettleAfter (background work, a hung hook or child), the run's processes are ended and the run
	// completes on what the runtime reported, rather than showing as running until the timeout.
	settleCtx, stopSettle := context.WithCancel(context.Background())
	defer stopSettle()
	go func() {
		select {
		case <-buf.ended():
		case <-settleCtx.Done():
			return
		}
		t := time.NewTimer(d.cfg.SettleAfter)
		defer t.Stop()
		select {
		case <-t.C:
		case <-settleCtx.Done():
			return
		}
		release(errSettled)
	}()

	// A fresh worktree has no packages and the agent's sandbox has no network: install what the
	// lockfile pins first, outside the sandbox. Authors only, so a checker's view of the checkout is
	// exactly what the author left. Nothing runs unless the files that can name a program are as in
	// the bound commit (an earlier round's agent could have written them). Never fails the run.
	setupFailed := false
	if ws.Checkout != nil && !ws.Checker && SetupWanted(ws) {
		setupEvents := PrepareCheckout(runCtx, ws.Dir, gitBaseline(ws.Dir, ws.Checkout.Head), d.setup, time.Now)
		setupFailed = setupDegraded(setupEvents)
		buf.addEvents(setupEvents)
	}
	// The baseline-first gate (change record baseline-first-gate): the project's tests on the
	// unchanged base, in the same fence, before the author starts. A base whose tests really fail, or
	// that this computer's toolchain cannot run, stops the run now, before any agent is paid for; a
	// timeout or a sandbox error is no base result and the author starts. A kept pass or failure for
	// the same base and environment is read instead of running them again. Setup off keeps the old path: the owner
	// chose no installs, so the tests could never pass the base.
	var base baseOutcome
	if ws.Checkout != nil && job.Run.Role == "author" && !ws.Checker && (sandbox != nil || d.baseTests != nil) && SetupWanted(ws) {
		base = d.testBase(runCtx, ws, sandbox, started.Add(d.cfg.Timeout), job.Run.PackageID, setupFailed)
		buf.addEvents(noticeEvents(time.Now(), base.notes...))
	}

	buf.breaker.AgentStarts(time.Now())
	launch := LaunchFor(runtime, job.Run, ws, sandbox)
	var spawned *SpawnReceipt
	// A stop freezes the run and reads out/ into the daemon's memory while it is frozen; that
	// capture is then the run's only output, and nothing on disk is read again.
	var frozen *Captured
	var snapshotErr error
	snapshot := func() {
		c, err := ws.CaptureRun(ws.Out, MaxOutputFile, MaxOutputTotal)
		frozen, snapshotErr = c, err
		if err == nil && frozen == nil {
			frozen = &Captured{Raw: map[string][]byte{}}
		}
	}
	// Only a Codex preflight finds switches; every other runtime's list is empty.
	ws.CodexSwitchedOff = d.switchedOff(runtime)
	cmd, err := Command(runtime, job.Run, ws, sandbox, d.sandboxPaths(ws))
	if ws.RunHome != "" {
		defer os.RemoveAll(ws.RunHome)
	}
	if ws.IsolatedLoginHome != "" {
		defer os.RemoveAll(ws.IsolatedLoginHome)
		// Deferred after the removal, so it runs first: a rotated token is kept.
		defer func() {
			if err := ws.SaveRefreshedCredential(); err != nil {
				slog.Warn("could not save the refreshed sign-in", "error", err)
			}
		}()
	}
	// Nothing starts once the lease has ended (or anything else stopped the run) during preparation.
	if err == nil && held.Err() != nil {
		err = context.Cause(held)
	}
	if err == nil && base.stop != "" {
		err = errBaseline{why: base.stop}
	}
	var launched *Digest
	var verified *VerifiedLaunch
	if err == nil && cmd != nil && a.SandboxRequired() {
		// Launch by digest (specification 21): the exact file the pin (or, unpinned, the last probe)
		// names, checked again now and executed from the descriptor whose bytes were hashed.
		v, verr := VerifyLaunch(runtime, job.RuntimePin, d.probedArtifact(runtime))
		if verr != nil {
			err = verr
			if job.RuntimePin == nil {
				// Not offered again until the next scheduled probe requalifies it; nothing runs now.
				d.markNotReady(runtime, verr.Error())
			}
		} else if qerr := d.preflightedArtifact(runtime, v.Digest, ws.CodexSwitchedOff); qerr != nil {
			// The sandbox preflight (login, Codex features) passed for a different artifact, or for
			// none: the launched one has not been checked on this host.
			v.Close()
			err = qerr
		} else {
			// The child inherits the open descriptor; the daemon's copy closes once the run ends.
			verified = v
			defer verified.Close()
			verified.Apply(cmd)
			launched = &verified.Digest
		}
	}
	var (
		ef         *EgressFilter
		egressLane = runEgressLane(job.Run.Role, job.Package)
	)
	if err == nil && !ws.Checker {
		if ef, err = wireEgressFilter(runtime, egressLane, cmd, ws, sandbox); ef != nil {
			defer ef.Close()
		}
	}
	var (
		deliverableBefore string
		cwdBefore         map[string]string
		checkerReady      bool
		admittedArgs      []string
	)
	if err == nil && ws.Checker {
		var herr error
		deliverableBefore, herr = TreeDigest(ws.Deliverables)
		if herr != nil {
			err = fmt.Errorf("the deliverable tree could not be hashed, so the check cannot count: %w", herr)
		}
		if err == nil {
			cwdBefore, herr = snapWorkspace(ws.Dir)
			if herr != nil {
				err = fmt.Errorf("the checker workspace could not be hashed, so the check cannot count: %w", herr)
			}
		}
		if err == nil && verified != nil {
			ws.VerifiedPath = verified.Path
		}
		if err == nil {
			ws.CheckerRuntime = a.ID()
			ws.LoginRoot = checkerLoginRoot(a, ws)
			sum, herr := hashProtected(ws.LoginRoot)
			if herr != nil {
				err = fmt.Errorf("the login directory could not be hashed, so the check cannot count: %w", herr)
			} else {
				ws.LoginDigest = sum
			}
		}
		if err == nil && cmd != nil {
			if aerr := CheckerAdmissionJob(job, cmd, launched); aerr != nil {
				err = aerr
			} else {
				admittedArgs = slices.Clone(cmd.Args)
			}
		}
		if err == nil && cmd != nil {
			if merr := applyCheckerMount(cmd, ws); merr != nil {
				err = merr
			}
		}
		// Last, on the admitted and mounted command (see wireEgressFilter).
		if err == nil {
			if ef, err = wireEgressFilter(runtime, egressLane, cmd, ws, sandbox); ef != nil {
				defer ef.Close()
			}
		}
		if ws.LoginDisposable != "" {
			defer os.RemoveAll(ws.LoginDisposable)
		}
		if ws.CheckerTmp != "" {
			defer os.RemoveAll(ws.CheckerTmp)
		}
		if ws.Seccomp != nil {
			defer ws.Seccomp.Close()
		}
		checkerReady = err == nil
	}
	if err == nil {
		if cmd == nil {
			err = copyRunOutputs(runCtx, a, job.Run, ws, buf)
		} else {
			unit := UnitName(d.ns, job.Run.ID, job.Run.Generation)
			d.container.Wrap(cmd, unit)
			err = Execute(runCtx, cmd, buf.add, ExecHooks{
				Timings:  d.timings(),
				Snapshot: snapshot,
				// At the moment of the start: the run must still be wanted, its lease must not have
				// ended, and the runtime's guard must still hold.
				BeforeStart: func() error {
					// runCtx carries the timeout as well as every stop.
					if runCtx.Err() != nil {
						return context.Cause(runCtx)
					}
					if !time.Now().Before(lease.deadline()) {
						return errOutOfContact
					}
					if err := ws.beforeStartCheck(); err != nil {
						return err
					}
					return verified.Ready()
				},
				Started: func(pid int) (*SpawnReceipt, error) {
					u, lerr := d.container.Locate(pid, unit)
					if lerr != nil {
						// Not seen in its scope: end whatever the scope holds, by name.
						return &SpawnReceipt{Containment: d.container.Mode, Unit: unit, PGID: pid,
							Cgroup: filepath.Join(d.container.ScopeParent, unit+".scope")}, lerr
					}
					r, rerr := NewReceipt(job.Run.ID, job.Claim.Token, pid, max(job.Run.Generation, 1), u)
					if errors.Is(rerr, ErrNoIdentity) {
						d.log.Warn("no process identity on this platform; ending the launch", "run", job.Run.ID)
						if u.Mode == ContainCgroup {
							return &SpawnReceipt{Containment: u.Mode, Unit: u.Name, Cgroup: u.Cgroup, PGID: pid}, rerr
						}
						return nil, nil
					}
					if rerr != nil {
						return &SpawnReceipt{Containment: u.Mode, Unit: u.Name, Cgroup: u.Cgroup, PGID: pid}, rerr
					}
					// Fail closed: a run whose receipt is not durable could outlive this daemon unowned,
					// so the whole located unit is stopped.
					if perr := d.receipts.Put(r); perr != nil {
						return &r, perr
					}
					// Fail closed: a run not proven to execute the verified bytes is stopped whole.
					// A checker is bubblewrap around that binary, and the Grok bridge starts Grok in a
					// sandbox of its own; for both a descendant is what must match.
					confirm := verified.Confirm
					if ws.Checker || bridgeExeIndex(cmd.Args) > 0 {
						confirm = verified.ConfirmSandbox
					}
					if cerr := confirm(pid); cerr != nil {
						return &r, cerr
					}
					buf.setReceipt(r.Wire())
					spawned = &r
					return &r, nil
				}})
		}
	}
	// The process is gone: nothing can settle it any more.
	stopSettle()
	// Said only when the settle is what ended the run, not when the process exited at the same moment.
	settled := errors.Is(err, errSettled)
	if settled {
		d.log.Warn("runtime did not exit after reporting the end of its turn; its processes were ended", "run", job.Run.ID, "after", d.cfg.SettleAfter)
		buf.addEvents([]Event{{Kind: EvNotice, At: time.Now().UTC().Format(time.RFC3339Nano),
			Text: fmt.Sprintf("The runtime reported the end of its turn but did not exit within %s; the daemon ended its processes.", d.cfg.SettleAfter)}})
		if !buf.endedFailed() {
			err = nil
		}
	}
	if err == nil {
		err = turnFailure(a, buf)
	}
	// The run's error in words: the daemon's own text, then what the agent CLI said about why its
	// turn failed (rate limit, sign-in, refusal, context), when it said something usable.
	runErr := ""
	if err != nil {
		runErr = failText(err)
		if why, ok := turnErrorFor(err, buf); ok {
			runErr += ". " + why.Words()
		}
	}
	stopFlush()
	<-flushed
	// The flush loop has stopped; finish reading the hook file from where it left off.
	buf.addEvents(hooks.next(time.Now()))
	exit := Event{Kind: EvExit, At: time.Now().UTC().Format(time.RFC3339Nano), Text: "exited"}
	if settled {
		exit.Text = "ended by the daemon after the end of its turn"
	}
	if err != nil {
		exit.Text = runErr
	}
	buf.addEvents([]Event{exit})
	// The final flush is bounded: an unresponsive control plane must not hold the completion back,
	// and whatever is not delivered goes with it.
	finalCtx, cancelFinal := context.WithTimeout(context.Background(), finalFlushWait)
	defer cancelFinal()
	for {
		batch, ok := buf.take()
		if !ok {
			break
		}
		batch.ClaimToken = job.Claim.Token
		if _, lerr := d.client.Log(finalCtx, job.Run.ID, batch); lerr != nil {
			buf.putBack(batch.Lines)
			buf.putBackEvents(batch.Events)
			d.log.Warn("log upload failed; its events go with the completion", "run", job.Run.ID, "err", lerr)
			break
		}
		buf.sent(batch)
	}
	if errors.Is(err, ErrUncontained) {
		return Completion{}, err
	}
	// The agent's process is gone. Stop the filter, then put what it saw on the run's chain, ahead
	// of the completion. This runs for a run that succeeded, failed or was stopped.
	//
	// The rule: a record describes the connections of a process, so an author or checker run sends one
	// if and only if its agent process was started. A run refused or failed before the launch (runtime
	// unavailable, policy, preflight or checkout refusal, a filter that could not start, a lane
	// that refused to run) sends none: its completion error says why it did not start. A run with
	// no command (a routine inside the daemon) has no process and sends none. The record says
	// filter-off when the process ran with the filter switched off by configuration.
	var egressErr error
	triedToLeave := 0 // connections refused on the lane whose work stays on this computer
	if recordsEgress(job.Run.Role) && cmd != nil && cmd.Process != nil {
		rec := EgressLedger{}.WireRecord(EgressCoverageFilterOff, egressLane)
		if ef != nil {
			rec = ef.Stop().WireRecord(EgressCoverageProxyHonouring, egressLane)
			if egressLane == laneLocalOnly {
				triedToLeave = len(rec.Connections) + int(rec.NotItemised) // its allowlist is empty, so every one was refused
			}
		}
		// Bounded like the final log upload: an unresponsive control plane must not hold the
		// completion back, tries and pauses together.
		sendCtx, cancelSend := context.WithTimeout(context.Background(), finalFlushWait)
		egressErr = d.sendEgress(sendCtx, job, rec)
		cancelSend()
	}

	comp := Completion{Status: "succeeded", Outputs: []NamedFile{}}
	var finalEvents []Event
	switch {
	// No command, or one that never started: exec sets Process only once a process exists, so a
	// run refused before its start (a failed pre-start check) reports that nothing ran. Without
	// this, the control plane cannot tell it from a lost process and holds it as outcome unknown.
	case cmd == nil, cmd.Process == nil:
		comp.Containment = "none"
	case spawned != nil:
		w := spawned.Wire()
		comp.Receipt, comp.Containment = &w, spawned.Containment
	}
	if err != nil {
		comp.Status, comp.Error, comp.FailureKind = "failed", runErr, runFailKind(err, buf)
		if errors.Is(err, errStopped) {
			comp.Status = "stopped"
		}
	}
	// A record that could not be put on the chain means the run cannot be shown to have stayed
	// inside what it was allowed, so a run that would have succeeded fails with the reason. A check
	// that fails here gives no verdict and is not attested (below).
	if egressErr != nil {
		msg := "the record of what the run connected to could not be delivered to the control plane: " + egressErr.Error()
		if comp.Status == "succeeded" {
			comp.Status, comp.Error = "failed", msg
		} else {
			comp.Error = strings.TrimSpace(comp.Error + "; " + msg)
		}
	}
	// Work on the local-only lane stays on this computer. The filter refused the connection, and a run
	// that tried one fails closed: it is not accepted as work that stayed. A check gives no verdict.
	if triedToLeave > 0 {
		msg := fmt.Sprintf("this run's data lane keeps its work on this computer, and the run tried to connect out %d time(s); each was refused and is in its egress record", triedToLeave)
		if comp.Status == "succeeded" {
			comp.Status, comp.Error = "failed", msg
		} else {
			comp.Error = strings.TrimSpace(comp.Error + "; " + msg)
		}
	}
	// The project's tests, once, outside the agent, before the checkout is read again: so the
	// custody check after the run covers the test run too. Only for an author that finished in a
	// checkout under a sandbox (the fake runtime has none) and did not stop to ask a question.
	if comp.Status == "succeeded" && ws.Checkout != nil && job.Run.Role == "author" && !ws.Checker && (sandbox != nil || d.tests != nil) && !asked(ws) {
		tr := withBaseline(d.runProjectTests(ctx, held, job, lease, ws, sandbox, started), base.rec, base.cached)
		text := "This project names no test command (a test script in package.json, go.mod, Cargo.toml or pytest settings), so there were no tests to run."
		if tr.Outcome != "" {
			comp.Tests = &tr
			text = testsLine(tr, base.keptAt)
		}
		finalEvents = append(finalEvents, Event{Kind: EvNotice, At: time.Now().UTC().Format(time.RFC3339Nano), Text: clipText(text)})
	}
	// A bound checkout is read again now that the run's processes are gone. The trace carries what
	// was found; a checkout that is not the bound one (other than by commits on the bound branch)
	// fails the run.
	var checkoutFinal *CheckoutObserved
	if ws.Checkout != nil {
		obs, cerr := checkoutAfterRun(ws.Checkout)
		checkoutFinal = obs
		if cerr != nil {
			if comp.Status == "succeeded" {
				comp.Status, comp.Error = "failed", "checkout check after the run: "+cerr.Error()
			} else {
				comp.Error = strings.TrimSpace(comp.Error + "; checkout check after the run: " + cerr.Error())
			}
		}
	}
	// After a stop, the capture taken while frozen is the run's only output.
	if snapshotErr != nil {
		comp.Status, comp.Error = "failed", "outputs could not be snapshot when the run was stopped: "+snapshotErr.Error()
	}
	captured := frozen
	if captured == nil && snapshotErr == nil {
		c, cerr := ws.CaptureRun(ws.Out, MaxOutputFile, MaxOutputTotal)
		if cerr != nil {
			comp.Status, comp.Error = "failed", "collect outputs: "+cerr.Error()
		}
		captured = c
	}
	// An author in a checkout just edits files: the daemon takes its changes from the checkout with
	// git, so a run never fails for a missing or wrong hand-written patch. Only once the checkout's
	// identity was confirmed after the run, so the patch is read from the checkout that was bound.
	if captured != nil && ws.Checkout != nil && job.Run.Role == "author" && checkoutFinal != nil && comp.Status == "succeeded" {
		patch, perr := worktreePatch(context.Background(), ws.Checkout, MaxOutputFile)
		if perr != nil {
			comp.Status, comp.Error = "failed", "read the author's changes from the checkout: "+perr.Error()
		} else if note := withWorktreePatch(captured, patch); note != "" {
			finalEvents = append(finalEvents, policyEvent(time.Now(), note))
		}
		if ev, held := firewallNotice(patch, time.Now()); held {
			finalEvents = append(finalEvents, ev)
		}
		// New packages and hidden characters get one quiet line; the run still finishes.
		if ev, noticed := patchScanNotice(patch, time.Now()); noticed {
			finalEvents = append(finalEvents, ev)
		}
	}
	// The kind names the run's own error. A check after the run that changed the failure (the
	// checkout, the outputs) leaves no kind, so the control plane never retries on a stale reason.
	if err != nil && comp.Error != runErr {
		comp.FailureKind = ""
	}
	var outArts []Artifact
	if captured != nil {
		if captured.Files != nil {
			comp.Outputs = captured.Files
		}
		outArts = captured.Arts
	}
	if outArts == nil {
		outArts = []Artifact{}
	}
	if inArts == nil {
		inArts = []Artifact{}
	}
	attach := func(name string) json.RawMessage {
		if captured == nil {
			return nil
		}
		b, ok := captured.Raw[name]
		if !ok || !json.Valid(b) {
			return nil
		}
		return b
	}
	switch job.Run.Role {
	case "intake":
		comp.Package = attach("package.json")
	case "pre-check":
		comp.Verification = attach("verification.json")
	}
	if ws.Checker && !checkerReady {
		finalEvents = append(finalEvents, checkerBlockedNotice(err, time.Now()))
	}
	if checkerReady {
		buf.addPostRunModels(a, ws)
		result := settleChecker(ws, deliverableBefore, cwdBefore, time.Now())
		if result.Counts && comp.Status == "succeeded" {
			if perr := ObservedModelsAllowed(job.Run, job.RuntimePin, packageGrade(job.Package), buf.observedModels()); perr != nil {
				result.Counts = false
				result.Error = perr.Error()
				result.Verification = nil
			}
		}
		if result.Counts && comp.Status == "succeeded" {
			if launched == nil {
				result.Counts = false
				result.Error = "the check has no executable digest, so it cannot count"
				result.Verification = nil
			} else if att, aerr := BuildCheckerAttestation(job, admittedArgs, *launched, ws.Deliverables, deliverableBefore, result.After, buf.observedModels(), result.Verification, result.Criterion, result.EvidenceArts); aerr != nil {
				result.Counts = false
				result.Error = aerr.Error()
				result.Verification = nil
			} else {
				comp.Attestation = &att
			}
		}
		finalEvents = append(finalEvents, result.Events...)
		if !result.Counts || comp.Status != "succeeded" {
			comp.Verification = nil
			if comp.Status == "succeeded" {
				comp.Status = "failed"
			}
			if result.Error != "" {
				if comp.Error != "" {
					comp.Error += "; "
				}
				comp.Error += result.Error
			}
		} else {
			comp.Verification = result.Verification
			comp.Outputs = []NamedFile{{
				Name:          "verification.json",
				ContentBase64: base64.StdEncoding.EncodeToString(result.Verification),
			}}
			outArts = []Artifact{{
				Path:   "verification.json",
				Digest: Digest{Algorithm: "sha256", Value: sha256Hex(result.Verification)},
			}}
			if len(result.Criterion) > 0 {
				comp.Outputs = append(comp.Outputs, NamedFile{
					Name:          "criterion-results.json",
					ContentBase64: base64.StdEncoding.EncodeToString(result.Criterion),
				})
				outArts = append(outArts, Artifact{
					Path:   "criterion-results.json",
					Digest: Digest{Algorithm: "sha256", Value: sha256Hex(result.Criterion)},
				})
			}
			comp.Outputs = append(comp.Outputs, result.Evidence...)
			outArts = append(outArts, result.EvidenceArts...)
		}
	}
	bin := runtime
	// Never run the executable again for its version: it may no longer be what was verified.
	// The fake runtime records the daemon version, as it did before the registry.
	version := d.cfg.Version
	if a.SandboxRequired() {
		version = d.verifiedVersion(runtime, launched, job.RuntimePin)
	}
	comp.Trace = &ExecutionTrace{
		SchemaVersion:   "0.1.0",
		RunID:           job.Run.ID,
		PackageID:       job.Run.PackageID,
		PackageRevision: job.Run.PackageRevision,
		AgentBaseline:   job.Run.AgentBaseline,
		Tool:            ToolRef{Name: bin, Version: version, Digest: launched},
		Inputs:          inArts,
		Outputs:         outArts,
		StartedAt:       started.Format(time.RFC3339),
		FinishedAt:      time.Now().UTC().Format(time.RFC3339),
		RuntimeMode:     launch.Mode,
		RequestedModel:  launch.RequestedModel,
		ReportedModel:   buf.reportedModel(),
		PermissionMode:  launch.PermissionMode,
		AllowedTools:    launch.AllowedTools,
		Sandbox:         launch.Sandbox,
		Checkout:        ws.Checkout,
		CheckoutFinal:   checkoutFinal,
	}
	comp.Events, comp.EventsFrom = buf.leftEvents(finalEvents...)
	return comp, nil
}

// runProjectTests runs the checkout's tests within what is left of the run's time limit (at most
// TestTimeout), keeping the run's lease with heartbeats meanwhile. A stop from the owner, or a lost
// lease, ends the tests and they are reported as not run.
func (d *Daemon) runProjectTests(ctx, held context.Context, job *Job, lease *leaseClock, ws *Workspace, sandbox *SandboxPolicy, started time.Time) TestRun {
	if cause := context.Cause(held); cause != nil && !errors.Is(cause, errSettled) {
		return notRun("the run was stopped before the tests started.", nil)
	}
	if !SetupWanted(ws) {
		return notRun("setup is off for this project, so the packages the tests need were not installed.", nil)
	}
	limit := min(TestTimeout, time.Until(started.Add(d.cfg.Timeout)))
	tctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	stopBeat := d.heartbeatWhile(job, lease, stop, "Running the project's tests")
	defer stopBeat()
	return d.fencedTests(tctx, ws, sandbox, limit, d.tests)
}

// asked reports whether the author stopped to ask the person a question (QUESTION.json in out/),
// so its work is not finished and there is nothing to test yet.
func asked(ws *Workspace) bool {
	fi, err := os.Lstat(filepath.Join(ws.Out, "QUESTION.json"))
	return err == nil && fi.Mode().IsRegular()
}

// maxHookRead bounds one read of the permission hook file, and so the size of one record.
const maxHookRead = 1 << 20

// hookTail follows the permission hook file: the flush loop reads it while the run works and the
// final drain continues from the same place, so no request is reported twice or missed.
type hookTail struct {
	path     string
	offset   int64
	skipping bool // inside a record larger than maxHookRead, discarding to its end
}

// next returns whole lines appended since the last call, and the events they report. A partial
// last line waits for the next call. A record larger than maxHookRead is skipped to its end with a
// notice, so one oversized request cannot stop every later one from being read.
func (h *hookTail) next(now time.Time) []Event {
	if h == nil || h.path == "" {
		return nil
	}
	f, err := os.Open(h.path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var out []Event
	for {
		if _, err := f.Seek(h.offset, io.SeekStart); err != nil {
			return out
		}
		b, err := io.ReadAll(io.LimitReader(f, maxHookRead))
		if err != nil || len(b) == 0 {
			return out
		}
		if h.skipping {
			i := bytes.IndexByte(b, '\n')
			if i < 0 {
				h.offset += int64(len(b))
				continue
			}
			h.offset += int64(i + 1)
			h.skipping = false
			continue
		}
		end := bytes.LastIndexByte(b, '\n')
		if end < 0 {
			if len(b) < maxHookRead {
				return out // a record still being written
			}
			h.offset += int64(len(b))
			h.skipping = true
			out = append(out, Event{Kind: EvNotice, At: now.UTC().Format(time.RFC3339Nano),
				Text: "A permission request was too large to read and was skipped."})
			continue
		}
		h.offset += int64(end + 1)
		out = append(out, PermissionEvents(b[:end+1], now)...)
		if len(b) < maxHookRead {
			return out
		}
	}
}
