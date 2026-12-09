//go:build !windows

package terminal

import (
	"os"
	"syscall"
)

// ownedByMe reports whether the file belongs to the user running this program.
func ownedByMe(info os.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(st.Uid) == os.Getuid()
}
