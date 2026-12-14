package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestBodyLimitsGoThroughLimitBody keeps handlers from calling
// http.MaxBytesReader on a possibly wrapped writer (see limitBody).
func TestBodyLimitsGoThroughLimitBody(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("glob: %v %d", err, len(files))
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") || f == "bodylimit.go" {
			continue
		}
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(src), "http.MaxBytesReader(") {
			t.Errorf("%s calls http.MaxBytesReader directly; use limitBody", f)
		}
	}
}

// wrapped is the smallest wrapping writer: it forwards everything and exposes
// Unwrap, as the request-metrics writer does.
type wrapped struct{ http.ResponseWriter }

func (w wrapped) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// TestLimitBodyKeepsTheCleanRefusalBehindAWrappedWriter: a body over its limit
// is refused with the handler's own 413 even though the writer is wrapped. With
// a plain http.MaxBytesReader on the wrapper, the connection is not closed
// cleanly and the client can see a reset instead. That failure is timing
// dependent; this test is a smoke test of the helper, and the reproducing
// coverage is the contract scenarios with 4 MiB bodies (for example
// imports_instructor_plan_put_body_4mib), which failed repeatedly before
// limitBody existed.
func TestLimitBodyKeepsTheCleanRefusalBehindAWrappedWriter(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var v map[string]string
		if err := json.NewDecoder(limitBody(w, r.Body, 3<<20)).Decode(&v); err != nil {
			http.Error(w, "too large", http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handler(wrapped{w}, r) }))
	defer srv.Close()
	body := append(append([]byte(`{"x":"`), bytes.Repeat([]byte("a"), 4<<20)...), `"}`...)
	for i := 0; i < 20; i++ {
		resp, err := http.Post(srv.URL, "application/octet-stream", bytes.NewReader(body))
		if err != nil {
			t.Fatalf("attempt %d: %v", i, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("attempt %d: status %d", i, resp.StatusCode)
		}
	}
}
