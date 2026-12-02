package runner

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// repoFoldersFile is the list of folders the owner named as where their repositories live. The API
// writes it into the Control Rod home (owner-only) and the daemon reads it itself: the daemon never
// learns a folder from a job, so a compromised API or a forged job cannot widen where agents work.
const repoFoldersFile = "repo-folders.json"

// repoFoldersHidden are folders no entry may be, or sit inside, whatever the file says. This
// mirrors the API's entry rules (services/api/src/repo-folders.ts): the daemon re-checks every entry.
var repoFoldersSystem = []string{"/System", "/usr", "/bin", "/sbin", "/etc", "/private/etc", "/Library"}

// foldPath makes a path comparable: the default macOS volume ignores case, so /library is /Library.
func foldPath(p string) string {
	if runtime.GOOS == "darwin" {
		return strings.ToLower(p)
	}
	return p
}

// loadRepoFolders reads <controlrodHome>/repo-folders.json and returns the real paths of the folders
// that can be trusted now. It reads the file on every call (no cache). A missing, unreadable,
// malformed or untrustworthy file (not a regular file this user owns, or writable by group or other)
// yields no folders; so does an entry that is not an absolute, clean, existing directory whose path
// is already its own real path, that is "/", hidden, or a system folder. The home folder rules
// (not the home itself, not a folder holding it) depend on the home and are applied by
// usableRepoFolders.
func loadRepoFolders(controlrodHome string) ([]string, error) {
	if controlrodHome == "" {
		return nil, errors.New("no Control Rod home")
	}
	path := filepath.Join(controlrodHome, repoFoldersFile)
	st, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || !ownedByMe(st) || st.Mode().Perm()&0o022 != 0 {
		return nil, errors.New("the repo folders file is not a private file owned by this user")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Version int `json:"version"`
		Folders []struct {
			Typed string `json:"typed"`
			Real  string `json:"real"`
		} `json:"folders"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	if doc.Version != 1 {
		return nil, errors.New("unknown repo folders file version")
	}
	var out []string
	for _, f := range doc.Folders {
		if repoFolderEntryOK(f.Real) {
			out = append(out, f.Real)
		}
	}
	return out, nil
}

// repoFolderEntryOK applies the entry rules that need nothing but the filesystem.
func repoFolderEntryOK(real string) bool {
	if real == "" || !filepath.IsAbs(real) || filepath.Clean(real) != real || foldPath(real) == "/" {
		return false
	}
	for _, seg := range strings.Split(real, string(filepath.Separator)) {
		if strings.HasPrefix(seg, ".") {
			return false
		}
	}
	for _, s := range repoFoldersSystem {
		if within(foldPath(real), foldPath(s)) {
			return false
		}
	}
	// A folder counts only while it is still its own real path: a link put there since the file
	// was written grants nothing.
	if resolved, err := filepath.EvalSymlinks(real); err != nil || resolved != real {
		return false
	}
	st, err := os.Stat(real)
	return err == nil && st.IsDir()
}

// usableRepoFolders drops the folders that are, or hold, the home folder (as written or as it
// really resolves). The home keeps its own rule in validateCheckoutHost.
func usableRepoFolders(folders []string, homes ...string) []string {
	var out []string
	for _, f := range folders {
		ok := true
		for _, h := range homes {
			if h != "" && within(foldPath(h), foldPath(f)) { // h is f or inside f
				ok = false
			}
		}
		if ok {
			out = append(out, f)
		}
	}
	return out
}

// insideRepoFolder reports whether path is a listed folder or inside one. A workspace root also may
// not sit in a hidden folder under it (the same rule the home folder has); the checkout inside a
// root (a .worktrees folder, say) is held by being inside the root.
func insideRepoFolder(path string, folders []string, root bool) bool {
	for _, f := range folders {
		if !within(path, f) {
			continue
		}
		rel, err := filepath.Rel(f, path)
		if err != nil {
			continue
		}
		if root && rel != "." && strings.HasPrefix(strings.Split(rel, string(filepath.Separator))[0], ".") {
			continue
		}
		return true
	}
	return false
}
