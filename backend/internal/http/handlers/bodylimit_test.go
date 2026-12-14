package handlers

import (
	"bytes"
	"io"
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
// cleanly and the client sees a reset instead.
func TestLimitBodyKeepsTheCleanRefusalBehindAWrappedWriter(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.Copy(io.Discard, limitBody(w, r.Body, 1024)); err != nil {
			http.Error(w, "too large", http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handler(wrapped{w}, r) }))
	defer srv.Close()
	body := bytes.Repeat([]byte("x"), 8<<20)
	for i := 0; i < 5; i++ {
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
