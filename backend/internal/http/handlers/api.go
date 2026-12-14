package handlers

import (
	"net/http"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/services/deviceshare"
	"cob-aquatics/internal/services/plannershare"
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
	// Planner, Devices: the in-memory share stores. Nil means a new empty store
	// owned by this API.
	Planner *plannershare.Service
	Devices *deviceshare.Service
	// Now is the clock of the new-schema mode's session limits. Nil means time.Now.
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
	planner    *plannershare.Service
	devices    *deviceshare.Service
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
	if d.Planner == nil {
		d.Planner = plannershare.NewService()
	}
	if d.Devices == nil {
		d.Devices = deviceshare.New()
	}
	return &API{
		cfg:        d.Config,
		httpClient: d.HTTPClient,
		clients:    supabase.NewFactory(d.Config, d.HTTPClient),
		planner:    d.Planner,
		devices:    d.Devices,
		recovery:   newRecoveryLimiter(),
		now:        d.Now,
	}
}

// Release drops the API's share stores and stops their timers.
func (h *API) Release() {
	h.devices.Release()
	h.planner.Release()
}
