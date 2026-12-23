package candidate

import (
	"net/http/httptest"
	"testing"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

// Invalid guard settings stop both constructors before serving any route.
func TestNewRefusesInvalidNewModeConfiguration(t *testing.T) {
	for name, settings := range map[string]map[string]string{
		"obsolete version": {config.EnvDataVersion: "1"},
		"unknown version":  {config.EnvDataVersion: "3"},
		"missing origins":  {config.EnvAllowedOrigins: ""},
		"missing key":      {config.EnvSessionKey: ""},
		"repeated key":     {config.EnvSessionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="},
	} {
		t.Run(name, func(t *testing.T) {
			cfg := testConfig(t, settings)
			api := handlers.NewAPI(handlers.Deps{Config: cfg})
			if a, err := New(api, Options{StaticDir: t.TempDir()}); err == nil {
				a.Close()
				t.Error("New accepted invalid guard configuration")
			}
			if _, closeAll, err := NewStandalone(cfg, app.Deps{}, Options{}); err == nil {
				closeAll()
				t.Error("NewStandalone accepted invalid guard configuration")
			}
		})
	}
}

func TestGuardedInventoryAndConfiguredOrigins(t *testing.T) {
	const origin = "https://app.example.test"
	for _, version := range []string{"", "2"} {
		api := newTestAPI(t, map[string]string{config.EnvDataVersion: version, config.EnvAllowedOrigins: origin})
		server, err := New(api, Options{StaticDir: t.TempDir()})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = server.Close() })
		if got := len(server.Entries()); got != routeCount {
			t.Errorf("version %q has %d routes, want %d", version, got, routeCount)
		}
		for _, from := range []string{origin, testOrigin} {
			req := httptest.NewRequest("GET", "/api/health?include=data-version", nil)
			req.Header.Set("Origin", from)
			w := httptest.NewRecorder()
			server.Handler().ServeHTTP(w, req)
			if w.Code != 200 || w.Header().Get("X-Data-Version") != "2" {
				t.Errorf("version %q did not mount current health handler", version)
			}
			if allowed := w.Header().Get("Access-Control-Allow-Origin"); (from == origin && allowed != origin) || (from != origin && allowed != "") {
				t.Errorf("unexpected CORS origin %q for %q", allowed, from)
			}
		}
	}
}
