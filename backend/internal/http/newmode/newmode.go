// Package newmode composes the new-schema mode of the HTTP API (M5-9). It is
// active only when DATA_VERSION=2: Install registers the new endpoints, replaces
// the handlers that would read old tables, and puts every API handler behind
// the guard. In the default mode Install does nothing and the 100-route
// inventory is untouched. Both stacks (the legacy router and internal/candidate)
// read their inventory from the router Install has changed, so both serve the
// same behaviour.
package newmode

import (
	"log"
	"net/http"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/guard"
	"cob-aquatics/internal/http/handlers"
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

// retained are the routes whose existing handlers are kept in the new mode:
// they use the sign-in provider, the new recovery functions, or no database.
// Every other legacy route reads old tables and answers 501 until its feature
// batch ports it (and calls Replace).
var retained = map[string]bool{
	"/api/auth/sign-in": true, "/api/auth/sign-up": true, "/api/auth/session": true, "/api/auth/sign-out": true,
	"/api/auth/recovery/request": true, "/api/auth/recovery/verify": true,
	"/api/auth/recovery/status": true, "/api/auth/recovery/reset": true,
	"/api/health": true, "/api/session-planner/analyze": true, "/api/schematic-maker": true,
}

func isRetained(template string) bool {
	return retained[template] || len(template) > len("/api/planner-shares") && template[:len("/api/planner-shares")] == "/api/planner-shares"
}

// NotPortedBody is the fixed answer of a legacy route in the new mode.
const NotPortedBody = `{"error":"not_available_in_new_schema_mode"}` + "\n"

// Install applies the new mode to r. api's configuration decides; a mode that
// is invalid answers 503 for the whole API (Check reports it at start-up).
func Install(r *mux.Router, api *handlers.API) {
	m, err := api.ConfigSource().Load().NewMode()
	if !m.Enabled && err == nil {
		return
	}
	if err != nil {
		_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
			route.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				http.Error(w, "Server configuration error", http.StatusInternalServerError)
			})
			return nil
		})
		return
	}
	g := guard.New(guard.Options{AllowedOrigins: m.AllowedOrigins, Key: m.SessionKey, Idle: m.Idle, Absolute: m.Absolute, Now: api.Now})
	s := &server{api: api}
	s.register(r)

	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, err := route.GetPathTemplate()
		if err != nil {
			return nil
		}
		h := route.GetHandler()
		if !s.own[tpl] && !isRetained(tpl) {
			h = http.HandlerFunc(notPorted)
		}
		route.Handler(g.Wrap(h))
		return nil
	})
}

func notPorted(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusNotImplemented)
	_, _ = w.Write([]byte(NotPortedBody))
}
