//go:build !windows

package terminal

import (
	"bytes"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/creack/pty"
)

func mustWrite(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func needShell(t *testing.T, name string) string {
	t.Helper()
	p, err := exec.LookPath(name)
	if err != nil {
		t.Skipf("%s is not installed", name)
	}
	return p
}

// repo makes a git repository with one commit on branch and returns its folder.
func repo(t *testing.T, branch string, dirty bool) string {
	t.Helper()
	dir := t.TempDir()
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	run := func(args ...string) {
		c := exec.Command("git", append([]string{"-C", dir}, args...)...)
		c.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1")
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run("init", "-q", "-b", "main")
	run("config", "user.email", "t@example.com")
	run("config", "user.name", "T")
	mustWrite(t, filepath.Join(dir, "a.txt"), "a\n")
	run("add", ".")
	run("commit", "-q", "-m", "first")
	if branch != "main" {
		run("checkout", "-q", "-b", branch)
	}
	if dirty {
		mustWrite(t, filepath.Join(dir, "new.txt"), "n\n")
	}
	return dir
}

// session starts the card terminal's shell the way `controlrod pty` does (card prompt on or off), in dir
// with the given HOME and extra environment, feeds it script, and returns everything it printed.
func shellSession(t *testing.T, shell, dir, home string, prompt bool, extraEnv []string, script string) string {
	t.Helper()
	cmd, err := Command(shell, dir)
	if err != nil {
		t.Fatal(err)
	}
	cmd.Env = append([]string{"HOME=" + home, "PATH=/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin", "TERM=xterm-256color", "LANG=en_US.UTF-8", "USER=tester"}, extraEnv...)
	if prompt {
		shimDir, err := PrepareCardPrompt(filepath.Join(t.TempDir(), "terminal-shell"))
		if err != nil {
			t.Fatal(err)
		}
		if !ApplyCardPrompt(cmd, shimDir) {
			t.Fatalf("%s did not get the card prompt", shell)
		}
	}
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: 200, Rows: 40})
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out bytes.Buffer
	done := make(chan struct{})
	go func() { _, _ = io.Copy(&out, f); close(done) }()
	time.Sleep(1200 * time.Millisecond) // startup files, then the first git answer
	if _, err := f.WriteString(script + "\nexit\n"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatalf("shell did not end; output so far:\n%s", out.String())
	}
	_ = cmd.Wait()
	return out.String()
}

// shows pulls out what the script printed between @@ markers, by name.
func shows(out, name string) string {
	m := regexp.MustCompile(`(?s)@@` + name + `=(.*?)@@`).FindAllStringSubmatch(out, -1)
	if len(m) == 0 {
		return "<missing>"
	}
	return m[len(m)-1][1]
}

func TestPrepareCardPromptWritesFixedFilesOwnedByThePerson(t *testing.T) {
	root := filepath.Join(t.TempDir(), "data", "terminal-shell")
	dir, err := PrepareCardPrompt(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range shim {
		want, _ := shimFiles.ReadFile(f.from)
		got, err := os.ReadFile(filepath.Join(dir, f.to))
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("%s: err=%v, content differs from the compiled-in file", f.to, err)
		}
		if info, _ := os.Stat(filepath.Join(dir, f.to)); info.Mode().Perm()&0o022 != 0 {
			t.Errorf("%s is writable by others: %v", f.to, info.Mode())
		}
	}
	for _, d := range []string{dir, filepath.Join(dir, "zsh"), filepath.Join(dir, "bash")} {
		if info, _ := os.Stat(d); info.Mode().Perm()&0o077 != 0 {
			t.Errorf("%s is open to others: %v", d, info.Mode())
		}
	}
	// A second start rewrites the same files without a mess left behind.
	if _, err := PrepareCardPrompt(root); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "zsh"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".new-") {
			t.Errorf("a temporary file was left: %s", e.Name())
		}
	}
}

func TestPrepareCardPromptRefusesUnsafeFolders(t *testing.T) {
	base := t.TempDir()
	if _, err := PrepareCardPrompt("relative/dir"); err == nil {
		t.Error("a relative folder was accepted")
	}
	open := filepath.Join(base, "open")
	if err := os.Mkdir(open, 0o777); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(open, 0o777); err != nil {
		t.Fatal(err)
	}
	if _, err := PrepareCardPrompt(open); err == nil {
		t.Error("a folder writable by others was accepted")
	}
	target := filepath.Join(base, "target")
	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(base, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if _, err := PrepareCardPrompt(link); err == nil {
		t.Error("a link was accepted as the folder")
	}
	// A shim file that someone replaced by a link is refused, not written through.
	good := filepath.Join(base, "good")
	if _, err := PrepareCardPrompt(good); err != nil {
		t.Fatal(err)
	}
	victim := filepath.Join(base, "victim")
	mustWrite(t, victim, "keep")
	rc := filepath.Join(good, "zsh", ".zshrc")
	_ = os.Remove(rc)
	if err := os.Symlink(victim, rc); err != nil {
		t.Fatal(err)
	}
	if _, err := PrepareCardPrompt(good); err == nil {
		t.Error("a link in place of a shim file was accepted")
	}
	if b, _ := os.ReadFile(victim); string(b) != "keep" {
		t.Errorf("the file behind the link was written: %q", b)
	}
}

func TestApplyCardPromptChangesOnlyZshAndBash(t *testing.T) {
	zsh := &exec.Cmd{Path: "/bin/zsh", Args: []string{"/bin/zsh", "-l"}, Env: []string{"A=1", "ZDOTDIR=/home/me/.config/zsh", "CR_CARD_ZDOTDIR=/evil", "CR_CARD_ZDOTDIR_SET=1"}}
	if !ApplyCardPrompt(zsh, "/shim") {
		t.Fatal("zsh not changed")
	}
	want := []string{"A=1", "ZDOTDIR=/shim/zsh", "CR_CARD_ZDOTDIR=/home/me/.config/zsh", "CR_CARD_ZDOTDIR_SET=1"}
	if strings.Join(zsh.Env, "\n") != strings.Join(want, "\n") || strings.Join(zsh.Args, " ") != "/bin/zsh -l" {
		t.Errorf("zsh env %v args %v", zsh.Env, zsh.Args)
	}
	unset := &exec.Cmd{Path: "/opt/homebrew/bin/zsh", Args: []string{"zsh", "-l"}, Env: []string{"A=1"}}
	ApplyCardPrompt(unset, "/shim")
	if got := strings.Join(unset.Env, " "); !strings.Contains(got, "CR_CARD_ZDOTDIR_SET=0") {
		t.Errorf("an unset ZDOTDIR must be remembered as unset: %s", got)
	}
	bash := &exec.Cmd{Path: "/bin/bash", Args: []string{"/bin/bash", "-l"}}
	if !ApplyCardPrompt(bash, "/shim") || strings.Join(bash.Args, " ") != "/bin/bash --rcfile /shim/bash/bashrc -i" {
		t.Errorf("bash args %v", bash.Args)
	}
	for _, other := range []string{"/usr/bin/fish", "/bin/sh", "/bin/dash", "/usr/bin/nu"} {
		c := &exec.Cmd{Path: other, Args: []string{other, "-l"}, Env: []string{"A=1"}}
		if ApplyCardPrompt(c, "/shim") || strings.Join(c.Args, " ") != other+" -l" || len(c.Env) != 1 {
			t.Errorf("%s was changed: %v %v", other, c.Args, c.Env)
		}
	}
}

func TestShimFilesHoldNothingFromOutside(t *testing.T) {
	// The files are compiled in; this guards against someone templating a branch, path or id into them.
	for _, f := range shim {
		b, _ := shimFiles.ReadFile(f.from)
		for _, bad := range []string{"{{", "%!", "eval ", "prompt_subst", "PROMPT_SUBST"} {
			if bytes.Contains(b, []byte(bad)) && !(f.to == "card-prompt.zsh" && bad == "prompt_subst") {
				t.Errorf("%s contains %q", f.to, bad)
			}
		}
	}
}

func TestZshCardPromptKeepsThePersonsSetupAndShowsTheCard(t *testing.T) {
	zsh := needShell(t, "zsh")
	home := t.TempDir()
	rc := "alias crtest='echo aliased'\nexport PATH=\"$HOME/mybin:$PATH\"\nmycrfn() { echo fn; }\nexport FROM_RC=yes\nHISTFILE=$HOME/.my_hist\n"
	mustWrite(t, filepath.Join(home, ".zshrc"), rc)
	mustWrite(t, filepath.Join(home, ".zshenv"), "export FROM_ENV=yes\n")
	mustWrite(t, filepath.Join(home, ".zprofile"), "export FROM_PROFILE=yes\n")
	mustWrite(t, filepath.Join(home, ".zlogin"), "export FROM_LOGIN=yes\n")
	dir := repo(t, "cr/do-a-full-debug-and-issue-analysis-c5845a", true)
	out := shellSession(t, zsh, dir, home, true, nil, `sleep 0.5
print -r -- "@@PROMPT=$PROMPT@@"
print -r -- "@@ALIAS=$(alias crtest)@@"
print -r -- "@@PATHHAS=${PATH%%:*}@@"
print -r -- "@@FN=$+functions[mycrfn]@@"
print -r -- "@@VARS=$FROM_ENV $FROM_PROFILE $FROM_LOGIN $FROM_RC@@"
print -r -- "@@ZDOTDIR=${ZDOTDIR-unset}@@"
print -r -- "@@LEAK=$(env | grep -c 'CONTROLROD_\|CR_CARD_')@@"
print -r -- "@@HIST=$HISTFILE@@"`)
	p := shows(out, "PROMPT")
	for _, want := range []string{"do-a-full-debu…c5845a", "●", "❯"} {
		if !strings.Contains(p, want) {
			t.Errorf("prompt %q lacks %q\n%s", p, want, out)
		}
	}
	if strings.Contains(p, "tester") || strings.Contains(p, "%m") || strings.Contains(p, "%n") {
		t.Errorf("the prompt still shows user or host: %q", p)
	}
	if got := shows(out, "ALIAS"); !strings.Contains(got, "aliased") {
		t.Errorf("alias missing: %q", got)
	}
	if got := shows(out, "PATHHAS"); got != filepath.Join(home, "mybin") {
		t.Errorf("PATH entry missing: %q", got)
	}
	if got := shows(out, "FN"); got != "1" {
		t.Errorf("function missing: %q", got)
	}
	if got := shows(out, "VARS"); got != "yes yes yes yes" {
		t.Errorf("startup files did not all run: %q", got)
	}
	if got := shows(out, "ZDOTDIR"); got != "unset" {
		t.Errorf("ZDOTDIR must be given back as the person had it (unset), got %q", got)
	}
	if got := shows(out, "LEAK"); got != "0" {
		t.Errorf("Control Rod's settings reached the shell: %q", got)
	}
	if got := shows(out, "HIST"); got != filepath.Join(home, ".my_hist") {
		t.Errorf("HISTFILE %q", got)
	}
	if b, _ := os.ReadFile(filepath.Join(home, ".zshrc")); string(b) != rc {
		t.Error("the person's .zshrc was changed")
	}
	entries, _ := os.ReadDir(home)
	for _, e := range entries {
		if e.Name() == ".zcompdump" || strings.HasPrefix(e.Name(), ".zsh_") {
			continue
		}
	}
}

func TestZshHistoryStaysWithThePersonWhenTheyHaveNoHistfile(t *testing.T) {
	zsh := needShell(t, "zsh")
	if _, err := os.Stat("/etc/zshrc"); err != nil {
		t.Skip("no /etc/zshrc, which is what sets HISTFILE")
	}
	home := t.TempDir()
	dir := repo(t, "main", false)
	out := shellSession(t, zsh, dir, home, true, nil, `print -r -- "@@HIST=$HISTFILE@@"`)
	got := shows(out, "HIST")
	if strings.Contains(got, "terminal-shell") || (got != "<missing>" && got != filepath.Join(home, ".zsh_history")) {
		t.Errorf("history file %q", got)
	}
}

func TestZshFollowsAZdotdirTheirOwnZshenvSets(t *testing.T) {
	zsh := needShell(t, "zsh")
	home := t.TempDir()
	zd := filepath.Join(home, ".config", "zsh")
	mustWrite(t, filepath.Join(home, ".zshenv"), "export ZDOTDIR=\"$HOME/.config/zsh\"\n")
	mustWrite(t, filepath.Join(zd, ".zshrc"), "alias crtest='echo moved'\nexport RC_SAW=\"$ZDOTDIR\"\n")
	mustWrite(t, filepath.Join(zd, ".zprofile"), "export PROF_SAW=yes\n")
	dir := repo(t, "main", false)
	out := shellSession(t, zsh, dir, home, true, nil, `print -r -- "@@ALIAS=$(alias crtest)@@"
print -r -- "@@SAW=$RC_SAW $PROF_SAW@@"
print -r -- "@@ZDOTDIR=$ZDOTDIR@@"`)
	if got := shows(out, "ALIAS"); !strings.Contains(got, "moved") {
		t.Errorf("their relocated .zshrc did not run: %q", got)
	}
	if got := shows(out, "SAW"); got != zd+" yes" {
		t.Errorf("their files saw %q", got)
	}
	if got := shows(out, "ZDOTDIR"); got != zd {
		t.Errorf("ZDOTDIR after start = %q, want theirs %q", got, zd)
	}
}

func TestZshLeavesAPromptThePersonAlreadyHas(t *testing.T) {
	zsh := needShell(t, "zsh")
	dir := repo(t, "cr/x-c5845a", false)
	cases := map[string]string{
		"a PROMPT of their own":       "PROMPT='mine> '\n",
		"a PS1 of their own":          "PS1='mine> '\n",
		"an RPROMPT":                  "RPROMPT='%~'\n",
		"a precmd that sets it":       "precmd() { PROMPT='hook> ' }\n",
		"a precmd hook that sets it":  "autoload -Uz add-zsh-hook\n_mine() { PROMPT='hook> ' }\nadd-zsh-hook precmd _mine\n",
		"a theme from promptinit":     "autoload -Uz promptinit && promptinit && prompt adam1\n",
		"starship's function":         "starship_precmd() { :; }\n",
		"oh-my-zsh's variable":        "ZSH_THEME=robbyrussell\n",
		"powerlevel10k's variable":    "POWERLEVEL9K_MODE=nerdfont-complete\n",
		"oh-my-posh's function":       "_omp_precmd() { :; }\n",
		"pure's setup function":       "prompt_pure_setup() { :; }\n",
	}
	for name, rc := range cases {
		t.Run(name, func(t *testing.T) {
			home := t.TempDir()
			mustWrite(t, filepath.Join(home, ".zshrc"), rc)
			out := shellSession(t, zsh, dir, home, true, nil, `sleep 0.3
print -r -- "@@PROMPT=$PROMPT@@"
print -r -- "@@HOOK=${precmd_functions[(r)_cr_precmd]}@@"`)
			p := shows(out, "PROMPT")
			if strings.Contains(p, "❯") || strings.Contains(p, "x-c5845a") {
				t.Errorf("the card prompt replaced theirs: %q", p)
			}
			if got := shows(out, "HOOK"); got != "" {
				t.Errorf("the card prompt's hook was installed anyway: %q", got)
			}
		})
	}
}

func TestZshHostileBranchNameRunsNothing(t *testing.T) {
	zsh := needShell(t, "zsh")
	scratch := t.TempDir()
	pwned := filepath.Join(scratch, "pwned")
	// Valid for git, hostile for a prompt: command substitution, backticks, braces and %-escapes.
	branch := "x$(touch${IFS}" + pwned + ")`touch${IFS}" + pwned + "`%{evil%}%n"
	dir := repo(t, branch, true)
	for _, subst := range []string{"", "setopt prompt_subst\n"} {
		home := t.TempDir()
		mustWrite(t, filepath.Join(home, ".zshrc"), subst)
		// The prompt is expanded the way zsh does when it draws it: print -P.
		out := shellSession(t, zsh, dir, home, true, nil, `sleep 0.6
print -r -- "@@PROMPT=$PROMPT@@"
print -P -- "@@SHOWN=$PROMPT@@"`)
		if _, err := os.Stat(pwned); err == nil {
			t.Fatalf("the branch name ran a command (prompt_subst %q)", subst)
		}
		shown := shows(out, "SHOWN")
		if !strings.Contains(shown, "x??touch??IF") {
			t.Errorf("hostile branch not shown as sanitised text: %q\nraw: %q", shown, shows(out, "PROMPT"))
		}
		for _, bad := range []string{"$(", "`", "%{", "{evil"} {
			if strings.Contains(shows(out, "PROMPT"), bad) {
				t.Errorf("the prompt holds %q: %q", bad, shows(out, "PROMPT"))
			}
		}
	}
}

func TestZshExitCodeOnlyWhenNotZero(t *testing.T) {
	zsh := needShell(t, "zsh")
	home := t.TempDir()
	dir := repo(t, "main", false)
	// %? is evaluated by print -P in the shell's own status, so run the failing command first.
	out := shellSession(t, zsh, dir, home, true, nil, `sleep 0.4
true; print -P -- "@@OK=$PROMPT@@"
false; print -P -- "@@BAD=$PROMPT@@"`)
	if got := shows(out, "OK"); strings.Contains(got, "✗") {
		t.Errorf("exit code shown for a success: %q", got)
	}
	if got := shows(out, "BAD"); !strings.Contains(got, "✗1") {
		t.Errorf("exit code missing after a failure: %q", got)
	}
}

func TestBashCardPromptKeepsThePersonsSetupAndShowsTheCard(t *testing.T) {
	bash := needShell(t, "bash")
	home := t.TempDir()
	mustWrite(t, filepath.Join(home, ".bash_profile"), "export FROM_PROFILE=yes\n[ -r ~/.bashrc ] && . ~/.bashrc\n")
	mustWrite(t, filepath.Join(home, ".bashrc"), "alias crtest='echo aliased'\nexport PATH=\"$HOME/mybin:$PATH\"\nmycrfn() { echo fn; }\nexport FROM_RC=yes\n")
	dir := repo(t, "cr/do-a-full-debug-and-issue-analysis-c5845a", true)
	out := shellSession(t, bash, dir, home, true, nil, `_cr_prompt; echo "@@PS1=$PS1@@"
echo "@@ALIAS=$(alias crtest)@@"
echo "@@PATHHAS=${PATH%%:*}@@"
echo "@@FN=$(type -t mycrfn)@@"
echo "@@VARS=$FROM_PROFILE $FROM_RC@@"
echo "@@LEAK=$(env | grep -c 'CONTROLROD_\|CR_CARD_')@@"
echo "@@HOOK=$PROMPT_COMMAND@@"`)
	p := shows(out, "PS1")
	for _, want := range []string{"do-a-full-debu…c5845a", "●", "❯"} {
		if !strings.Contains(p, want) {
			t.Errorf("PS1 %q lacks %q\n%s", p, want, out)
		}
	}
	if got := shows(out, "ALIAS"); !strings.Contains(got, "aliased") {
		t.Errorf("alias missing: %q", got)
	}
	if got := shows(out, "PATHHAS"); got != filepath.Join(home, "mybin") {
		t.Errorf("PATH entry missing: %q", got)
	}
	if got := shows(out, "FN"); got != "function" {
		t.Errorf("function missing: %q", got)
	}
	if got := shows(out, "VARS"); got != "yes yes" {
		t.Errorf("startup files did not run: %q", got)
	}
	if got := shows(out, "LEAK"); got != "0" {
		t.Errorf("Control Rod's settings reached the shell: %q", got)
	}
	if got := shows(out, "HOOK"); !strings.HasPrefix(got, "_cr_prompt") {
		t.Errorf("the prompt must be first in PROMPT_COMMAND (it reads the exit code): %q", got)
	}
}

func TestBashLeavesAPromptThePersonAlreadyHas(t *testing.T) {
	bash := needShell(t, "bash")
	dir := repo(t, "cr/x-c5845a", false)
	cases := map[string]string{
		"a PS1 of their own":         "PS1='mine> '\n",
		"starship in PROMPT_COMMAND": "PROMPT_COMMAND=starship_precmd\n",
		"oh-my-posh":                 "PROMPT_COMMAND=_omp_hook\n",
		"a hook that sets PS1":       "PROMPT_COMMAND='PS1=\"hook> \"'\n",
	}
	for name, rc := range cases {
		t.Run(name, func(t *testing.T) {
			home := t.TempDir()
			mustWrite(t, filepath.Join(home, ".bash_profile"), rc)
			// Two prompts' worth of time for a hook to win: run the prompt command twice, as bash does.
			out := shellSession(t, bash, dir, home, true, nil, `eval "$PROMPT_COMMAND" 2>/dev/null; eval "$PROMPT_COMMAND" 2>/dev/null; echo "@@PS1=$PS1@@"`)
			if p := shows(out, "PS1"); strings.Contains(p, "❯") || strings.Contains(p, "x-c5845a") {
				t.Errorf("the card prompt replaced theirs: %q", p)
			}
		})
	}
}

func TestBashHostileBranchNameRunsNothing(t *testing.T) {
	bash := needShell(t, "bash")
	scratch := t.TempDir()
	pwned := filepath.Join(scratch, "pwned")
	branch := "x$(touch${IFS}" + pwned + ")`touch${IFS}" + pwned + "`%{evil%}\\u"
	dir := repo(t, strings.ReplaceAll(branch, "\\", ""), true)
	home := t.TempDir()
	out := shellSession(t, bash, dir, home, true, nil, `_cr_prompt
echo "@@PS1=$PS1@@"
echo "@@SHOWN=${PS1@P}@@" 2>/dev/null || true
x="$PS1"; echo "@@EXP=$(eval "echo \"$x\"" 2>/dev/null | head -c 300)@@"`)
	if _, err := os.Stat(pwned); err == nil {
		t.Fatal("the branch name ran a command")
	}
	p := shows(out, "PS1")
	for _, bad := range []string{"$(", "`", "${IFS"} {
		if strings.Contains(p, bad) {
			t.Errorf("PS1 holds %q: %q", bad, p)
		}
	}
	if !strings.Contains(p, "x??touch??IF") {
		t.Errorf("hostile branch not shown as sanitised text: %q", p)
	}
}

func TestOtherShellsStartAsBefore(t *testing.T) {
	sh := needShell(t, "sh")
	home := t.TempDir()
	dir := repo(t, "main", false)
	out := shellSession(t, sh, dir, home, false, nil, `echo "@@HI=ok@@"`)
	if shows(out, "HI") != "ok" {
		t.Errorf("plain sh failed: %s", out)
	}
}

// A git that never answers must not hold the prompt or the shell: zsh asks in the background, bash waits
// 0.4 s at most.
func TestSlowGitDoesNotHoldThePrompt(t *testing.T) {
	bin := t.TempDir()
	mustWrite(t, filepath.Join(bin, "git"), "#!/bin/sh\nexec sleep 30\n")
	if err := os.Chmod(filepath.Join(bin, "git"), 0o755); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	for _, c := range []struct{ name, shell, script string }{
		{"zsh", "zsh", `print -r -- "@@PROMPT=$PROMPT@@"`},
		{"bash", "bash", `s=$SECONDS; _cr_prompt; echo "@@PS1=$PS1@@ @@TOOK=$((SECONDS - s))@@"`},
	} {
		t.Run(c.name, func(t *testing.T) {
			sh := needShell(t, c.shell)
			start := time.Now()
			out := shellSession(t, sh, dir, t.TempDir(), true, []string{"PATH=" + bin + ":/usr/bin:/bin"}, c.script)
			if time.Since(start) > 8*time.Second {
				t.Errorf("a git that never answers held the shell for %v", time.Since(start))
			}
			if !strings.Contains(out, "❯") {
				t.Errorf("no prompt drawn:\n%s", out)
			}
			if got := shows(out, "TOOK"); got != "<missing>" && got != "0" && got != "1" {
				t.Errorf("the prompt waited %s s for git", got)
			}
		})
	}
}
