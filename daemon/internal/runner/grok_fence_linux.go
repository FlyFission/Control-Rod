//go:build linux

package runner

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"syscall"
)

// bwrapFence fences Grok on Linux with bubblewrap (change record grok-seat-linux). It keeps the
// macOS fence's two layers:
//
//   - The Grok process runs in a new network namespace with no route out. Its only way to the
//     network is a loopback port inside that namespace, which the bridge's relay joins, through a
//     Unix socket, to the egress filter on the host; the filter allows Grok's own hosts only. It
//     sees the host read-only, with the denied folders (the user's home, the logins, other runs'
//     temporary folders) replaced by empty ones, and only Grok's named login files and folders put
//     back. It writes only its run home and its session and log folders, never the workspace.
//   - Every command and file access Grok hands the bridge runs in a second sandbox: no network at
//     all, the denied folders and the run home empty, the workspace read-only but for the folders
//     and files the role may write, and the commands' own home.
//
// Both run in new PID, IPC and UTS namespaces with a fresh /proc and /dev, and in a new session
// (no terminal to push keystrokes into). The runtime directories that hold the host's Unix
// sockets (/run, the temporary folders, XDG_RUNTIME_DIR) are empty, and the network namespace
// hides abstract sockets.
type bwrapFence struct {
	bwrap string
	// self is this program, which runs the relay inside Grok's sandbox.
	self string
}

// grokRelayPort is the proxy port inside Grok's network namespace, which holds nothing else.
const grokRelayPort = 3128

// grokFenceExe is where Grok's verified program is mounted inside its sandbox when launch by
// digest hands the bridge an open descriptor (/proc/self/fd/N) instead of a path.
const grokFenceExe = "/run/controlrod/grok"

func platformGrokFence(_ *grokBridgeConfig) (grokFence, error) {
	bwrap, err := exec.LookPath("bwrap")
	if err != nil {
		return nil, errors.New("bubblewrap is not installed, so Grok CLI cannot be fenced")
	}
	self, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("the bridge cannot find its own program: %w", err)
	}
	if real, err := filepath.EvalSymlinks(self); err == nil {
		self = real
	}
	return &bwrapFence{bwrap: bwrap, self: self}, nil
}

// bwrapPlan collects mounts in order. bubblewrap applies them in order, so a later mount inside an
// earlier one puts that path back; a mount inside a path an earlier tmpfs already emptied needs
// nothing (and could not be made).
type bwrapPlan struct {
	args    []string
	emptied []string
}

func (p *bwrapPlan) add(a ...string) { p.args = append(p.args, a...) }

// hide empties path: a tmpfs over a folder, /dev/null over a file. A path that does not exist, or
// that an earlier hide already covers, needs nothing.
func (p *bwrapPlan) hide(path string) {
	if path == "" || !filepath.IsAbs(path) || path == "/" {
		return
	}
	path = filepath.Clean(path)
	if slices.ContainsFunc(p.emptied, func(e string) bool { return within(path, e) }) {
		return
	}
	st, err := os.Lstat(path)
	if err != nil {
		return
	}
	switch {
	case st.IsDir():
		p.add("--tmpfs", path)
		p.emptied = append(p.emptied, path)
	case st.Mode()&os.ModeSymlink != 0:
		// A link's target is denied by its own entry (DeniedChecked resolves links); the link
		// itself cannot be mounted over without following it.
		if real, err := filepath.EvalSymlinks(path); err == nil {
			p.hide(real)
		}
	default:
		p.add("--ro-bind", "/dev/null", path)
	}
}

// show binds path back read-only (or writable) when it exists.
func (p *bwrapPlan) show(path string, writable bool) {
	if _, err := os.Stat(path); err != nil {
		return
	}
	flag := "--ro-bind"
	if writable {
		flag = "--bind"
	}
	p.add(flag, path, path)
}

// grokFenceBase is what both sandboxes share: namespaces, a read-only root, a fresh /proc and
// /dev, and empty runtime and temporary folders.
func grokFenceBase(bwrap string, c *grokBridgeConfig) *bwrapPlan {
	p := &bwrapPlan{}
	p.add(bwrap, "--die-with-parent", "--new-session", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-net",
		"--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev")
	tmps := []string{"/run", "/tmp", "/var/tmp", os.TempDir()}
	if x := os.Getenv("XDG_RUNTIME_DIR"); x != "" {
		tmps = append(tmps, x)
	}
	for _, d := range tmps {
		if c, err := canonicalPath(d); err == nil {
			p.hide(c)
		}
	}
	if s := os.Getenv("SSH_AUTH_SOCK"); s != "" {
		p.hide(s)
	}
	for _, d := range c.Denied {
		p.hide(d)
	}
	return p
}

func (f *bwrapFence) Process(c *grokBridgeConfig, argv []string, proxyAddr string) (*exec.Cmd, string, func(), error) {
	// The relay's socket lives in its own private folder under /tmp (a short path: a Unix socket
	// path holds about 100 bytes). Commands see an empty /tmp, so they cannot reach it.
	sockDir, err := os.MkdirTemp("/tmp", "controlrod-grok-")
	if err != nil {
		return nil, "", nil, err
	}
	sock := filepath.Join(sockDir, "proxy.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		os.RemoveAll(sockDir)
		return nil, "", nil, err
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		relayConns(ln, func() (net.Conn, error) { return net.Dial("tcp", proxyAddr) })
	}()
	cleanup := func() {
		ln.Close()
		wg.Wait()
		os.RemoveAll(sockDir)
	}

	p := grokFenceBase(f.bwrap, c)
	// Grok's login folder is among the denied ones. Inside it Grok gets an empty, writable folder
	// (its lock files are made there and go when the run ends), with only the files and folders it
	// reads put back read-only, then its session and log folders writable.
	for _, d := range grokHomeWriteDirs {
		if err := os.MkdirAll(filepath.Join(c.GrokHome, d), 0o700); err != nil {
			cleanup()
			return nil, "", nil, err
		}
	}
	p.add("--tmpfs", c.GrokHome)
	for _, d := range grokHomeReadDirs {
		p.show(filepath.Join(c.GrokHome, d), false)
	}
	for _, name := range grokHomeReadFiles {
		p.show(filepath.Join(c.GrokHome, name), false)
	}
	for _, d := range grokHomeWriteDirs {
		p.show(filepath.Join(c.GrokHome, d), true)
	}
	for _, name := range grokHomeWriteFiles {
		p.show(filepath.Join(c.GrokHome, name), true)
	}
	// The workspace read-only (Grok writes through the bridge), its run home writable but for the
	// commands' own folder, which Grok may not write (nothing it holds can be handed to a command).
	p.show(c.Workspace, false)
	p.show(c.RunHome, true)
	p.show(c.termHome(), false)
	p.show(f.self, false)
	p.show(sockDir, true)
	var extra []*os.File
	exe := argv[0]
	if fd, ok := procSelfFD(exe); ok {
		n, err := strconv.Atoi(fd)
		if err != nil {
			cleanup()
			return nil, "", nil, fmt.Errorf("verified program %q", exe)
		}
		// The verified descriptor the daemon passed the bridge becomes the sandbox's fd 3, which
		// bubblewrap mounts at a fixed path and closes.
		extra = append(extra, os.NewFile(uintptr(n), "grok"))
		p.add("--ro-bind-fd", "3", grokFenceExe)
		exe = grokFenceExe
	} else {
		p.show(exe, false)
	}
	p.add("--chdir", c.Workspace, "--", f.self, grokRelayCommand, net.JoinHostPort("127.0.0.1", strconv.Itoa(grokRelayPort)), sock, "--", exe)
	p.add(argv[1:]...)
	cmd := exec.Command(p.args[0], p.args[1:]...)
	cmd.ExtraFiles = extra
	return cmd, "http://127.0.0.1:" + strconv.Itoa(grokRelayPort), cleanup, nil
}

func (f *bwrapFence) Command(c *grokBridgeConfig, argv []string, dir string) *exec.Cmd {
	p := grokFenceBase(f.bwrap, c)
	p.hide(c.RunHome)
	p.show(c.Workspace, false)
	for _, d := range c.WriteDirs {
		p.show(d, true)
	}
	for _, file := range c.WriteFiles {
		p.show(file, true)
	}
	p.show(c.termHome(), true)
	p.add("--chdir", dir, "--")
	p.add(argv...)
	return exec.Command(p.args[0], p.args[1:]...)
}

// relayConns joins each connection ln accepts to a new one from dial, until ln is closed.
func relayConns(ln net.Listener, dial func() (net.Conn, error)) {
	var wg sync.WaitGroup
	defer wg.Wait()
	for {
		in, err := ln.Accept()
		if err != nil {
			return
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer in.Close()
			out, err := dial()
			if err != nil {
				return
			}
			defer out.Close()
			done := make(chan struct{}, 2)
			pipe := func(dst, src net.Conn) {
				_, _ = io.Copy(dst, src)
				if cw, ok := dst.(interface{ CloseWrite() error }); ok {
					_ = cw.CloseWrite()
				}
				done <- struct{}{}
			}
			go pipe(out, in)
			go pipe(in, out)
			<-done
			<-done
		}()
	}
}

// GrokRelayMain is `controlrod grok-bridge-relay 127.0.0.1:PORT /path/proxy.sock -- grok ...`. It
// runs inside Grok's sandbox: it listens on the loopback port (the namespace's only network) and
// joins each connection to the bridge's socket, then runs Grok, passes on the bridge's signals, and
// exits as Grok did.
func GrokRelayMain(args []string) int {
	if len(args) < 4 || args[2] != "--" {
		fmt.Fprintln(os.Stderr, "usage: grok-bridge-relay 127.0.0.1:PORT SOCKET -- PROGRAM ARGS...")
		return 2
	}
	host, _, err := net.SplitHostPort(args[0])
	if err != nil || host != "127.0.0.1" {
		fmt.Fprintln(os.Stderr, "grok-bridge-relay: listens on 127.0.0.1 only")
		return 2
	}
	ln, err := net.Listen("tcp", args[0])
	if err != nil {
		fmt.Fprintln(os.Stderr, "grok-bridge-relay:", err)
		return 1
	}
	sock := args[1]
	go relayConns(ln, func() (net.Conn, error) { return net.Dial("unix", sock) })
	cmd := exec.Command(args[3], args[4:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	sigs := make(chan os.Signal, 4)
	signal.Notify(sigs, syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, "grok-bridge-relay: start:", err)
		return 1
	}
	go func() {
		for s := range sigs {
			_ = cmd.Process.Signal(s)
		}
	}()
	err = cmd.Wait()
	ln.Close()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			if st, ok := ee.Sys().(syscall.WaitStatus); ok && st.Signaled() {
				return 128 + int(st.Signal())
			}
			return ee.ExitCode()
		}
		return 1
	}
	return 0
}

// grokFenceCheck is what PreflightCLI asks of this platform before a Grok run: bubblewrap
// installed and able to make the namespaces the fence uses.
func grokFenceCheck() error {
	if _, err := exec.LookPath("bwrap"); err != nil {
		return refuse("bubblewrap is not installed, so Grok CLI cannot be fenced. Install bubblewrap (on Ubuntu: `sudo apt install bubblewrap`).")
	}
	return sandboxCheck(exec.LookPath)
}
