package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	supabasesvc "cob-aquatics/internal/services/supabase"
)

func (h *API) ReportCardTotals(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	sessionLabel := r.URL.Query().Get("session")
	if sessionLabel == "" {
		http.Error(w, "Missing session label", http.StatusBadRequest)
		return
	}
	query := url.Values{}
	query.Set("session", "eq."+sessionLabel)
	query.Set("select", "instructor,number_of_report_cards")
	if teamID := r.URL.Query().Get("teamId"); teamID != "" {
		query.Set("team_id", "eq."+teamID)
	}
	var rows []reportCardRow
	if err := client.Get(r.Context(), "/rest/v1/report_cards", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"totals": rows})
}

func (h *API) SyncReportCards(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var payload struct {
		Day          string           `json:"day"`
		SessionLabel string           `json:"sessionLabel"`
		TeamID       *string          `json:"teamId"`
		Students     []map[string]any `json:"students"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	totals := make(map[string]int)
	for _, student := range payload.Students {
		name, _ := student["instructor"].(string)
		name = strings.TrimSpace(name)
		if name == "" {
			writeJSON(w, map[string]any{"status": "blocked_unassigned"})
			return
		}
		totals[name]++
	}

	clearQuery := url.Values{}
	clearQuery.Set("session", "eq."+payload.SessionLabel)
	clearQuery.Set("day", "eq."+payload.Day)
	clearQuery.Set("created_by", "eq."+client.User.ID)
	if payload.TeamID != nil && strings.TrimSpace(*payload.TeamID) != "" {
		clearQuery.Set("team_id", "eq."+*payload.TeamID)
	} else {
		clearQuery.Set("team_id", "is.null")
	}
	if err := client.Delete(r.Context(), "/rest/v1/report_cards", clearQuery, "", nil); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(totals) == 0 {
		writeJSON(w, map[string]any{"status": "empty"})
		return
	}
	rows := make([]map[string]any, 0, len(totals))
	updatedAt := time.Now().UTC().Format(time.RFC3339)
	for instructor, total := range totals {
		rows = append(rows, map[string]any{
			"session":                payload.SessionLabel,
			"day":                    payload.Day,
			"instructor":             instructor,
			"number_of_report_cards": total,
			"team_id":                payload.TeamID,
			"created_by":             client.User.ID,
			"updated_at":             updatedAt,
		})
	}
	if err := client.Post(r.Context(), "/rest/v1/report_cards", nil, rows, "", nil); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"status": "synced"})
}

func syncReportCardScope(r *http.Request, client *supabasesvc.Client, syncData map[string]any) error {
	previousSessionLabel := stringValue(syncData["previousSessionLabel"])
	previousSessionDay := stringValue(syncData["previousSessionDay"])
	nextSessionLabel := stringValue(syncData["nextSessionLabel"])
	nextSessionDay := stringValue(syncData["nextSessionDay"])
	if previousSessionLabel == "" || previousSessionDay == "" || nextSessionLabel == "" || nextSessionDay == "" {
		return nil
	}
	clearQuery := url.Values{}
	clearQuery.Set("created_by", "eq."+client.User.ID)
	clearQuery.Set("session", "eq."+nextSessionLabel)
	clearQuery.Set("day", "eq."+nextSessionDay)
	if nextTeamID := stringValue(syncData["nextTeamId"]); nextTeamID != "" {
		clearQuery.Set("team_id", "eq."+nextTeamID)
	} else {
		clearQuery.Set("team_id", "is.null")
	}
	if err := client.Delete(r.Context(), "/rest/v1/report_cards", clearQuery, "", nil); err != nil {
		return err
	}

	updateBody := map[string]any{
		"team_id":    nullableString(syncData["nextTeamId"]),
		"session":    nextSessionLabel,
		"day":        nextSessionDay,
		"updated_at": time.Now().UTC().Format(time.RFC3339),
	}
	updateQuery := url.Values{}
	updateQuery.Set("created_by", "eq."+client.User.ID)
	updateQuery.Set("session", "eq."+previousSessionLabel)
	updateQuery.Set("day", "eq."+previousSessionDay)
	if previousTeamID := stringValue(syncData["previousTeamId"]); previousTeamID != "" {
		updateQuery.Set("team_id", "eq."+previousTeamID)
	} else {
		updateQuery.Set("team_id", "is.null")
	}
	return client.Patch(r.Context(), "/rest/v1/report_cards", updateQuery, updateBody, "", nil)
}
