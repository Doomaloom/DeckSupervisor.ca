package candidate

import (
	"bytes"
	"io"
	"net/http"
	"testing"
)

// MaxBytesReader must reach the real server writer through both the guard
// and router. A body above the recovery handler's 4 KiB limit but below
// net/http's 256 KiB discard budget distinguishes a graceful close from a
// connection incorrectly left open after rejection.
func overLimit(t *testing.T, base string, body []byte) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, base+"/api/auth/recovery/request", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", testOrigin)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_, err = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if err != nil || resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("reading the recovery limit reply: status %d, error %v", resp.StatusCode, err)
	}
	return resp
}

func oversizedEmail(size int) []byte {
	body := append([]byte(`{"email":"`), bytes.Repeat([]byte("a"), size)...)
	return append(body, `@example.invalid"}`...)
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
			body := oversizedEmail(70 << 10)
			legacy := overLimit(t, p.legacy.URL, body)
			cand := overLimit(t, p.cand.URL, body)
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

// Bodies larger than the server's discard budget must still get the
// handler's response, even if the upload is in progress when it rejects.
func TestLargeBodyRefusedWithoutResetThroughTheCandidate(t *testing.T) {
	body := oversizedEmail(33 << 20)
	for _, tc := range []struct {
		name string
		opts Options
	}{
		{"original writer", Options{}},
		{"framework writer", Options{keepFrameworkWriter: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := newPair(t, "", nil, tc.opts)
			for i := 0; i < 10; i++ {
				for _, base := range []string{p.legacy.URL, p.cand.URL} {
					overLimit(t, base, body)
				}
			}
		})
	}
}
