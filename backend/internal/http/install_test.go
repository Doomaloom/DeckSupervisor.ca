package httpapi_test

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"github.com/gorilla/mux"
)

func src(env map[string]string) config.Source {
	return config.FromLookup(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
}

func testAPI(version string) *handlers.API {
	return handlers.NewAPI(handlers.Deps{Config: src(map[string]string{
		"DATA_VERSION": version, "ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM="})})
}

func TestHealthAdvertisesInstalledDataVersion(t *testing.T) {
	for _, version := range []string{"", "2"} {
		r := httpapi.NewRouterFor(testAPI(version))
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/health", nil))
		if w.Code != http.StatusOK || w.Header().Get("X-Data-Version") != "" {
			t.Errorf("plain health: %d %v", w.Code, w.Header())
		}
		w = httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/health?include=data-version", nil))
		if w.Code != http.StatusOK || w.Header().Get("X-Data-Version") != "2" || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Expose-Headers") != "X-Data-Version" {
			t.Errorf("health with version %q: %d %v", version, w.Code, w.Header())
		}
	}
}

func TestInvalidConfigRefusesToStart(t *testing.T) {
	for _, env := range []map[string]string{
		{"DATA_VERSION": "1"},
		{"DATA_VERSION": "3"},
		{"DATA_VERSION": "2"}, // incomplete: no origins, no key
	} {
		if _, err := src(env).Load().SessionSettings(); err == nil {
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

// Exercise the real router so a route hidden behind an earlier template or
// a method that was removed accidentally fails the same contract check.
func TestRegisteredRoutesAndUnavailableResponses(t *testing.T) {
	type response struct {
		status int
		body   string
	}
	unsupported := response{http.StatusNotImplemented, httpapi.NotPortedBody}
	retired := response{http.StatusNotFound, string(authz.ErrNotFound.Body())}
	expected := map[string]response{
		"GET /api/teams/{id}/invitable-profiles":                                unsupported,
		"GET /api/session-reports":                                              unsupported,
		"POST /api/session-reports":                                             unsupported,
		"PATCH /api/session-reports/{id}":                                       unsupported,
		"DELETE /api/session-reports/{id}":                                      unsupported,
		"POST /api/report-cards/sync":                                           unsupported,
		"POST /api/device-shares":                                               unsupported,
		"POST /api/device-shares/{id}/heartbeat":                                unsupported,
		"POST /api/device-shares/{id}/close":                                    unsupported,
		"PATCH /api/sessions/{sessionId}/instructor-assignments/{assignmentId}": unsupported,
		"POST /api/session-shares":                                              retired,
		"GET /api/session-shares/today":                                         retired,
		"POST /api/roster-edits/class":                                          retired,
		"POST /api/analyzeCSV":                                                  retired,
		"POST /api/session-planner/analyze":                                     retired,
		"POST /api/custom-rosters/resolve":                                      retired,
		"GET /api/sessions/{sessionId}/linkable-profiles":                       retired,
		"GET /api/sessions/{sessionId}/instructor-assignments":                  retired,
		"POST /api/device-shares/redeem":                                        {http.StatusNotFound, "Not found\n"},
	}
	r := httpapi.NewRouterFor(testAPI(""))
	placeholder := regexp.MustCompile("[{][^/]+[}]")
	seen := map[string]bool{}
	err := r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		template, err := route.GetPathTemplate()
		if err != nil {
			return err
		}
		methods, err := route.GetMethods()
		if err != nil {
			return err
		}
		for _, method := range methods {
			key := method + " " + template
			if seen[key] {
				t.Errorf("duplicate registration %s", key)
			}
			seen[key] = true
			req := httptest.NewRequest(method, placeholder.ReplaceAllString(template, "x"), nil)
			req.Header.Set("Origin", "https://app.example.test")
			var match mux.RouteMatch
			if !r.Match(req, &match) || match.Route != route {
				t.Errorf("unreachable registration %s", key)
				continue
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if want, ok := expected[key]; ok {
				if w.Code != want.status || w.Body.String() != want.body {
					t.Errorf("%s: got %d %q, want %d %q", key, w.Code, w.Body, want.status, want.body)
				}
				delete(expected, key)
			} else if w.Code == http.StatusNotImplemented {
				t.Errorf("%s: unexpected 501", key)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 180 {
		t.Errorf("got %d method/path pairs, want 180", len(seen))
	}
	for key := range expected {
		t.Errorf("missing registered response for %s", key)
	}
}

func TestInstallRejectsPreexistingRoutes(t *testing.T) {
	r := mux.NewRouter()
	r.HandleFunc("/api/account", func(http.ResponseWriter, *http.Request) {})
	defer func() {
		if recover() == nil {
			t.Fatal("Install allowed a preexisting handler to bypass the guard")
		}
	}()
	httpapi.Install(r, testAPI(""))
}
