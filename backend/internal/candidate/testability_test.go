package candidate

import (
	"net/http"
	"path/filepath"
	"testing"

	"go.laravel.com/laraveltest"

	"cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
)

// Exercise the guarded handlers with the framework's in-process client.
func TestProbeTestabilityFrameworkClient(t *testing.T) {
	api := newTestAPI(t, map[string]string{
		config.EnvSupabaseURL:     "http://127.0.0.1:1",
		config.EnvSupabaseAnonKey: "synthetic-anon",
	})
	entries, err := InventoryOf(httpapi.NewRouterFor(api))
	if err != nil {
		t.Fatal(err)
	}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "none")))
	grouped, groups := Group(entries, static)
	if groups != 1 {
		t.Errorf("conflict groups: %d, want 1 (GET /api/sessions/current/{id} vs other session subresources)", groups)
	}
	client := laraveltest.New(t, frameworkOptions(grouped, static, Options{}))

	res := client.Get("/api/health").AssertOK().AssertHeader("Content-Type", "application/json").AssertExactJSON(map[string]string{"status": "ok"})
	if res.Body != `{"status":"ok"}` {
		t.Errorf("health body %q", res.Body)
	}
	if res := client.Get("/api/auth/session").AssertUnauthorized(); res.Body != "Unauthorized\n" {
		t.Errorf("session body %q", res.Body)
	}
	client.WithHeader("Origin", "https://untrusted.example.test").PostBody("/api/auth/sign-in", "application/json", []byte("{")).AssertStatus(http.StatusForbidden)
	client.WithHeader("Origin", testOrigin).PostBody("/api/auth/sign-in", "application/json", []byte("{")).AssertStatus(http.StatusBadRequest)
	if res := client.Get("/no/such/route").AssertNotFound(); res.Body != "404 page not found\n" {
		t.Errorf("fallback body %q", res.Body)
	}
	client.Get("/api/sessions/current/results").AssertStatus(http.StatusUnauthorized)
}
