//go:build linux || darwin || freebsd || openbsd || netbsd || dragonfly

package governance

import (
	"errors"
	"os"
	"syscall"
)

func lockFlightLog(f *os.File, write bool) error {
	mode := syscall.LOCK_SH
	if write {
		mode = syscall.LOCK_EX
	}
	for {
		err := syscall.Flock(int(f.Fd()), mode)
		if !errors.Is(err, syscall.EINTR) {
			return err
		}
	}
}

func unlockFlightLog(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
}
