package contract

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// externalKind runs a server BINARY as a child process, one process per
// instance, with exactly the environment the test passes (plus PATH and
// TMPDIR). It is how the current server is judged as built (external-current)
// and how a candidate implementation is judged (candidate).
//
// What the binary must offer: it reads its configuration from the environment
// (PORT, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
// AUTH_RECOVERY_KEY, SUPABASE_RECOVERY_REDIRECT_URL, CUSTOM_ROSTER_PEPPER, ...),
// listens on PORT, answers GET /api/health with 200 once it serves requests,
// looks for its static files at ../frontend/dist relative to its working
// directory (the target runs it in a directory where that does not exist, the
// "production image without a built frontend" situation the goldens were
// written in), allows the origin http://localhost:3000 and does not read
// anything else from the process environment.
type externalKind struct {
	name  string
	bin   string // path of the binary (candidate)
	build bool   // build ./cmd/server of this module (external-current)
}

func (k externalKind) Name() string { return k.name }

const (
	startAttempts = 12
	startTimeout  = 15 * time.Second
)

func (k externalKind) Start(t *testing.T, env map[string]string) Target {
	t.Helper()
	target, err := k.start(t, env)
	if err != nil {
		t.Fatalf("target %s: %v", k.name, err)
	}
	return target
}

// start is Start returning its failure, so the controls can observe it.
func (k externalKind) start(t *testing.T, env map[string]string) (Target, error) {
	t.Helper()
	bin := k.bin
	if k.build {
		bin = currentServerBinary(t)
	}
	if info, err := os.Stat(bin); err != nil || info.IsDir() || info.Mode()&0o111 == 0 {
		return nil, fmt.Errorf("server binary %q is missing or not executable (CONTRACT_TARGET_BIN): %v", bin, err)
	}
	if _, set := env["PORT"]; set {
		return nil, fmt.Errorf("a scenario may not set PORT, the target owns it")
	}
	root := t.TempDir()
	// The binary looks for ../frontend/dist: run it in <root>/app/work, so that
	// <root>/app/frontend/dist does not exist.
	work := filepath.Join(root, "app", "work")
	if err := os.MkdirAll(work, 0o755); err != nil {
		return nil, err
	}
	tmp := env["TMPDIR"]
	if tmp == "" {
		tmp = filepath.Join(root, "tmp")
		if err := os.MkdirAll(tmp, 0o755); err != nil {
			return nil, err
		}
	}

	var attempts []string
	for attempt := 1; attempt <= startAttempts; attempt++ {
		port, err := pickServerPort()
		if err != nil {
			return nil, fmt.Errorf("no free loopback port: %v", err)
		}
		p := startProcess(k.name, bin, work, tmp, port, env)
		failure := p.waitReady(startTimeout)
		if failure == "" {
			t.Cleanup(func() {
				p.stop()
				if t.Failed() {
					t.Logf("target %s: server output (environment values redacted):\n%s", k.name, p.output())
				}
			})
			return httpTarget{name: k.name, url: "http://127.0.0.1:" + port, tmp: tmp}, nil
		}
		attempts = append(attempts, fmt.Sprintf("attempt %d, port %s: %s\n%s", attempt, port, failure, p.output()))
		p.stop()
		// The server ignores a failed bind and exits normally, so an early exit
		// is retried with another port; a process that never answers is not.
		if !strings.HasPrefix(failure, "exited") {
			break
		}
		time.Sleep(time.Duration(attempt) * 25 * time.Millisecond)
	}
	return nil, fmt.Errorf("server did not become ready:\n%s", strings.Join(attempts, "\n"))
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

type serverProcess struct {
	name   string
	cmd    *exec.Cmd
	port   string
	log    *limitedBuffer
	redact []string
	exited chan struct{}
}

func startProcess(name, bin, dir, tmp, port string, env map[string]string) *serverProcess {
	cmd := exec.Command(bin)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "TMPDIR=" + tmp, "PORT=" + port}
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var redact []string
	for _, k := range keys {
		if k == "TMPDIR" {
			continue
		}
		cmd.Env = append(cmd.Env, k+"="+env[k])
		if len(env[k]) >= 4 {
			redact = append(redact, env[k])
		}
	}
	p := &serverProcess{name: name, cmd: cmd, port: port, log: &limitedBuffer{max: 1 << 20}, redact: redact, exited: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = p.log, p.log
	if err := cmd.Start(); err != nil {
		p.log.Write([]byte("start: " + err.Error()))
		close(p.exited)
		return p
	}
	go func() {
		err := cmd.Wait()
		fmt.Fprintf(p.log, "\n[process exited: %v]\n", err)
		close(p.exited)
	}()
	return p
}

// waitReady polls /api/health until it answers 200 and returns "" when the
// process is serving; otherwise why not ("exited ..." or "timeout ...").
//
// The port was only a candidate: another test process on this machine may hold
// it (its fake upstream, or its own child server), and a request to it would be
// an unexpected call in THAT process. So no request is sent before the child is
// alive and proven to hold a LISTENing socket on the port (see ownsListener;
// without /proc only "alive" can be checked), and a 200 counts only if the
// child is still alive and still the owner afterwards.
func (p *serverProcess) waitReady(limit time.Duration) string {
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	pid := 0
	if p.cmd.Process != nil {
		pid = p.cmd.Process.Pid
	}
	exited := func() bool {
		select {
		case <-p.exited:
			return true
		default:
			return false
		}
	}
	deadline := time.Now().Add(limit)
	for time.Now().Before(deadline) {
		if exited() {
			return "exited before answering /api/health"
		}
		owned, proof := ownsListener(pid, p.port)
		if proof && !owned {
			time.Sleep(2 * time.Millisecond)
			continue
		}
		resp, err := client.Get("http://127.0.0.1:" + p.port + "/api/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == 200 {
				if exited() {
					return "exited right after /api/health answered (port taken?)"
				}
				if proof {
					if again, _ := ownsListener(pid, p.port); !again {
						return "exited right after /api/health answered (listener lost)"
					}
					return ""
				}
				// No ownership proof on this system: a foreign process holding
				// the port would answer too, but then our child's bind failed
				// and it exits.
				select {
				case <-p.exited:
					return "exited right after /api/health answered (port taken?)"
				case <-time.After(20 * time.Millisecond):
				}
				return ""
			}
		}
		time.Sleep(3 * time.Millisecond)
	}
	return "timeout waiting for /api/health"
}

func (p *serverProcess) stop() {
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	<-p.exited
}

// output is what the server wrote, with every environment value redacted.
func (p *serverProcess) output() string {
	out := p.log.String()
	for _, v := range p.redact {
		out = strings.ReplaceAll(out, v, "<redacted>")
	}
	return out
}

type limitedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if room := b.max - b.buf.Len(); room > 0 {
		if len(p) > room {
			b.buf.Write(p[:room])
		} else {
			b.buf.Write(p)
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

var (
	buildOnce sync.Once
	builtBin  string
	buildErr  error
)

// currentServerBinary builds ./cmd/server of this module once per test process
// (into a private directory removed by TestMain) and returns its path.
func currentServerBinary(t *testing.T) string {
	t.Helper()
	buildOnce.Do(func() {
		dir, err := os.MkdirTemp(suiteTempDir(), "server-bin-")
		if err != nil {
			buildErr = err
			return
		}
		builtBin = filepath.Join(dir, "server")
		cmd := exec.Command("go", "build", "-o", builtBin, "./cmd/server")
		cmd.Dir = filepath.Join("..", "..") // backend/, from tests/contract
		out, err := cmd.CombinedOutput()
		if err != nil {
			buildErr = fmt.Errorf("go build ./cmd/server: %v\n%s", err, out)
		}
	})
	if buildErr != nil {
		t.Fatalf("cannot build the current server for external-current: %v", buildErr)
	}
	return builtBin
}
