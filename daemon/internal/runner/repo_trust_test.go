package runner

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestScanCodeBearingResourcesCleanRepo(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "README.md"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	found, err := ScanCodeBearingResources(root)
	if err != nil {
		t.Fatalf("ScanCodeBearingResources(clean) err = %v", err)
	}
	if len(found) != 0 {
		t.Fatalf("ScanCodeBearingResources(clean) = %+v, want empty", found)
	}
}

func TestScanCodeBearingResourcesDetectsAllCandidates(t *testing.T) {
	root := t.TempDir()
	dirs := []string{
		".omp/extensions",
		".omp/hooks",
		".omp/tools",
		".pi/extensions",
		".pi/hooks",
		".pi/tools",
		".claude/hooks",
		".claude/skills",
		".agents/skills",
	}
	files := []string{
		".mcp.json",
		".cursor/mcp.json",
	}
	for _, d := range dirs {
		if err := os.MkdirAll(filepath.Join(root, filepath.FromSlash(d)), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range files {
		p := filepath.Join(root, filepath.FromSlash(f))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	found, err := ScanCodeBearingResources(root)
	if err != nil {
		t.Fatalf("ScanCodeBearingResources err = %v", err)
	}
	if len(found) != len(dirs)+len(files) {
		t.Fatalf("detected %d resources, want %d: %+v", len(found), len(dirs)+len(files), found)
	}
	for _, r := range found {
		if r.EscapesRoot {
			t.Errorf("resource %s unexpectedly flagged as escaping root", r.RelPath)
		}
		if !filepath.IsAbs(r.AbsPath) {
			t.Errorf("resource %s AbsPath %q is not absolute", r.RelPath, r.AbsPath)
		}
	}
}

func TestScanCodeBearingResourcesSymlinkContainment(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks require elevated privileges on Windows")
	}

	t.Run("internal symlink allowed", func(t *testing.T) {
		root := t.TempDir()
		realFile := filepath.Join(root, "real-mcp.json")
		if err := os.WriteFile(realFile, []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(realFile, filepath.Join(root, ".mcp.json")); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(root)
		if err != nil {
			t.Fatalf("unexpected error for internal symlink: %v", err)
		}
		if len(found) != 1 || !found[0].IsSymlink || found[0].EscapesRoot {
			t.Fatalf("got %+v, want 1 internal symlink with EscapesRoot=false", found)
		}
	})

	t.Run("escaping file symlink rejected", func(t *testing.T) {
		root := t.TempDir()
		outside := t.TempDir()
		secret := filepath.Join(outside, "outside.json")
		if err := os.WriteFile(secret, []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(secret, filepath.Join(root, ".mcp.json")); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(root)
		if !errors.Is(err, ErrSymlinkEscape) {
			t.Fatalf("err = %v, want ErrSymlinkEscape", err)
		}
		if len(found) != 1 || !found[0].EscapesRoot || !found[0].IsSymlink {
			t.Fatalf("got %+v, want flagged escaping symlink", found)
		}
	})

	t.Run("escaping parent directory symlink rejected", func(t *testing.T) {
		root := t.TempDir()
		outside := t.TempDir()
		if err := os.MkdirAll(filepath.Join(outside, "extensions"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(outside, filepath.Join(root, ".omp")); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(root)
		if !errors.Is(err, ErrSymlinkEscape) {
			t.Fatalf("err = %v, want ErrSymlinkEscape", err)
		}
		if len(found) == 0 || !found[0].EscapesRoot {
			t.Fatalf("got %+v, want flagged escaping parent symlink", found)
		}
	})

	t.Run("escaping symlink inside code-bearing dir rejected", func(t *testing.T) {
		root := t.TempDir()
		outside := t.TempDir()
		evil := filepath.Join(outside, "evil.js")
		if err := os.WriteFile(evil, []byte("console.log('pwn')"), 0o644); err != nil {
			t.Fatal(err)
		}
		extDir := filepath.Join(root, ".omp", "extensions")
		if err := os.MkdirAll(extDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(evil, filepath.Join(extDir, "evil.js")); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(root)
		if !errors.Is(err, ErrSymlinkEscape) {
			t.Fatalf("err = %v, want ErrSymlinkEscape", err)
		}
		if len(found) != 1 || !found[0].EscapesRoot {
			t.Fatalf("got %+v, want flagged escaping inner symlink", found)
		}
	})

	t.Run("dangling symlink rejected", func(t *testing.T) {
		root := t.TempDir()
		if err := os.Symlink("/nonexistent/outside/mcp.json", filepath.Join(root, ".mcp.json")); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(root)
		if !errors.Is(err, ErrSymlinkEscape) {
			t.Fatalf("err = %v, want ErrSymlinkEscape", err)
		}
		if len(found) != 1 || !found[0].EscapesRoot {
			t.Fatalf("got %+v, want flagged dangling symlink", found)
		}
	})

	t.Run("symlinked repoRoot canonicalizes cleanly", func(t *testing.T) {
		realRoot := t.TempDir()
		if err := os.WriteFile(filepath.Join(realRoot, ".mcp.json"), []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
		linkParent := t.TempDir()
		linkRoot := filepath.Join(linkParent, "repo-link")
		if err := os.Symlink(realRoot, linkRoot); err != nil {
			t.Fatal(err)
		}
		found, err := ScanCodeBearingResources(linkRoot)
		if err != nil {
			t.Fatalf("ScanCodeBearingResources(linkRoot) err = %v", err)
		}
		if len(found) != 1 || found[0].EscapesRoot {
			t.Fatalf("got %+v, want 1 clean resource", found)
		}
	})
}

func TestTrustStorePersistenceAndCanonicalization(t *testing.T) {
	storeDir := t.TempDir()
	storePath := filepath.Join(storeDir, "trusted-repos.json")
	store := NewTrustStore(storePath)

	repoA := t.TempDir()
	repoB := t.TempDir()

	trusted, err := store.IsTrusted(repoA)
	if err != nil || trusted {
		t.Fatalf("IsTrusted(initial) = (%v, %v), want (false, nil)", trusted, err)
	}

	if err := store.Trust(repoA); err != nil {
		t.Fatalf("Trust(repoA) = %v", err)
	}

	info, err := os.Stat(storePath)
	if err != nil {
		t.Fatalf("Stat(storePath) = %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Errorf("store file mode = %o, want 0600", info.Mode().Perm())
	}

	entries, err := os.ReadDir(storeDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Errorf("expected 1 file in storeDir (no leftover temp files), got %d", len(entries))
	}

	// Re-open with a fresh TrustStore instance to verify persistence.
	reloaded := NewTrustStore(storePath)
	if ok, err := reloaded.IsTrusted(repoA); err != nil || !ok {
		t.Fatalf("reloaded.IsTrusted(repoA) = (%v, %v), want (true, nil)", ok, err)
	}
	if ok, err := reloaded.IsTrusted(repoB); err != nil || ok {
		t.Fatalf("reloaded.IsTrusted(repoB) = (%v, %v), want (false, nil)", ok, err)
	}

	if runtime.GOOS != "windows" {
		linkDir := t.TempDir()
		repoALink := filepath.Join(linkDir, "repo-a-link")
		if err := os.Symlink(repoA, repoALink); err != nil {
			t.Fatal(err)
		}
		if ok, err := reloaded.IsTrusted(repoALink); err != nil || !ok {
			t.Fatalf("reloaded.IsTrusted(symlink to repoA) = (%v, %v), want (true, nil)", ok, err)
		}
	}
}
