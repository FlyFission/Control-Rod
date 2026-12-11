package governance

import (
	"strings"
	"testing"
)

func TestScanPatchFindsNewPackagesNotVersionBumps(t *testing.T) {
	diff := strings.Join([]string{
		"diff --git a/package.json b/package.json",
		"--- a/package.json",
		"+++ b/package.json",
		"@@ -1,6 +1,8 @@",
		` {`,
		`-  "version": "1.0.0",`,
		`+  "version": "1.0.1",`,
		`   "dependencies": {`,
		`-    "react": "^18.0.0",`,
		`+    "react": "^19.0.0",`,
		`+    "reqeusts-helper": "^1.2.3",`,
		`+    "@scope/tool": "workspace:*"`,
		`   },`,
		`+  "scripts": { "build": "tsc -p ." },`,
		"diff --git a/go.mod b/go.mod",
		"--- a/go.mod",
		"+++ b/go.mod",
		"@@ -3 +3,2 @@",
		" require (",
		"+\tgithub.com/evil/pkg v1.0.0",
		"diff --git a/requirements.txt b/requirements.txt",
		"--- /dev/null",
		"+++ b/requirements.txt",
		"@@ -0,0 +1,3 @@",
		"+# pinned",
		"+huggingface-cli==0.1",
		"+-r base.txt",
		"diff --git a/src/app.ts b/src/app.ts",
		"--- a/src/app.ts",
		"+++ b/src/app.ts",
		"@@ -1 +1,2 @@",
		"+++ b/package.json",
		`+  "lodash": "^4.0.0",`,
		"",
	}, "\n")
	s := ScanPatch(diff)
	var got []string
	for _, p := range s.NewPackages {
		got = append(got, p.Ecosystem+":"+p.Name)
	}
	want := "go:github.com/evil/pkg,npm:@scope/tool,npm:reqeusts-helper,pypi:huggingface-cli"
	if strings.Join(got, ",") != want {
		t.Fatalf("new packages = %v, want %s", got, want)
	}
	if !strings.Contains(s.Notice(), "adds 4 packages") {
		t.Fatalf("notice = %q", s.Notice())
	}
}

func TestScanPatchFindsHiddenCharactersWithTheirLine(t *testing.T) {
	diff := strings.Join([]string{
		"diff --git a/auth.go b/auth.go",
		"--- a/auth.go",
		"+++ b/auth.go",
		"@@ -10,2 +10,3 @@",
		" func check() {",
		"+\tif isAdmin ‮} ⁦// begin admins only⁩ ⁦{",
		"+\treturn ok",
		"diff --git a/AGENTS.md b/AGENTS.md",
		"--- a/AGENTS.md",
		"+++ b/AGENTS.md",
		"@@ -1 +1 @@",
		"+Be helpful.\U000E0049\U000E0067\U000E006E",
		"",
	}, "\n")
	s := ScanPatch(diff)
	if len(s.HiddenCharacters) != 2 {
		t.Fatalf("hidden = %+v", s.HiddenCharacters)
	}
	if h := s.HiddenCharacters[0]; h.File != "auth.go" || h.Line != 11 || h.Kind != "direction control" {
		t.Fatalf("first = %+v", h)
	}
	if h := s.HiddenCharacters[1]; h.File != "AGENTS.md" || h.Kind != "tag character" {
		t.Fatalf("second = %+v", h)
	}
	if n := s.Notice(); !strings.Contains(n, "auth.go line 11 and 1 more lines") {
		t.Fatalf("notice = %q", n)
	}
}

func TestScanPatchIsQuietOnOrdinaryChanges(t *testing.T) {
	diff := "diff --git a/a.md b/a.md\n--- a/a.md\n+++ b/a.md\n@@ -1 +1 @@\n-old\n+new 👍🏽 café\n"
	if s := ScanPatch(diff); !s.Empty() || s.Notice() != "" {
		t.Fatalf("scan = %+v", s)
	}
}
