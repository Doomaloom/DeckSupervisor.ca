package contract

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

// Target is a server the scenarios talk to over real HTTP. Scenarios only see a
// base URL, so the same scenario list can run against the current stack now and
// a candidate stack later. A target must read its Auth/PostgREST location from
// the Fake it is given (see Fake.Env), never from anything else.
type Target interface {
	Name() string
	BaseURL() string
}

// TargetFactory starts a target wired to the given upstream fake and registers
// its own cleanup on t.
type TargetFactory func(t *testing.T, upstream *Fake) Target

// targetFactories lists the stacks the suite runs against. Only the current
// stack exists today. A later step adds the candidate here; no scenario changes.
func targetFactories() []TargetFactory {
	return []TargetFactory{StartCurrentTarget}
}

type httpTarget struct {
	name string
	url  string
}

func (h httpTarget) Name() string    { return h.name }
func (h httpTarget) BaseURL() string { return h.url }

// StartCurrentTarget builds the current production-shaped handler in-process
// and serves it from an httptest server on an ephemeral loopback port.
func StartCurrentTarget(t *testing.T, upstream *Fake) Target {
	t.Helper()
	upstream.Env(t)
	// The production image has no frontend/dist beside the binary's working
	// directory; model that with a directory that does not exist.
	server := httptest.NewServer(ProductionShapedHandler(t, filepath.Join(t.TempDir(), "missing-dist")))
	t.Cleanup(server.Close)
	return httpTarget{name: "current", url: server.URL}
}

// ProductionShapedHandler builds the production stack through the same
// constructor cmd/server uses (internal/app.New): router, static fallback and
// CORS, in the order main composes them. The static directory is a parameter
// here (main passes app.DefaultStaticDir, relative to the process working
// directory); main also reads PORT and calls ListenAndServe, which the httptest
// server replaces. The configuration is read from the process environment on
// every use, exactly as the server does, so per-test and per-scenario
// environment (Fake.Env, Scenario.Env) keeps working. The app is closed when
// the test ends.
func ProductionShapedHandler(t *testing.T, staticDir string) http.Handler {
	t.Helper()
	server, err := app.New(config.FromOS(), app.Deps{StaticDir: staticDir})
	if err != nil {
		t.Fatalf("construct production stack: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	return server.Handler()
}
