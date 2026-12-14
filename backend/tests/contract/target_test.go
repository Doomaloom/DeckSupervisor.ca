package contract

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	httpapi "cob-aquatics/internal/http"
	"github.com/rs/cors"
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
	server := httptest.NewServer(ProductionShapedHandler(filepath.Join(t.TempDir(), "missing-dist")))
	t.Cleanup(server.Close)
	return httpTarget{name: "current", url: server.URL}
}

// ProductionShapedHandler mirrors the composition in cmd/server/main.go:
//
//	r := httpapi.NewRouter()
//	r.PathPrefix("/").Handler(http.FileServer(http.Dir("../frontend/dist/")))
//	handler := cors.New(cors.Options{...}).Handler(r)
//
// Differences from the real entry point (main() is not importable and has no
// constructor): the static directory is a parameter here (main hard-codes
// "../frontend/dist/" relative to the process working directory), and main also
// reads PORT and calls ListenAndServe, which the httptest server replaces. The
// CORS options and the order of composition are copied verbatim, so a drift in
// main.go would NOT be noticed by this suite until a constructor is extracted.
func ProductionShapedHandler(staticDir string) http.Handler {
	r := httpapi.NewRouter()
	r.PathPrefix("/").Handler(http.FileServer(http.Dir(staticDir)))
	c := cors.New(cors.Options{
		AllowedOrigins:   []string{"http://localhost:3000"},
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"*"},
		AllowCredentials: true,
	})
	return c.Handler(r)
}
