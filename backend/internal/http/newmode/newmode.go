// Package newmode composes the new-schema mode of the HTTP API (M5-9). It is
// active only when DATA_VERSION=2: Install registers the new endpoints, replaces
// the handlers that would read old tables, and puts every API handler behind
// the guard. In the default mode Install does nothing and the 100-route
// inventory is untouched. Both stacks (the legacy router and internal/candidate)
// read their inventory from the router Install has changed, so both serve the
// same behaviour.
package newmode

import (
	"context"
	"fmt"
	"log"
	"net/http"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/guard"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/services/tabletrendezvous"
)

// Check validates the mode setting at start-up and logs the chosen mode once.
// It returns the configuration error of an invalid DATA_VERSION or of an
// incomplete new mode, so the binary refuses to start rather than fall back.
func Check(cfg config.Source) (config.NewMode, error) {
	m, err := cfg.Load().NewMode()
	if err != nil {
		return m, err
	}
	if m.Enabled {
		log.Printf("data mode: new schema (%s=2); idle=%s absolute=%s origins=%d", config.EnvDataVersion, m.Idle, m.Absolute, len(m.AllowedOrigins))
	}
	return m, nil
}

// NotPortedBody is the fixed answer of a legacy route in the new mode.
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

// Install applies the new mode to r. api's configuration decides; a mode that
// is invalid answers 500 for the whole API (Check reports it at start-up). A
// route the guard cannot classify makes Install panic: it is a start-up
// error, never a route left unguarded.
// It returns the installed version, or an empty string on configuration failure.
func Install(r *mux.Router, api *handlers.API) string {
	m, err := api.ConfigSource().Load().NewMode()
	if !m.Enabled && err == nil {
		return "1"
	}
	if err != nil {
		_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
			route.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				http.Error(w, "Server configuration error", http.StatusInternalServerError)
			})
			return nil
		})
		return ""
	}
	g := guard.New(guard.Options{AllowedOrigins: m.AllowedOrigins, Key: m.SessionKey, Idle: m.Idle, Absolute: m.Absolute, Now: api.Now, OnExpire: providerLogout(api)})
	tablet, err := tabletrendezvous.New(api.Now)
	if err != nil {
		panic("newmode: cannot initialize tablet rendezvous")
	}
	s := &server{guard: g, api: api, lookups: newLimiter(api.Now, m.LookupPerMinute, m.LookupPerHour), tablet: tablet, tabletPending: make(map[string]tabletApproval)}
	s.register(r)

	err = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, err := route.GetPathTemplate()
		if err != nil {
			return fmt.Errorf("newmode: a route without a path template cannot be classified: %w", err)
		}
		info := Routes[tpl] // missing: a Stub, not activity
		h := route.GetHandler()
		if t, ok := testHandlers[tpl]; ok {
			h = t
		} else if info.Mode == Stub {
			h = http.HandlerFunc(notPorted)
		}
		if info.Activity {
			route.Handler(g.WrapActivity(h))
		} else {
			route.Handler(g.Wrap(h))
		}
		return nil
	})
	if err != nil {
		panic(err)
	}
	return "2"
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
