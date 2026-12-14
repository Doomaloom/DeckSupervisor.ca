package candidate

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

var jsonEcho = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write(b)
})

func benchStacks(b *testing.B) (legacy, cand http.Handler) {
	b.Helper()
	entries := []Entry{
		{Method: "GET", Template: "/api/health", Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			w.Write([]byte(`{"status":"ok"}`))
		})},
		{Method: "POST", Template: "/api/echo/{id}", Handler: jsonEcho},
	}
	p := &testing.T{}
	_ = p
	l, c := benchHandlers(b, entries)
	return l, c
}

func benchHandlers(b *testing.B, entries []Entry) (http.Handler, http.Handler) {
	b.Helper()
	dir := b.TempDir() + "/none"
	fs := http.FileServer(http.Dir(dir))
	legacy := legacyFront(entries, fs)
	k, err := newKernel(groupedEntries(entries, fs), fs, Options{})
	if err != nil {
		b.Fatal(err)
	}
	return legacy, front(k, []string{"http://localhost:3000"})
}

func runBench(b *testing.B, h http.Handler, method, path string, body []byte) {
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		req := httptest.NewRequest(method, path, bytes.NewReader(body))
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 200 {
			b.Fatalf("status %d", rec.Code)
		}
	}
}

func BenchmarkHealthLegacy(b *testing.B) {
	l, _ := benchStacks(b)
	runBench(b, l, "GET", "/api/health", nil)
}

func BenchmarkHealthCandidate(b *testing.B) {
	_, c := benchStacks(b)
	runBench(b, c, "GET", "/api/health", nil)
}

var payload = []byte(`{"name":"Synthetic Team","members":[` + string(bytes.Repeat([]byte(`{"id":"00000000-0000-0000-0000-000000000000","role":"member"},`), 15)) + `{"id":"x","role":"owner"}]}`)

func BenchmarkJSONLegacy(b *testing.B) {
	l, _ := benchStacks(b)
	runBench(b, l, "POST", "/api/echo/abc123", payload)
}

func BenchmarkJSONCandidate(b *testing.B) {
	_, c := benchStacks(b)
	runBench(b, c, "POST", "/api/echo/abc123", payload)
}
