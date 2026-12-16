// Package app builds the production HTTP stack: the API route table, the static
// file fallback and CORS, in that order, under a request-metrics layer that
// changes nothing on the wire. cmd/server and the contract suite both
// construct the server here, so there is one composition to keep honest.
//
// An App owns everything that is process-scoped for one server: the outbound
// transport, the planner and device share stores and the recovery limiter. Two
// Apps in one process share nothing. Nothing about a caller (cookies, bearer,
// user id, per-user upstream client) is held by the App; request identities are
// built inside each request.
package app

import (
	"net/http"
	"sync"
	"time"

	"cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/newmode"
	"cob-aquatics/internal/http/requestmetrics"
	"cob-aquatics/internal/transport"
	"github.com/rs/cors"
)

// DefaultStaticDir is where the production binary looks for the built SPA,
// relative to its working directory.
const DefaultStaticDir = "../frontend/dist/"

// DefaultAllowedOrigins is the CORS allow-list of the production stack.
var DefaultAllowedOrigins = []string{"http://localhost:3000"}

// Deps are the knobs of New. The zero value builds the production stack.
type Deps struct {
	// StaticDir is the directory served for every path no API route matches.
	// Empty means DefaultStaticDir. The directory need not exist.
	StaticDir string
	// AllowedOrigins overrides DefaultAllowedOrigins when non-nil.
	AllowedOrigins []string
	// Transport overrides the outbound transport (tests). Nil means a private
	// copy of http.DefaultTransport's settings.
	Transport http.RoundTripper
	// Now is the clock used for request latency metrics. Nil means time.Now.
	Now func() time.Time
}

// App is one constructed server.
type App struct {
	handler   http.Handler
	api       *handlers.API
	transport *transport.Factory
	metrics   *requestmetrics.Registry
	closeOnce sync.Once
}

// New builds the stack. cfg is consulted per call, not frozen, so environment
// changes after New are seen by the features that read them (see package
// config). A nil cfg reads the process environment.
func New(cfg config.Source, deps Deps) (*App, error) {
	if cfg == nil {
		cfg = config.FromOS()
	}
	if deps.StaticDir == "" {
		deps.StaticDir = DefaultStaticDir
	}
	mode, err := newmode.Check(cfg)
	if err != nil {
		return nil, err
	}
	origins := deps.AllowedOrigins
	if origins == nil && mode.Enabled {
		origins = mode.AllowedOrigins
	}
	if origins == nil {
		origins = DefaultAllowedOrigins
	}

	tf := transport.NewWithRoundTripper(deps.Transport)
	api := handlers.NewAPI(handlers.Deps{Config: cfg, HTTPClient: tf.Client(), Now: deps.Now})

	metrics := requestmetrics.New(requestmetrics.Options{Now: deps.Now})
	r := httpapi.NewRouterFor(api)
	r.Use(metrics.RouteMiddleware)
	r.PathPrefix("/").Handler(http.FileServer(http.Dir(deps.StaticDir)))

	c := cors.New(cors.Options{
		AllowedOrigins:   origins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"*"},
		AllowCredentials: true,
	})
	return &App{handler: metrics.Middleware(c.Handler(r)), api: api, transport: tf, metrics: metrics}, nil
}

// Metrics returns a snapshot of this App's request metrics (route template,
// never request path). Nothing serves it over HTTP; see
// docs/swimming-rebuild/backend/b2-lifecycle-and-metrics.md for the exposure options.
func (a *App) Metrics() requestmetrics.Snapshot { return a.metrics.Snapshot() }

// Handler is the complete production handler: metrics, CORS, router, static
// fallback, outermost first.
func (a *App) Handler() http.Handler { return a.handler }

// Close releases the App's stores (stopping their timers) and idle upstream
// connections. It is safe to call more than once. In-flight requests are not
// waited for.
func (a *App) Close() error {
	a.closeOnce.Do(func() {
		a.api.Release()
		a.transport.Close()
	})
	return nil
}
