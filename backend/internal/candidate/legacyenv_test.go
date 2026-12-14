package candidate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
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
// and the planner share state written through a framework-owned route is read,
// joined and read again through legacy-owned routes of the same process. A
// malformed prefix, or one that matches no route, stops the process before it
// listens.
func TestProbeBootLegacyEnv(t *testing.T) {
	if testing.Short() {
		t.Skip("builds binaries")
	}
	bin := filepath.Join(t.TempDir(), "candidate")
	buildBinary(t, "candidate", bin)
	all, err := InventoryOf(httpapi.NewRouterFor(newTestAPI(t)))
	if err != nil {
		t.Fatal(err)
	}

	t.Run("mixed list serves and shares state", func(t *testing.T) {
		const prefix = "/api/planner-shares/{code}"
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
		cmd.Env = []string{"PORT=0", "HOME=" + work, "TMPDIR=" + work, "CANDIDATE_LEGACY=" + prefix}
		var stderr bytes.Buffer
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

		req := func(method, path, body string) (int, []byte) {
			r, err := http.NewRequest(method, base+path, strings.NewReader(body))
			if err != nil {
				t.Fatal(err)
			}
			resp, err := http.DefaultClient.Do(r)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			b, _ := io.ReadAll(resp.Body)
			return resp.StatusCode, b
		}
		// Framework-owned create, legacy-owned read and join.
		code, body := req("POST", "/api/planner-shares", sharePayload)
		if code != 200 {
			t.Fatalf("create: %d %s", code, body)
		}
		var host shareReply
		if err := json.Unmarshal(body, &host); err != nil || host.Session.Code == "" {
			t.Fatalf("bad create reply %s: %v", body, err)
		}
		path := "/api/planner-shares/" + host.Session.Code
		if code, body = req("GET", path+"?participantId="+host.ParticipantID, ""); code != 200 || !strings.Contains(string(body), host.Session.Code) {
			t.Fatalf("read through legacy-owned route: %d %s", code, body)
		}
		if code, body = req("POST", path+"/join", `{"displayName":"Guest"}`); code != 200 {
			t.Fatalf("join through legacy-owned route: %d %s", code, body)
		}
		if code, body = req("GET", path+"?participantId="+host.ParticipantID, ""); code != 200 || !strings.Contains(string(body), "Guest") {
			t.Fatalf("host read after join: %d %s", code, body)
		}
		if strings.Contains(stderr.String(), host.Session.Code) || strings.Contains(stderr.String(), host.ParticipantID) {
			t.Errorf("request data in the process log: %q", stderr.String())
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
			cmd.Env = []string{"PORT=0", "HOME=" + work, "TMPDIR=" + work, "CANDIDATE_LEGACY=" + tc.value}
			var stdout, stderr bytes.Buffer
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
			if stdout.Len() != 0 {
				t.Errorf("stdout %q: the server announced itself", stdout.String())
			}
		})
	}
}
