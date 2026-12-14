package candidate

import (
	httpapi "cob-aquatics/internal/http"
	"github.com/gorilla/mux"
	"net/http"
	"path/filepath"
	"testing"

	"go.laravel.com/laraveltest"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

// TestProbeTestabilityFrameworkClient: the framework's own test client
// (laraveltest, no server, a fresh application per test, no database) drives
// the candidate's mounted legacy handlers. It is a sample of what the helpers
// give: status, header and body assertions without a socket. The legacy
// handlers are the real ones over a disposable config (no upstream).
func TestProbeTestabilityFrameworkClient(t *testing.T) {
	api := handlers.NewAPI(handlers.Deps{Config: config.Static(config.Config{SupabaseURL: "http://127.0.0.1:1", SupabaseAnonKey: "synthetic-anon"})})
	t.Cleanup(api.Release)
	legacy := mustRouter(t, api)
	entries, err := InventoryOf(legacy)
	if err != nil {
		t.Fatal(err)
	}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "none")))
	grouped, groups := Group(entries, static)
	if groups != 1 {
		t.Errorf("conflict groups: %d, want 1 (GET /api/sessions/current/{id} vs the nine session subresources)", groups)
	}
	client := laraveltest.New(t, frameworkOptions(grouped, static, Options{}))

	res := client.Get("/api/health").AssertOK().AssertHeader("Content-Type", "application/json").AssertExactJSON(map[string]string{"status": "ok"})
	if res.Body != `{"status":"ok"}` {
		t.Errorf("health body %q", res.Body)
	}
	if res := client.Get("/api/auth/session").AssertUnauthorized(); res.Body != "Unauthorized\n" {
		t.Errorf("session body %q", res.Body)
	}
	client.PostBody("/api/auth/sign-in", "application/json", []byte("{")).AssertStatus(http.StatusBadRequest)
	if res := client.Get("/no/such/route").AssertNotFound(); res.Body != "404 page not found\n" {
		t.Errorf("fallback body %q", res.Body)
	}
	client.Get("/api/sessions/current/results").AssertStatus(http.StatusUnauthorized)
}

func mustRouter(t *testing.T, api *handlers.API) *mux.Router {
	t.Helper()
	return httpapi.NewRouterFor(api)
}
