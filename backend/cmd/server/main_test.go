package main

// Tests of the real server binary: built once into a temporary directory and
// run on an ephemeral port with a fake upstream and a minimal environment.
//
// Every test whose name starts with TestCurrentBehaviour pins a fact that is an
// operational gap today:
//
//	// current behaviour, operational change pending owner decision
//
// See docs/swimming-rebuild/backend/b2-operational-changes.md. A change to any of them
// is an explicit operational change, not a refactor.

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

var (
	buildOnce sync.Once
	binPath   string
	buildErr  error
	buildDir  string
)

func TestMain(m *testing.M) {
	code := m.Run()
	if buildDir != "" {
		os.RemoveAll(buildDir)
	}
	os.Exit(code)
}

func serverBinary(t *testing.T) string {
	t.Helper()
	buildOnce.Do(func() {
		buildDir, buildErr = os.MkdirTemp("", "server-bin-")
		if buildErr != nil {
			return
		}
		binPath = filepath.Join(buildDir, "server")
		out, err := exec.Command("go", "build", "-o", binPath, "cob-aquatics/cmd/server").CombinedOutput()
		if err != nil {
			buildErr = fmt.Errorf("go build: %v\n%s", err, out)
		}
	})
	if buildErr != nil {
		t.Fatal(buildErr)
	}
	return binPath
}

// ---- port choice and listener ownership (Linux; degrades elsewhere) ----

// reservedPorts are never chosen: they belong to other tools on the machines
// this suite runs on.
func reservedPort(p int) bool {
	switch {
	case p == 8080 || p == 5432 || p == 5193 || p == 3000:
		return true
	case p >= 18080 && p <= 18084, p >= 55439 && p <= 55444:
		return true
	}
	return false
}

// ephemeralFloor is the first port the kernel hands out for port 0 (32768 on
// a default Linux). Fake upstreams (httptest, ListenAndServe on :0) live at or
// above it, so a server port chosen below it can never be one of them.
func ephemeralFloor() int {
	if raw, err := os.ReadFile("/proc/sys/net/ipv4/ip_local_port_range"); err == nil {
		if f := strings.Fields(string(raw)); len(f) == 2 {
			if lo, err := strconv.Atoi(f[0]); err == nil && lo > 0 {
				return lo
			}
		}
	}
	return 0
}

// pickServerPort chooses a bindable port for a child server: random, below the
// ephemeral range when that leaves room (otherwise anywhere the kernel offers).
// It is only a candidate: another process may pick the same one, which the
// ownership proof of the caller turns into a retry, never into a request.
func pickServerPort() (string, error) {
	const low = 10000
	if floor := ephemeralFloor(); floor > low+1000 {
		for i := 0; i < 200; i++ {
			p := low + rand.IntN(floor-low)
			if reservedPort(p) {
				continue
			}
			l, err := net.Listen("tcp", ":"+strconv.Itoa(p))
			if err != nil {
				continue
			}
			l.Close()
			return strconv.Itoa(p), nil
		}
	}
	l, err := net.Listen("tcp", ":0")
	if err != nil {
		return "", err
	}
	defer l.Close()
	_, port, err := net.SplitHostPort(l.Addr().String())
	return port, err
}

// ownsListener reports whether process pid holds a LISTENing TCP socket on
// port. available is false when the question cannot be answered on this
// system (no /proc, or the descriptors are not readable); callers then fall
// back to "the child is alive" alone.
func ownsListener(pid int, port string) (owned, available bool) {
	want, err := strconv.ParseUint(port, 10, 16)
	if err != nil {
		return false, false
	}
	inodes := map[string]bool{}
	seen := false
	for _, table := range []string{"/proc/net/tcp", "/proc/net/tcp6"} {
		raw, err := os.ReadFile(table)
		if err != nil {
			continue
		}
		seen = true
		for _, line := range strings.Split(string(raw), "\n")[1:] {
			f := strings.Fields(line)
			if len(f) < 10 || f[3] != "0A" { // 0A = LISTEN
				continue
			}
			i := strings.LastIndexByte(f[1], ':')
			if i < 0 {
				continue
			}
			if p, err := strconv.ParseUint(f[1][i+1:], 16, 16); err == nil && p == want {
				inodes[f[9]] = true
			}
		}
	}
	if !seen {
		return false, false
	}
	dir := "/proc/" + strconv.Itoa(pid) + "/fd"
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false, errors.Is(err, fs.ErrNotExist) // exited: not owned, and that is an answer
	}
	for _, e := range entries {
		link, err := os.Readlink(dir + "/" + e.Name())
		if err != nil || !strings.HasPrefix(link, "socket:[") {
			continue
		}
		if inodes[strings.TrimSuffix(strings.TrimPrefix(link, "socket:["), "]")] {
			return true, true
		}
	}
	return false, true
}

// syncBuffer is a bytes.Buffer safe to read while the process still writes.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func (s *syncBuffer) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Len()
}

type proc struct {
	cmd    *exec.Cmd
	stdout syncBuffer
	stderr syncBuffer
	done   chan struct{}
	err    error
}

// start runs the binary with a minimal environment, from a directory whose
// parent has no frontend/dist (as in the production image).
func start(t *testing.T, port, upstream string) *proc {
	t.Helper()
	work := filepath.Join(t.TempDir(), "backend")
	if err := os.Mkdir(work, 0o755); err != nil {
		t.Fatal(err)
	}
	p := &proc{done: make(chan struct{})}
	p.cmd = exec.Command(serverBinary(t))
	p.cmd.Dir = work
	p.cmd.Env = []string{"ALLOWED_ORIGINS=http://localhost:3000", "SESSION_ENVELOPE_KEY=VGVzdCBrZXkgZm9yIEhUVFAgcm91dGVzIG9ubHkhITE=", "PORT=" + port, "SUPABASE_URL=" + upstream, "SUPABASE_ANON_KEY=anon-test", "PATH=/usr/bin:/bin"}
	p.cmd.Stdout, p.cmd.Stderr = &p.stdout, &p.stderr
	if err := p.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	go func() { p.err = p.cmd.Wait(); close(p.done) }()
	t.Cleanup(func() {
		_ = p.cmd.Process.Kill()
		<-p.done
	})
	return p
}

func (p *proc) waitExit(t *testing.T, d time.Duration) {
	t.Helper()
	select {
	case <-p.done:
	case <-time.After(d):
		t.Fatalf("process still running after %v", d)
	}
}

// waitStdoutPrefix waits (up to 10 seconds) until the child's stdout starts
// with want and fails with the last content otherwise. os/exec copies the pipe
// in a goroutine, so the text can arrive after the port is already listening
// or after a signal; for a live child the buffer must be polled, never read once.
func (p *proc) waitStdoutPrefix(t *testing.T, want string) {
	t.Helper()
	var got string
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		got = p.stdout.String()
		if strings.HasPrefix(got, want) {
			return
		}
		if len(got) >= len(want) {
			break // enough output to decide: it is different
		}
	}
	t.Fatalf("stdout %q does not start with %q", got, want)
}

// waitListening waits until the child itself holds a LISTENing socket on port
// (where the system can prove it) and then until the port accepts a
// connection. A port is only a candidate: another test process may hold it (a
// fake upstream, another copy of this test), and a request to it would reach
// that process. It returns false when the child exited without ever listening
// (its bind failed), so the caller can retry on another port.
func waitListening(t *testing.T, p *proc, port string) bool {
	t.Helper()
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		select {
		case <-p.done:
			return false
		default:
		}
		if owned, proof := ownsListener(p.cmd.Process.Pid, port); proof && !owned {
			continue
		}
		if c, err := net.DialTimeout("tcp", "127.0.0.1:"+port, time.Second); err == nil {
			c.Close()
			select {
			case <-p.done:
				return false
			default:
				return true
			}
		}
	}
	t.Fatal("server never listened")
	return false
}

// startServing starts the binary on a freshly chosen port and returns it once
// it listens, retrying with another port when the child lost the port to
// another process (the server exits 0 in silence when its bind fails).
func startServing(t *testing.T, upstream string) (*proc, string) {
	t.Helper()
	for attempt := 0; attempt < 10; attempt++ {
		port, err := pickServerPort()
		if err != nil {
			t.Fatal(err)
		}
		p := start(t, port, upstream)
		if waitListening(t, p, port) {
			return p, port
		}
	}
	t.Fatal("the server never kept a port it was given")
	return nil, ""
}

func fakeUpstream(t *testing.T) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasPrefix(r.URL.Path, "/auth/v1/user"):
			_, _ = w.Write([]byte(`{"id":"u1","email":"u1@example.invalid"}`))
		case r.URL.Path == "/rest/v1/team_members":
			_, _ = w.Write([]byte(`[{"user_id":"u1","role":"owner"}]`))
		default:
			_, _ = w.Write([]byte(`[]`))
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func TestBinaryServesHealthAndStaticFallback(t *testing.T) {
	up := fakeUpstream(t)
	p, port := startServing(t, up.URL)
	resp, err := http.Get("http://127.0.0.1:" + port + "/api/health")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 || string(body) != `{"status":"ok"}` {
		t.Fatalf("health: %d %q", resp.StatusCode, body)
	}
	// Static fallback with no frontend/dist: plain 404.
	resp, err = http.Get("http://127.0.0.1:" + port + "/")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("static fallback without a build: %d", resp.StatusCode)
	}
	p.waitStdoutPrefix(t, "Server running on port "+port+"\n")
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourListensOnEveryInterface(t *testing.T) {
	if runtime.GOOS != "linux" {
		return // 127.0.0.2 is a distinct loopback address only on Linux
	}
	up := fakeUpstream(t)
	_, port := startServing(t, up.URL)
	// A socket bound to 127.0.0.1 only would refuse this other local address.
	c, err := net.DialTimeout("tcp", "127.0.0.2:"+port, 2*time.Second)
	if err != nil {
		t.Fatalf("the server is expected to be reachable on every local address: %v", err)
	}
	c.Close()
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourBindFailureExitsZeroInSilence(t *testing.T) {
	hold, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer hold.Close()
	_, port, _ := net.SplitHostPort(hold.Addr().String())
	p := start(t, port, "http://127.0.0.1:1")
	p.waitExit(t, 15*time.Second)
	if p.err != nil {
		t.Fatalf("exit status: %v (current behaviour is exit 0)", p.err)
	}
	if p.stderr.Len() != 0 {
		t.Fatalf("stderr is expected to be empty today: %q", p.stderr.String())
	}
	// It still announced that it was running. The process has ended and been
	// waited for, so os/exec has finished copying its pipes: no polling needed.
	p.waitStdoutPrefix(t, "Server running on port "+port+"\n")
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourInvalidPortExitsZeroInSilence(t *testing.T) {
	p := start(t, "not-a-port", "http://127.0.0.1:1")
	p.waitExit(t, 15*time.Second)
	if p.err != nil || p.stderr.Len() != 0 {
		t.Fatalf("exit %v stderr %q", p.err, p.stderr.String())
	}
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourSIGTERMKillsImmediately(t *testing.T) {
	up := fakeUpstream(t)
	p, _ := startServing(t, up.URL)
	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	p.waitExit(t, 5*time.Second)
	var exit *exec.ExitError
	if !errors.As(p.err, &exit) {
		t.Fatalf("expected death by signal, got %v", p.err)
	}
	if ws, ok := exit.Sys().(syscall.WaitStatus); !ok || !ws.Signaled() || ws.Signal() != syscall.SIGTERM {
		t.Fatalf("expected to be terminated by SIGTERM, got %v", exit)
	}
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourSIGTERMCutsRequestsInFlight(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/auth/v1/token") {
			once.Do(func() { close(entered) })
			<-release
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"u1","email":"u1@example.invalid"}`))
	}))
	defer slow.Close()
	defer close(release)
	p, port := startServing(t, slow.URL)

	errc := make(chan error, 1)
	go func() {
		req, _ := http.NewRequest("POST", "http://127.0.0.1:"+port+"/api/auth/sign-in", strings.NewReader(`{"email":"u1@example.invalid","password":"test"}`))
		req.Header.Set("Origin", "http://localhost:3000")
		resp, err := http.DefaultClient.Do(req)
		if err == nil {
			resp.Body.Close()
			err = fmt.Errorf("got a response: %d", resp.StatusCode)
		}
		errc <- err
	}()
	select {
	case <-entered:
	case <-time.After(10 * time.Second):
		t.Fatal("the request never reached the upstream")
	}
	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	p.waitExit(t, 5*time.Second)
	select {
	case err := <-errc:
		if err == nil || strings.HasPrefix(err.Error(), "got a response") {
			t.Fatalf("the in-flight request was expected to be cut, got: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("client never saw the connection end")
	}
}

// current behaviour, operational change pending owner decision.
// Guarded by testing.Short: it waits 2 seconds.
func TestCurrentBehaviourNoReadHeaderTimeout(t *testing.T) {
	if testing.Short() {
		t.Log("short mode: the 2 second idle-connection check is not run")
		return
	}
	up := fakeUpstream(t)
	_, port := startServing(t, up.URL)
	c, err := net.Dial("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	// Half a request: no blank line ends the header.
	if _, err := c.Write([]byte("GET /api/health HTTP/1.1\r\nHost: x\r\n")); err != nil {
		t.Fatal(err)
	}
	_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
	n, err := c.Read(make([]byte, 1))
	var ne net.Error
	if n != 0 || !errors.As(err, &ne) || !ne.Timeout() {
		t.Fatalf("the server is expected to keep waiting silently (no timeout today): n=%d err=%v", n, err)
	}
}
