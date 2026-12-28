package tui

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
)

// A local copy of the user's own session brief. No prompt, generated answer,
// citation, session identifier, provider or raw server response goes into it.
type chatExportPlan struct {
	home, name, body, turn string
	revision               int
}

const chatExports = "chat-exports"

var (
	errUnsafeExport = errors.New("unsafe or changed Chat export")
	exportFilename  = regexp.MustCompile(`^brief-[0-9]{8}-[0-9]{6}-[0-9]{9}-r[1-9][0-9]*\.txt$`)
	// Reject recognizable credentials rather than putting even a partial
	// credential into a preview. Users still review their own notes for secrets.
	credentialLike = regexp.MustCompile(`(?i)([a-f0-9]{64}|bearer\s+|-----begin [^-]*private key|(?:token|password|secret|api[_-]?key|authorization|cookie)\s*[:=]|(?:sk-|ghp_|github_pat_)[a-z0-9_-]{12,})`)
)

func exportText(brief string) string {
	safe := strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, chatText(brief))
	// The one-line brief editor may receive whitespace with unusual display
	// behavior. Show and save the same normalized text.
	return strings.Join(strings.Fields(safe), " ")
}

func (p chatExportPlan) path() string { return filepath.Join(p.home, chatExports, p.name) }

func (p chatExportPlan) valid(c ChatState) bool {
	n := len(c.Turns)
	return !c.Demo && !c.Busy && !c.Revoked && c.Binding.ready() && n > 0 &&
		c.Turns[n-1].State == "completed" && c.Turns[n-1].TurnID == p.turn && chatID.MatchString(p.turn) &&
		p.revision == c.BriefRevision && p.revision > 0 && p.body != "" && len(p.body) <= 65536 &&
		p.body == exportText(c.Brief) && !credentialLike.MatchString(p.body) &&
		filepath.IsAbs(p.home) && filepath.Clean(p.home) == p.home && filepath.Dir(p.home) != p.home &&
		exportText(p.home) == p.home && exportFilename.MatchString(p.name)
}

func previewChatExport(s AppState) (AppState, Action) {
	c := &s.Chat
	if c.Loading {
		c.Notice = "Wait for the pending request before exporting."
		return s, Action{}
	}
	c.exportPlan = chatExportPlan{}
	if c.Busy || c.Demo || len(c.Turns) == 0 || !c.Binding.ready() || c.BriefRevision == 0 {
		c.dialog("Export unavailable", "Open a paired, completed answer and edit your own text with /brief first.")
		return s, Action{}
	}
	name := fmt.Sprintf("brief-%s-%09d-r%d.txt", s.Now.UTC().Format("20060102-150405"), s.Now.Nanosecond(), c.BriefRevision)
	p := chatExportPlan{home: s.chatExportHome, name: name, body: exportText(c.Brief), revision: c.BriefRevision, turn: c.Turns[len(c.Turns)-1].TurnID}
	if !p.valid(*c) {
		c.dialog("Export unavailable", "Check the local folder, completed answer and brief. Remove secrets before saving.")
		return s, Action{}
	}
	c.exportPlan = p
	c.dialog("Save local brief", fmt.Sprintf("Revision %d · private UTF-8 text · no transcript or attachments.\n%s\nReview your text for secrets before saving.\n\n%s", p.revision, p.path(), p.body), "Cancel", "Save this text")
	return s, Action{}
}

func (c *ChatClient) exportBrief(ctx context.Context, st ChatState) error {
	p := st.exportPlan
	if !p.valid(st) || strings.Contains(p.body, c.grant) {
		return errUnsafeExport
	}
	var current ChatBinding
	if err := c.json(ctx, "capabilities", nil, &current); err != nil {
		return err
	}
	if !current.same(st.Binding) {
		return chatStatus(403)
	}
	var t ChatTurn
	if err := c.json(ctx, "turns/"+p.turn, nil, &t); err != nil {
		return err
	}
	if t.TurnID != p.turn || t.State != "completed" {
		return errUnsafeExport
	}
	return writeChatExport(ctx, p)
}

// The destination is fixed under a real, non-writable-by-others Control Rod
// home. Root confines operations even if a path component is replaced. Never
// truncate an existing file, follow a final symlink or fall back to a temp dir.
func writeChatExport(ctx context.Context, p chatExportPlan) error {
	if !exportFilename.MatchString(p.name) || !filepath.IsAbs(p.home) || filepath.Clean(p.home) != p.home {
		return errUnsafeExport
	}
	canonical, err := filepath.EvalSymlinks(p.home)
	if err != nil || canonical != p.home {
		return errUnsafeExport
	}
	root, err := os.OpenRoot(p.home)
	if err != nil {
		return err
	}
	defer root.Close()
	info, err := root.Stat(".")
	if err != nil || info.Mode().Perm()&0022 != 0 || ctx.Err() != nil {
		return errUnsafeExport
	}
	if err = root.Mkdir(chatExports, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err = root.Lstat(chatExports)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return errUnsafeExport
	}
	dir, err := root.OpenRoot(chatExports)
	if err != nil {
		return err
	}
	defer dir.Close()
	actual, err := dir.Stat(".")
	if err != nil || !os.SameFile(info, actual) || ctx.Err() != nil {
		return errUnsafeExport
	}
	f, err := dir.OpenFile(p.name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	_, writeErr := io.WriteString(f, p.body+"\n")
	closeErr := f.Close()
	if writeErr != nil || closeErr != nil || ctx.Err() != nil {
		_ = dir.Remove(p.name)
		return errUnsafeExport
	}
	return nil
}
