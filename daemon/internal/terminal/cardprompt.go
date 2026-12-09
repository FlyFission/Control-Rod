package terminal

import (
	"embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// The card prompt: a compact, coloured prompt for the card terminal's zsh or bash (the card's branch, a
// changes marker, ahead and behind, the last exit code when it was not 0), set up without touching the
// person's own shell files.
//
// For zsh, ZDOTDIR is pointed at a folder of small startup files that each run the person's real file
// (from their own ZDOTDIR, or HOME) and give ZDOTDIR back as they had it. For bash, --rcfile points at a
// file that does what a login shell would and then sets the prompt. Any other shell (fish, sh, dash, ...)
// is started exactly as before. The shim files do nothing when the person's own files already set up a
// prompt (see cardprompt/card-prompt.zsh and card-prompt.bash).
//
// The files are fixed text compiled into this program. Nothing from a card, a branch or a repository is
// ever written into them: the prompt reads the branch from git at run time and only prints it, after
// replacing anything but letters, digits and . _ / + @ - with ?.

//go:embed cardprompt/*
var shimFiles embed.FS

// PromptDirEnv names the environment variable the control plane uses to give this helper the folder to
// keep the shim files in. The helper removes it before the shell starts, so it never reaches the shell.
const PromptDirEnv = "CONTROLROD_PTY_CARD_PROMPT_DIR"

// shim lists each embedded file and where it goes under the shim folder.
var shim = []struct{ from, to string }{
	{"cardprompt/zshenv", "zsh/.zshenv"},
	{"cardprompt/zprofile", "zsh/.zprofile"},
	{"cardprompt/zshrc", "zsh/.zshrc"},
	{"cardprompt/zlogin", "zsh/.zlogin"},
	{"cardprompt/card-prompt.zsh", "card-prompt.zsh"},
	{"cardprompt/bashrc", "bash/bashrc"},
	{"cardprompt/card-prompt.bash", "card-prompt.bash"},
}

// PrepareCardPrompt makes sure dir holds this program's shim files, owned by the person and writable
// only by them, and returns dir. The folder and its parents are made as needed; a folder that exists but
// is a link, belongs to someone else or is writable by others is refused rather than used.
func PrepareCardPrompt(dir string) (string, error) {
	if !filepath.IsAbs(dir) {
		return "", fmt.Errorf("the card prompt folder must be an absolute path: %q", dir)
	}
	dir = filepath.Clean(dir)
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		return "", err
	}
	if err := ownDir(dir, true); err != nil {
		return "", err
	}
	for _, sub := range []string{"zsh", "bash"} {
		if err := ownDir(filepath.Join(dir, sub), true); err != nil {
			return "", err
		}
	}
	for _, f := range shim {
		data, err := shimFiles.ReadFile(f.from)
		if err != nil {
			return "", err
		}
		if err := writeAtomic(filepath.Join(dir, f.to), data); err != nil {
			return "", err
		}
	}
	return dir, nil
}

// ownDir checks that path is a real folder (not a link) owned by this user and not writable by group or
// others, making it (mode 0700) when create is set and it is missing.
func ownDir(path string, create bool) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) && create {
		if err := os.Mkdir(path, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
			return err
		}
		info, err = os.Lstat(path)
	}
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fmt.Errorf("%s is not a plain folder", path)
	}
	if !ownedByMe(info) {
		return fmt.Errorf("%s is not owned by you", path)
	}
	if info.Mode().Perm()&0o022 != 0 {
		return fmt.Errorf("%s is writable by others", path)
	}
	return nil
}

// writeAtomic writes data to path through a temporary file in the same folder and a rename, so a shell
// starting at that moment reads either the old file or the new one, never half of one.
func writeAtomic(path string, data []byte) error {
	if info, err := os.Lstat(path); err == nil && !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a plain file", path)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".new-")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}

// ApplyCardPrompt changes cmd (made by Command) so its shell starts with the card prompt, when the shell
// is zsh or bash. It reports whether it did; any other shell is left exactly as it was.
func ApplyCardPrompt(cmd *exec.Cmd, shimDir string) bool {
	switch filepath.Base(cmd.Path) {
	case "zsh":
		orig, set := "", "0"
		var env []string
		for _, kv := range cmd.Env {
			switch {
			case strings.HasPrefix(kv, "ZDOTDIR="):
				orig, set = strings.TrimPrefix(kv, "ZDOTDIR="), "1"
			case strings.HasPrefix(kv, "CR_CARD_ZDOTDIR"):
				// Never trust these from outside: only this function sets them.
			default:
				env = append(env, kv)
			}
		}
		cmd.Env = append(env, "ZDOTDIR="+filepath.Join(shimDir, "zsh"), "CR_CARD_ZDOTDIR="+orig, "CR_CARD_ZDOTDIR_SET="+set)
		return true
	case "bash":
		// --rcfile is read only by a shell that is not a login shell; the rcfile does the login shell's
		// work itself (see cardprompt/bashrc).
		cmd.Args = []string{cmd.Args[0], "--rcfile", filepath.Join(shimDir, "bash", "bashrc"), "-i"}
		return true
	}
	return false
}
