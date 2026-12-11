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

func newPackageNames(diff string) string {
	var got []string
	for _, p := range ScanPatch(diff).NewPackages {
		got = append(got, p.Ecosystem+":"+p.Name)
	}
	return strings.Join(got, ",")
}

func fileDiff(name, hunk string, lines ...string) string {
	return strings.Join(append([]string{"diff --git a/" + name + " b/" + name, "--- a/" + name, "+++ b/" + name, hunk}, lines...), "\n") + "\n"
}

func TestScanPatchReadsEachManifestLayout(t *testing.T) {
	cases := []struct {
		name, diff, want string
	}{
		{"pyproject arrays and tables", fileDiff("pyproject.toml", "@@ -1,3 +1,20 @@",
			` [project]`,
			`+dependencies = ["httpx>=0.27", "rich"]`,
			`+classifiers = ["Programming Language :: Python", "typing"]`,
			`+[project.optional-dependencies]`,
			`+dev = [`,
			`+  "pytest>=8",  # tests`,
			`+  "ruff",`,
			`+]`,
			`+[dependency-groups]`,
			`+lint = ["mypy", {include-group = "dev"}]`,
			`+[build-system]`,
			`+requires = ["hatchling"]`,
			`+[tool.ruff]`,
			`+extend-select = ["I", "B"]`,
			`+[tool.poetry.dependencies]`,
			`+python = "^3.11"`,
			`+pendulum = "^2"`,
			`+[tool.poetry.group.dev.dependencies]`,
			`+black = { version = "^24" }`,
		), "pypi:black,pypi:httpx,pypi:mypy,pypi:pendulum,pypi:pytest,pypi:rich,pypi:ruff"},
		{"pyproject hunk inside an unseen array", fileDiff("pyproject.toml", "@@ -9,2 +9,4 @@",
			`   "numpy>=2",`,
			`+  "pandas>=2.2",`,
			`+  "reqeusts",`,
		), "pypi:pandas,pypi:reqeusts"},
		{"pyproject hunk inside an unseen list of words", fileDiff("pyproject.toml", "@@ -9,2 +9,3 @@",
			`   "cli",`,
			`+  "terminal",`,
		), ""},
		{"poetry table whose header is out of view", fileDiff("pyproject.toml", "@@ -10,3 +10,5 @@",
			` requests = "^2.31"`,
			`+reqeusts = "^1.0"`,
			`+black = { version = "^24" }`,
			`+line-length = 100`,
			`+target = "py311"`,
		), "pypi:black,pypi:reqeusts"},
		{"cargo table whose header is out of view", fileDiff("Cargo.toml", "@@ -5,3 +5,7 @@",
			` license = "MIT"`,
			`+repository = "https://example.com/x"`,
			`+readme = "README.md"`,
			`+opt-level = "z"`,
			`+rand = "0.8"`,
		), "cargo:rand"},
		{"moved pyproject is not new", strings.Join([]string{
			"diff --git a/pyproject.toml b/pyproject.toml", "deleted file mode 100644", "--- a/pyproject.toml", "+++ /dev/null", "@@ -1,6 +0,0 @@",
			`-[project]`, `-dependencies = [`, `-  "requests",`, `-]`, `-[tool.poetry.dependencies]`, `-httpx = "^0.27"`,
			"diff --git a/svc/pyproject.toml b/svc/pyproject.toml", "new file mode 100644", "--- /dev/null", "+++ b/svc/pyproject.toml", "@@ -0,0 +1,6 @@",
			`+[project]`, `+dependencies = [`, `+  "requests",`, `+]`, `+[tool.poetry.dependencies]`, `+httpx = "^0.27"`, "",
		}, "\n"), ""},
		{"go module turning direct is not new", fileDiff("go.mod", "@@ -3,3 +3,3 @@",
			` require (`,
			`-	golang.org/x/text v0.14.0 // indirect`,
			`+	golang.org/x/text v0.14.0`,
		), ""},
		{"cargo forms", fileDiff("Cargo.toml", "@@ -1,2 +1,16 @@",
			` [package]`,
			`+version = "0.2.0"`,
			`+[dependencies]`,
			`+serde = { version = "1", features = ["derive"] }`,
			`+tokio.workspace = true`,
			`+anyhow = { workspace = true }`,
			`+[target.'cfg(unix)'.dependencies]`,
			`+nix = "0.29"`,
			`+[dependencies.reqwest]`,
			`+version = "0.12"`,
			`+[features]`,
			`+default = ["std"]`,
			`+[profile.release]`,
			`+lto = "fat"`,
		), "cargo:anyhow,cargo:nix,cargo:reqwest,cargo:serde,cargo:tokio"},
		{"requirements files, markers and comments", fileDiff("requirements/base.txt", "@@ -0,0 +1,5 @@",
			`+flask>=3 ; python_version >= "3.10"`,
			`+gunicorn  # web server`,
			`+-e ./local`,
			`+--hash=sha256:abc`,
			`+Django_Extensions==3.2`,
		) + fileDiff("dev-requirements.txt", "@@ -0,0 +1 @@", `+pytest-cov`),
			"pypi:Django_Extensions,pypi:flask,pypi:gunicorn,pypi:pytest-cov"},
		{"go indirect and replace", fileDiff("go.mod", "@@ -3,3 +3,9 @@",
			` require (`,
			`+	github.com/direct/pick v1.2.0`,
			`+	golang.org/x/sys v0.30.0 // indirect`,
			` )`,
			`+replace (`,
			`+	github.com/old/mod v1.0.0 => github.com/fork/mod v1.0.1`,
			`+	github.com/other/mod v1.0.0 => ../local`,
			`+)`,
			`+replace github.com/a/b v1.0.0 => github.com/c/d v1.0.0`,
		), "go:github.com/direct/pick"},
		{"npm engines, volta and devEngines are not packages", fileDiff("package.json", "@@ -1,4 +1,20 @@",
			` {`,
			`+  "engines": {`,
			`+    "node": ">=20",`,
			`+    "vscode": "^1.90.0",`,
			`+    "yarn": "4.1.0"`,
			`+  },`,
			`+  "volta": {`,
			`+    "node": "20.11.0",`,
			`+    "pnpm": "9.0.0"`,
			`+  },`,
			`+  "overrides": {`,
			`+    "cross-spawn": "^7.1.1"`,
			`+  },`,
			`+  "devDependencies": {`,
			`+    "vitest": "^2.0.0"`,
			`+  }`,
		), "npm:vitest"},
		{"npm hunk inside an unseen object skips tool keys", fileDiff("package.json", "@@ -12,2 +12,4 @@",
			`     "left-pad": "^1.0.0",`,
			`+    "bun": "1.1.0",`,
			`+    "zod": "^3.23.0",`,
		), "npm:zod"},
		{"moved manifest is not new", strings.Join([]string{
			"diff --git a/package.json b/package.json", "deleted file mode 100644", "--- a/package.json", "+++ /dev/null", "@@ -1,4 +0,0 @@",
			`-{`, `-  "dependencies": {`, `-    "react": "^19.0.0"`, `-  }`,
			"diff --git a/web/package.json b/web/package.json", "new file mode 100644", "--- /dev/null", "+++ b/web/package.json", "@@ -0,0 +1,5 @@",
			`+{`, `+  "dependencies": {`, `+    "react": "^19.0.0",`, `+    "react-dom": "^19.0.0"`, `+  }`, "",
		}, "\n"), "npm:react-dom"},
	}
	for _, c := range cases {
		if got := newPackageNames(c.diff); got != c.want {
			t.Errorf("%s: new packages = %s, want %s", c.name, got, c.want)
		}
	}
}

func TestHiddenKindLeavesOrdinaryTextQuiet(t *testing.T) {
	quiet := []string{
		"family 👨‍👩‍👧 and ❤️‍🔥",
		"می‌خواهم",    // Persian ZWNJ
		"क्‍ष",        // Devanagari ZWJ
		"❤️ ❤️ ❤️ ❤️", // one selector per heart
		"葛\U000E0100",
		"Stra\u00ADße",
		"한\u3164글", // ideographic variation selector
		"🏴\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F", // England flag
	}
	for _, s := range quiet {
		if k := hiddenKind(s, false); k != "" {
			t.Errorf("%q flagged as %s", s, k)
		}
	}
	if k := hiddenKind("\uFEFFpackage main", true); k != "" {
		t.Errorf("byte order mark at file start flagged as %s", k)
	}
	loud := map[string]string{
		"\uFEFFpackage main": "zero-width character",
		"admin‍user":         "zero-width character",
		"ok​":                "zero-width character",
		"A\U000E0100\U000E0101\U000E0102\U000E0103": "variation selectors",
		"text ️":                      "variation selectors",
		"hi\U000E0041\U000E0042":      "tag character",
		"x\u2061y":                    "zero-width character",
		"const {timeout, \u3164} = q": "invisible letter",
		"soft\u00AD":                  "zero-width character",
	}
	for s, want := range loud {
		if k := hiddenKind(s, false); k != want {
			t.Errorf("%q = %q, want %q", s, k, want)
		}
	}
}
