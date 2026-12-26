package runner

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// AuthorPatchName is the deliverable that carries an author's repository changes.
const AuthorPatchName = "changes.patch"

// worktreePatchTimeout bounds the host-side git calls that read an author's changes.
const worktreePatchTimeout = 2 * time.Minute

// worktreePatch returns everything the author changed in its checkout, against the bound commit, as
// one binary patch: edits, new files Git does not ignore, deletions and mode changes. The run's own
// .controlrod-run-* directories are left out. Agents edit files; they never have to write the patch.
//
// It reads the work tree through a throwaway index in the daemon's own temporary folder, so the
// checkout's real index, HEAD and branch are never touched (checkoutAfterRun still sees them as the
// agent left them). Every git call goes through HostGitCommand, which disables hooks and the
// fsmonitor and refuses a repository filter driver that changes while it runs.
func worktreePatch(ctx context.Context, b *CheckoutBinding, maxBytes int64) ([]byte, error) {
	if b == nil || b.Path == "" || b.Head == "" {
		return nil, errors.New("the run has no bound checkout")
	}
	tmp, err := os.MkdirTemp("", "controlrod-patch-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp)
	index := "GIT_INDEX_FILE=" + filepath.Join(tmp, "index")
	ctx, cancel := context.WithTimeout(ctx, worktreePatchTimeout)
	defer cancel()
	git := func(args ...string) ([]byte, error) {
		cmd, err := HostGitCommand(ctx, b.Path, args...)
		if err != nil {
			return nil, err
		}
		cmd.Env = append(cmd.Env, index)
		out, err := cmd.Output()
		if err != nil {
			return nil, fmt.Errorf("git %s: %w", args[0], err)
		}
		return out, nil
	}
	if _, err := git("read-tree", "--end-of-options", b.Head); err != nil {
		return nil, err
	}
	add := []string{"add", "--all", "--", ".", ":(exclude,glob).controlrod-run-*/**", ":(exclude,glob).controlrod-run-*"}
	entries, err := git("ls-files", "-s", "-z")
	if err != nil {
		return nil, err
	}
	for _, p := range filledSubmodules(b.Path, entries) {
		add = append(add, excludeSpec(p))
	}
	if _, err := git(add...); err != nil {
		return nil, err
	}
	out, err := git("diff", "--cached", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "--end-of-options", b.Head, "--")
	if err != nil {
		return nil, err
	}
	if maxBytes > 0 && int64(len(out)) > maxBytes {
		return nil, fmt.Errorf("the changes are %d bytes, over the %d byte limit for one output", len(out), maxBytes)
	}
	return out, nil
}

// excludeSpec is a pathspec that leaves out exactly path. It is written as a pattern with its first
// character escaped: git add refuses a plain path, even an excluded one, that lies in an ignored
// folder.
func excludeSpec(path string) string {
	var b strings.Builder
	b.WriteString(":(exclude,glob)")
	for i := 0; i < len(path); i++ {
		if i == 0 || strings.IndexByte(`*?[]\`, path[i]) >= 0 {
			b.WriteByte('\\')
		}
		b.WriteByte(path[i])
	}
	return b.String()
}

// filledSubmodules lists the submodules in index entries (`git ls-files -s -z`) whose folder in the
// checkout holds a Git entry. A card's checkout starts with its submodules empty, so what is there
// was made during the run. Git would open it as a repository with settings of its own, so it stays
// out of the patch and the submodule keeps its committed version.
func filledSubmodules(dir string, entries []byte) []string {
	var out []string
	for _, e := range strings.Split(string(entries), "\x00") {
		meta, path, ok := strings.Cut(e, "\t")
		if !ok || !strings.HasPrefix(meta, "160000 ") {
			continue
		}
		if _, err := os.Lstat(filepath.Join(dir, path, ".git")); err == nil {
			out = append(out, path)
		}
	}
	return out
}

// withWorktreePatch puts the daemon's own patch of the checkout in the outputs as changes.patch.
// The daemon's patch replaces any the agent wrote, so the delivered change is always what is in the
// checkout; a differing agent patch is reported so the run record says so. An empty patch adds
// nothing (and drops an agent patch that described changes the checkout does not hold).
func withWorktreePatch(c *Captured, patch []byte) (note string) {
	prior, had := c.Raw[AuthorPatchName]
	if had && string(prior) != string(patch) {
		note = "the agent's own changes.patch did not match its checkout; Control Rod used the checkout's changes"
	}
	files := c.Files[:0:0]
	arts := c.Arts[:0:0]
	for _, f := range c.Files {
		if f.Name != AuthorPatchName {
			files = append(files, f)
		}
	}
	for _, a := range c.Arts {
		if a.Path != AuthorPatchName {
			arts = append(arts, a)
		}
	}
	delete(c.Raw, AuthorPatchName)
	if len(patch) > 0 {
		c.Raw[AuthorPatchName] = patch
		files = append(files, NamedFile{Name: AuthorPatchName, ContentBase64: base64.StdEncoding.EncodeToString(patch)})
		arts = append(arts, Artifact{Path: AuthorPatchName, Digest: Digest{Algorithm: "sha256", Value: sha256Hex(patch)}})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Name < files[j].Name })
	sort.Slice(arts, func(i, j int) bool { return arts[i].Path < arts[j].Path })
	c.Files, c.Arts = files, arts
	return note
}
