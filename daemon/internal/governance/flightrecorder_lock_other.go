//go:build !linux && !darwin && !freebsd && !openbsd && !netbsd && !dragonfly && !windows

package governance

import (
	"errors"
	"os"
)

func lockFlightLog(*os.File, bool) error {
	return errors.New("flight recorder locking is unsupported on this platform")
}
func unlockFlightLog(*os.File) error { return nil }
