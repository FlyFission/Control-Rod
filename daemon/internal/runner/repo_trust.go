package runner

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// ErrSymlinkEscape is returned when a repo-local code-bearing resource resolves outside repoRoot.
var ErrSymlinkEscape = errors.New("code-bearing resource symlink escapes repository root")

// codeBearingCandidates lists repo-local directories and files that can execute code or alter agent
// behavior automatically when an agent CLI opens a repository.
var codeBearingCandidates = []struct {
	relPath string
	kind    string
}{
	{".omp/extensions", "directory"},
	{".omp/hooks", "directory"},
	{".omp/tools", "directory"},
	{".pi/extensions", "directory"},
	{".pi/hooks", "directory"},
	{".pi/tools", "directory"},
	{".claude/hooks", "directory"},
	{".claude/skills", "directory"},
	{".agents/skills", "directory"},
	{".mcp.json", "file"},
	{".cursor/mcp.json", "file"},
}

// CodeBearingResource describes a repo-local code-bearing directory or file detected under a repository root.
type CodeBearingResource struct {
	RelPath     string `json:"rel_path"`
	AbsPath     string `json:"abs_path"`
	Kind        string `json:"kind"`
	IsSymlink   bool   `json:"is_symlink"`
	EscapesRoot bool   `json:"escapes_root"`
}

// canonicalizeRepoRoot resolves repoRoot to an absolute, symlink-free directory path.
func canonicalizeRepoRoot(repoRoot string) (string, error) {
	if strings.TrimSpace(repoRoot) == "" {
		return "", errors.New("repository root must not be empty")
	}
	abs, err := filepath.Abs(repoRoot)
	if err != nil {
		return "", fmt.Errorf("resolve repository root: %w", err)
	}
	canon, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("canonicalize repository root: %w", err)
	}
	info, err := os.Stat(canon)
	if err != nil {
		return "", fmt.Errorf("stat repository root: %w", err)
	}
	if !info.IsDir() {
		return "", fmt.Errorf("repository root %q is not a directory", canon)
	}
	return filepath.Clean(canon), nil
}

// isWithinRoot reports whether canonTarget is equal to or strictly inside canonRoot.
func isWithinRoot(canonRoot, canonTarget string) bool {
	rel, err := filepath.Rel(canonRoot, canonTarget)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// ScanCodeBearingResources scans repoRoot for repo-local code-bearing directories and files.
// It canonicalizes repoRoot and every detected candidate via filepath.EvalSymlinks.
// Any candidate (or symlink inside a detected directory) that escapes repoRoot is flagged with
// EscapesRoot=true and causes ScanCodeBearingResources to return ErrSymlinkEscape alongside the findings.
func ScanCodeBearingResources(repoRoot string) ([]CodeBearingResource, error) {
	canonRoot, err := canonicalizeRepoRoot(repoRoot)
	if err != nil {
		return nil, err
	}

	var found []CodeBearingResource
	var escapeErr error

	for _, c := range codeBearingCandidates {
		candidate := filepath.Join(canonRoot, filepath.FromSlash(c.relPath))
		linfo, lerr := os.Lstat(candidate)
		if lerr != nil {
			if errors.Is(lerr, os.ErrNotExist) {
				continue
			}
			return found, fmt.Errorf("lstat %s: %w", c.relPath, lerr)
		}

		res := CodeBearingResource{
			RelPath:   c.relPath,
			AbsPath:   candidate,
			Kind:      c.kind,
			IsSymlink: linfo.Mode()&os.ModeSymlink != 0,
		}

		canonCandidate, evalErr := filepath.EvalSymlinks(candidate)
		if evalErr != nil {
			// A dangling or unreadable symlink at a code-bearing path fails closed.
			res.IsSymlink = true
			res.EscapesRoot = true
			found = append(found, res)
			if escapeErr == nil {
				escapeErr = fmt.Errorf("%w: %s (%v)", ErrSymlinkEscape, c.relPath, evalErr)
			}
			continue
		}
		canonCandidate = filepath.Clean(canonCandidate)
		res.AbsPath = canonCandidate
		if canonCandidate != candidate {
			res.IsSymlink = true
		}

		if !isWithinRoot(canonRoot, canonCandidate) {
			res.EscapesRoot = true
			found = append(found, res)
			if escapeErr == nil {
				escapeErr = fmt.Errorf("%w: %s resolves to %s", ErrSymlinkEscape, c.relPath, canonCandidate)
			}
			continue
		}

		statInfo, serr := os.Stat(canonCandidate)
		if serr == nil {
			if statInfo.IsDir() {
				res.Kind = "directory"
				if innerEscape := scanDirForEscapingSymlinks(canonRoot, canonCandidate); innerEscape != nil {
					res.IsSymlink = true
					res.EscapesRoot = true
					if escapeErr == nil {
						escapeErr = fmt.Errorf("%w: %s contains %v", ErrSymlinkEscape, c.relPath, innerEscape)
					}
				}
			} else {
				res.Kind = "file"
			}
		}

		found = append(found, res)
	}

	return found, escapeErr
}

func scanDirForEscapingSymlinks(canonRoot, dir string) error {
	var firstErr error
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			return nil
		}
		if d.Type()&os.ModeSymlink == 0 {
			return nil
		}
		resolved, evalErr := filepath.EvalSymlinks(path)
		if evalErr != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("dangling symlink %s: %w", path, evalErr)
			}
			return nil
		}
		if !isWithinRoot(canonRoot, filepath.Clean(resolved)) {
			if firstErr == nil {
				firstErr = fmt.Errorf("symlink %s resolves outside root to %s", path, resolved)
			}
		}
		return nil
	})
	return firstErr
}

type trustStoreFile struct {
	Version      int               `json:"version"`
	TrustedRoots map[string]string `json:"trusted_roots"`
}

// TrustStore persists canonicalized repository roots that a user has explicitly trusted
// for repo-local code-bearing resources, using atomic 0600 file writes.
type TrustStore struct {
	path string
	mu   sync.Mutex
}

// NewTrustStore returns a TrustStore backed by storePath.
func NewTrustStore(storePath string) *TrustStore {
	return &TrustStore{path: storePath}
}

// IsTrusted reports whether the canonicalized repoRoot is recorded in the trust store.
func (s *TrustStore) IsTrusted(repoRoot string) (bool, error) {
	canonRoot, err := canonicalizeRepoRoot(repoRoot)
	if err != nil {
		return false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := s.loadLocked()
	if err != nil {
		return false, err
	}
	_, ok := data.TrustedRoots[canonRoot]
	return ok, nil
}

// Trust records the canonicalized repoRoot in the trust store using an atomic 0600 temp-file + rename.
func (s *TrustStore) Trust(repoRoot string) error {
	canonRoot, err := canonicalizeRepoRoot(repoRoot)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := s.loadLocked()
	if err != nil {
		return err
	}
	if data.TrustedRoots == nil {
		data.TrustedRoots = map[string]string{}
	}
	data.Version = 1
	data.TrustedRoots[canonRoot] = time.Now().UTC().Format(time.RFC3339)

	return s.saveAtomicLocked(data)
}

func (s *TrustStore) loadLocked() (trustStoreFile, error) {
	b, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return trustStoreFile{Version: 1, TrustedRoots: map[string]string{}}, nil
		}
		return trustStoreFile{}, fmt.Errorf("read trust store: %w", err)
	}
	var data trustStoreFile
	if err := json.Unmarshal(b, &data); err != nil {
		return trustStoreFile{}, fmt.Errorf("parse trust store: %w", err)
	}
	if data.TrustedRoots == nil {
		data.TrustedRoots = map[string]string{}
	}
	return data, nil
}

func (s *TrustStore) saveAtomicLocked(data trustStoreFile) error {
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create trust store directory: %w", err)
	}
	encoded, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal trust store: %w", err)
	}
	encoded = append(encoded, '\n')

	tmp, err := os.CreateTemp(dir, ".repo-trust-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp trust store: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("chmod temp trust store: %w", err)
	}
	if _, err := tmp.Write(encoded); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write temp trust store: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("sync temp trust store: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp trust store: %w", err)
	}
	if err := os.Rename(tmpPath, s.path); err != nil {
		return fmt.Errorf("rename temp trust store: %w", err)
	}
	cleanup = false
	return nil
}
