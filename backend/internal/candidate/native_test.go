package candidate

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/gorilla/mux"
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

// TestProbeMountingNativeDifferences runs the framework with NO adapters (no
// mux path cleaning in front, no URL reset, no trailing-slash bypass, no header
// strip, no grouping, default CORS/HEAD) against a legacy mux stack on the same
// probe routes, and records the classes of difference the adapters exist for.
// It asserts the classes it expects so a framework change that removes one is
// noticed.
func TestProbeMountingNativeDifferences(t *testing.T) {
	probe := func(names ...string) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var parts []string
			for _, n := range names {
				v := r.PathValue(n)
				if v == "" {
					v = mux.Vars(r)[n]
				}
				parts = append(parts, fmt.Sprintf("%s=%q", n, v))
			}
			fmt.Fprintf(w, "ok %s", strings.Join(parts, " "))
		})
	}
	type reg struct{ method, tpl string }
	regs := []reg{{"GET", "/n/{a}"}, {"POST", "/n/{a}"}, {"GET", "/n/{a}/r/{b}"}, {"GET", "/h"}}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "missing")))

	lr := mux.NewRouter()
	for _, r := range regs {
		lr.Handle(r.tpl, probe("a", "b")).Methods(r.method)
	}
	lr.PathPrefix("/").Handler(static)

	fw, err := laravel.New(laravel.Options{
		Config:     config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"})),
		Middleware: func(m *laravel.Middleware, _ *config.Config) { m.Global, m.Web, m.API = nil, nil, nil },
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			no := web.Limits{Body: web.NoLimit, Uploads: web.NoLimit}
			for _, r := range regs {
				route.Handle(r.method+" "+r.tpl, probe("a", "b")).Limits(no).Timeout(0)
			}
			route.Handle("/{rest...}", static).Limits(no).Timeout(0)
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := pairOf(t, lr, fw, nil)

	classes := map[string][]string{}
	note := func(class, what string) { classes[class] = append(classes[class], what) }
	for _, path := range append(append([]string{}, odd...), "/n/a%2Fb", "/n/a%2F", "/n/", "/n//r/x", "/n/a/r/%2F", "/h/", "/h//", "/n/a%00b") {
		for _, m := range []string{"GET", "HEAD", "POST", "OPTIONS"} {
			rq := request{Method: m, Path: path}
			l, c := do(t, p.legacy.URL, rq), do(t, p.cand.URL, rq)
			if c.Header.Get("X-Request-Id") != "" {
				note("response header X-Request-Id added to every response", m+" "+path)
				delete(c.Header, "X-Request-Id")
			}
			d := diff(l, c)
			if d == "" {
				continue
			}
			switch {
			case l.Status == 301 && c.Status != 301:
				note("legacy 301 path-cleaning redirect not issued", m+" "+path+": "+d)
			case l.Status == 404 && c.Status == 200 && strings.HasSuffix(path, "/"):
				note("trailing slash trimmed before routing", m+" "+path)
			case m == "HEAD":
				note("HEAD answered by GET routes", m+" "+path+": "+d)
			default:
				note("other", m+" "+path+": "+d)
			}
		}
	}
	var keys []string
	for k := range classes {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		t.Logf("%-62s %3d  e.g. %s", k, len(classes[k]), classes[k][0])
	}
	// The request id class is on every request, so it is checked directly.
	o := do(t, p.cand.URL, request{Method: "GET", Path: "/h"})
	if o.Header.Get("X-Request-Id") == "" {
		t.Error("expected the framework to add X-Request-Id natively")
	}
	if len(classes["trailing slash trimmed before routing"]) == 0 {
		t.Error("expected native trailing-slash trimming")
	}
	_ = httptest.NewRecorder
	_ = io.Discard
}
