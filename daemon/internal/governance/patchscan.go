package governance

import (
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
)

// PatchScan is what a quiet read of an author's patch notices. It never holds a run: the run log
// gets one line and the flight recorder gets the names and counts, so a person can look before merge.
type PatchScan struct {
	// NewPackages are dependencies the patch adds to a manifest, by ecosystem and name.
	NewPackages []PackageRef `json:"new_packages,omitempty"`
	// HiddenCharacters are invisible or direction-changing characters in added lines (Trojan Source,
	// hidden prompt text), by file and line.
	HiddenCharacters []HiddenCharacter `json:"hidden_characters,omitempty"`
}

// PackageRef names one dependency a patch adds.
type PackageRef struct {
	Ecosystem string `json:"ecosystem"`
	Name      string `json:"name"`
	File      string `json:"file"`
}

// HiddenCharacter is one added line that holds characters a reviewer cannot see.
type HiddenCharacter struct {
	File string `json:"file"`
	Line int    `json:"line"`
	Kind string `json:"kind"`
}

// Empty reports whether the scan noticed nothing.
func (s PatchScan) Empty() bool { return len(s.NewPackages) == 0 && len(s.HiddenCharacters) == 0 }

var (
	packageJSONDep = regexp.MustCompile(`^\s*"(@?[A-Za-z0-9][\w.\-]*(?:/[\w.\-]+)?)"\s*:\s*"(?:[\^~<>=]*\d|\*|latest|workspace:|npm:|github:|git\+|file:|link:)`)
	goRequire      = regexp.MustCompile(`^\s*(?:require\s+)?([a-z0-9][\w.\-]*\.[a-z]{2,}(?:/[\w.\-~]+)+)\s+v\d`)
	requirement    = regexp.MustCompile(`^\s*([A-Za-z0-9][A-Za-z0-9._\-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~]=|[<>]|@|$)`)
	cargoDep       = regexp.MustCompile(`^\s*([A-Za-z0-9][\w\-]*)\s*=\s*(?:"[\^~=<>]*\d|\{[^}]*\b(?:version|git|path)\s*=)`)
	pyprojectDep   = regexp.MustCompile(`^\s*"([A-Za-z0-9][A-Za-z0-9._\-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~]=|[<>;]|")`)
	gemDep         = regexp.MustCompile(`^\s*gem\s+["']([\w.\-]+)["']`)
)

// manifestEcosystem names the ecosystem of a dependency manifest, or "" for any other file.
// Lockfiles are left out: they list every transitive package and say nothing a person chose.
func manifestEcosystem(file string) string {
	base := path.Base(file)
	switch {
	case base == "package.json":
		return "npm"
	case base == "go.mod":
		return "go"
	case base == "Cargo.toml":
		return "cargo"
	case base == "pyproject.toml":
		return "pypi"
	case base == "Gemfile":
		return "rubygems"
	case strings.HasPrefix(base, "requirements") && strings.HasSuffix(base, ".txt"):
		return "pypi"
	}
	return ""
}

func packageFromLine(eco, line string) string {
	var re *regexp.Regexp
	switch eco {
	case "npm":
		re = packageJSONDep
	case "go":
		re = goRequire
	case "cargo":
		re = cargoDep
	case "pypi":
		if strings.Contains(line, `"`) {
			re = pyprojectDep
		} else {
			re = requirement
		}
	case "rubygems":
		re = gemDep
	}
	if re == nil {
		return ""
	}
	m := re.FindStringSubmatch(line)
	if m == nil {
		return ""
	}
	name := m[1]
	// Keys that look like a dependency in package.json or a TOML file but are not one.
	switch strings.ToLower(name) {
	case "version", "node", "npm", "pnpm", "python", "edition", "rust-version", "name", "packagemanager", "requires-python":
		return ""
	}
	if eco == "pypi" && (strings.HasPrefix(line, "-") || strings.HasPrefix(strings.TrimSpace(line), "#")) {
		return ""
	}
	return name
}

// hiddenKind names the first character in s a reviewer cannot see, or "" when there is none.
func hiddenKind(s string) string {
	for _, r := range s {
		switch {
		case r >= 0x202A && r <= 0x202E, r >= 0x2066 && r <= 0x2069, r == 0x200E, r == 0x200F, r == 0x061C:
			return "direction control"
		case r == 0x200B, r == 0x200C, r == 0x200D, r == 0x2060, r == 0x2062, r == 0x2063, r == 0x2064, r == 0xFEFF, r == 0x00AD:
			return "zero-width character"
		case r >= 0xE0000 && r <= 0xE007F:
			return "tag character"
		case r >= 0xFE00 && r <= 0xFE0F, r >= 0xE0100 && r <= 0xE01EF:
			// A variation selector after an emoji is ordinary; a run of them can carry hidden text.
			if strings.Count(s, string(r)) > 2 {
				return "variation selectors"
			}
		}
	}
	return ""
}

// ScanPatch reads a unified diff and reports the dependencies its added lines bring into a
// manifest and the added lines that hold invisible characters. A package already named in a
// removed line of the same file (a version bump) is not new.
func ScanPatch(diff string) PatchScan {
	var scan PatchScan
	file, eco := "", ""
	newLine := 0
	removed := map[string]bool{}
	type added struct{ eco, name, file string }
	var adds []added
	// File headers come between "diff --git" and the first hunk; inside a hunk, a line such as
	// "+++ x" is an added line that starts with "++".
	inHeader := true
	for _, raw := range strings.Split(diff, "\n") {
		switch {
		case strings.HasPrefix(raw, "diff --git "):
			inHeader, file, eco = true, "", ""
			continue
		case inHeader && strings.HasPrefix(raw, "+++ "):
			file = parseDiffHeaderPath(strings.TrimPrefix(raw, "+++ "))
			eco = manifestEcosystem(file)
			continue
		case inHeader && !strings.HasPrefix(raw, "@@"):
			continue
		case strings.HasPrefix(raw, "@@"):
			inHeader = false
			var a, b, c, d int
			if n, _ := fmt.Sscanf(raw, "@@ -%d,%d +%d,%d", &a, &b, &c, &d); n >= 3 {
				newLine = c
			} else if n, _ := fmt.Sscanf(raw, "@@ -%d +%d", &a, &c); n == 2 {
				newLine = c
			} else if n, _ := fmt.Sscanf(raw, "@@ -%d,%d +%d", &a, &b, &c); n == 3 {
				newLine = c
			}
			continue
		}
		if file == "" {
			continue
		}
		switch {
		case strings.HasPrefix(raw, "+"):
			line := raw[1:]
			if k := hiddenKind(line); k != "" {
				scan.HiddenCharacters = append(scan.HiddenCharacters, HiddenCharacter{File: file, Line: newLine, Kind: k})
			}
			if eco != "" {
				if name := packageFromLine(eco, line); name != "" {
					adds = append(adds, added{eco, name, file})
				}
			}
			newLine++
		case strings.HasPrefix(raw, "-"):
			if eco != "" {
				if name := packageFromLine(eco, raw[1:]); name != "" {
					removed[file+"\x00"+strings.ToLower(name)] = true
				}
			}
		case strings.HasPrefix(raw, " "):
			newLine++
		}
	}
	seen := map[string]bool{}
	for _, a := range adds {
		key := a.file + "\x00" + strings.ToLower(a.name)
		if removed[key] || seen[key] {
			continue
		}
		seen[key] = true
		scan.NewPackages = append(scan.NewPackages, PackageRef{Ecosystem: a.eco, Name: a.name, File: a.file})
	}
	sort.SliceStable(scan.NewPackages, func(i, j int) bool {
		if scan.NewPackages[i].Ecosystem != scan.NewPackages[j].Ecosystem {
			return scan.NewPackages[i].Ecosystem < scan.NewPackages[j].Ecosystem
		}
		return scan.NewPackages[i].Name < scan.NewPackages[j].Name
	})
	return scan
}

// Notice is the one run-log line for a scan, or "" when it noticed nothing.
func (s PatchScan) Notice() string {
	var parts []string
	if n := len(s.NewPackages); n > 0 {
		names := make([]string, 0, n)
		for i, p := range s.NewPackages {
			if i == 8 {
				names = append(names, fmt.Sprintf("and %d more", n-8))
				break
			}
			names = append(names, p.Name+" ("+p.Ecosystem+")")
		}
		word := "packages"
		if n == 1 {
			word = "package"
		}
		parts = append(parts, fmt.Sprintf("this change adds %d %s: %s. Check each is the one you meant before merge", n, word, strings.Join(names, ", ")))
	}
	if n := len(s.HiddenCharacters); n > 0 {
		h := s.HiddenCharacters[0]
		where := fmt.Sprintf("%s line %d", h.File, h.Line)
		if n > 1 {
			where += fmt.Sprintf(" and %d more lines", n-1)
		}
		parts = append(parts, fmt.Sprintf("added text holds characters you cannot see (%s, %s). Read it in a hex view before merge", h.Kind, where))
	}
	return strings.Join(parts, "; ")
}
