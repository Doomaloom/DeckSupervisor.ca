package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	supabasesvc "cob-aquatics/internal/services/supabase"
)

func (h *API) AccountData(w http.ResponseWriter, r *http.Request) {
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

	invitesQuery := url.Values{}
	invitesQuery.Set("invitee_id", "eq."+client.User.ID)
	invitesQuery.Set("status", "eq.pending")
	invitesQuery.Set("select", "id,team_id,status,teams(name)")
	var invites []teamInviteRow
	if err := client.Get(r.Context(), "/rest/v1/team_invites", invitesQuery, &invites); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	membershipsQuery := url.Values{}
	membershipsQuery.Set("user_id", "eq."+client.User.ID)
	membershipsQuery.Set("select", "team_id,role,teams(name)")
	var memberships []teamMembershipRow
	if err := client.Get(r.Context(), "/rest/v1/team_members", membershipsQuery, &memberships); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	writeJSON(w, map[string]any{
		"profile":               profile,
		"workflow_capabilities": map[string]bool{"instructor": profile.AccountType == "part_time" || profile.AccountType == "full_time", "supervisor": profile.AccountType == "part_time" || profile.AccountType == "full_time"},
		"invites":               invites,
		"memberships":           memberships,
	})
}

func (h *API) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var payload struct {
		FirstName string  `json:"first_name"`
		LastName  string  `json:"last_name"`
		Location  *string `json:"location"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	body := map[string]any{
		"id":         client.User.ID,
		"email":      client.User.Email,
		"first_name": strings.TrimSpace(payload.FirstName),
		"last_name":  strings.TrimSpace(payload.LastName),
		"location":   payload.Location,
	}

	var rows []profileRow
	if err := client.Post(r.Context(), "/rest/v1/profiles", nil, body, "resolution=merge-duplicates,return=representation", &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(rows) == 0 {
		http.Error(w, "Failed to update profile", http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"profile": rows[0]})
}

func loadOrCreateProfile(r *http.Request, client *supabasesvc.Client) (*profileRow, error) {
	query := url.Values{}
	query.Set("id", "eq."+client.User.ID)
	query.Set("select", "id,email,first_name,last_name,location,account_type")
	query.Set("limit", "1")
	var rows []profileRow
	if err := client.Get(r.Context(), "/rest/v1/profiles", query, &rows); err != nil {
		return nil, err
	}
	if len(rows) > 0 {
		return &rows[0], nil
	}

	insertBody := map[string]any{
		"id":    client.User.ID,
		"email": client.User.Email,
	}
	if err := client.Post(r.Context(), "/rest/v1/profiles", nil, insertBody, "", nil); err != nil {
		return nil, err
	}
	if err := client.Get(r.Context(), "/rest/v1/profiles", query, &rows); err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, errors.New("profile not found")
	}
	return &rows[0], nil
}
