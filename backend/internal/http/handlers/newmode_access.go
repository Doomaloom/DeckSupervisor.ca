package handlers

import (
	"net/http"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/services/supabase"
)

// Accessors for the new-schema mode (internal/http/newmode). They expose the
// process-scoped dependencies only; nothing here holds a caller credential.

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
