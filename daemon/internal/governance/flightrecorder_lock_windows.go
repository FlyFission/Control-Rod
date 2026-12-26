package governance

import (
	"os"

	"golang.org/x/sys/windows"
)

// Lock a byte beyond the end of any practical log. Windows byte-range locks
// may be mandatory; keeping this range outside the data avoids interfering
// with file I/O. Both readers and writers lock this same range.
func flightLogLockRange() windows.Overlapped {
	return windows.Overlapped{Offset: 0, OffsetHigh: 0x40000000}
}

func lockFlightLog(f *os.File, write bool) error {
	var flags uint32
	if write {
		flags = windows.LOCKFILE_EXCLUSIVE_LOCK
	}
	overlap := flightLogLockRange()
	return windows.LockFileEx(windows.Handle(f.Fd()), flags, 0, 1, 0, &overlap)
}

func unlockFlightLog(f *os.File) error {
	overlap := flightLogLockRange()
	return windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, &overlap)
}
