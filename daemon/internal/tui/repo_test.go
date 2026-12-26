package tui

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// gitRepo makes a git repository with one commit at dir; the test is skipped where git is missing.
func gitRepo(t *testing.T, dir string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"init", "-q"},
		{"-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"},
	} {
		c := exec.Command("git", args...)
		c.Dir = dir
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
}

func TestChooseRepoFromInsideARepository(t *testing.T) {
	root := t.TempDir()
	repo := filepath.Join(root, "repos", "alpha")
	gitRepo(t, repo)
	sub := filepath.Join(repo, "services", "api")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	listed := []LocalRepo{{Name: "beta", Path: filepath.Join(root, "repos", "beta")}, {Name: "alpha", Path: repo}}

	for _, dir := range []string{repo, sub} {
		got := ChooseRepo(dir, listed)
		if got.Path != repo || got.Name != "alpha" || got.Note != "" {
			t.Fatalf("from %s: want alpha at %s, got %+v", dir, repo, got)
		}
	}

	// A card's worktree, kept outside the repository, still means its main repository.
	wt := filepath.Join(root, "worktrees", "card-1")
	c := exec.Command("git", "worktree", "add", "-q", "-b", "cr/card-1", wt)
	c.Dir = repo
	if out, err := c.CombinedOutput(); err != nil {
		t.Fatalf("git worktree add: %v\n%s", err, out)
	}
	if got := ChooseRepo(wt, listed); got.Path != repo || got.Note != "" {
		t.Fatalf("from a worktree: want %s, got %+v", repo, got)
	}
}

// A plain folder (no git) under a Repo folder is listed too, and a folder inside it means it.
func TestChooseRepoFromInsideAPlainFolder(t *testing.T) {
	root := t.TempDir()
	plain := filepath.Join(root, "repos", "drawings")
	sub := filepath.Join(plain, "rev-b")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	got := ChooseRepo(sub, []LocalRepo{{Name: "drawings", Path: plain}})
	if got.Path != plain || got.Name != "drawings" || got.Note != "" {
		t.Fatalf("got %+v", got)
	}
}

func TestChooseRepoFromOutsideEveryRepository(t *testing.T) {
	home := t.TempDir()
	alpha := LocalRepo{Name: "alpha", Path: filepath.Join(home, "repos", "alpha")}
	beta := LocalRepo{Name: "beta", Path: filepath.Join(home, "repos", "beta")}

	// One repository in all: a task can only mean that one, wherever the room was started.
	if got := ChooseRepo(home, []LocalRepo{alpha}); got.Path != alpha.Path || got.Name != "alpha" || got.Note != "" {
		t.Fatalf("one listed repository: got %+v", got)
	}

	// Several: the room does not guess. It says where to start it.
	got := ChooseRepo(home, []LocalRepo{alpha, beta})
	if got.Path != "" || !strings.Contains(got.Note, "alpha") || !strings.Contains(got.Note, "beta") {
		t.Fatalf("several listed repositories: got %+v", got)
	}

	// None: it says how to add one.
	got = ChooseRepo(home, nil)
	if got.Path != "" || !strings.Contains(got.Note, "Repo folder") {
		t.Fatalf("no listed repository: got %+v", got)
	}
}

func TestListLocalReposHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/repos/local" || r.Header.Get("Authorization") != "Bearer tok" {
			http.Error(w, "bad request", http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(`[{"name":"alpha","path":"/r/alpha","available":true,"kind":"git"},{"name":"gone","path":"/r/gone","available":false,"kind":"git"}]`))
	}))
	defer srv.Close()
	got, err := ListLocalRepos(context.Background(), srv.Client(), srv.URL, "tok")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Name != "alpha" || got[0].Path != "/r/alpha" {
		t.Fatalf("want the one available repository, got %+v", got)
	}
}

// What the app says when it refuses a task reaches the person as words, not as a status code and JSON.
func TestDispatchPromptRefusalReadsAsWords(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"code":"repo-not-in-folders","message":"That repository is not inside one of your Repo folders.","change":"Choose a repository."}`))
	}))
	defer srv.Close()
	_, err := DispatchPromptWithClient(context.Background(), srv.Client(), srv.URL, "tok", "/somewhere", "add a test")
	if err == nil {
		t.Fatal("want an error")
	}
	if err.Error() != "That repository is not inside one of your Repo folders." {
		t.Fatalf("got %q", err.Error())
	}

	// An answer with no message keeps the status, so nothing is hidden.
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusBadGateway)
	}))
	defer plain.Close()
	_, err = DispatchPromptWithClient(context.Background(), plain.Client(), plain.URL, "tok", "/somewhere", "add a test")
	if err == nil || !strings.Contains(err.Error(), "HTTP 502") || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("got %v", err)
	}
}

// With nowhere to send a task, Enter keeps the words and says what to do; nothing is sent.
func TestEnterWithNoRepositoryKeepsTheDraft(t *testing.T) {
	st := composeState()
	st = ApplyRepoPick(st, RepoPick{Note: "This folder is not one of your repositories: start controlrod inside alpha or beta"})
	st = typeKeys(st, runes("fix the login typo")...)
	st, act := Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionNone {
		t.Fatalf("nothing may be sent, got action %v", act.Kind)
	}
	if st.PromptBuffer != "fix the login typo" {
		t.Fatalf("the draft must stay, got %q", st.PromptBuffer)
	}
	if !strings.Contains(st.StatusToast, "start controlrod inside alpha or beta") {
		t.Fatalf("the toast must say what to do, got %q", st.StatusToast)
	}
	// The empty prompt says it too, before anything is typed.
	empty := ApplyRepoPick(composeState(), RepoPick{Note: "This folder is not one of your repositories: start controlrod inside alpha or beta"})
	empty.Width = 140
	if out := StripANSI(Render(empty)); !strings.Contains(out, "start controlrod inside alpha or beta") || strings.Contains(out, "type a task for") {
		t.Fatalf("the empty prompt must say there is no repository here:\n%s", out)
	}
	// Once a repository is found, tasks go to it again.
	st = ApplyRepoPick(st, RepoPick{Path: "/repos/alpha", Name: "alpha"})
	st, act = Update(st, KeyEvent{Kind: KeyEnter})
	if act.Kind != ActionDispatchPrompt || act.RepoPath != "/repos/alpha" {
		t.Fatalf("want the task sent to /repos/alpha, got %v %q", act.Kind, act.RepoPath)
	}
}

// Started from a folder inside a repository, the room sends the task to the repository, not the folder.
func TestRoomSendsToTheRepositoryNotTheFolder(t *testing.T) {
	root := t.TempDir()
	repo := filepath.Join(root, "repos", "alpha")
	gitRepo(t, repo)
	sub := filepath.Join(repo, "docs")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	keys := make(chan []byte, 4)
	var out bytes.Buffer
	done := make(chan error, 1)
	sent := make(chan string, 1)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor: true, Width: 100, RefreshInterval: time.Hour, Now: fixedTime, Keys: keys,
			DefaultRepo: sub,
			Fetcher:     func(context.Context) PlantSnapshot { return DemoSnapshot(fixedTime()) },
			Repos: func(context.Context) ([]LocalRepo, error) {
				return []LocalRepo{{Name: "alpha", Path: repo}}, nil
			},
			Dispatcher: func(_ context.Context, repoPath, _ string) (DispatchResult, error) {
				sent <- repoPath
				return DispatchResult{CardID: "cap_1"}, nil
			},
		}, strings.NewReader(""), &out)
	}()
	keys <- []byte("fix the login typo\r")
	select {
	case got := <-sent:
		if got != repo {
			t.Fatalf("want the task sent to %s, got %s", repo, got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the task was never sent")
	}
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("\x1b")
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("q\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

// When the app cannot be asked for the repositories, the room still sends from where it was started.
func TestRoomSendsWhenTheRepositoryListFails(t *testing.T) {
	keys := make(chan []byte, 4)
	var out bytes.Buffer
	done := make(chan error, 1)
	sent := make(chan string, 1)
	go func() {
		done <- Run(context.Background(), Config{
			NoColor: true, Width: 100, RefreshInterval: time.Hour, Now: fixedTime, Keys: keys,
			DefaultRepo: "/repos/acme",
			Fetcher:     func(context.Context) PlantSnapshot { return DemoSnapshot(fixedTime()) },
			Repos:       func(context.Context) ([]LocalRepo, error) { return nil, errors.New("the app is not answering") },
			Dispatcher: func(_ context.Context, repoPath, _ string) (DispatchResult, error) {
				sent <- repoPath
				return DispatchResult{CardID: "cap_1"}, nil
			},
		}, strings.NewReader(""), &out)
	}()
	keys <- []byte("fix the login typo\r")
	select {
	case got := <-sent:
		if got != "/repos/acme" {
			t.Fatalf("want /repos/acme, got %s", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the task was never sent")
	}
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("\x1b")
	time.Sleep(100 * time.Millisecond)
	keys <- []byte("q\r")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
