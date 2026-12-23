package contract

import (
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Controls for the external target itself: it fails clearly when the binary is
// missing or exits early, gives the server exactly the environment it was
// handed, and redacts environment values from the server output.

func writeScript(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "server.sh")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestExternalTargetFailsClearly(t *testing.T) {
	missing := externalKind{name: "candidate", bin: filepath.Join(t.TempDir(), "no-such-server")}
	if _, err := missing.start(t, map[string]string{}); err == nil || !strings.Contains(err.Error(), "CONTRACT_TARGET_BIN") {
		t.Fatalf("missing binary: got %v, want an error naming CONTRACT_TARGET_BIN", err)
	}
	early := externalKind{name: "candidate", bin: writeScript(t, `echo "secret-value-1234 refused to start"; exit 3`)}
	_, err := early.start(t, map[string]string{"SUPABASE_URL": "secret-value-1234"})
	if err == nil || !strings.Contains(err.Error(), "exited before answering /api/health") {
		t.Fatalf("early exit: got %v, want 'exited before answering /api/health'", err)
	}
	if strings.Contains(err.Error(), "secret-value-1234") {
		t.Fatalf("environment value not redacted in %q", err)
	}
	if got := strings.Count(err.Error(), "attempt "); got != startAttempts {
		t.Fatalf("early exit is retried %d times, want %d: %v", got, startAttempts, err)
	}
	if _, err := (externalKind{name: "candidate", bin: early.bin}).start(t, map[string]string{"PORT": "1"}); err == nil {
		t.Fatal("a scenario setting PORT must be refused")
	}
}

// The server sees only what the test handed over plus PATH, TMPDIR and PORT,
// and runs in a directory without ../frontend/dist.
func TestExternalTargetGivesExactlyTheEnvironment(t *testing.T) {
	t.Setenv("CONTRACT_LEAK_CHECK", "must-not-reach-the-server")
	real := currentServerBinary(t)
	seen := filepath.Join(t.TempDir(), "seen")
	wrapper := writeScript(t, `{ env | grep -v '^\(PWD\|SHLVL\|_\|OLDPWD\)=' | sort; echo "cwd=$(pwd)"; ls ../frontend/dist 2>&1; } > "$SEEN"
exec "$REAL"`)
	// The wrapper itself needs SEEN and REAL; they are part of the handed environment.
	env := map[string]string{"ALLOWED_ORIGINS": contractOrigin, "SESSION_ENVELOPE_KEY": contractKey, "SUPABASE_URL": "http://127.0.0.1:1", "SUPABASE_ANON_KEY": "", "SEEN": seen, "REAL": real}
	target, err := (externalKind{name: "candidate", bin: wrapper}).start(t, env)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(seen)
	if err != nil {
		t.Fatal(err)
	}
	var keys []string
	for _, line := range strings.Split(string(raw), "\n") {
		if k, _, ok := strings.Cut(line, "="); ok && !strings.HasPrefix(line, "cwd=") {
			keys = append(keys, k)
		}
	}
	got := strings.Join(keys, ",")
	if want := "ALLOWED_ORIGINS,PATH,PORT,REAL,SEEN,SESSION_ENVELOPE_KEY,SUPABASE_ANON_KEY,SUPABASE_URL,TMPDIR"; got != want {
		t.Fatalf("server environment keys %s, want %s\n%s", got, want, raw)
	}
	if strings.Contains(string(raw), "must-not-reach") || !strings.Contains(string(raw), "No such file") {
		t.Fatalf("leak or a dist directory next to the working directory:\n%s", raw)
	}
	if target.TempDir() == "" || !strings.Contains(string(raw), "TMPDIR="+target.TempDir()) {
		t.Fatalf("TempDir %q is not the server's TMPDIR:\n%s", target.TempDir(), raw)
	}
}

// A port that another process holds must never receive a request from the
// target: the child here never listens (it only sleeps), a foreign listener
// holds the port, and waitReady must neither succeed nor connect to it.
func TestExternalTargetNeverProbesAPortItDoesNotOwn(t *testing.T) {
	port, err := pickServerPort()
	if err != nil {
		t.Fatal(err)
	}
	foreign, err := net.Listen("tcp", ":"+port)
	if err != nil {
		t.Fatal(err)
	}
	defer foreign.Close()
	accepted := make(chan struct{}, 100)
	go func() {
		for {
			c, err := foreign.Accept()
			if err != nil {
				return
			}
			accepted <- struct{}{}
			c.Close()
		}
	}()
	if _, avail := ownsListener(os.Getpid(), port); !avail {
		t.Skip("no listener ownership proof on this system")
	}
	if owned, _ := ownsListener(os.Getpid(), port); !owned {
		t.Fatal("this process holds the listener but is not reported as its owner")
	}
	p := startProcess("control", writeScript(t, "exec sleep 30"), t.TempDir(), t.TempDir(), port, nil)
	defer p.stop()
	if owned, _ := ownsListener(p.cmd.Process.Pid, port); owned {
		t.Fatal("a child that holds no socket is reported as the owner")
	}
	if got := p.waitReady(500 * time.Millisecond); !strings.HasPrefix(got, "timeout") {
		t.Fatalf("waitReady = %q, want a timeout", got)
	}
	if len(accepted) != 0 {
		t.Fatalf("the foreign listener received %d connection(s) from the target", len(accepted))
	}
}

// Server ports are chosen below the range the kernel uses for ephemeral ports
// (where every fake upstream lives), skipping reserved ports.
func TestPickServerPortStaysBelowTheEphemeralRange(t *testing.T) {
	floor := ephemeralFloor()
	if floor < 11000 {
		t.Skip("no usable ephemeral range to stay below")
	}
	for i := 0; i < 300; i++ {
		port, err := pickServerPort()
		if err != nil {
			t.Fatal(err)
		}
		n, _ := strconv.Atoi(port)
		if n >= floor || n < 10000 || reservedPort(n) {
			t.Fatalf("port %d outside [10000,%d) or reserved", n, floor)
		}
	}
}
