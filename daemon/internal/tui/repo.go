package tui

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

// Where a typed task goes. The app takes a task only for a repository it lists (one folder
// under a Repo folder), by that repository's own path. The room is started from anywhere: a
// folder inside a repository, a card's worktree, the home folder. So the room asks the app
// what it lists and works out which of those the person means, and never sends the folder
// it happened to be started in.

// LocalRepo is one repository the app lists (GET /repos/local).
type LocalRepo struct {
	Name string
	Path string
}

// RepoPick is where tasks go: a listed repository, or Note saying why there is none and what to do.
type RepoPick struct {
	Path string
	Name string
	Note string
}

// ListLocalRepos reads the repositories the app can put a task in right now.
func ListLocalRepos(ctx context.Context, hc *http.Client, baseURL, token string) ([]LocalRepo, error) {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if hc == nil {
		hc = &http.Client{Timeout: DefaultClientTimeout}
	}
	var rows []struct {
		Name      string `json:"name"`
		Path      string `json:"path"`
		Available bool   `json:"available"`
	}
	if err := getJSON(ctx, hc, base+"/repos/local", token, &rows); err != nil {
		return nil, err
	}
	out := make([]LocalRepo, 0, len(rows))
	for _, r := range rows {
		if r.Available && r.Name != "" && r.Path != "" {
			out = append(out, LocalRepo{Name: r.Name, Path: r.Path})
		}
	}
	return out, nil
}

// ChooseRepo picks the listed repository a room started in dir sends its tasks to: the one dir
// is in (its main repository when dir is in a worktree), else the only one listed. With several
// listed and dir in none of them it does not guess: the note says where to start the room.
func ChooseRepo(dir string, repos []LocalRepo) RepoPick {
	if len(repos) == 0 {
		return RepoPick{Note: "No repository to put a task in yet: add a Repo folder in Setup, in the app"}
	}
	find := func(d string) (LocalRepo, bool) {
		for _, r := range repos {
			if sameFolder(d, r.Path) {
				return r, true
			}
		}
		return LocalRepo{}, false
	}
	if dir != "" {
		if top := mainRepoTop(dir); top != "" {
			if r, ok := find(top); ok {
				return RepoPick{Path: r.Path, Name: r.Name}
			}
		}
		// A plain folder has no git to ask: walk up from dir to the folder that is listed.
		for d := filepath.Clean(dir); ; d = filepath.Dir(d) {
			if r, ok := find(d); ok {
				return RepoPick{Path: r.Path, Name: r.Name}
			}
			if filepath.Dir(d) == d {
				break
			}
		}
	}
	if len(repos) == 1 {
		return RepoPick{Path: repos[0].Path, Name: repos[0].Name}
	}
	return RepoPick{Note: "This folder is not one of your repositories: start controlrod inside " + orList(repos)}
}

// orList names up to three repositories: "a", "a or b", "a, b or c", "a, b, c or another".
func orList(repos []LocalRepo) string {
	names := make([]string, 0, 3)
	for _, r := range repos {
		if len(names) == 3 {
			break
		}
		names = append(names, r.Name)
	}
	if len(repos) > len(names) {
		return strings.Join(names, ", ") + " or another"
	}
	if len(names) == 1 {
		return names[0]
	}
	return strings.Join(names[:len(names)-1], ", ") + " or " + names[len(names)-1]
}

// sameFolder reports whether two paths are one folder on disk, whatever the spelling: a link,
// or different letter case on a disk that ignores case.
func sameFolder(a, b string) bool {
	sa, err := os.Stat(a)
	if err != nil {
		return false
	}
	sb, err := os.Stat(b)
	if err != nil {
		return false
	}
	return os.SameFile(sa, sb)
}

// mainRepoTop is the top folder of the main repository dir belongs to: for a linked worktree
// the repository it was made from, not the worktree. Empty when dir is in no git repository.
func mainRepoTop(dir string) string {
	c := exec.Command("git", "rev-parse", "--path-format=absolute", "--git-common-dir")
	c.Dir = dir
	out, err := c.Output()
	if err != nil {
		return ""
	}
	common := strings.TrimSpace(string(out))
	if filepath.Base(common) != ".git" {
		return ""
	}
	return filepath.Dir(common)
}

// ApplyRepoPick records where tasks go. With no repository the folder the room was started in
// stays as it was (a shell still opens there), and the prompt says what to do.
func ApplyRepoPick(state AppState, pick RepoPick) AppState {
	state.NoRepo = pick.Note
	if pick.Note == "" && pick.Path != "" {
		state.PromptRepo = pick.Path
		state.PromptRepoName = pick.Name
	}
	return state
}

// errNoRepo is a task refused here because there is nowhere to send it; its text is the note.
type errNoRepo string

func (e errNoRepo) Error() string { return string(e) }

// repoFinder holds the latest answer to "where do tasks go" for the sends that run off the
// room's loop, so a task typed before the first answer arrived still goes to the right place.
type repoFinder struct {
	mu    sync.Mutex
	pick  RepoPick
	known bool          // pick is an answer from the app, not just the folder the room was started in
	first chan struct{} // closed after the first try, whether or not it got an answer
	once  sync.Once
}

func newRepoFinder() *repoFinder { return &repoFinder{first: make(chan struct{})} }

// tried records one try: an answer, or ok false when the app could not be asked.
func (f *repoFinder) tried(pick RepoPick, ok bool) {
	f.mu.Lock()
	if ok {
		f.pick, f.known = pick, true
	}
	f.mu.Unlock()
	f.once.Do(func() { close(f.first) })
}

// repoFor is the repository a task goes to: the answer when there is one, else fallback.
func (f *repoFinder) repoFor(ctx context.Context, fallback string) (string, error) {
	select {
	case <-f.first:
	case <-ctx.Done():
		return "", ctx.Err()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	switch {
	case !f.known:
		return fallback, nil
	case f.pick.Note != "":
		return "", errNoRepo(f.pick.Note)
	}
	return f.pick.Path, nil
}
