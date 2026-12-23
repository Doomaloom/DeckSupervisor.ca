// Package httpapi installs the guarded HTTP API shared by both router stacks.
package httpapi

import (
	"context"
	"log"
	"net/http"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/http/guard"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/services/tabletrendezvous"
)

// NotPortedBody is the fixed response for unsupported endpoints.
const NotPortedBody = `{"error":"not_available_in_new_schema_mode"}` + "\n"

// testHandlers lets a test mount a handler in place of a route's handler (a
// probe on an exempt route). Empty in production.
var testHandlers = map[string]http.Handler{}

// SetTestHandler is a test seam: the handler replaces the route template's
// handler (still behind the guard) in routers installed afterwards.
func SetTestHandler(template string, h http.Handler) {
	if h == nil {
		delete(testHandlers, template)
		return
	}
	testHandlers[template] = h
}

// Install registers the complete API on an empty router. Wrap each handler
// directly because the candidate router copies handlers without mux middleware.
func Install(r *mux.Router, api *handlers.API) {
	// An earlier route could win a match before the guard runs.
	_ = r.Walk(func(*mux.Route, *mux.Router, []*mux.Route) error {
		panic("httpapi: Install requires an empty router")
	})
	m, err := api.ConfigSource().Load().SessionSettings()
	if err != nil {
		// Startup rejects invalid settings at startup. Fail closed for callers
		// that construct the router directly.
		r.PathPrefix("/api/").HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "Server configuration error", http.StatusInternalServerError)
		})
		return
	}
	g := guard.New(guard.Options{AllowedOrigins: m.AllowedOrigins, Key: m.SessionKey, Idle: m.Idle, Absolute: m.Absolute, Now: api.Now, OnExpire: providerLogout(api)})
	tablet, err := tabletrendezvous.New(api.Now)
	if err != nil {
		panic("httpapi: cannot initialize tablet rendezvous")
	}
	s := &server{guard: g, api: api, lookups: newLimiter(api.Now, m.LookupPerMinute, m.LookupPerHour), tablet: tablet, tabletPending: make(map[string]tabletApproval)}
	for _, route := range s.routes() {
		if len(route.methods) == 0 || route.handler == nil {
			panic("httpapi: incomplete route " + route.path)
		}
		var h http.Handler = route.handler
		if probe := testHandlers[route.path]; probe != nil {
			h = probe
		}
		if route.activity {
			h = g.WrapActivity(h)
		} else {
			h = g.Wrap(h)
		}
		if err := r.Handle(route.path, h).Methods(route.methods...).GetError(); err != nil {
			panic(err)
		}
	}
}

func health(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("include") == "data-version" {
		w.Header().Set("X-Data-Version", "2")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Add("Access-Control-Expose-Headers", "X-Data-Version")
	}
	handlers.Health(w, r)
}

// providerLogout ends the provider session of an expired browser session, best
// effort: a failure changes nothing for the caller and logs only a fixed text.
func providerLogout(api *handlers.API) func(ctx context.Context, access, refresh string) {
	return func(ctx context.Context, access, refresh string) {
		svc, err := api.Clients().AuthService()
		if err != nil || (access == "" && refresh == "") {
			return
		}
		if access != "" && svc.SignOutLocal(ctx, access) == nil {
			return
		}
		// The access token may have lapsed: trade the refresh token for a live
		// one only to end that session.
		if refresh != "" {
			if sess, _, err := svc.SessionFromCookies(ctx, "", refresh); err == nil && svc.SignOutLocal(ctx, sess.AccessToken) == nil {
				return
			}
		}
		log.Printf("guard: provider logout after expiry failed")
	}
}

func notPorted(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusNotImplemented)
	_, _ = w.Write([]byte(NotPortedBody))
}
