package app_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"cob-aquatics/internal/http/requestmetrics"
	"github.com/gorilla/mux"
)

// BenchmarkMetricsOverhead compares the same router with and without the
// request-metrics layer. The handler is /api/health-shaped so the difference is
// the layer itself.
func benchRouter(wrap bool) http.Handler {
	r := mux.NewRouter()
	h := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	r.Handle("/api/sessions/{id}", h).Methods("GET")
	if !wrap {
		return r
	}
	reg := requestmetrics.New(requestmetrics.Options{})
	r.Use(reg.RouteMiddleware)
	return reg.Middleware(r)
}

func runBench(b *testing.B, h http.Handler) {
	req := httptest.NewRequest("GET", "/api/sessions/abc123", nil)
	w := &discard{h: http.Header{}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		h.ServeHTTP(w, req)
	}
}

type discard struct{ h http.Header }

func (d *discard) Header() http.Header         { return d.h }
func (d *discard) Write(p []byte) (int, error) { return len(p), nil }
func (d *discard) WriteHeader(int)             {}

func BenchmarkRouterBare(b *testing.B)        { runBench(b, benchRouter(false)) }
func BenchmarkRouterWithMetrics(b *testing.B) { runBench(b, benchRouter(true)) }
func BenchmarkRouterWithMetricsParallel(b *testing.B) {
	h := benchRouter(true)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		req := httptest.NewRequest("GET", "/api/sessions/abc123", nil)
		w := &discard{h: http.Header{}}
		for pb.Next() {
			h.ServeHTTP(w, req)
		}
	})
}
