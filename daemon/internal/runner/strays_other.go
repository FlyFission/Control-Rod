//go:build !unix

package runner

import "time"

// strays is a no-op where runs are not contained by process group (see strays_unix.go).
type strays struct{}

func newStrays(_, _ int) *strays                            { return &strays{} }
func (s *strays) follow(_ time.Duration, _ <-chan struct{}) {}
func (s *strays) end() []int                                { return nil }
