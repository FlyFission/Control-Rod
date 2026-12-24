package governance

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// PrivacyMode controls what payload information the Flight Recorder persists.
type PrivacyMode string

const (
	// PrivacyMetadataOnly never persists raw prompt, diff, or output bodies; only SHA-256 digests and byte lengths.
	PrivacyMetadataOnly PrivacyMode = "metadata-only"
	// PrivacyContentMasked retains redacted forensic bodies after deterministic secret scrubbing.
	PrivacyContentMasked PrivacyMode = "content-masked"
)

// Valid reports whether p is a recognized Flight Recorder privacy mode.
func (p PrivacyMode) Valid() bool {
	return p == PrivacyMetadataOnly || p == PrivacyContentMasked
}

// EventKind identifies the structured type of a Flight Recorder event.
type EventKind string

const (
	EventSessionStart  EventKind = "session_start"
	EventToolCall      EventKind = "tool_call"
	EventFileTouch     EventKind = "file_touch"
	EventEgressAttempt EventKind = "egress_attempt"
	EventEgressBlocked EventKind = "egress_blocked"
	EventDriftTrip     EventKind = "drift_trip"
	EventFirewallHold  EventKind = "firewall_hold"
	EventOverlayResult EventKind = "overlay_result"
	EventDecision      EventKind = "decision"
	EventSCRAM         EventKind = "scram"
	EventSpillagePurge EventKind = "spillage_purge"
	EventSessionEnd    EventKind = "session_end"
)

// Valid reports whether k is a canonical Flight Recorder event kind.
func (k EventKind) Valid() bool {
	switch k {
	case EventSessionStart,
		EventToolCall,
		EventFileTouch,
		EventEgressAttempt,
		EventEgressBlocked,
		EventDriftTrip,
		EventFirewallHold,
		EventOverlayResult,
		EventDecision,
		EventSCRAM,
		EventSpillagePurge,
		EventSessionEnd:
		return true
	default:
		return false
	}
}

// GenesisHash is the fixed prev_hash of sequence 1 in a Flight Recorder chain.
const GenesisHash = "sha256:0000000000000000000000000000000000000000000000000000000000000000"

// SpillageTombstoneStatus is the canonical tombstone marker for purged spillage artifacts.
const SpillageTombstoneStatus = "PURGED_SPILLAGE"

// FlightEvent is a single tamper-evident, hash-chained Flight Recorder entry.
type FlightEvent struct {
	Seq           uint64         `json:"seq"`
	Timestamp     string         `json:"timestamp"`
	PrevHash      string         `json:"prev_hash"`
	EventHash     string         `json:"event_hash"`
	PrivacyMode   PrivacyMode    `json:"privacy_mode"`
	SessionID     string         `json:"session_id"`
	Actor         string         `json:"actor"`
	Runtime       string         `json:"runtime"`
	Model         string         `json:"model"`
	RuntimeSHA256 string         `json:"runtime_sha256"`
	Repo          string         `json:"repo"`
	Branch        string         `json:"branch"`
	DataLane      string         `json:"data_lane"`
	Kind          EventKind      `json:"kind"`
	CRGOControls  []string       `json:"crgo_controls,omitempty"`
	Detail        map[string]any `json:"detail,omitempty"`
}

// FlightRecorderConfig configures an append-only Flight Recorder log outside agent workspaces.
type FlightRecorderConfig struct {
	Path           string
	PrivacyMode    PrivacyMode
	WorkspaceRoots []string
	Now            func() time.Time
}

// FlightRecorder appends tamper-evident, hash-chained JSONL events to a restricted file.
type FlightRecorder struct {
	mu          sync.Mutex
	path        string
	privacyMode PrivacyMode
	nowFn       func() time.Time
	lastSeq     uint64
	lastHash    string
	lastFile    os.FileInfo // identity and size of the last verified or committed log
	lastAnchor  *headAnchor // nil for a legacy or empty log without an anchor
}

// ChainVerification summarizes offline verification of a Flight Recorder JSONL file.
type ChainVerification struct {
	Valid              bool   `json:"valid"`
	Path               string `json:"path"`
	EventCount         int    `json:"event_count"`
	FirstSeq           uint64 `json:"first_seq"`
	LastSeq            uint64 `json:"last_seq"`
	HeadHash           string `json:"head_hash"`
	SpillageTombstones int    `json:"spillage_tombstones"`
	FailedLine         int    `json:"failed_line,omitempty"`
	FailedSeq          uint64 `json:"failed_seq,omitempty"`
	FailureReason      string `json:"failure_reason,omitempty"`
	// Anchored is true when the log's head file was found and the log reaches the head it records.
	Anchored bool          `json:"anchored"`
	Events   []FlightEvent `json:"-"`
}

// headAnchor is the log's last sequence and hash, kept beside it (<log>.head) and rewritten after every
// append. Lines cut from the end of the log, or the whole log emptied or deleted, then no longer match
// it. Someone who can rewrite both files can still cut both; the anchor only stops a cut that leaves
// the head behind.
type headAnchor struct {
	LastSeq  uint64 `json:"last_seq"`
	HeadHash string `json:"head_hash"`
}

func anchorPath(logPath string) string { return logPath + ".head" }

// readAnchor returns the head file's record, nil when there is none.
func readAnchor(logPath string) (*headAnchor, error) {
	p := anchorPath(logPath)
	info, err := os.Lstat(p)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("flight recorder head file %q is not a regular file", p)
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var a headAnchor
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, fmt.Errorf("flight recorder head file %q: %w", p, err)
	}
	return &a, nil
}

// writeAnchor replaces the head file atomically.
func writeAnchor(logPath string, a headAnchor) error {
	raw, err := json.Marshal(a)
	if err != nil {
		return err
	}
	tmp := anchorPath(logPath) + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(raw, '\n')); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, anchorPath(logPath))
}

// SpillagePurgeRequest describes a local spillage containment and cryptographic tombstone operation.
type SpillagePurgeRequest struct {
	SpillageID        string
	SessionID         string
	Actor             string
	Runtime           string
	Model             string
	RuntimeSHA256     string
	Repo              string
	Branch            string
	DataLane          string
	Reason            string
	PurgedByDaemon    string
	TargetPaths       []string
	AllowedPurgeRoots []string
	Now               time.Time
}

// PurgedArtifactRecord records pre-purge digest and final purge status for a targeted path.
type PurgedArtifactRecord struct {
	Path           string `json:"path"`
	OriginalSHA256 string `json:"original_sha256,omitempty"`
	Bytes          int64  `json:"bytes"`
	Status         string `json:"status"`
}

// ExposureManifest enumerates the observed local and external blast radius prior to purge.
type ExposureManifest struct {
	Schema               string                 `json:"schema"`
	SpillageID           string                 `json:"spillage_id"`
	GeneratedAt          string                 `json:"generated_at"`
	FlightLogPath        string                 `json:"flight_log_path"`
	DataLane             string                 `json:"data_lane"`
	PrivacyMode          PrivacyMode            `json:"privacy_mode"`
	ExposedSessions      []string               `json:"exposed_sessions"`
	TouchedFiles         []string               `json:"touched_files"`
	ContactedEndpoints   []string               `json:"contacted_endpoints"`
	BlockedEndpoints     []string               `json:"blocked_endpoints"`
	ModelsUsed           []string               `json:"models_used"`
	BlindSpots           []string               `json:"blind_spots"`
	PurgedArtifacts      []PurgedArtifactRecord `json:"purged_artifacts"`
	ManifestDigestSHA256 string                 `json:"manifest_digest_sha256"`
}

// SpillageTombstone is embedded in the chained spillage_purge event to preserve chain integrity.
type SpillageTombstone struct {
	Status                 string            `json:"status"`
	SpillageID             string            `json:"spillage_id"`
	Reason                 string            `json:"reason"`
	OriginalDigests        map[string]string `json:"original_digests"`
	PurgedAt               string            `json:"purged_at"`
	PurgedByDaemon         string            `json:"purged_by_daemon"`
	AuthorizationEventSeq  uint64            `json:"authorization_event_seq"`
	ExposureManifestDigest string            `json:"exposure_manifest_digest"`
}

// SpillagePurgeResult returns the chained tombstone event and exposure manifest.
type SpillagePurgeResult struct {
	Tombstone        SpillageTombstone `json:"tombstone"`
	ExposureManifest ExposureManifest  `json:"exposure_manifest"`
	Event            FlightEvent       `json:"event"`
}

// OpenFlightRecorder initializes or resumes a FlightRecorder at cfg.Path with 0700 dir / 0600 file perms.
// It fails closed if cfg.Path lies inside any configured WorkspaceRoots or if an existing chain fails verification.
func OpenFlightRecorder(cfg FlightRecorderConfig) (*FlightRecorder, error) {
	if strings.TrimSpace(cfg.Path) == "" {
		return nil, errors.New("governance: flight recorder path is required")
	}
	if cfg.PrivacyMode == "" {
		cfg.PrivacyMode = PrivacyMetadataOnly
	}
	if !cfg.PrivacyMode.Valid() {
		return nil, fmt.Errorf("governance: invalid privacy mode %q", cfg.PrivacyMode)
	}

	absPath, err := filepath.Abs(cfg.Path)
	if err != nil {
		return nil, fmt.Errorf("governance: resolve flight recorder path: %w", err)
	}
	for _, ws := range cfg.WorkspaceRoots {
		if strings.TrimSpace(ws) == "" {
			continue
		}
		inside, err := isPathInsideRoot(absPath, ws)
		if err != nil {
			return nil, fmt.Errorf("governance: check workspace boundary %q: %w", ws, err)
		}
		if inside {
			return nil, fmt.Errorf("governance: flight recorder path %q must be outside agent workspace %q", absPath, ws)
		}
	}

	dir := filepath.Dir(absPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("governance: create flight recorder directory: %w", err)
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		return nil, fmt.Errorf("governance: chmod flight recorder directory: %w", err)
	}

	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}

	fr := &FlightRecorder{
		path:        absPath,
		privacyMode: cfg.PrivacyMode,
		nowFn:       nowFn,
		lastSeq:     0,
		lastHash:    GenesisHash,
	}

	_, err = os.Lstat(absPath)
	if errors.Is(err, os.ErrNotExist) {
		// A missing log whose head file records entries was deleted, not never written.
		if a, aerr := readAnchor(absPath); aerr != nil || (a != nil && a.LastSeq > 0) {
			return nil, fmt.Errorf("governance: refuse to open flight recorder %q: the log is gone but its head file records entries", absPath)
		}
		f, createErr := os.OpenFile(absPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
		if createErr != nil {
			return nil, fmt.Errorf("governance: create flight recorder file: %w", createErr)
		}
		if closeErr := f.Close(); closeErr != nil {
			return nil, fmt.Errorf("governance: close new flight recorder file: %w", closeErr)
		}
	} else if err != nil {
		return nil, fmt.Errorf("governance: stat flight recorder file: %w", err)
	}

	f, info, err := openLockedFlightLog(absPath, true)
	if err != nil {
		return nil, err
	}
	defer closeLockedFlightLog(f)
	if err := os.Chmod(absPath, 0o600); err != nil {
		return nil, fmt.Errorf("governance: chmod flight recorder file: %w", err)
	}
	ver, err := verifyChainLocked(absPath, f)
	if err != nil {
		return nil, fmt.Errorf("governance: refuse to open tampered flight recorder: %w", err)
	}
	fr.lastSeq = ver.LastSeq
	fr.lastHash = ver.HeadHash
	fr.lastFile = info
	fr.lastAnchor, err = readAnchor(absPath)
	if err != nil {
		return nil, fmt.Errorf("governance: read flight recorder head: %w", err)
	}

	return fr, nil
}

// Path returns the absolute path of the Flight Recorder JSONL log.
func (fr *FlightRecorder) Path() string {
	return fr.path
}

// PrivacyMode returns the active privacy mode.
func (fr *FlightRecorder) PrivacyMode() PrivacyMode {
	return fr.privacyMode
}

// Append sanitizes event according to the configured privacy mode, links its hash chain,
// and appends it durably as a single canonical JSON line.
func (fr *FlightRecorder) Append(ev FlightEvent) (FlightEvent, error) {
	fr.mu.Lock()
	defer fr.mu.Unlock()
	f, err := fr.openForAppend()
	if err != nil {
		return FlightEvent{}, err
	}
	defer closeLockedFlightLog(f)
	return fr.appendLocked(f, ev)
}

// openForAppend obtains the same exclusive lock used by all cooperating writers.
// Refuse a stale instance instead of writing another event from its cached head.
func (fr *FlightRecorder) openForAppend() (*os.File, error) {
	f, info, err := openLockedFlightLog(fr.path, true)
	if err != nil {
		return nil, err
	}
	if fr.lastFile == nil || !os.SameFile(fr.lastFile, info) || fr.lastFile.Size() != info.Size() {
		closeLockedFlightLog(f)
		return nil, fmt.Errorf("governance: flight recorder changed since last verified write; reopen %q before appending", fr.path)
	}
	anchor, err := readAnchor(fr.path)
	if err != nil || !sameFlightAnchor(fr.lastAnchor, anchor) {
		closeLockedFlightLog(f)
		return nil, fmt.Errorf("governance: flight recorder head changed since last verified write; reopen %q before appending", fr.path)
	}
	return f, nil
}

func sameFlightAnchor(a, b *headAnchor) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func (fr *FlightRecorder) appendLocked(f *os.File, ev FlightEvent) (FlightEvent, error) {
	if !ev.Kind.Valid() {
		return FlightEvent{}, fmt.Errorf("governance: invalid flight event kind %q", ev.Kind)
	}
	if strings.TrimSpace(ev.SessionID) == "" {
		return FlightEvent{}, errors.New("governance: flight event session_id is required")
	}
	if strings.TrimSpace(ev.Actor) == "" {
		return FlightEvent{}, errors.New("governance: flight event actor is required")
	}

	ev.Seq = fr.lastSeq + 1
	if strings.TrimSpace(ev.Timestamp) == "" {
		ev.Timestamp = fr.nowFn().UTC().Format(time.RFC3339Nano)
	}
	ev.PrevHash = fr.lastHash
	ev.PrivacyMode = fr.privacyMode
	ev.CRGOControls = sortedUniqueStrings(ev.CRGOControls)
	ev.Detail = sanitizeDetailMap(ev.Detail, fr.privacyMode)
	ev.EventHash = ""

	eventHash, err := computeFlightEventHash(ev)
	if err != nil {
		return FlightEvent{}, fmt.Errorf("governance: hash flight event seq %d: %w", ev.Seq, err)
	}
	ev.EventHash = eventHash

	line, err := canonicalJSONBytes(ev)
	if err != nil {
		return FlightEvent{}, fmt.Errorf("governance: encode flight event seq %d: %w", ev.Seq, err)
	}
	line = append(line, '\n')

	// The same exclusive lock covers the log write, sync and anchor replacement.
	if _, err := f.Seek(0, io.SeekEnd); err != nil {
		return FlightEvent{}, fmt.Errorf("governance: seek flight recorder for append: %w", err)
	}
	if _, err := f.Write(line); err != nil {
		return FlightEvent{}, fmt.Errorf("governance: write flight event seq %d: %w", ev.Seq, err)
	}
	if err := f.Sync(); err != nil {
		return FlightEvent{}, fmt.Errorf("governance: sync flight event seq %d: %w", ev.Seq, err)
	}
	info, err := f.Stat()
	if err != nil {
		return FlightEvent{}, fmt.Errorf("governance: stat committed flight recorder: %w", err)
	}
	anchor := headAnchor{LastSeq: ev.Seq, HeadHash: ev.EventHash}
	if err := writeAnchor(fr.path, anchor); err != nil {
		return FlightEvent{}, fmt.Errorf("governance: write flight recorder head seq %d: %w", ev.Seq, err)
	}
	fr.lastSeq = ev.Seq
	fr.lastHash = ev.EventHash
	fr.lastFile = info
	fr.lastAnchor = &anchor
	return ev, nil
}

// VerifyChain validates the entire hash chain in path, failing closed on any tamper,
// truncation, corrupted JSON line, or non-monotonic sequence number.
func VerifyChain(path string) (*ChainVerification, error) {
	f, _, err := openLockedFlightLog(path, false)
	if err != nil {
		return &ChainVerification{Path: path, HeadHash: GenesisHash, FailureReason: err.Error()}, err
	}
	defer closeLockedFlightLog(f)
	return verifyChainLocked(path, f)
}

// verifyChainLocked reads the anchor and full log while a shared or exclusive
// lock is held. It never ignores a partial line or treats it as a healthy tail.
func verifyChainLocked(path string, f *os.File) (*ChainVerification, error) {
	result := &ChainVerification{
		Valid:    false,
		Path:     path,
		HeadHash: GenesisHash,
	}
	anchor, anchorErr := readAnchor(path)
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		result.FailureReason = err.Error()
		return result, fmt.Errorf("governance: seek flight recorder %q: %w", path, err)
	}

	reader := bufio.NewReader(f)
	expectedSeq := uint64(1)
	expectedPrev := GenesisHash
	lineNo := 0

	for {
		rawLine, readErr := reader.ReadBytes('\n')
		if len(rawLine) == 0 && errors.Is(readErr, io.EOF) {
			break
		}
		lineNo++

		// Detect truncation: every committed JSONL record ends with '\n'.
		if errors.Is(readErr, io.EOF) && !bytes.HasSuffix(rawLine, []byte("\n")) {
			result.FailedLine = lineNo
			result.FailedSeq = expectedSeq
			result.FailureReason = "truncated trailing line without newline"
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		if readErr != nil && !errors.Is(readErr, io.EOF) {
			result.FailedLine = lineNo
			result.FailureReason = fmt.Sprintf("read error: %v", readErr)
			return result, fmt.Errorf("governance: verify chain line %d: %w", lineNo, readErr)
		}

		trimmed := bytes.TrimSuffix(rawLine, []byte("\n"))
		trimmed = bytes.TrimSuffix(trimmed, []byte("\r"))
		if len(trimmed) == 0 {
			result.FailedLine = lineNo
			result.FailedSeq = expectedSeq
			result.FailureReason = "empty line breaks append-only chain"
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}

		var ev FlightEvent
		dec := json.NewDecoder(bytes.NewReader(trimmed))
		dec.DisallowUnknownFields()
		dec.UseNumber()
		if err := dec.Decode(&ev); err != nil {
			result.FailedLine = lineNo
			result.FailedSeq = expectedSeq
			result.FailureReason = fmt.Sprintf("corrupted JSON: %v", err)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		// Reject trailing garbage after first JSON object.
		if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			result.FailedLine = lineNo
			result.FailedSeq = expectedSeq
			result.FailureReason = "trailing data after JSON object"
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}

		if ev.Seq != expectedSeq {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("non-monotonic seq: got %d, want %d", ev.Seq, expectedSeq)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		if ev.PrevHash != expectedPrev {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("prev_hash mismatch at seq %d: got %q, want %q", ev.Seq, ev.PrevHash, expectedPrev)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		if !ev.Kind.Valid() {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("invalid event kind %q", ev.Kind)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		if !ev.PrivacyMode.Valid() {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("invalid privacy_mode %q", ev.PrivacyMode)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}
		if strings.TrimSpace(ev.Timestamp) == "" || strings.TrimSpace(ev.SessionID) == "" || strings.TrimSpace(ev.Actor) == "" {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = "missing required timestamp, session_id, or actor"
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}

		recomputed, err := computeFlightEventHash(ev)
		if err != nil {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("recompute hash failed: %v", err)
			return result, fmt.Errorf("governance: verify chain line %d: %w", lineNo, err)
		}
		if ev.EventHash != recomputed {
			result.FailedLine = lineNo
			result.FailedSeq = ev.Seq
			result.FailureReason = fmt.Sprintf("event_hash tampered at seq %d: got %q, computed %q", ev.Seq, ev.EventHash, recomputed)
			return result, fmt.Errorf("governance: verify chain line %d: %s", lineNo, result.FailureReason)
		}

		if result.EventCount == 0 {
			result.FirstSeq = ev.Seq
		}
		result.EventCount++
		result.LastSeq = ev.Seq
		result.HeadHash = ev.EventHash
		if ev.Kind == EventSpillagePurge {
			if status, ok := ev.Detail["status"].(string); ok && status == SpillageTombstoneStatus {
				result.SpillageTombstones++
			}
		}
		result.Events = append(result.Events, ev)

		expectedSeq++
		expectedPrev = ev.EventHash
	}

	// The log must reach the head its head file records, and the entry at that head must be the one
	// recorded. Fully validated entries past it can result from a crash between the two writes;
	// preserve that recovery behavior. A live cooperating append cannot overlap this read.
	if anchorErr != nil {
		result.FailureReason = anchorErr.Error()
		return result, fmt.Errorf("governance: verify chain %q: %w", path, anchorErr)
	}
	if anchor != nil {
		if anchor.LastSeq > result.LastSeq {
			result.FailureReason = fmt.Sprintf("log ends at seq %d but its head file records seq %d", result.LastSeq, anchor.LastSeq)
			return result, fmt.Errorf("governance: verify chain %q: %s", path, result.FailureReason)
		}
		if anchor.LastSeq > 0 && result.Events[anchor.LastSeq-result.FirstSeq].EventHash != anchor.HeadHash {
			result.FailureReason = fmt.Sprintf("entry seq %d is not the one its head file records", anchor.LastSeq)
			return result, fmt.Errorf("governance: verify chain %q: %s", path, result.FailureReason)
		}
		result.Anchored = true
	}

	result.Valid = true
	return result, nil
}

// SpillagePurge builds an Exposure Manifest from the Flight Recorder, safely purges targeted
// local cache/artifact paths inside AllowedPurgeRoots, and appends a chained PURGED_SPILLAGE tombstone.
func (fr *FlightRecorder) SpillagePurge(req SpillagePurgeRequest) (*SpillagePurgeResult, error) {
	fr.mu.Lock()
	defer fr.mu.Unlock()

	if strings.TrimSpace(req.SpillageID) == "" {
		return nil, errors.New("governance: spillage_id is required")
	}
	if strings.TrimSpace(req.Actor) == "" {
		return nil, errors.New("governance: spillage purge actor is required")
	}
	if strings.TrimSpace(req.Reason) == "" {
		return nil, errors.New("governance: spillage purge reason is required")
	}
	if strings.TrimSpace(req.SessionID) == "" {
		req.SessionID = "spillage:" + req.SpillageID
	}
	if strings.TrimSpace(req.PurgedByDaemon) == "" {
		req.PurgedByDaemon = "local-daemon"
	}
	now := req.Now
	if now.IsZero() {
		now = fr.nowFn().UTC()
	} else {
		now = now.UTC()
	}

	// Hold the exclusive log lock through verification, purge, and tombstone.
	f, err := fr.openForAppend()
	if err != nil {
		return nil, err
	}
	defer closeLockedFlightLog(f)
	// Verify chain before purging so we never mask prior tampering.
	ver, err := verifyChainLocked(fr.path, f)
	if err != nil {
		return nil, fmt.Errorf("governance: refuse spillage purge on invalid chain: %w", err)
	}

	if ver.LastSeq != fr.lastSeq || ver.HeadHash != fr.lastHash {
		return nil, errors.New("governance: refuse spillage purge from stale recorder head; reopen before purging")
	}

	// Validate EVERY target path before deleting anything.
	validatedTargets := make([]string, 0, len(req.TargetPaths))
	if len(req.TargetPaths) > 0 && len(req.AllowedPurgeRoots) == 0 {
		return nil, errors.New("governance: allowed_purge_roots is required when target_paths are specified")
	}
	for _, tp := range req.TargetPaths {
		absTarget, err := validatePurgeTarget(tp, req.AllowedPurgeRoots, fr.path)
		if err != nil {
			return nil, err
		}
		validatedTargets = append(validatedTargets, absTarget)
	}

	// Build Exposure Manifest from recorded events.
	manifest := buildExposureManifest(ver.Events, fr.path, fr.privacyMode, req, now)

	// Hash and securely purge each validated target path.
	originalDigests := make(map[string]string, len(validatedTargets))
	purgedRecords := make([]PurgedArtifactRecord, 0, len(validatedTargets))
	for _, absTarget := range validatedTargets {
		rec, err := purgeLocalPath(absTarget)
		if err != nil {
			return nil, fmt.Errorf("governance: purge %q: %w", absTarget, err)
		}
		purgedRecords = append(purgedRecords, rec)
		if rec.OriginalSHA256 != "" {
			originalDigests[rec.Path] = rec.OriginalSHA256
		}
	}
	manifest.PurgedArtifacts = purgedRecords
	manifest.ManifestDigestSHA256 = ""
	manifestBytes, err := canonicalJSONBytes(manifest)
	if err != nil {
		return nil, fmt.Errorf("governance: marshal exposure manifest: %w", err)
	}
	manifest.ManifestDigestSHA256 = sha256Prefixed(manifestBytes)

	nextSeq := fr.lastSeq + 1
	tombstone := SpillageTombstone{
		Status:                 SpillageTombstoneStatus,
		SpillageID:             req.SpillageID,
		Reason:                 req.Reason,
		OriginalDigests:        originalDigests,
		PurgedAt:               now.Format(time.RFC3339),
		PurgedByDaemon:         req.PurgedByDaemon,
		AuthorizationEventSeq:  nextSeq,
		ExposureManifestDigest: manifest.ManifestDigestSHA256,
	}

	ev, err := fr.appendLocked(f, FlightEvent{
		Timestamp:     now.Format(time.RFC3339Nano),
		SessionID:     req.SessionID,
		Actor:         req.Actor,
		Runtime:       req.Runtime,
		Model:         req.Model,
		RuntimeSHA256: req.RuntimeSHA256,
		Repo:          req.Repo,
		Branch:        req.Branch,
		DataLane:      req.DataLane,
		Kind:          EventSpillagePurge,
		CRGOControls:  []string{"CR-INC-02", "CR-LOG-01"},
		Detail: map[string]any{
			"status":                   SpillageTombstoneStatus,
			"spillage_id":              req.SpillageID,
			"reason":                   req.Reason,
			"purged_at":                tombstone.PurgedAt,
			"purged_by_daemon":         tombstone.PurgedByDaemon,
			"authorization_event_seq":  tombstone.AuthorizationEventSeq,
			"exposure_manifest_digest": manifest.ManifestDigestSHA256,
			"original_digests":         originalDigests,
			"purged_count":             len(purgedRecords),
			"touched_files_count":      len(manifest.TouchedFiles),
			"contacted_endpoints":      manifest.ContactedEndpoints,
		},
	})
	if err != nil {
		return nil, fmt.Errorf("governance: append spillage tombstone event: %w", err)
	}

	return &SpillagePurgeResult{
		Tombstone:        tombstone,
		ExposureManifest: manifest,
		Event:            ev,
	}, nil
}

func buildExposureManifest(events []FlightEvent, logPath string, mode PrivacyMode, req SpillagePurgeRequest, now time.Time) ExposureManifest {
	var sessions, files, contacted, blocked, models []string
	for _, ev := range events {
		if ev.SessionID != "" {
			sessions = append(sessions, ev.SessionID)
		}
		if ev.Runtime != "" || ev.Model != "" {
			models = append(models, strings.TrimSpace(ev.Runtime+"/"+ev.Model))
		}
		if ev.Detail != nil {
			if p, ok := ev.Detail["path"].(string); ok && p != "" {
				files = append(files, p)
			}
			if ps, ok := ev.Detail["paths"].([]any); ok {
				for _, item := range ps {
					if s, ok := item.(string); ok && s != "" {
						files = append(files, s)
					}
				}
			}
			if ep, ok := ev.Detail["endpoint"].(string); ok && ep != "" {
				if ev.Kind == EventEgressBlocked {
					blocked = append(blocked, ep)
				} else {
					contacted = append(contacted, ep)
				}
			}
			if host, ok := ev.Detail["host"].(string); ok && host != "" {
				if ev.Kind == EventEgressBlocked {
					blocked = append(blocked, host)
				} else {
					contacted = append(contacted, host)
				}
			}
		}
	}

	blindSpots := []string{
		"Control Rod cannot verify deletion inside third-party model provider infrastructure; submit vendor deletion requests separately.",
	}
	if mode == PrivacyMetadataOnly {
		blindSpots = append(blindSpots, "privacy_mode=metadata-only: raw prompt and output bodies were not captured locally.")
	}

	return ExposureManifest{
		Schema:             "controlrod.spillage.exposure.v1",
		SpillageID:         req.SpillageID,
		GeneratedAt:        now.Format(time.RFC3339),
		FlightLogPath:      logPath,
		DataLane:           req.DataLane,
		PrivacyMode:        mode,
		ExposedSessions:    nonNilSortedUnique(sessions),
		TouchedFiles:       nonNilSortedUnique(files),
		ContactedEndpoints: nonNilSortedUnique(contacted),
		BlockedEndpoints:   nonNilSortedUnique(blocked),
		ModelsUsed:         nonNilSortedUnique(models),
		BlindSpots:         blindSpots,
	}
}

func nonNilSortedUnique(in []string) []string {
	out := sortedUniqueStrings(in)
	if out == nil {
		return []string{}
	}
	return out
}

func validatePurgeTarget(target string, allowedRoots []string, flightLogPath string) (string, error) {
	if strings.TrimSpace(target) == "" {
		return "", errors.New("governance: empty purge target path")
	}
	if strings.ContainsRune(target, 0) {
		return "", fmt.Errorf("governance: purge target %q contains NUL byte", target)
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return "", fmt.Errorf("governance: resolve purge target %q: %w", target, err)
	}
	if absTarget == "/" || absTarget == filepath.Dir(absTarget) {
		return "", fmt.Errorf("governance: refuse to purge filesystem root %q", absTarget)
	}
	// A lock does not stop unlinking a file (or its parent directory) on
	// Unix. Reject any target containing the active log or its head files.
	realTarget := resolveExistingPrefix(absTarget)
	for _, protected := range []string{flightLogPath, anchorPath(flightLogPath), anchorPath(flightLogPath) + ".tmp"} {
		rel, relErr := filepath.Rel(realTarget, resolveExistingPrefix(protected))
		if relErr == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", fmt.Errorf("governance: refuse to purge active flight recorder chain %q (chain integrity must be preserved)", absTarget)
		}
	}

	// Refuse if target itself is a symlink.
	if info, err := os.Lstat(absTarget); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("governance: refuse to purge symlink %q", absTarget)
	}

	allowed := false
	for _, root := range allowedRoots {
		if strings.TrimSpace(root) == "" {
			continue
		}
		absRoot, err := filepath.Abs(root)
		if err != nil {
			continue
		}
		realRoot, err := filepath.EvalSymlinks(absRoot)
		if err != nil {
			realRoot = absRoot
		}
		if absTarget == realRoot || absTarget == absRoot {
			return "", fmt.Errorf("governance: refuse to purge allowed root directory itself %q", absTarget)
		}
		// Reject symlinks anywhere along the path from root to target.
		if ok, symErr := isSafeChildNoSymlinks(realRoot, absTarget); symErr != nil {
			return "", symErr
		} else if ok {
			allowed = true
			break
		}
	}
	if !allowed {
		return "", fmt.Errorf("governance: purge target %q is outside allowed_purge_roots", absTarget)
	}
	return absTarget, nil
}

func isSafeChildNoSymlinks(realRoot, absTarget string) (bool, error) {
	// Resolve existing parent of target to check boundary, while also checking symlink segments.
	rel, err := filepath.Rel(realRoot, absTarget)
	if err != nil {
		return false, nil
	}
	if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		// Also try comparing against symlink-resolved parent in case root was via symlink (e.g. /var -> /private/var).
		parent := filepath.Dir(absTarget)
		if realParent, pErr := filepath.EvalSymlinks(parent); pErr == nil {
			candidate := filepath.Join(realParent, filepath.Base(absTarget))
			rel2, rErr := filepath.Rel(realRoot, candidate)
			if rErr != nil || rel2 == "." || rel2 == ".." || strings.HasPrefix(rel2, ".."+string(filepath.Separator)) {
				return false, nil
			}
			rel = rel2
		} else {
			return false, nil
		}
	}

	cur := realRoot
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "" || part == "." {
			continue
		}
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if errors.Is(err, os.ErrNotExist) {
			return true, nil
		}
		if err != nil {
			return false, fmt.Errorf("governance: lstat %q: %w", cur, err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return false, fmt.Errorf("governance: refuse symlink component %q inside purge path", cur)
		}
	}
	return true, nil
}

func purgeLocalPath(absTarget string) (PurgedArtifactRecord, error) {
	info, err := os.Lstat(absTarget)
	if errors.Is(err, os.ErrNotExist) {
		return PurgedArtifactRecord{
			Path:   absTarget,
			Bytes:  0,
			Status: "MISSING",
		}, nil
	}
	if err != nil {
		return PurgedArtifactRecord{}, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return PurgedArtifactRecord{}, fmt.Errorf("refuse symlink %q", absTarget)
	}

	if !info.IsDir() {
		digestStr, size, err := hashFile(absTarget)
		if err != nil {
			return PurgedArtifactRecord{}, err
		}
		if err := overwriteAndRemoveFile(absTarget, size); err != nil {
			return PurgedArtifactRecord{}, err
		}
		return PurgedArtifactRecord{
			Path:           absTarget,
			OriginalSHA256: digestStr,
			Bytes:          size,
			Status:         SpillageTombstoneStatus,
		}, nil
	}

	// Directory purge: hash all files deterministically, overwrite files, then remove tree.
	var entries []string
	var totalBytes int64
	h := sha256.New()
	err = filepath.WalkDir(absTarget, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("refuse symlink %q inside purge directory", p)
		}
		if !d.IsDir() {
			entries = append(entries, p)
		}
		return nil
	})
	if err != nil {
		return PurgedArtifactRecord{}, err
	}
	sort.Strings(entries)
	for _, fp := range entries {
		d, sz, err := hashFile(fp)
		if err != nil {
			return PurgedArtifactRecord{}, err
		}
		rel, _ := filepath.Rel(absTarget, fp)
		_, _ = fmt.Fprintf(h, "%s:%s\n", filepath.ToSlash(rel), d)
		totalBytes += sz
		if err := overwriteAndRemoveFile(fp, sz); err != nil {
			return PurgedArtifactRecord{}, err
		}
	}
	if err := os.RemoveAll(absTarget); err != nil {
		return PurgedArtifactRecord{}, err
	}
	return PurgedArtifactRecord{
		Path:           absTarget,
		OriginalSHA256: "sha256:" + hex.EncodeToString(h.Sum(nil)),
		Bytes:          totalBytes,
		Status:         SpillageTombstoneStatus,
	}, nil
}

func hashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil)), n, nil
}

func overwriteAndRemoveFile(path string, size int64) error {
	if size > 0 {
		_ = os.Chmod(path, 0o600)
		if f, err := os.OpenFile(path, os.O_WRONLY, 0o600); err == nil {
			zeros := make([]byte, 32*1024)
			rem := size
			for rem > 0 {
				chunk := int64(len(zeros))
				if rem < chunk {
					chunk = rem
				}
				if _, wErr := f.Write(zeros[:chunk]); wErr != nil {
					break
				}
				rem -= chunk
			}
			_ = f.Sync()
			_ = f.Close()
		}
	}
	return os.Remove(path)
}

func computeFlightEventHash(ev FlightEvent) (string, error) {
	clone := ev
	clone.EventHash = ""
	canon, err := canonicalJSONBytes(clone)
	if err != nil {
		return "", err
	}
	return sha256Prefixed(canon), nil
}

func isPathInsideRoot(absPath, root string) (bool, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return false, err
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		realRoot = absRoot
	}
	realPath := resolveExistingPrefix(absPath)

	rel, err := filepath.Rel(realRoot, realPath)
	if err != nil {
		return false, err
	}
	if rel == "." {
		return true, nil
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)), nil
}

func resolveExistingPrefix(absPath string) string {
	cur := absPath
	var tail []string
	for {
		if resolved, err := filepath.EvalSymlinks(cur); err == nil {
			for i := len(tail) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, tail[i])
			}
			return resolved
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return absPath
		}
		tail = append(tail, filepath.Base(cur))
		cur = parent
	}
}

// Content-body keys stripped in PrivacyMetadataOnly mode.
var metadataOmittedKeys = map[string]struct{}{
	"prompt":         {},
	"prompts":        {},
	"output":         {},
	"body":           {},
	"content":        {},
	"stdout":         {},
	"stderr":         {},
	"response":       {},
	"transcript":     {},
	"diff":           {},
	"payload":        {},
	"raw":            {},
	"tool_input":     {},
	"tool_output":    {},
	"command_output": {},
	"message":        {},
	"messages":       {},
	"snippet":        {},
}

type secretPattern struct {
	re          *regexp.Regexp
	replacement string
}

var secretPatterns = []secretPattern{
	{
		re:          regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`),
		replacement: "[REDACTED:PRIVATE_KEY]",
	},
	{
		re:          regexp.MustCompile(`(?i)\b(authorization\s*:\s*bearer\s+)[A-Za-z0-9._\-+/=]{8,}`),
		replacement: "${1}[REDACTED:BEARER_TOKEN]",
	},
	{
		re:          regexp.MustCompile(`(?i)\b(bearer\s+)[A-Za-z0-9._\-+/=]{12,}`),
		replacement: "${1}[REDACTED:BEARER_TOKEN]",
	},
	{
		re:          regexp.MustCompile(`\bsk-ant-[A-Za-z0-9_\-]{12,}\b`),
		replacement: "[REDACTED:API_KEY]",
	},
	{
		re:          regexp.MustCompile(`\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_\-]{16,}\b`),
		replacement: "[REDACTED:API_KEY]",
	},
	{
		re:          regexp.MustCompile(`\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b`),
		replacement: "[REDACTED:GITHUB_TOKEN]",
	},
	{
		re:          regexp.MustCompile(`\bgithub_pat_[A-Za-z0-9_]{20,}\b`),
		replacement: "[REDACTED:GITHUB_TOKEN]",
	},
	{
		re:          regexp.MustCompile(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`),
		replacement: "[REDACTED:AWS_KEY]",
	},
	{
		re:          regexp.MustCompile(`\bAIza[0-9A-Za-z\-_]{35}\b`),
		replacement: "[REDACTED:GOOGLE_API_KEY]",
	},
	{
		re:          regexp.MustCompile(`\bxox[baprs]-[A-Za-z0-9\-]{10,}\b`),
		replacement: "[REDACTED:SLACK_TOKEN]",
	},
	{
		re:          regexp.MustCompile(`(?im)^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|ACCESS_KEY|PASSWORD|PASSWD|PRIVATE_KEY|AUTH_KEY)[A-Z0-9_]*\s*=\s*)([^\s#]+)`),
		replacement: "${1}[REDACTED:ENV_SECRET]",
	},
	{
		re:          regexp.MustCompile(`(?i)\b([A-Za-z0-9_]*(?:api_key|secret_key|access_token|password|client_secret)\s*=\s*)([^\s&;,"']+)`),
		replacement: "${1}[REDACTED:ENV_SECRET]",
	},
}

// MaskSecrets scrubs common private keys, bearer tokens, API keys, and .env secret assignments.
func MaskSecrets(s string) string {
	out := s
	for _, pat := range secretPatterns {
		out = pat.re.ReplaceAllString(out, pat.replacement)
	}
	return out
}

func sanitizeDetailMap(detail map[string]any, mode PrivacyMode) map[string]any {
	if len(detail) == 0 {
		return nil
	}
	out := make(map[string]any, len(detail))
	for k, v := range detail {
		lowerKey := strings.ToLower(strings.TrimSpace(k))
		if mode == PrivacyMetadataOnly {
			if _, omit := metadataOmittedKeys[lowerKey]; omit {
				out[k] = digestPlaceholder(v)
				continue
			}
		}
		out[k] = sanitizeValue(v, mode)
	}
	return out
}

func sanitizeValue(v any, mode PrivacyMode) any {
	switch val := v.(type) {
	case string:
		return MaskSecrets(val)
	case map[string]any:
		return sanitizeDetailMap(val, mode)
	case []any:
		res := make([]any, len(val))
		for i, item := range val {
			res[i] = sanitizeValue(item, mode)
		}
		return res
	case []string:
		res := make([]string, len(val))
		for i, item := range val {
			res[i] = MaskSecrets(item)
		}
		return res
	default:
		return v
	}
}

func digestPlaceholder(v any) map[string]any {
	var raw []byte
	switch val := v.(type) {
	case string:
		raw = []byte(val)
	case []byte:
		raw = val
	default:
		b, err := json.Marshal(val)
		if err != nil {
			raw = []byte(fmt.Sprint(val))
		} else {
			raw = b
		}
	}
	return map[string]any{
		"sha256":       sha256Prefixed(raw),
		"bytes":        len(raw),
		"omitted_mode": string(PrivacyMetadataOnly),
	}
}
