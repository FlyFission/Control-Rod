package governance

import (
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
	"unicode"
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
	jsonObjectKey  = regexp.MustCompile(`^\s*"([^"]+)"\s*:\s*\{\s*$`)
	goRequire      = regexp.MustCompile(`^\s*(?:require\s+)?([a-z0-9][\w.\-]*\.[a-z]{2,}(?:/[\w.\-~]+)+)\s+v\d`)
	goBlock        = regexp.MustCompile(`^\s*(require|replace|exclude|retract|tool|godebug)\s*\(\s*$`)
	requirement    = regexp.MustCompile(`^([A-Za-z0-9][A-Za-z0-9._\-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~]=|[<>]|===|@|$)`)
	tomlTable      = regexp.MustCompile(`^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$`)
	tomlKeyValue   = regexp.MustCompile(`^\s*"?([A-Za-z0-9][\w.\-]*?)"?\s*=\s*(.*)$`)
	tomlString     = regexp.MustCompile(`"([^"]*)"|'([^']*)'`)
	quotedRequire  = regexp.MustCompile(`^([A-Za-z0-9][A-Za-z0-9._\-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~]=|[<>;@]|===|$)`)
	versionSpec    = regexp.MustCompile(`^["'](?:[\^~=<>]*\s*\d|\*)[^"']*["']\s*(?:#.*)?$`)
	depTable       = regexp.MustCompile(`^\{[^}]*\b(?:version|path|git|workspace)\s*=`)
	inlineTable    = regexp.MustCompile(`\{[^}]*\}`)
	gemDep         = regexp.MustCompile(`^\s*gem\s+["']([\w.\-]+)["']`)
)

// npmDependencyKeys are the package.json objects that name packages a person chose.
var npmDependencyKeys = map[string]bool{
	"dependencies": true, "devDependencies": true, "peerDependencies": true, "optionalDependencies": true,
}

// npmNotPackages are keys that look like a dependency line but name a tool or a field (engines,
// volta, devEngines, packageManager), read when a hunk starts inside an object it cannot name.
var npmNotPackages = map[string]bool{
	"version": true, "node": true, "npm": true, "pnpm": true, "yarn": true, "bun": true, "deno": true,
	"vscode": true, "name": true, "packagemanager": true, "electron": true,
}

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
	case (strings.HasSuffix(base, ".txt") || strings.HasSuffix(base, ".in")) &&
		(strings.Contains(strings.ToLower(base), "requirements") || path.Base(path.Dir(file)) == "requirements"):
		return "requirements"
	}
	return ""
}

// manifestState follows where a diff is inside one manifest: the TOML table, package.json object,
// go.mod block or pyproject array the next line belongs to. A hunk that starts in the middle of a
// file leaves the place unknown until a header shows; unknown places use stricter line patterns.
type manifestState struct {
	eco     string
	section string // TOML table, package.json object key or go.mod block; "" when not known
	known   bool   // whether section was seen in this file
	array   string // pyproject key whose array the lines are in, "" when not in one
	oldSide bool   // reads the removed side of the diff
	// itemRun is set while a hunk with an unknown place shows a run of quoted requirement items, at
	// least one with a version or marker: bare names in that run are dependencies too.
	itemRun bool
}

// packageNames reads one line of a manifest (added, removed or context), moves the state, and
// returns the packages the line names.
func (st *manifestState) packageNames(line string) []string {
	switch st.eco {
	case "npm":
		return st.npm(line)
	case "go":
		return st.gomod(line)
	case "cargo":
		return st.cargo(line)
	case "pypi":
		return st.pyproject(line)
	case "requirements":
		return requirementsLine(line)
	case "rubygems":
		if m := gemDep.FindStringSubmatch(line); m != nil {
			return []string{m[1]}
		}
	}
	return nil
}

func (st *manifestState) npm(line string) []string {
	if m := jsonObjectKey.FindStringSubmatch(line); m != nil {
		st.section, st.known = m[1], true
		return nil
	}
	if t := strings.TrimSpace(line); t == "}" || t == "}," {
		st.section = ""
		return nil
	}
	m := packageJSONDep.FindStringSubmatch(line)
	if m == nil {
		return nil
	}
	if st.known {
		if npmDependencyKeys[st.section] {
			return []string{m[1]}
		}
		return nil
	}
	if npmNotPackages[strings.ToLower(m[1])] {
		return nil
	}
	return []string{m[1]}
}

func (st *manifestState) gomod(line string) []string {
	t := strings.TrimSpace(line)
	if m := goBlock.FindStringSubmatch(t); m != nil {
		st.section, st.known = m[1], true
		return nil
	}
	if t == ")" {
		st.section = ""
		return nil
	}
	// Packages a person did not choose (// indirect) and module swaps (replace) are not new picks.
	// The removed side keeps // indirect lines, so a module that turns direct is not new.
	if (strings.Contains(t, "// indirect") && !st.oldSide) || strings.Contains(t, "=>") {
		return nil
	}
	if st.known && st.section != "require" && !strings.HasPrefix(t, "require ") {
		return nil
	}
	if m := goRequire.FindStringSubmatch(t); m != nil {
		return []string{m[1]}
	}
	return nil
}

// tomlHeader moves the state to a new table and reports whether the line was a header.
func (st *manifestState) tomlHeader(line string) bool {
	m := tomlTable.FindStringSubmatch(line)
	if m == nil {
		return false
	}
	st.section, st.known, st.array = strings.ReplaceAll(strings.ReplaceAll(m[1], " ", ""), `"`, "'"), true, ""
	return true
}

func cargoDependencyTable(section string) bool {
	last := section
	if i := strings.LastIndex(section, "."); i >= 0 {
		last = section[i+1:]
	}
	switch last {
	case "dependencies", "dev-dependencies", "build-dependencies":
		return true
	}
	return false
}

func (st *manifestState) cargo(line string) []string {
	if st.tomlHeader(line) {
		// [dependencies.serde] names its package in the header.
		for _, t := range []string{"dependencies.", "dev-dependencies.", "build-dependencies."} {
			if i := strings.Index(st.section, t); i >= 0 && (i == 0 || st.section[i-1] == '.') {
				name := strings.Trim(st.section[i+len(t):], "'")
				st.section = "pkg:" + name
				return []string{name}
			}
		}
		return nil
	}
	if st.known && !cargoDependencyTable(st.section) {
		return nil
	}
	m := tomlKeyValue.FindStringSubmatch(line)
	if m == nil {
		return nil
	}
	key, value := m[1], strings.TrimSpace(m[2])
	// serde.workspace = true
	if strings.HasSuffix(key, ".workspace") {
		return []string{strings.TrimSuffix(key, ".workspace")}
	}
	if strings.Contains(key, ".") {
		return nil
	}
	if !st.known {
		// Without the table's name, only a value shaped like a dependency counts.
		if versionSpec.MatchString(value) || depTable.MatchString(value) {
			return []string{key}
		}
		return nil
	}
	if strings.HasPrefix(value, `"`) || strings.HasPrefix(value, "'") || strings.HasPrefix(value, "{") {
		return []string{key}
	}
	return nil
}

// pyproject reads PEP 621 dependency arrays ([project] dependencies, [project.optional-dependencies],
// [dependency-groups]) and Poetry dependency tables. Other arrays, such as build-system requires or
// tool settings, are not dependencies.
func (st *manifestState) pyproject(line string) []string {
	if st.tomlHeader(line) {
		return nil
	}
	if st.array != "" {
		end := strings.Contains(stripTOMLComment(line), "]")
		names := quotedRequirements(line, st.known)
		if end {
			st.array = ""
		}
		return names
	}
	m := tomlKeyValue.FindStringSubmatch(line)
	if m == nil {
		// A hunk that starts inside an array it cannot see shows bare quoted items. Without the
		// array's name, an item with a version or marker counts, and so does a bare name in a run
		// of items that holds one.
		if !st.known && strings.HasPrefix(strings.TrimSpace(line), `"`) {
			if names := quotedRequirements(line, false); len(names) > 0 {
				st.itemRun = true
				return names
			}
			if st.itemRun {
				return quotedRequirements(line, true)
			}
			return nil
		}
		st.itemRun = false
		return nil
	}
	st.itemRun = false
	key, value := m[1], strings.TrimSpace(m[2])
	if !st.known {
		// A Poetry table whose header the hunk does not show.
		if key != "python" && !strings.Contains(key, ".") && (versionSpec.MatchString(value) || depTable.MatchString(value)) {
			return []string{key}
		}
		return nil
	}
	poetry := strings.HasPrefix(st.section, "tool.poetry.") && strings.HasSuffix(st.section, "dependencies")
	if poetry {
		if key == "python" || strings.Contains(key, ".") {
			return nil
		}
		if strings.HasPrefix(value, `"`) || strings.HasPrefix(value, "'") || strings.HasPrefix(value, "{") || strings.HasPrefix(value, "[") {
			return []string{key}
		}
		return nil
	}
	depArray := (st.section == "project" && key == "dependencies") ||
		st.section == "project.optional-dependencies" || st.section == "dependency-groups"
	if !depArray || !strings.HasPrefix(value, "[") {
		return nil
	}
	if !strings.Contains(stripTOMLComment(value), "]") {
		st.array = key
	}
	return quotedRequirements(value, true)
}

func stripTOMLComment(s string) string {
	inStr := byte(0)
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case inStr != 0 && c == inStr:
			inStr = 0
		case inStr == 0 && (c == '"' || c == '\''):
			inStr = c
		case inStr == 0 && c == '#':
			return s[:i]
		}
	}
	return s
}

// quotedRequirements returns the package names of the quoted requirement strings on a line. A
// bare name ("requests") counts only where the array is known to hold dependencies.
func quotedRequirements(line string, known bool) []string {
	var names []string
	// Inline tables ({include-group = "dev"}) hold settings, not requirements.
	line = inlineTable.ReplaceAllString(stripTOMLComment(line), "")
	for _, m := range tomlString.FindAllStringSubmatch(line, -1) {
		s := strings.TrimSpace(m[1] + m[2])
		r := quotedRequire.FindStringSubmatch(s)
		if r == nil {
			continue
		}
		if !known && r[1] == s {
			continue
		}
		names = append(names, r[1])
	}
	return names
}

// requirementsLine reads one line of a pip requirements file: options (-r, -e, --hash) and
// comments are skipped, and environment markers and trailing comments are cut off.
func requirementsLine(line string) []string {
	t := strings.TrimSpace(line)
	if t == "" || strings.HasPrefix(t, "#") || strings.HasPrefix(t, "-") {
		return nil
	}
	if i := strings.Index(t, " #"); i >= 0 {
		t = strings.TrimSpace(t[:i])
	}
	if i := strings.Index(t, ";"); i >= 0 {
		t = strings.TrimSpace(t[:i])
	}
	if m := requirement.FindStringSubmatch(t); m != nil {
		return []string{m[1]}
	}
	return nil
}

// packageKey names a package the same way across files, so a manifest moved to a new path, or a
// package moved between files, is not new. PyPI names compare by their normalized form (PEP 503).
func packageKey(eco, name string) string {
	n := strings.ToLower(name)
	if eco == "pypi" || eco == "requirements" {
		eco = "pypi"
		n = strings.NewReplacer("_", "-", ".", "-").Replace(n)
		for strings.Contains(n, "--") {
			n = strings.ReplaceAll(n, "--", "-")
		}
	}
	return eco + "\x00" + n
}

func isFormatRune(r rune) bool {
	return (r >= 0x202A && r <= 0x202E) || (r >= 0x2066 && r <= 0x2069) || r == 0x200E || r == 0x200F || r == 0x061C ||
		isZeroWidth(r) || r == 0x200C || r == 0x200D || (r >= 0xE0000 && r <= 0xE007F)
}

// isZeroWidth is an invisible character with no shaping job in ordinary text.
func isZeroWidth(r rune) bool {
	return r == 0x200B || (r >= 0x2060 && r <= 0x2064) || (r >= 0x206A && r <= 0x206F) || r == 0xFEFF ||
		r == 0x180E || r == 0x034F || (r >= 0xFFF9 && r <= 0xFFFB)
}

// isHangulFiller is a blank Hangul letter. It belongs inside Korean text; elsewhere it is an
// invisible name (const {timeout, \u3164} = req.query).
func isHangulFiller(r rune) bool {
	return r == 0x3164 || r == 0x115F || r == 0x1160 || r == 0xFFA0
}

func isHangul(r rune) bool {
	return unicode.Is(unicode.Hangul, r) && !isHangulFiller(r)
}

func isVariationSelector(r rune) bool {
	return (r >= 0xFE00 && r <= 0xFE0F) || (r >= 0xE0100 && r <= 0xE01EF)
}

// hiddenKind names the first character in s a reviewer cannot see, or "" when there is none.
// Ordinary text stays quiet: emoji sequences joined by ZWJ, ZWJ and ZWNJ between letters of
// scripts such as Persian or Hindi, one variation selector after the character it styles, flag
// tag sequences, and a byte order mark at the very start of a file.
func hiddenKind(s string, fileStart bool) string {
	rs := []rune(s)
	visible := func(i int) bool {
		return i >= 0 && i < len(rs) && rs[i] > 0x7F && !isFormatRune(rs[i]) && !unicode.IsSpace(rs[i])
	}
	for i, r := range rs {
		switch {
		case r >= 0x202A && r <= 0x202E, r >= 0x2066 && r <= 0x2069, r == 0x200E, r == 0x200F, r == 0x061C:
			return "direction control"
		case r == 0xFEFF && i == 0 && fileStart:
			continue
		case r == 0x200C || r == 0x200D:
			// Joiners between two non-ASCII visible characters shape emoji and scripts.
			if visible(i-1) && visible(i+1) {
				continue
			}
			return "zero-width character"
		case isZeroWidth(r):
			return "zero-width character"
		case r == 0x00AD:
			// A soft hyphen inside a word is ordinary in German or Dutch text.
			if i > 0 && i+1 < len(rs) && unicode.IsLetter(rs[i-1]) && unicode.IsLetter(rs[i+1]) {
				continue
			}
			return "zero-width character"
		case isHangulFiller(r):
			if (i > 0 && isHangul(rs[i-1])) || (i+1 < len(rs) && isHangul(rs[i+1])) {
				continue
			}
			return "invisible letter"
		case r >= 0xE0000 && r <= 0xE007F:
			// A subdivision flag is U+1F3F4, tag letters, then U+E007F.
			j := i
			for j > 0 && rs[j-1] >= 0xE0020 && rs[j-1] <= 0xE007E {
				j--
			}
			k := i
			for k < len(rs) && rs[k] >= 0xE0020 && rs[k] <= 0xE007E {
				k++
			}
			if j > 0 && rs[j-1] == 0x1F3F4 && k < len(rs) && rs[k] == 0xE007F && k-j <= 6 {
				continue
			}
			if r == 0xE007F && i > 0 && rs[i-1] >= 0xE0020 && rs[i-1] <= 0xE007E {
				continue
			}
			return "tag character"
		case isVariationSelector(r):
			// One selector after a visible character styles it; a run of them, or one with nothing to
			// style, can carry hidden text.
			if i == 0 || isVariationSelector(rs[i-1]) || unicode.IsSpace(rs[i-1]) || isFormatRune(rs[i-1]) {
				return "variation selectors"
			}
		}
	}
	return ""
}

// ScanPatch reads a unified diff and reports the dependencies its added lines bring into a
// manifest and the added lines that hold invisible characters. A package named in a removed line
// of any manifest of the same ecosystem (a version bump, or a manifest that moved) is not new.
func ScanPatch(diff string) PatchScan {
	var scan PatchScan
	file, oldFile := "", ""
	var st, oldSt *manifestState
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
			inHeader, file, oldFile, st, oldSt = true, "", "", nil, nil
			continue
		case inHeader && strings.HasPrefix(raw, "--- "):
			oldFile = parseDiffHeaderPath(strings.TrimPrefix(raw, "--- "))
			continue
		case inHeader && strings.HasPrefix(raw, "+++ "):
			file = parseDiffHeaderPath(strings.TrimPrefix(raw, "+++ "))
			// A deleted manifest still names what it removed, so a manifest that moved is not new.
			name := file
			if name == "" {
				name = oldFile
			}
			if eco := manifestEcosystem(name); eco != "" {
				st, oldSt = &manifestState{eco: eco}, &manifestState{eco: eco, oldSide: true}
			}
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
			if st != nil {
				// A new hunk may start anywhere; the place is unknown until a header shows.
				*st, *oldSt = manifestState{eco: st.eco}, manifestState{eco: st.eco, oldSide: true}
			}
			continue
		}
		if file == "" && st == nil {
			continue
		}
		switch {
		case strings.HasPrefix(raw, "+"):
			line := raw[1:]
			if k := hiddenKind(line, newLine == 1); k != "" {
				scan.HiddenCharacters = append(scan.HiddenCharacters, HiddenCharacter{File: file, Line: newLine, Kind: k})
			}
			if st != nil {
				for _, name := range st.packageNames(line) {
					adds = append(adds, added{st.eco, name, file})
				}
			}
			newLine++
		case strings.HasPrefix(raw, "-"):
			if st != nil {
				// The old side has its own place, so a removed table header gives context to the
				// removed lines under it.
				for _, name := range oldSt.packageNames(raw[1:]) {
					removed[packageKey(st.eco, name)] = true
				}
			}
		case strings.HasPrefix(raw, " "):
			if st != nil {
				st.packageNames(raw[1:])
				oldSt.packageNames(raw[1:])
			}
			newLine++
		}
	}
	seen := map[string]bool{}
	for _, a := range adds {
		key := packageKey(a.eco, a.name)
		if removed[key] || seen[key] {
			continue
		}
		seen[key] = true
		eco := a.eco
		if eco == "requirements" {
			eco = "pypi"
		}
		scan.NewPackages = append(scan.NewPackages, PackageRef{Ecosystem: eco, Name: a.name, File: a.file})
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
