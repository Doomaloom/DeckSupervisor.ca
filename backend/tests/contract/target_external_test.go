package contract

import (
	"bytes"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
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
		port, err := freeLoopbackPort()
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

func freeLoopbackPort() (string, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	defer l.Close()
	_, port, err := net.SplitHostPort(l.Addr().String())
	return port, err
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
func (p *serverProcess) waitReady(limit time.Duration) string {
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	deadline := time.Now().Add(limit)
	for time.Now().Before(deadline) {
		select {
		case <-p.exited:
			return "exited before answering /api/health"
		default:
		}
		resp, err := client.Get("http://127.0.0.1:" + p.port + "/api/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == 200 {
				// A foreign process holding the port would answer too, but then
				// our child's bind failed and it exits.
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
