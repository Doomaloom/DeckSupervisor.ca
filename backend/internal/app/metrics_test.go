package app_test

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/http/requestmetrics"
)

func countOf(a *app.App, method, template, status string) uint64 {
	for _, r := range a.Metrics().Requests {
		if r.Method == method && r.Template == template && r.Status == status {
			return r.Count
		}
	}
	return 0
}

func TestMetricsLabelRegisteredTemplatesOnly(t *testing.T) {
	a := newApp(t, nil)
	const code = "ABCD-SECRET-CODE"
	do(a, "GET", "/api/health", "", "")
	do(a, "GET", "/api/planner-shares/"+code+"?x=secret-query", "", "")
	do(a, "POST", "/api/health", "", "")           // method mismatch falls to the static handler
	do(a, "GET", "/no/such/"+code+"/path", "", "") // unknown path: static handler, 404
	do(a, "BREW", "/api/health", "", "")           // unknown method
	snap := a.Metrics()
	if countOf(a, "GET", "/api/health", "200") != 1 {
		t.Fatalf("health: %+v", snap.Requests)
	}
	if countOf(a, "GET", "/api/planner-shares/{code}", "401") != 1 {
		t.Fatalf("planner template: %+v", snap.Requests)
	}
	// Method mismatch and unknown paths are answered by the static fallback
	// route, whose registered template is "/".
	if countOf(a, "POST", "/", "404") != 1 || countOf(a, "GET", "/", "404") != 1 || countOf(a, requestmetrics.OtherMethod, "/", "404") != 1 {
		t.Fatalf("fallback: %+v", snap.Requests)
	}
	text := snap.Text()
	for _, leaked := range []string{code, "secret-query", "no/such", "BREW"} {
		if strings.Contains(text, leaked) {
			t.Fatalf("%q leaked into metrics:\n%s", leaked, text)
		}
	}
}

func TestMetricsPreflightIsUnmatched(t *testing.T) {
	a := newApp(t, nil)
	r := httptest.NewRequest("OPTIONS", "/api/sessions/abc", nil)
	r.Header.Set("Origin", "http://localhost:3000")
	r.Header.Set("Access-Control-Request-Method", "PATCH")
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, r)
	if w.Code != http.StatusNoContent {
		t.Fatalf("preflight status %d", w.Code)
	}
	if countOf(a, "OPTIONS", requestmetrics.Unmatched, "204") != 1 {
		t.Fatalf("%+v", a.Metrics().Requests)
	}
}

func TestMetricsAreOwnedByTheApp(t *testing.T) {
	a := newApp(t, nil)
	b := newApp(t, nil)
	do(a, "GET", "/api/health", "", "")
	do(a, "GET", "/api/health", "", "")
	do(b, "GET", "/api/health", "", "")
	if countOf(a, "GET", "/api/health", "200") != 2 || countOf(b, "GET", "/api/health", "200") != 1 {
		t.Fatalf("a=%+v b=%+v", a.Metrics().Requests, b.Metrics().Requests)
	}
	_ = a.Close()
	if countOf(a, "GET", "/api/health", "200") != 2 {
		t.Fatal("Close must not erase the counters (nothing reads them concurrently)")
	}
}

func TestMetricsClockIsInjectable(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	a, err := app.New(testConfig(nil), app.Deps{
		StaticDir: filepath.Join(t.TempDir(), "missing-dist"),
		Now:       func() time.Time { now = now.Add(2 * time.Second); return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	// Static requests read only the metrics clock. The guard also consults it for API responses.
	do(a, "GET", "/missing-file", "", "")
	l := a.Metrics().Latency
	if len(l) != 1 || l[0].Count != 1 || l[0].SumSeconds != 2 {
		t.Fatalf("%+v", l)
	}
}
