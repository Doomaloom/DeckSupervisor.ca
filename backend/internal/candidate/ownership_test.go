package candidate

import (
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/gorilla/mux"

	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/transport"
)

func TestParsePrefixes(t *testing.T) {
	for _, tc := range []struct {
		in      string
		want    []string
		wantErr string
	}{
		{"", nil, ""},
		{"   ", nil, ""},
		{"/api/auth", []string{"/api/auth"}, ""},
		{" /api/auth , /api/teams ", []string{"/api/auth", "/api/teams"}, ""},
		{"/api/planner-shares/{code}", []string{"/api/planner-shares/{code}"}, ""},
		{"api/auth", nil, "must start with"},
		{"/api/auth,teams", nil, `"teams": must start with`},
		{"/api/auth,,/api/teams", nil, "element 2 is empty"},
		{"/api/auth,", nil, "element 2 is empty"},
		{",/api/auth", nil, "element 1 is empty"},
		{"/api/a b", nil, "whitespace"},
		{"/api/a\tb", nil, "whitespace"},
		{"/api/a?x=1", nil, "must not contain"},
		{"/api/a#x", nil, "must not contain"},
		{"/api/a\x00", nil, "must not contain"},
	} {
		got, err := ParsePrefixes(tc.in)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("%q: error %v, want one containing %q", tc.in, err, tc.wantErr)
			}
			continue
		}
		if err != nil || strings.Join(got, "|") != strings.Join(tc.want, "|") {
			t.Errorf("%q: got %v, %v want %v", tc.in, got, err, tc.want)
		}
	}
}

func newTestAPI(t *testing.T, settings map[string]string) *handlers.API {
	t.Helper()
	tf := transport.NewWithRoundTripper(nil)
	api := handlers.NewAPI(handlers.Deps{Config: testConfig(t, settings), HTTPClient: tf.Client()})
	t.Cleanup(tf.Close)
	return api
}

// TestLegacyPrefixValidation: with the real inventory, a prefix that is
// malformed or matches no route is a construction error (the binary exits),
// never a silent fall-through to the framework; valid prefixes report how many
// pairs each side owns.
func TestLegacyPrefixValidation(t *testing.T) {
	api := newTestAPI(t, nil)
	all, err := InventoryOf(httpapi.NewRouterFor(api))
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != routeCount {
		t.Fatalf("inventory has %d pairs", len(all))
	}
	for _, tc := range []struct {
		name     string
		prefixes []string
		wantErr  string
	}{
		{"no leading slash", []string{"api/teams"}, "must start with"},
		{"empty element", []string{""}, "must start with"},
		{"typo matches nothing", []string{"/api/teamz"}, "matches no route"},
		{"one good one typo", []string{"/api/teams", "/api/healthh"}, `"/api/healthh" matches no route`},
		{"longer than any template", []string{"/api/health/x"}, "matches no route"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none"), LegacyPrefixes: tc.prefixes})
			if err == nil {
				_ = a.Close()
				t.Fatalf("New accepted %v", tc.prefixes)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("error %q does not contain %q", err, tc.wantErr)
			}
		})
	}
	t.Run("counts", func(t *testing.T) {
		want := 0
		for _, e := range all {
			if strings.HasPrefix(e.Template, "/api/auth") || strings.HasPrefix(e.Template, "/api/health") {
				want++
			}
		}
		a, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none"), LegacyPrefixes: []string{"/api/auth", "/api/health"}})
		if err != nil {
			t.Fatal(err)
		}
		defer a.Close()
		fw, lg := a.Ownership()
		if lg != want || fw != len(all)-want || want == 0 {
			t.Errorf("Ownership() = framework %d legacy %d, want %d and %d", fw, lg, len(all)-want, want)
		}
		a2, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none")})
		if err != nil {
			t.Fatal(err)
		}
		defer a2.Close()
		if fw, lg := a2.Ownership(); fw != len(all) || lg != 0 {
			t.Errorf("default Ownership() = %d, %d", fw, lg)
		}
	})
}

// stackRecorder notes which stack ran each real handler.
type stackRecorder struct {
	mu   sync.Mutex
	runs []string
}

func (s *stackRecorder) take() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.runs
	s.runs = nil
	return r
}

// recordedHandler builds the candidate over the REAL route inventory (the
// legacy router over one real handlers.API) with every real handler wrapped to
// record "METHOD template@stack", where stack is "framework" when the request
// came through the framework kernel and "legacy" when the legacy router served
// it. legacy picks the owner as in production.
func recordedHandler(t *testing.T, api *handlers.API, legacy func(Entry) bool) (http.Handler, *stackRecorder) {
	t.Helper()
	rec := &stackRecorder{}
	router := httpapi.NewRouterFor(api)
	err := router.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, _ := route.GetPathTemplate()
		inner := route.GetHandler()
		route.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			stack := "legacy"
			if r.Context().Value(originalRequest{}) != nil {
				stack = "framework"
			}
			rec.mu.Lock()
			rec.runs = append(rec.runs, r.Method+" "+tpl+"@"+stack)
			rec.mu.Unlock()
			inner.ServeHTTP(w, r)
		}))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	entries, err := InventoryOf(router)
	if err != nil {
		t.Fatal(err)
	}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "none")))
	router.PathPrefix("/").Handler(static)
	a, err := assemble(entries, router, static, Options{Legacy: legacy, AllowedOrigins: []string{testOrigin}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a.Handler(), rec
}

// Switching routers must keep the same guard and per-account limits.
// Each request runs exactly once, including the refused lookup.
func TestMixedOwnershipSharesStores(t *testing.T) {
	for _, tc := range []struct {
		name                     string
		legacy                   func(Entry) bool
		lookupStack, searchStack string
	}{
		{"framework lookup, mux search", PrefixOwner(searchPath), "framework", "legacy"},
		{"mux lookup, framework search", PrefixOwner(lookupPath), "legacy", "framework"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, rec := recordedHandler(t, newTestAPI(t, lookupProvider(t)), tc.legacy)
			base := serveOnce(t, h)
			headers := signIn(t, base)
			assertRan := func(want string) {
				t.Helper()
				if got := rec.take(); len(got) != 1 || got[0] != want {
					t.Fatalf("ran %v, want [%s]", got, want)
				}
			}
			assertRan("POST /api/auth/sign-in@framework")
			checkLookup(t, base, headers)
			assertRan("GET " + lookupPath + "@" + tc.lookupStack)
			checkSearchLimit(t, base, headers)
			assertRan("GET " + searchPath + "@" + tc.searchStack)
		})
	}
}
