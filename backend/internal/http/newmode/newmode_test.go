package newmode_test

import (
	"net/http/httptest"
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
		"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="})}))
	if count(nm) != 108 {
		t.Fatalf("new mode has %d pairs, want 100 + 8", count(nm))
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
