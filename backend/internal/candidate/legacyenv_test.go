package candidate

import (
	"bufio"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	httpapi "cob-aquatics/internal/http"
)

// TestProbeBootLegacyEnv starts the real candidate binary with CANDIDATE_LEGACY
// set. A valid mixed list serves, logs the owner counts (and no request data),
// and both dispatchers enforce the same account lookup limit. A
// malformed prefix, or one that matches no route, stops the process before it
// listens.
func TestProbeBootLegacyEnv(t *testing.T) {
	if testing.Short() {
		t.Skip("builds binaries")
	}
	bin := filepath.Join(t.TempDir(), "candidate")
	buildBinary(t, "candidate", bin)
	all, err := InventoryOf(httpapi.NewRouterFor(newTestAPI(t, nil)))
	if err != nil {
		t.Fatal(err)
	}

	t.Run("mixed list serves and shares state", func(t *testing.T) {
		const prefix = searchPath
		legacy := 0
		for _, e := range all {
			if strings.HasPrefix(e.Template, prefix) {
				legacy++
			}
		}
		if legacy == 0 {
			t.Fatal("test prefix matches nothing")
		}
		work := t.TempDir()
		cmd := exec.Command(bin)
		cmd.Dir = work
		cmd.Env = append(processEnv(t, lookupProvider(t)), "HOME="+work, "TMPDIR="+work, "CANDIDATE_LEGACY="+prefix)
		var stderr syncBuffer
		cmd.Stderr = &stderr
		stdout, err := cmd.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		t.Cleanup(func() { _ = cmd.Process.Kill() })
		line, err := bufio.NewReader(stdout).ReadString('\n')
		if err != nil {
			t.Fatalf("no start line: %v (stderr %q)", err, stderr.String())
		}
		port := strings.TrimSpace(line[strings.LastIndex(line, ":")+1:])
		waitHealthy(t, port)
		base := "http://127.0.0.1:" + port

		want := fmt.Sprintf("routes owned by framework=%d legacy=%d", len(all)-legacy, legacy)
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("startup log %q does not contain %q", stderr.String(), want)
		}

		headers := signIn(t, base)
		checkLookup(t, base, headers)
		checkSearchLimit(t, base, headers)
		if strings.Contains(stderr.String(), "example.invalid") || strings.Contains(stderr.String(), "Synthetic teammate") {
			t.Error("request data appeared in the process log")
		}

		if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("exit: %v\nstderr: %s", err, stderr.String())
			}
		case <-time.After(10 * time.Second):
			t.Fatal("did not exit")
		}
	})

	for _, tc := range []struct{ name, value, want string }{
		{"no leading slash", "api/teams", "must start with"},
		{"typo", "/api/teamz", "matches no route"},
		{"good and typo", "/api/teams,/api/helth", `"/api/helth" matches no route`},
		{"empty element", "/api/teams,,/api/auth", "element 2 is empty"},
		{"whitespace inside", "/api/te ams", "whitespace"},
	} {
		t.Run("refuses "+tc.name, func(t *testing.T) {
			work := t.TempDir()
			cmd := exec.Command(bin)
			cmd.Dir = work
			cmd.Env = append(processEnv(t, nil), "HOME="+work, "TMPDIR="+work, "CANDIDATE_LEGACY="+tc.value)
			var stdout, stderr syncBuffer
			cmd.Stdout, cmd.Stderr = &stdout, &stderr
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() { done <- cmd.Wait() }()
			select {
			case err := <-done:
				ee, ok := err.(*exec.ExitError)
				if !ok || ee.ExitCode() == 0 {
					t.Fatalf("exit %v, want a non-zero status", err)
				}
			case <-time.After(15 * time.Second):
				_ = cmd.Process.Kill()
				<-done
				t.Fatalf("still running (it served): stdout %q stderr %q", stdout.String(), stderr.String())
			}
			if !strings.Contains(stderr.String(), tc.want) || !strings.Contains(stderr.String(), "CANDIDATE_LEGACY") && !strings.Contains(stderr.String(), "legacy prefix") {
				t.Errorf("stderr %q does not explain the refusal (%q)", stderr.String(), tc.want)
			}
			if stdout.String() != "" {
				t.Errorf("stdout %q: the server announced itself", stdout.String())
			}
		})
	}
}
