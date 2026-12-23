package handlers

import (
	"net/http"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/services/supabase"
	"cob-aquatics/internal/transport"
)

// Deps are what an API is built from. Everything here is process-scoped: it is
// shared by all requests of one app and by nothing outside it. No caller
// credential may ever be stored in any of these.
type Deps struct {
	// Config yields the configuration for the current call. It is read when a
	// feature needs it (not once at start-up), so that a missing value fails only
	// that feature, at the same point in the request as before.
	Config config.Source
	// HTTPClient is the shared outbound client for upstream calls.
	HTTPClient *http.Client
	// Now is the clock of session limits. Nil means time.Now.
	Now func() time.Time
}

// API holds the handlers' dependencies. Every handler is a method on it.
// Per-request identity (the caller's cookies, bearer, user ID and the
// per-user upstream client) is constructed inside each call from the request and
// never stored here.
type API struct {
	cfg        config.Source
	httpClient *http.Client
	clients    *supabase.Factory
	recovery   *recoveryLimiter
	now        func() time.Time
}

// NewAPI wires an API. A nil Config reads the process environment and a nil HTTPClient builds one with the
// standard upstream settings.
func NewAPI(d Deps) *API {
	if d.Config == nil {
		d.Config = config.FromOS()
	}
	if d.HTTPClient == nil {
		d.HTTPClient = transport.New().Client()
	}
	return &API{
		cfg:        d.Config,
		httpClient: d.HTTPClient,
		clients:    supabase.NewFactory(d.Config, d.HTTPClient),
		recovery:   newRecoveryLimiter(),
		now:        d.Now,
	}
}

// ConfigSource is the configuration source the API was built with.
func (h *API) ConfigSource() config.Source { return h.cfg }

// Clients builds per-request upstream clients.
func (h *API) Clients() *supabase.Factory { return h.clients }

// Now is the injectable clock of the session limits.
func (h *API) Now() time.Time {
	if h.now != nil {
		return h.now()
	}
	return time.Now()
}

// HTTPClient is the shared outbound client.
func (h *API) HTTPClient() *http.Client { return h.httpClient }
