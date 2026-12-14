package candidate

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"

	"github.com/gorilla/mux"
)

// TestProbeSelector: ownership is chosen per registration before any handler
// runs. Every request is executed exactly once, by the stack that owns its
// entry; a framework-owned route that answers an error is not retried on
// legacy; a legacy-owned route is not visible to the framework; the owner can be
// flipped without touching the handlers.
func TestProbeSelector(t *testing.T) {
	var mu sync.Mutex
	var ran []string
	handler := func(name string, status int) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			stack := "legacy"
			if r.Context().Value(originalRequest{}) != nil {
				stack = "framework"
			}
			mu.Lock()
			ran = append(ran, name+"@"+stack)
			mu.Unlock()
			w.WriteHeader(status)
			io.WriteString(w, name)
		})
	}
	entries := []Entry{
		{Method: "GET", Template: "/api/auth/session", Handler: handler("session", 200)},
		{Method: "POST", Template: "/api/auth/sign-in", Handler: handler("sign-in", 200)},
		{Method: "GET", Template: "/api/teams/{id}", Handler: handler("team", 404)},
		{Method: "GET", Template: "/api/sessions/current/{id}", Handler: handler("current", 200)},
		{Method: "GET", Template: "/api/sessions/{sessionId}/results", Handler: handler("results", 200)},
	}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "none")))
	build := func(legacy func(Entry) bool) http.Handler {
		r := mux.NewRouter()
		for _, e := range entries {
			r.Handle(e.Template, e.Handler).Methods(e.Method)
		}
		r.PathPrefix("/").Handler(static)
		a, err := assemble(entries, r, static, Options{Legacy: legacy})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = a.Close() })
		return a.Handler()
	}
	call := func(h http.Handler, method, path string) (int, string) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
		return rec.Code, rec.Body.String()
	}
	for name, tc := range map[string]struct {
		legacy func(Entry) bool
		want   map[string]string
	}{
		"all candidate":        {nil, map[string]string{"session": "framework", "sign-in": "framework", "team": "framework", "current": "framework", "results": "framework"}},
		"auth legacy":          {PrefixOwner("/api/auth"), map[string]string{"session": "legacy", "sign-in": "legacy", "team": "framework", "current": "framework", "results": "framework"}},
		"all legacy":           {func(Entry) bool { return true }, map[string]string{"session": "legacy", "sign-in": "legacy", "team": "legacy", "current": "legacy", "results": "legacy"}},
		"conflict group split": {PrefixOwner("/api/sessions/current"), map[string]string{"session": "framework", "sign-in": "framework", "team": "framework", "current": "legacy", "results": "framework"}},
	} {
		t.Run(name, func(t *testing.T) {
			h := build(tc.legacy)
			for _, rq := range []struct{ method, path, name string }{
				{"GET", "/api/auth/session", "session"}, {"POST", "/api/auth/sign-in", "sign-in"},
				{"GET", "/api/teams/9", "team"}, {"GET", "/api/sessions/current/abc", "current"}, {"GET", "/api/sessions/abc/results", "results"},
			} {
				mu.Lock()
				ran = nil
				mu.Unlock()
				code, body := call(h, rq.method, rq.path)
				mu.Lock()
				got := append([]string(nil), ran...)
				mu.Unlock()
				if want := fmt.Sprintf("%s@%s", rq.name, tc.want[rq.name]); len(got) != 1 || got[0] != want {
					t.Errorf("%s %s ran %v, want exactly [%s]", rq.method, rq.path, got, want)
				}
				if body != rq.name {
					t.Errorf("%s %s: status %d body %q", rq.method, rq.path, code, body)
				}
			}
			// The shadowed path is decided the legacy way in every split.
			mu.Lock()
			ran = nil
			mu.Unlock()
			call(h, "GET", "/api/sessions/current/results")
			mu.Lock()
			defer mu.Unlock()
			if len(ran) != 1 || ran[0][:7] != "current" {
				t.Errorf("/api/sessions/current/results ran %v, want the legacy winner (current)", ran)
			}
		})
	}
}
