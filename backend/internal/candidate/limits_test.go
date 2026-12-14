package candidate

import (
	"bytes"
	"io"
	"net/http"
	"testing"
)

// B3 condition 10: with handlers.limitBody merged, is the raw-writer workaround
// (adapt hands legacy handlers the server's original ResponseWriter) still
// needed? A handler that reads past its body limit makes net/http close the
// connection after the reply, but only if http.MaxBytesReader reaches the
// writer net/http made. limitBody walks Unwrap to it, so it must also pass
// through the framework's writer and stripWriter.
//
// The check is deterministic, not a race on a reset: a body just over the
// handler's 64 KiB limit (far below the 256 KiB net/http would discard to keep
// the connection alive) is refused, and the server says whether it will close
// the connection ("Connection: close", seen by the client as Response.Close).
// Control: a limit that is not reported to the real writer leaves it open.

func overLimit(t *testing.T, base string) *http.Response {
	t.Helper()
	body := append([]byte(`{"code":"`), bytes.Repeat([]byte("a"), 70*1024)...)
	body = append(body, `"}`...)
	resp, err := http.Post(base+"/api/device-shares/redeem", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	return resp
}

func TestBodyLimitClosesTheConnectionThroughTheCandidate(t *testing.T) {
	for _, tc := range []struct {
		name string
		opts Options
	}{
		{"original writer handed to handlers (production)", Options{}},
		{"framework writer handed to handlers (workaround removed)", Options{keepFrameworkWriter: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := newPair(t, "", nil, tc.opts)
			legacy := overLimit(t, p.legacy.URL)
			cand := overLimit(t, p.cand.URL)
			if legacy.StatusCode != cand.StatusCode {
				t.Errorf("status: legacy %d, candidate %d", legacy.StatusCode, cand.StatusCode)
			}
			if !legacy.Close {
				t.Fatal("control: the legacy server did not close the connection after a refused over-limit body; the premise of the test is gone")
			}
			if !cand.Close {
				t.Errorf("candidate (status %d) left the connection open after a refused over-limit body", cand.StatusCode)
			}
		})
	}
}

// The same with the large bodies of the contract (imports_csv_body_33mib): a
// 33 MiB multipart body to /api/analyzeCSV (limit 32 MiB) is answered with the
// handler's own status on every attempt, in both writer modes, never a reset.
func TestLargeBodyRefusedWithoutResetThroughTheCandidate(t *testing.T) {
	body := bytes.Repeat([]byte("a"), 33<<20)
	for _, tc := range []struct {
		name string
		opts Options
	}{
		{"original writer", Options{}},
		{"framework writer", Options{keepFrameworkWriter: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := newPair(t, "", nil, tc.opts)
			want := 0
			for i := 0; i < 10; i++ {
				for _, base := range []string{p.legacy.URL, p.cand.URL} {
					resp, err := http.Post(base+"/api/analyzeCSV", "text/csv", bytes.NewReader(body))
					if err != nil {
						t.Fatalf("attempt %d against %s: %v", i, base, err)
					}
					_, _ = io.Copy(io.Discard, resp.Body)
					resp.Body.Close()
					if want == 0 {
						want = resp.StatusCode
					}
					if resp.StatusCode != want {
						t.Fatalf("attempt %d against %s: status %d, want %d", i, base, resp.StatusCode, want)
					}
				}
			}
		})
	}
}
