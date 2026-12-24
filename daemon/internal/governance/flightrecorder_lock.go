package governance

import (
	"fmt"
	"os"
)

// Lock the regular log itself, rather than a sidecar, so offline verification
// can still operate on a read-only copy and all cooperating handles lock the
// same file. Never create or truncate a log as a side effect of verification.
func openLockedFlightLog(path string, write bool) (*os.File, os.FileInfo, error) {
	before, err := os.Lstat(path)
	if err != nil {
		return nil, nil, fmt.Errorf("governance: stat flight recorder %q: %w", path, err)
	}
	if !before.Mode().IsRegular() {
		return nil, nil, fmt.Errorf("governance: flight recorder %q must be a regular file, not a symlink", path)
	}
	flag := os.O_RDONLY
	if write {
		flag = os.O_RDWR | os.O_APPEND
	}
	f, err := os.OpenFile(path, flag, 0)
	if err != nil {
		return nil, nil, fmt.Errorf("governance: open flight recorder %q: %w", path, err)
	}
	if err := lockFlightLog(f, write); err != nil {
		_ = f.Close()
		return nil, nil, fmt.Errorf("governance: lock flight recorder %q: %w", path, err)
	}
	info, err := f.Stat()
	after, pathErr := os.Lstat(path)
	if err != nil || pathErr != nil || !info.Mode().IsRegular() || !after.Mode().IsRegular() || !os.SameFile(before, info) || !os.SameFile(after, info) {
		closeLockedFlightLog(f)
		return nil, nil, fmt.Errorf("governance: flight recorder %q changed while opening", path)
	}
	return f, info, nil
}

func closeLockedFlightLog(f *os.File) {
	// Closing also releases the OS lock even if explicit unlock fails.
	_ = unlockFlightLog(f)
	_ = f.Close()
}
