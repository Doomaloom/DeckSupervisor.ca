package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/http/routeparams"
	supabasesvc "cob-aquatics/internal/services/supabase"
)

func (h *API) GetSchematic(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	sessionID := routeparams.Param(r, "sessionId")
	query := url.Values{}
	query.Set("session_id", "eq."+sessionID)
	query.Set("select", "session_id,data")
	query.Set("limit", "1")
	var rows []schematicRow
	if err := client.Get(r.Context(), "/rest/v1/schematics", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"schematic": firstSchematic(rows)})
}

func (h *API) GetSchematics(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	sessionIDs := splitCSV(r.URL.Query().Get("sessionIds"))
	query := url.Values{}
	query.Set("select", "session_id,data")
	if len(sessionIDs) > 0 {
		query.Set("session_id", "in.("+strings.Join(sessionIDs, ",")+")")
	}
	var rows []schematicRow
	if err := client.Get(r.Context(), "/rest/v1/schematics", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"schematics": rows})
}

// writeSchematicSaveError turns a refused schematic save into a message the
// supervisor can act on. Only the database's own deliberate messages are passed
// through; anything else (constraint or driver text) is never shown.
func writeSchematicSaveError(w http.ResponseWriter, err error) {
	var upstream *supabasesvc.APIError
	if !errors.As(err, &upstream) {
		http.Error(w, "Could not reach the database. Check your connection and try again.", http.StatusServiceUnavailable)
		return
	}
	switch {
	case upstream.Message == "Instructor was removed. Reload the session.":
		http.Error(w, upstream.Message, http.StatusConflict)
	case upstream.StatusCode == http.StatusUnauthorized:
		http.Error(w, "Your sign-in has expired. Sign in again, then save again.", http.StatusUnauthorized)
	case upstream.StatusCode == http.StatusForbidden:
		http.Error(w, "You don't have permission to edit this session's schematic. Ask the session owner for edit access.", http.StatusForbidden)
	default:
		http.Error(w, "Unable to save schematic. Reload the session and try again.", http.StatusBadRequest)
	}
}

func (h *API) UpsertSchematic(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	sessionID := routeparams.Param(r, "sessionId")
	var payload struct {
		Data map[string]any `json:"data"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if err := client.RPC(r.Context(), "save_instructor_schematic", map[string]any{"p_session": sessionID, "p_data": payload.Data}, nil); err != nil {
		writeSchematicSaveError(w, err)
		return
	}
	writeJSON(w, map[string]any{"schematic": schematicRow{SessionID: sessionID, Data: payload.Data}})
}

func firstSchematic(rows []schematicRow) *schematicRow {
	if len(rows) == 0 {
		return nil
	}
	return &rows[0]
}
