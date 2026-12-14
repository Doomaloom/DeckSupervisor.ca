package candidate

import (
	"net/http"
	"os"
	"strings"
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

// TestHarnessControls: the comparison used by every probe must notice a
// difference in status, one body byte, a header, a cookie value, cookie order and
// a missing cookie; otherwise a clean comparison proves nothing.
func TestHarnessControls(t *testing.T) {
	base := func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
		http.SetCookie(w, &http.Cookie{Name: "b", Value: "2"})
		w.Header().Set("X-A", "1")
		w.WriteHeader(200)
		w.Write([]byte("body"))
	}
	mutants := map[string]http.HandlerFunc{
		"status": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-A", "1")
			w.WriteHeader(201)
			w.Write([]byte("body"))
		},
		"body byte": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
			http.SetCookie(w, &http.Cookie{Name: "b", Value: "2"})
			w.Header().Set("X-A", "1")
			w.Write([]byte("bodY"))
		},
		"header": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
			http.SetCookie(w, &http.Cookie{Name: "b", Value: "2"})
			w.Header().Set("X-A", "2")
			w.Write([]byte("body"))
		},
		"cookie order": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "b", Value: "2"})
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
			w.Header().Set("X-A", "1")
			w.Write([]byte("body"))
		},
		"cookie missing": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
			w.Header().Set("X-A", "1")
			w.Write([]byte("body"))
		},
		"extra header": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1"})
			http.SetCookie(w, &http.Cookie{Name: "b", Value: "2"})
			w.Header().Set("X-A", "1")
			w.Header().Set("X-Extra", "leak")
			w.Write([]byte("body"))
		},
	}
	same := miniPair(t, "", handlerEntry("GET", "/c", base))
	if d := same.compare(t, request{Method: "GET", Path: "/c"}); d != "" {
		t.Fatalf("control baseline differs: %s", d)
	}
	for name, mutant := range mutants {
		fw, err := laravel.New(laravel.Options{
			Config:     config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"})),
			Middleware: func(m *laravel.Middleware, _ *config.Config) { m.Global, m.Web, m.API = nil, nil, nil },
			Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
				route.Handle("GET /c", mutant).Limits(web.Limits{Body: web.NoLimit}).Timeout(0)
			}},
		})
		if err != nil {
			t.Fatal(err)
		}
		p := pairOf(t, same.legacy.Config.Handler, front(&kernelHandler{app: fw, static: http.NotFoundHandler()}, nil), nil)
		if d := p.compare(t, request{Method: "GET", Path: "/c"}); d == "" {
			t.Errorf("mutant %q was not detected", name)
		}
	}
}

// TestProbeMountingRouteTable: the framework application holds exactly the
// legacy inventory (as one registration per pair, with the nine
// conflicting session routes served through one grouped registration) plus the
// static catch-all, and nothing of its own (no health route, no storage, no
// broadcasting, no assets).
func TestProbeMountingRouteTable(t *testing.T) {
	p := newPair(t, "", nil, Options{})
	entries := p.candApp.Entries()
	if len(entries) != 100 {
		t.Errorf("legacy inventory has %d pairs, want 100", len(entries))
	}
	static := http.NotFoundHandler()
	grouped, groups := Group(entries, static)
	routes := p.candApp.Framework().Routes()
	if len(routes) != len(grouped)+1 {
		t.Errorf("framework holds %d routes, want %d (+1 catch-all)", len(routes), len(grouped)+1)
	}
	have := map[string]bool{}
	for _, r := range routes {
		if !r.Standard {
			t.Errorf("native route registered: %s %v", r.URI, r.Methods)
		}
		for _, m := range r.Methods {
			have[m+" "+r.URI] = true
		}
	}
	for _, e := range grouped {
		if !have[e.Pair()] {
			t.Errorf("missing registration %s", e.Pair())
		}
	}
	t.Logf("%d legacy pairs -> %d framework registrations in %d conflict group(s), all standard handlers", len(entries), len(grouped), groups)
	for _, path := range []string{"/up", "/storage/x", "/broadcasting/auth", "/build/x", "/_ignition"} {
		if d := p.compare(t, request{Method: "GET", Path: path}); d != "" {
			t.Errorf("%s: %s", path, d)
		}
	}
}

// TestProbeMiddlewareNativeHandler: the same health answer written natively
// (web.JSON) is compared with the legacy writer, to decide whether native
// conversion would keep the contract. Differences are logged, not failed.
func TestProbeMiddlewareNativeHandler(t *testing.T) {
	fw, err := laravel.New(laravel.Options{
		Config:     config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"})),
		Middleware: func(m *laravel.Middleware, _ *config.Config) { m.Global, m.Web, m.API = nil, nil, nil },
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			route.Get("/api/health", func(r *web.Request) *web.Response { return web.JSON(map[string]string{"status": "ok"}) })
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	legacy := miniPair(t, "", handlerEntry("GET", "/api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		w.Write([]byte(`{"status":"ok"}`))
	}))
	p := pairOf(t, legacy.legacy.Config.Handler, fw, nil)
	l, c := do(t, p.legacy.URL, request{Method: "GET", Path: "/api/health"}), do(t, p.cand.URL, request{Method: "GET", Path: "/api/health"})
	t.Logf("native vs legacy writer (CORS layer excluded): %s", orSame(diff(l, c)))
	if d := diff(l, c); d == "" {
		t.Log("native health is byte-identical apart from nothing")
	}
}

// TestProbeInventoryEqualsFrozenSet: the inventory the candidate mounts equals
// the frozen 100-pair route set, as a set (counts alone hide substitutions).
func TestProbeInventoryEqualsFrozenSet(t *testing.T) {
	raw, err := os.ReadFile("../http/testdata/routes.txt")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{}
	for _, l := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		if l = strings.TrimSpace(l); l != "" && !strings.HasPrefix(l, "#") {
			want[l] = true
		}
	}
	p := newPair(t, "", nil, Options{})
	got := map[string]bool{}
	for _, e := range p.candApp.Entries() {
		got[e.Pair()] = true
	}
	for k := range want {
		if !got[k] {
			t.Errorf("frozen pair not mounted: %s", k)
		}
	}
	for k := range got {
		if !want[k] {
			t.Errorf("mounted pair not frozen: %s", k)
		}
	}
	if len(want) != 100 {
		t.Errorf("frozen set has %d pairs", len(want))
	}
}

func orSame(d string) string {
	if d == "" {
		return "same"
	}
	return "DIFF " + d
}
