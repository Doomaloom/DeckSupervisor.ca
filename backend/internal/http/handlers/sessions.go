package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/http/routeparams"
	supabasesvc "cob-aquatics/internal/services/supabase"
	"cob-aquatics/internal/sessionlocation"
)

func (h *API) CurrentSession(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	sessionID := routeparams.Param(r, "id")
	if strings.TrimSpace(sessionID) == "" {
		http.Error(w, "Missing session id", http.StatusBadRequest)
		return
	}

	query := url.Values{}
	query.Set("id", "eq."+sessionID)
	query.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors")
	var rows []sessionRow
	if err := client.Get(r.Context(), "/rest/v1/sessions", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(rows) == 0 {
		http.Error(w, "Not found", http.StatusNotFound)
		return
	}
	row := rows[0]
	row.SourceLocations = sessionlocation.EffectiveSourceLocations(row.Location, row.SourceLocations)

	access := map[string]any{"mode": "none", "allowRosterEdits": false}
	if row.CreatedBy == profile.ID {
		access["mode"] = "owner"
		access["allowRosterEdits"] = true
		writeJSON(w, map[string]any{"session": row, "access": access})
		return
	}

	shareQuery := url.Values{}
	shareQuery.Set("session_id", "eq."+sessionID)
	shareQuery.Set("shared_with", "eq."+client.User.ID)
	shareQuery.Set("share_date", "eq."+torontoToday())
	shareQuery.Set("select", "allow_roster_edits,share_date")
	shareQuery.Set("limit", "1")
	var shares []shareRow
	if err := client.Get(r.Context(), "/rest/v1/session_shares", shareQuery, &shares); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(shares) > 0 {
		access["mode"] = "shared"
		access["allowRosterEdits"] = shares[0].AllowRosterEdits
		access["shareDate"] = shares[0].ShareDate
	}

	writeJSON(w, map[string]any{"session": row, "access": access})
}

func (h *API) MySessions(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	query := url.Values{}
	query.Set("created_by", "eq."+profile.ID)
	query.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors")
	var rows []sessionRow
	if err := client.Get(r.Context(), "/rest/v1/sessions", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	for index := range rows {
		rows[index].SourceLocations = sessionlocation.EffectiveSourceLocations(rows[index].Location, rows[index].SourceLocations)
	}
	writeJSON(w, map[string]any{"sessions": rows})
}

func (h *API) SharedSessionsToday(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	query := url.Values{}
	query.Set("shared_with", "eq."+client.User.ID)
	query.Set("share_date", "eq."+torontoToday())
	query.Set("select", "id,share_date,allow_roster_edits,sessions(id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors)")
	var rows []map[string]any
	if err := client.Get(r.Context(), "/rest/v1/session_shares", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"sharedSessions": rows})
}

func (h *API) TeamSessions(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	if teamID == "" {
		http.Error(w, "Missing team id", http.StatusBadRequest)
		return
	}
	selectFields := r.URL.Query().Get("select")
	if selectFields == "" {
		selectFields = "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at"
	}
	query := url.Values{}
	query.Set("team_id", "eq."+teamID)
	query.Set("select", selectFields)
	var rows []map[string]any
	if err := client.Get(r.Context(), "/rest/v1/sessions", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"sessions": rows})
}

func (h *API) CreateSession(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	teamID, _ := payload["team_id"].(string)
	if teamID = strings.TrimSpace(teamID); teamID != "" {
		if !userCanCreateSessionForTeam(r, client, teamID) {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
	}
	sessionlocation.NormalizePayload(payload)
	payload["created_by"] = profile.ID
	serviceClient, err := h.clients.Service()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}
	var rows []map[string]any
	if err := serviceClient.Post(r.Context(), "/rest/v1/sessions", nil, payload, "return=representation", &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"session": firstMap(rows)})
}

func userCanCreateSessionForTeam(r *http.Request, client *supabasesvc.Client, teamID string) bool {
	ownedQuery := url.Values{}
	ownedQuery.Set("id", "eq."+teamID)
	ownedQuery.Set("owner_id", "eq."+client.User.ID)
	ownedQuery.Set("select", "id")
	ownedQuery.Set("limit", "1")
	var owned []teamRow
	if err := client.Get(r.Context(), "/rest/v1/teams", ownedQuery, &owned); err == nil && len(owned) > 0 {
		return true
	}

	memberQuery := url.Values{}
	memberQuery.Set("team_id", "eq."+teamID)
	memberQuery.Set("user_id", "eq."+client.User.ID)
	memberQuery.Set("select", "team_id")
	memberQuery.Set("limit", "1")
	var members []struct {
		TeamID string `json:"team_id"`
	}
	return client.Get(r.Context(), "/rest/v1/team_members", memberQuery, &members) == nil && len(members) > 0
}

func (h *API) UpdateSession(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	sessionID := routeparams.Param(r, "id")
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	sessionlocation.NormalizePayload(payload)
	reportCardSync, _ := payload["report_card_sync"].(map[string]any)
	delete(payload, "report_card_sync")

	query := url.Values{}
	query.Set("id", "eq."+sessionID)
	query.Set("created_by", "eq."+profile.ID)
	var rows []map[string]any
	if roster, hasRoster := payload["instructor_roster"]; hasRoster {
		var allowed bool
		if err := client.RPC(r.Context(), "can_edit_session", map[string]any{"p_session_id": sessionID, "p_uid": client.User.ID}, &allowed); err != nil || !allowed {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		delete(payload, "instructor_roster")
		delete(payload, "instructors")
		var row map[string]any
		if err := client.RPC(r.Context(), "save_session_with_instructors", map[string]any{"p_session": sessionID, "p_fields": payload, "p_roster": roster}, &row); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if row != nil {
			rows = append(rows, row)
		}
	} else {
		if err := client.Patch(r.Context(), "/rest/v1/sessions", query, payload, "return=representation", &rows); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	if len(rows) == 0 {
		http.Error(w, "Session update did not apply", http.StatusForbidden)
		return
	}
	if reportCardSync != nil {
		if err := syncReportCardScope(r, client, reportCardSync); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	writeJSON(w, map[string]any{"session": rows[0]})
}

func (h *API) DeleteSession(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	sessionID := routeparams.Param(r, "id")
	query := url.Values{}
	query.Set("id", "eq."+sessionID)
	query.Set("created_by", "eq."+profile.ID)
	if err := client.Delete(r.Context(), "/rest/v1/sessions", query, "", nil); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
