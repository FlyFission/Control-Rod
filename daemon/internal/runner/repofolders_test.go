//go:build unix

package runner

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

type rfEntry struct {
	Typed string `json:"typed"`
	Real  string `json:"real"`
}

// writeRepoFoldersFile writes the file the API writes, owner-only.
func writeRepoFoldersFile(t *testing.T, crHome string, entries ...rfEntry) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{"version": 1, "folders": entries})
	if err != nil {
		t.Fatal(err)
	}
	return writeRawRepoFolders(t, crHome, string(body), 0o600)
}

func writeRawRepoFolders(t *testing.T, crHome, body string, mode os.FileMode) string {
	t.Helper()
	if err := os.MkdirAll(crHome, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(crHome, "repo-folders.json")
	if err := os.WriteFile(path, []byte(body), mode); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
	return path
}

// repoFolderEnv is a home folder, a Control Rod home and a folder outside the home that holds repos.
type repoFolderEnv struct {
	home, crHome, outside, folder string
}

func newRepoFolderEnv(t *testing.T) repoFolderEnv {
	t.Helper()
	real := func(p string) string {
		r, err := filepath.EvalSymlinks(p)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	e := repoFolderEnv{home: real(t.TempDir()), outside: real(t.TempDir())}
	e.crHome = filepath.Join(e.home, ".controlrod")
	e.folder = filepath.Join(e.outside, "repos")
	if err := os.Mkdir(e.folder, 0o700); err != nil {
		t.Fatal(err)
	}
	return e
}

func (e repoFolderEnv) at() SandboxPaths {
	return SandboxPaths{Home: e.home, DaemonHome: e.crHome}
}

func bindUnder(root, name string) *CheckoutBinding {
	return &CheckoutBinding{Repo: "r", Root: root, Path: filepath.Join(root, ".worktrees", name), Branch: "b", Head: "h"}
}

func TestRepoFolderAcceptsACheckoutUnderAListedFolderOutsideHome(t *testing.T) {
	e := newRepoFolderEnv(t)
	b := bindUnder(e.folder, "r")
	if err := validateCheckoutHost(b, e.at(), nil); err == nil {
		t.Fatal("accepted an outside-home checkout with no folder file")
	}
	writeRepoFoldersFile(t, e.crHome, rfEntry{"~/dev/repos", e.folder})
	if err := validateCheckoutHost(b, e.at(), nil); err != nil {
		t.Fatalf("refused a checkout under a listed folder: %v", err)
	}
	sub := bindUnder(filepath.Join(e.folder, "team"), "r")
	if err := validateCheckoutHost(sub, e.at(), nil); err != nil {
		t.Fatalf("refused a root inside a listed folder: %v", err)
	}
	if got, err := loadRepoFolders(e.crHome); err != nil || len(got) != 1 || got[0] != e.folder {
		t.Fatalf("loadRepoFolders = %v, %v", got, err)
	}
}

func TestRepoFolderPrefixSiblingIsNotInside(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	for _, root := range []string{e.folder + "-evil", filepath.Dir(e.folder)} {
		if err := validateCheckoutHost(bindUnder(root, "r"), e.at(), nil); err == nil {
			t.Errorf("accepted %s", root)
		}
	}
}

func TestRepoFolderHiddenPartOfRootIsRefused(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	if err := validateCheckoutHost(bindUnder(filepath.Join(e.folder, ".hidden"), "r"), e.at(), nil); err == nil {
		t.Fatal("accepted a root in a dot folder under a listed folder")
	}
}

func TestRepoFolderSymlinkedEntryGrantsNothing(t *testing.T) {
	e := newRepoFolderEnv(t)
	link := filepath.Join(e.outside, "link")
	if err := os.Symlink(e.folder, link); err != nil {
		t.Fatal(err)
	}
	writeRepoFoldersFile(t, e.crHome, rfEntry{link, link})
	if got, _ := loadRepoFolders(e.crHome); len(got) != 0 {
		t.Fatalf("a linked entry was kept: %v", got)
	}
	if err := validateCheckoutHost(bindUnder(link, "r"), e.at(), nil); err == nil {
		t.Fatal("accepted a checkout under a linked folder")
	}
	// A folder that was real when saved and is replaced by a link later.
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	if err := os.Rename(e.folder, e.folder+"-moved"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(e.folder+"-moved", e.folder); err != nil {
		t.Fatal(err)
	}
	if err := validateCheckoutHost(bindUnder(e.folder, "r"), e.at(), nil); err == nil {
		t.Fatal("accepted a checkout under a folder that became a link")
	}
}

func TestRepoFolderMissingOrNotADirectoryGrantsNothing(t *testing.T) {
	e := newRepoFolderEnv(t)
	file := filepath.Join(e.outside, "afile")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	writeRepoFoldersFile(t, e.crHome, rfEntry{file, file}, rfEntry{"x", filepath.Join(e.outside, "gone")}, rfEntry{"rel", "relative/path"})
	if got, _ := loadRepoFolders(e.crHome); len(got) != 0 {
		t.Fatalf("kept %v", got)
	}
}

func TestRepoFolderRiskyEntriesGrantNothing(t *testing.T) {
	e := newRepoFolderEnv(t)
	parentOfHome := filepath.Dir(e.home)
	hidden := filepath.Join(e.outside, ".dot")
	if err := os.Mkdir(hidden, 0o700); err != nil {
		t.Fatal(err)
	}
	entries := []rfEntry{{"/", "/"}, {"~", e.home}, {"p", parentOfHome}, {"h", hidden}}
	for _, s := range []string{"/System", "/usr", "/bin", "/sbin", "/etc", "/private/etc", "/Library", "/usr/local", "/System/Library"} {
		if fi, err := os.Stat(s); err == nil && fi.IsDir() {
			entries = append(entries, rfEntry{s, s})
		}
	}
	if runtime.GOOS == "darwin" {
		entries = append(entries, rfEntry{"lib", "/library"}, rfEntry{"usr", "/USR/local"})
	}
	writeRepoFoldersFile(t, e.crHome, entries...)
	for _, en := range entries {
		root := en.Real
		for _, b := range []*CheckoutBinding{bindUnder(root, "r"), bindUnder(filepath.Join(root, "sub"), "r")} {
			if err := validateCheckoutHost(b, e.at(), nil); err == nil && !strings.HasPrefix(b.Root, e.home+string(filepath.Separator)) {
				t.Errorf("entry %q granted %s", en.Real, b.Root)
			}
		}
	}
	// The home folder entry must not widen the in-home rule: a dot folder in home stays refused.
	if err := validateCheckoutHost(bindUnder(filepath.Join(e.home, ".ssh"), "r"), e.at(), nil); err == nil {
		t.Fatal("home entry opened a dot folder")
	}
}

func TestRepoFolderBadFileGrantsNothing(t *testing.T) {
	e := newRepoFolderEnv(t)
	good, _ := json.Marshal(map[string]any{"version": 1, "folders": []rfEntry{{e.folder, e.folder}}})
	b := bindUnder(e.folder, "r")
	refused := func(name string) {
		t.Helper()
		if got, err := loadRepoFolders(e.crHome); len(got) != 0 {
			t.Errorf("%s: kept %v (%v)", name, got, err)
		}
		if err := validateCheckoutHost(b, e.at(), nil); err == nil || !strings.Contains(err.Error(), "inside the home folder") {
			t.Errorf("%s: want today's refusal, got %v", name, err)
		}
	}
	refused("missing")
	writeRawRepoFolders(t, e.crHome, "{not json", 0o600)
	refused("malformed")
	writeRawRepoFolders(t, e.crHome, `{"version":2,"folders":[{"typed":"x","real":"`+e.folder+`"}]}`, 0o600)
	refused("wrong version")
	writeRawRepoFolders(t, e.crHome, string(good), 0o660)
	refused("group writable")
	writeRawRepoFolders(t, e.crHome, string(good), 0o602)
	refused("other writable")
	path := writeRawRepoFolders(t, e.crHome, string(good), 0o600)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(e.outside, "real.json")
	if err := os.WriteFile(real, good, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, path); err != nil {
		t.Fatal(err)
	}
	refused("symlinked file")
	os.Remove(path)
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	refused("directory")
	os.Remove(path)
	writeRawRepoFolders(t, e.crHome, string(good), 0o600)
	if err := validateCheckoutHost(b, e.at(), nil); err != nil {
		t.Fatalf("sanity: a good file was refused: %v", err)
	}
}

func TestRepoFolderListedFolderStillHonoursKeepOuts(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	login := filepath.Join(e.folder, "codex-login")
	denied := filepath.Join(e.folder, "secrets")
	p := testPolicy()
	p.DeniedRead = append(p.DeniedRead, denied, filepath.Join(e.folder, "wt", "secrets"))
	for name, tc := range map[string]struct {
		at SandboxPaths
		b  *CheckoutBinding
	}{
		"login inside":          {SandboxPaths{Home: e.home, DaemonHome: e.crHome, Logins: []string{login}}, bindUnder(e.folder, "r")},
		"login is root":         {SandboxPaths{Home: e.home, DaemonHome: e.crHome, Logins: []string{login}}, bindUnder(login, "r")},
		"daemon home inside":    {SandboxPaths{Home: e.home, DaemonHome: filepath.Join(e.folder, "cr")}, bindUnder(e.folder, "r")},
		"denied is root":        {e.at(), bindUnder(denied, "r")},
		"denied in checkout":    {e.at(), &CheckoutBinding{Repo: "r", Root: e.folder, Path: e.folder + "/wt", Branch: "b", Head: "h"}},
		"denied holds checkout": {e.at(), &CheckoutBinding{Repo: "r", Root: e.folder, Path: filepath.Join(denied, "wt"), Branch: "b", Head: "h"}},
	} {
		writeRepoFoldersFile(t, tc.at.DaemonHome, rfEntry{e.folder, e.folder})
		if err := validateCheckoutHost(tc.b, tc.at, p); err == nil || !strings.Contains(err.Error(), "protected location") {
			t.Errorf("%s: want a protected-location refusal, got %v", name, err)
		}
	}
	// And the folder itself is fine without those.
	if err := validateCheckoutHost(bindUnder(e.folder, "r"), e.at(), testPolicy()); err != nil {
		t.Fatalf("sanity: %v", err)
	}
}

// A protected path that sits in the workspace root beside the checkout is like ~/.ssh in the home
// folder: the root is only an anchor and nothing in it is handed to the run, so the checkout is
// accepted. The checkout and its Git folders still may not hold one (see the test above and below).
func TestRepoFolderProtectedPathBesideTheCheckoutIsAccepted(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	b := bindUnder(e.folder, "r")
	p := testPolicy()
	p.DeniedRead = append(p.DeniedRead, filepath.Join(e.folder, "secrets"))
	if err := validateCheckoutHost(b, e.at(), p); err != nil {
		t.Fatalf("refused a checkout whose root holds a protected path beside it: %v", err)
	}
}

// The case seen on a real Mac: a skill folder linked from ~/.claude lives in the same repos
// folder as the project. The login store is denied at the link's real target, which sits in the
// workspace root beside the checkout; every card used to be refused before its agent started.
func TestRepoFolderLinkedSkillTargetInTheRootDoesNotRefuseTheCheckout(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	skill := filepath.Join(e.folder, "universal-skills", "skills", "repo-siphon")
	if err := os.MkdirAll(skill, 0o700); err != nil {
		t.Fatal(err)
	}
	store := filepath.Join(e.home, ".claude")
	if err := os.MkdirAll(filepath.Join(store, "skills"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(skill, filepath.Join(store, "skills", "repo-siphon")); err != nil {
		t.Fatal(err)
	}
	at := SandboxPaths{Home: e.home, DaemonHome: e.crHome, Logins: []string{store}}
	p := testPolicy()
	denied, err := p.DeniedChecked(at)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, d := range denied {
		if within(d, resolveOrClean(skill)) || within(d, skill) {
			found = true
		}
	}
	if !found {
		t.Fatalf("the linked skill's real folder should be denied, got %v", denied)
	}
	if err := validateCheckoutHost(bindUnder(e.folder, "Control-Rod"), at, p); err != nil {
		t.Fatalf("refused a checkout beside a linked skill folder: %v", err)
	}
	// The same link target inside the checkout is still refused.
	inside := bindUnder(filepath.Join(e.folder, "universal-skills"), "x")
	inside.Path = filepath.Join(e.folder, "universal-skills")
	inside.Root = e.folder
	if err := validateCheckoutHost(inside, at, p); err == nil || !strings.Contains(err.Error(), "protected location") {
		t.Fatalf("a checkout holding the denied skill folder was accepted: %v", err)
	}
}

// The checkout's Git folders are handed to the run too, so they are held to the same rule as
// the checkout: a protected path may not sit inside them.
func TestRepoFolderProtectedPathInsideTheGitFoldersIsRefused(t *testing.T) {
	e := newRepoFolderEnv(t)
	writeRepoFoldersFile(t, e.crHome, rfEntry{e.folder, e.folder})
	b := bindUnder(e.folder, "r")
	b.CommonDir = filepath.Join(e.folder, "main", ".git")
	b.GitDir = filepath.Join(b.CommonDir, "worktrees", "r")
	p := testPolicy()
	p.DeniedRead = append(p.DeniedRead, filepath.Join(b.CommonDir, "hooks-secret"))
	if err := validateCheckoutHost(b, e.at(), p); err == nil || !strings.Contains(err.Error(), "protected location") {
		t.Fatalf("want a protected-location refusal, got %v", err)
	}
}
