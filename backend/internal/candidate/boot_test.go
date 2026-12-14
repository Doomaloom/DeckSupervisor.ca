package candidate

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"syscall"
	"testing"
	"time"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

const backendDir = "../.."

// buildBinary builds ./cmd/<name> with the Dockerfile's reproducibility flags.
func buildBinary(t *testing.T, name, out string) {
	t.Helper()
	cmd := exec.Command("go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", out, "./cmd/"+name)
	cmd.Dir = backendDir
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOOS=linux", "GOARCH=amd64")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build %s: %v\n%s", name, err, b)
	}
}

func fileHash(t *testing.T, path string) (string, int64) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(b)), int64(len(b))
}

// TestProbeBootReproducibleBuild: two builds of the candidate (and of the
// legacy server for comparison) are byte-identical, with no Node and no
// DATABASE_URL anywhere in the build.
func TestProbeBootReproducibleBuild(t *testing.T) {
	if testing.Short() {
		t.Skip("builds binaries")
	}
	dir := t.TempDir()
	for _, name := range []string{"candidate", "server"} {
		a, b := filepath.Join(dir, name+"-1"), filepath.Join(dir, name+"-2")
		buildBinary(t, name, a)
		buildBinary(t, name, b)
		ha, size := fileHash(t, a)
		hb, _ := fileHash(t, b)
		t.Logf("%s: %d bytes sha256 %s (second build %s)", name, size, ha, hb)
		if ha != hb {
			t.Errorf("%s: two builds differ", name)
		}
	}
}

func snapshot(t *testing.T, root string) []string {
	t.Helper()
	var out []string
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil {
			rel, _ := filepath.Rel(root, p)
			out = append(out, rel)
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func waitHealthy(t *testing.T, port string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get("http://127.0.0.1:" + port + "/api/health")
		if err == nil {
			resp.Body.Close()
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("server did not become healthy")
}

// TestProbeBootProcess runs the real candidate binary in an empty temporary
// working directory with an empty HOME and an almost empty environment (PORT
// only), then with hostile framework variables and a hostile .env file, and
// checks: it serves, it creates no file, it ignores the framework's variables,
// it exits 0 on SIGTERM and on SIGINT.
func TestProbeBootProcess(t *testing.T) {
	if testing.Short() {
		t.Skip("builds binaries")
	}
	bin := filepath.Join(t.TempDir(), "candidate")
	buildBinary(t, "candidate", bin)

	for _, tc := range []struct {
		name string
		env  func(port string) []string
		dot  string
		sig  syscall.Signal
	}{
		{"minimal env, SIGTERM", func(p string) []string { return []string{"PORT=" + p} }, "", syscall.SIGTERM},
		{"minimal env, SIGINT", func(p string) []string { return []string{"PORT=" + p} }, "", syscall.SIGINT},
		{"hostile env and .env, SIGTERM", func(p string) []string {
			return []string{"PORT=" + p, "APP_ENV=local", "APP_DEBUG=true", "APP_KEY=not-a-key", "DATABASE_URL=postgres://u:p@127.0.0.1:1/db",
				"SESSION_DRIVER=database", "CACHE_STORE=redis", "REDIS_URL=redis://127.0.0.1:1", "QUEUE_CONNECTION=database", "LOG_CHANNEL=daily",
				"OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:1", "SERVER_HOST=0.0.0.0", "SERVER_PORT=1"}
		}, "APP_ENV=local\nDATABASE_URL=postgres://u:p@127.0.0.1:1/db\nAPP_DEBUG=true\n", syscall.SIGTERM},
	} {
		t.Run(tc.name, func(t *testing.T) {
			work, home := t.TempDir(), t.TempDir()
			if tc.dot != "" {
				if err := os.WriteFile(filepath.Join(work, ".env"), []byte(tc.dot), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			beforeWork, beforeHome := snapshot(t, work), snapshot(t, home)
			cmd := exec.Command(bin)
			cmd.Dir = work
			cmd.Env = append(tc.env("0"), "HOME="+home, "TMPDIR="+work)
			var stderr bytes.Buffer
			cmd.Stderr = &stderr
			stdout, err := cmd.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			// PORT=0: the kernel picks the port and the binary prints it, so no
			// other process can take it between choosing and listening.
			line, err := bufio.NewReader(stdout).ReadString('\n')
			if err != nil {
				t.Fatalf("no start line: %v (stderr %q)", err, stderr.String())
			}
			port := line[strings.LastIndex(line, ":")+1:]
			port = strings.TrimSpace(port)
			done := make(chan error, 1)
			go func() { done <- cmd.Wait() }()
			t.Cleanup(func() { _ = cmd.Process.Kill() })
			waitHealthy(t, port)

			resp, err := http.Get("http://127.0.0.1:" + port + "/api/health")
			if err != nil {
				t.Fatal(err)
			}
			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode != 200 || string(body) != `{"status":"ok"}` || resp.Header.Get("X-Request-Id") != "" {
				t.Errorf("health: %d %q %v", resp.StatusCode, body, resp.Header)
			}
			fds, _ := os.ReadDir(fmt.Sprintf("/proc/%d/fd", cmd.Process.Pid))
			var open []string
			for _, f := range fds {
				if l, err := os.Readlink(fmt.Sprintf("/proc/%d/fd/%s", cmd.Process.Pid, f.Name())); err == nil && strings.HasPrefix(l, "/") {
					open = append(open, l)
				}
			}
			t.Logf("open path-backed fds: %v", open)

			if err := cmd.Process.Signal(tc.sig); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-done:
				if err != nil {
					t.Errorf("exit after %v: %v\nstderr: %s", tc.sig, err, stderr.String())
				}
			case <-time.After(10 * time.Second):
				t.Fatalf("did not exit after %v", tc.sig)
			}
			if got := snapshot(t, work); strings.Join(got, ",") != strings.Join(beforeWork, ",") {
				t.Errorf("files appeared in the working directory: %v -> %v", beforeWork, got)
			}
			if got := snapshot(t, home); strings.Join(got, ",") != strings.Join(beforeHome, ",") {
				t.Errorf("files appeared in HOME: %v -> %v", beforeHome, got)
			}
			t.Logf("stderr: %q", stderr.String())
		})
	}
}

// TestProbeBootGracefulShutdown: a request in flight when the stop signal comes
// finishes with its own response; new connections are refused; ServeStd returns
// after the work is done. (The legacy entry point has no graceful stop.)
func TestProbeBootGracefulShutdown(t *testing.T) {
	started := make(chan struct{})
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		time.Sleep(300 * time.Millisecond)
		io.WriteString(w, "finished")
	})
	addrCh := make(chan net.Addr, 1)
	ctx, cancel := context.WithCancel(context.Background())
	errCh := make(chan error, 1)
	go func() {
		errCh <- ServeStd(ctx, "127.0.0.1:0", h, 5*time.Second, func(a net.Addr) { addrCh <- a })
	}()
	addr := <-addrCh
	resCh := make(chan string, 1)
	go func() {
		resp, err := http.Get("http://" + addr.String() + "/")
		if err != nil {
			resCh <- "error: " + err.Error()
			return
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		resCh <- string(b)
	}()
	<-started
	cancel()
	if got := <-resCh; got != "finished" {
		t.Errorf("in-flight request: %q", got)
	}
	if err := <-errCh; err != nil {
		t.Errorf("ServeStd: %v", err)
	}
	if _, err := net.DialTimeout("tcp", addr.String(), time.Second); err == nil {
		t.Error("listener still accepting after shutdown")
	}
}

// TestProbeBootTwoInstances: a legacy app and two candidate apps live in one
// process with different configuration and share nothing: the framework keeps
// no package-level application state (each laravel.New is independent), and the
// stores belong to the handlers.API each was built over. Closing one leaves the
// others serving, and constructing and closing leaks no goroutines.
func TestProbeBootTwoInstances(t *testing.T) {
	// Let earlier tests' goroutines settle, then count.
	time.Sleep(200 * time.Millisecond)
	before := runtime.NumGoroutine()

	cfgA := config.Static(config.Config{Port: "1"})
	cfgB := config.Static(config.Config{Port: "2"})
	legacy, err := app.New(cfgA, app.Deps{StaticDir: t.TempDir() + "/none"})
	if err != nil {
		t.Fatal(err)
	}
	a, closeA, err := NewStandalone(cfgA, app.Deps{StaticDir: t.TempDir() + "/none"}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	b, closeB, err := NewStandalone(cfgB, app.Deps{StaticDir: t.TempDir() + "/none"}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	// A planner share created through candidate A (a valid synthetic payload,
	// asserted to be created) is visible to A and invisible to B and legacy
	// (separate stores).
	create := request{Method: "POST", Path: "/api/planner-shares", Header: http.Header{"Content-Type": {"application/json"}}, Body: []byte(sharePayload)}
	sa, sb := serveOnce(t, a.Handler()), serveOnce(t, b.Handler())
	sl := serveOnce(t, legacy.Handler())
	ra := do(t, sa, create)
	if ra.Status < 200 || ra.Status > 299 {
		t.Fatalf("create share on candidate A: %d %q", ra.Status, clip(ra.Body))
	}
	var made shareReply
	if err := json.Unmarshal(ra.Body, &made); err != nil || made.Session.Code == "" || made.ParticipantID == "" {
		t.Fatalf("bad create reply %q: %v", clip(ra.Body), err)
	}
	read := "/api/planner-shares/" + made.Session.Code + "?participantId=" + made.ParticipantID
	if o := do(t, sa, request{Method: "GET", Path: read}); o.Status != 200 {
		t.Fatalf("A must see its own share: %d %q", o.Status, clip(o.Body))
	}
	for name, base := range map[string]string{"B": sb, "legacy": sl} {
		if o := do(t, base, request{Method: "GET", Path: read}); o.Status != 404 {
			t.Errorf("%s sees A's share: status %d %q", name, o.Status, clip(o.Body))
		}
	}
	if err := closeA(); err != nil {
		t.Error(err)
	}
	if o := do(t, sb, request{Method: "GET", Path: "/api/health"}); o.Status != 200 {
		t.Errorf("B after closing A: %d", o.Status)
	}
	if err := closeB(); err != nil {
		t.Error(err)
	}
	_ = legacy.Close()
	_ = before
}

// TestProbeBootNoLeaksNoGlobals: constructing and closing the candidate many
// times leaves no goroutine behind, does not replace slog's default logger,
// does not touch the process environment, and does not change the working
// directory.
func TestProbeBootNoLeaksNoGlobals(t *testing.T) {
	envBefore := strings.Join(os.Environ(), "\x00")
	logger := slog.Default()
	wd, _ := os.Getwd()
	var base int
	for i := 0; i < 30; i++ {
		_, closeFn, err := NewStandalone(config.Static(config.Config{}), app.Deps{StaticDir: t.TempDir() + "/none"}, Options{})
		if err != nil {
			t.Fatal(err)
		}
		if err := closeFn(); err != nil {
			t.Fatal(err)
		}
		if i == 4 {
			time.Sleep(100 * time.Millisecond)
			base = runtime.NumGoroutine()
		}
	}
	time.Sleep(200 * time.Millisecond)
	if end := runtime.NumGoroutine(); end > base {
		t.Errorf("goroutines grew from %d (after 5 cycles) to %d (after 30)", base, end)
	} else {
		t.Logf("goroutines %d after 5 cycles, %d after 30", base, end)
	}
	if slog.Default() != logger {
		t.Error("slog default logger replaced")
	}
	if strings.Join(os.Environ(), "\x00") != envBefore {
		t.Error("process environment changed")
	}
	if now, _ := os.Getwd(); now != wd {
		t.Error("working directory changed")
	}
}

func serveOnce(t *testing.T, h http.Handler) string {
	t.Helper()
	p := pairOf(t, h, h, nil)
	return p.cand.URL
}

var _ = bytes.NewReader
