package main

// Tests of the real server binary: built once into a temporary directory and
// run on an ephemeral port with a fake upstream and a minimal environment.
//
// Every test whose name starts with TestCurrentBehaviour pins a fact that is an
// operational gap today:
//
//	// current behaviour, operational change pending owner decision
//
// See docs/swimming-rebuild/b2-operational-changes.md. A change to any of them
// is an explicit operational change, not a refactor.

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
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

// freePort returns a currently unused port on every interface.
func freePort(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	_, port, _ := net.SplitHostPort(l.Addr().String())
	return port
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
	p.cmd.Env = []string{"PORT=" + port, "SUPABASE_URL=" + upstream, "SUPABASE_ANON_KEY=anon-test", "PATH=/usr/bin:/bin"}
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

func waitListening(t *testing.T, p *proc, port string) {
	t.Helper()
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		select {
		case <-p.done:
			t.Fatalf("server exited early: %v\nstdout: %s\nstderr: %s", p.err, p.stdout.String(), p.stderr.String())
		default:
		}
		if c, err := net.DialTimeout("tcp", "127.0.0.1:"+port, time.Second); err == nil {
			c.Close()
			return
		}
	}
	t.Fatal("server never listened")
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
	port := freePort(t)
	p := start(t, port, up.URL)
	waitListening(t, p, port)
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
	if !strings.HasPrefix(p.stdout.String(), "Server running on port "+port+"\n") {
		t.Fatalf("stdout %q", p.stdout.String())
	}
}

// current behaviour, operational change pending owner decision
func TestCurrentBehaviourListensOnEveryInterface(t *testing.T) {
	if runtime.GOOS != "linux" {
		return // 127.0.0.2 is a distinct loopback address only on Linux
	}
	up := fakeUpstream(t)
	port := freePort(t)
	p := start(t, port, up.URL)
	waitListening(t, p, port)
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
	// It still announced that it was running.
	if !strings.HasPrefix(p.stdout.String(), "Server running on port "+port+"\n") {
		t.Fatalf("stdout %q", p.stdout.String())
	}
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
	port := freePort(t)
	p := start(t, port, up.URL)
	waitListening(t, p, port)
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
		if strings.HasPrefix(r.URL.Path, "/auth/v1/user") {
			once.Do(func() { close(entered) })
			<-release
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"u1","email":"u1@example.invalid"}`))
	}))
	defer slow.Close()
	defer close(release)
	port := freePort(t)
	p := start(t, port, slow.URL)
	waitListening(t, p, port)

	errc := make(chan error, 1)
	go func() {
		req, _ := http.NewRequest("GET", "http://127.0.0.1:"+port+"/api/teams/team-u1/details", nil)
		req.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "tok-u1"})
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
	port := freePort(t)
	p := start(t, port, up.URL)
	waitListening(t, p, port)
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
