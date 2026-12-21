package newmode_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/newmode"
	"github.com/gorilla/mux"
)

func count(r *mux.Router) int {
	n := 0
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		m, _ := route.GetMethods()
		n += len(m)
		return nil
	})
	return n
}

func src(env map[string]string) config.Source {
	return config.FromLookup(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
}

// The default mode leaves the 100-route inventory as it is; the new mode adds routes.
func TestDefaultModeInventoryUnchangedAndNewModeAdds(t *testing.T) {
	def := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(nil)}))
	if n := count(def); n != 100 {
		t.Fatalf("default mode has %d method/path pairs", n)
	}
	one := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(map[string]string{"DATA_VERSION": "1"})}))
	if count(one) != 100 {
		t.Fatal("DATA_VERSION=1 changed the inventory")
	}
	nm := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(map[string]string{
		"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM="})}))
	if count(nm) != 178 {
		t.Fatalf("new mode has %d pairs, want 100 + 78", count(nm))
	}
}

func TestHealthAdvertisesInstalledDataVersion(t *testing.T) {
	for version, api := range map[string]*handlers.API{
		"1": handlers.NewAPI(handlers.Deps{Config: src(nil)}),
		"2": newModeAPI(),
	} {
		w := httptest.NewRecorder()
		httpapi.NewRouterFor(api).ServeHTTP(w, httptest.NewRequest("GET", "/api/health?include=data-version", nil))
		if w.Code != http.StatusOK || w.Header().Get("X-Data-Version") != version || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("mode %s: %d %v", version, w.Code, w.Header())
		}
	}
}

func TestInvalidModeRefusesToStart(t *testing.T) {
	for _, env := range []map[string]string{
		{"DATA_VERSION": "3"},
		{"DATA_VERSION": "2"}, // incomplete: no origins, no key
	} {
		if _, err := newmode.Check(src(env)); err == nil {
			t.Errorf("%v accepted by Check", env)
		}
		if a, err := app.New(src(env), app.Deps{StaticDir: t.TempDir()}); err == nil {
			a.Close()
			t.Errorf("%v: app.New started", env)
		}
	}
	// Even if a router is built over a bad configuration, the whole API fails closed.
	r := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(map[string]string{"DATA_VERSION": "2"})}))
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/api/health", nil))
	if w.Code != 500 {
		t.Fatalf("bad configuration served: %d", w.Code)
	}
}

func newModeAPI() *handlers.API {
	return handlers.NewAPI(handlers.Deps{Config: src(map[string]string{
		"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM="})})
}

// Every registered method and path has a class: a new route
// without an entry fails here (and is a fixed 501 and never activity until listed).
func TestEveryRouteIsClassified(t *testing.T) {
	r := httpapi.NewRouterFor(newModeAPI())
	seen := map[string]bool{}
	counts := map[newmode.Mode]int{}
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, _ := route.GetPathTemplate()
		info, ok := newmode.Routes[tpl]
		if !ok {
			t.Errorf("route %s has no class in newmode.Routes", tpl)
		}
		seen[tpl] = true
		m, _ := route.GetMethods()
		counts[info.Mode] += len(m)
		if info.Activity && info.Mode == newmode.Stub {
			t.Errorf("%s is a stub and activity", tpl)
		}
		return nil
	})
	for tpl := range newmode.Routes {
		if !seen[tpl] {
			t.Errorf("newmode.Routes lists %s, which is not a route", tpl)
		}
	}
	// 178 route pairs, including the tablet approval methods.
	want := map[newmode.Mode]int{newmode.Replaced: 74, newmode.Added: 76, newmode.Retained: 18, newmode.Stub: 10}
	for m, n := range want {
		if counts[m] != n {
			t.Errorf("mode %d: %d pairs, want %d (%v)", m, counts[m], n, counts)
		}
	}
}

// The classification is what is served: every stub answers the fixed 501, every
// other legacy pair does not.
func TestClassificationMatchesBehaviour(t *testing.T) {
	r := httpapi.NewRouterFor(newModeAPI())
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, _ := route.GetPathTemplate()
		ms, _ := route.GetMethods()
		for _, m := range ms {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(m, strings.NewReplacer("{code}", "abc", "{id}", "x", "{userId}", "y", "{sessionId}", "s", "{instructorId}", "i", "{classId}", "c", "{week}", "1", "{assignmentId}", "a", "{conflictId}", "c", "{grantId}", "g", "{shiftId}", "sh", "{dutyId}", "d", "{n}", "1").Replace(tpl), nil)
			req.Header.Set("Origin", "https://app.example.test")
			r.ServeHTTP(w, req)
			stub := w.Code == 501 && w.Body.String() == newmode.NotPortedBody
			if stub != (newmode.Routes[tpl].Mode == newmode.Stub) {
				t.Errorf("%s %s: status %d, class %v", m, tpl, w.Code, newmode.Routes[tpl].Mode)
			}
		}
		return nil
	})
}

// A route the guard cannot classify must not be left unguarded: start-up fails.
func TestUnclassifiableRouteFailsClosed(t *testing.T) {
	r := mux.NewRouter()
	r.NewRoute().HandlerFunc(func(http.ResponseWriter, *http.Request) {}) // no path template
	defer func() {
		if recover() == nil {
			t.Fatal("Install left a route it cannot classify")
		}
	}()
	newmode.Install(r, newModeAPI())
}
