//go:build !linux

package runner

import "errors"

// CheckerNestCheck is Linux only: other platforms do not use bubblewrap for the checker.
func CheckerNestCheck(_ []string) (string, bool, string, error) {
	return "", false, "", errors.New("the checker sandbox check runs on Linux only")
}
