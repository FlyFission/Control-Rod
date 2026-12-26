package terminal

import "os"

// ownedByMe: Windows has no card terminal yet (run_windows.go); a folder there is never trusted.
func ownedByMe(os.FileInfo) bool { return false }
