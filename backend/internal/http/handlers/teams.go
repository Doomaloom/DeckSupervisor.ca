package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/http/routeparams"
)

func (h *API) OwnedTeams(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	query := url.Values{}
	query.Set("owner_id", "eq."+client.User.ID)
	query.Set("select", "id,name,available_locations")
	query.Set("order", "created_at.asc")
	var rows []teamRow
	if err := client.Get(r.Context(), "/rest/v1/teams", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"teams": rows})
}

func (h *API) MemberTeams(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	query := url.Values{}
	query.Set("user_id", "eq."+client.User.ID)
	query.Set("select", "team_id,teams(id,name,available_locations)")
	var rows []map[string]any
	if err := client.Get(r.Context(), "/rest/v1/team_members", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"teams": rows})
}

func (h *API) TeamDetails(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	invitesQuery := url.Values{}
	invitesQuery.Set("team_id", "eq."+teamID)
	invitesQuery.Set("status", "eq.pending")
	invitesQuery.Set("select", "id,invitee_id,status,profiles(first_name,last_name,email)")
	membersQuery := url.Values{}
	membersQuery.Set("team_id", "eq."+teamID)
	membersQuery.Set("select", "user_id,role,profiles(first_name,last_name,email)")
	var invites []map[string]any
	var members []map[string]any
	if err := client.Get(r.Context(), "/rest/v1/team_invites", invitesQuery, &invites); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := client.Get(r.Context(), "/rest/v1/team_members", membersQuery, &members); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"invites": invites, "members": members})
}

func (h *API) TeamMembers(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	query := url.Values{}
	query.Set("team_id", "eq."+teamID)
	query.Set("select", "user_id,role,profiles(first_name,last_name,email)")
	var rows []map[string]any
	if err := client.Get(r.Context(), "/rest/v1/team_members", query, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"members": rows})
}

func (h *API) CreateTeam(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	payload["owner_id"] = client.User.ID
	var rows []teamRow
	if err := client.Post(r.Context(), "/rest/v1/teams", nil, payload, "return=representation", &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(rows) == 0 {
		http.Error(w, "Failed to create team", http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"team": rows[0]})
}

func (h *API) UpdateTeam(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	query := url.Values{}
	query.Set("id", "eq."+teamID)
	var rows []teamRow
	if err := client.Patch(r.Context(), "/rest/v1/teams", query, payload, "return=representation", &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"team": rows})
}

func (h *API) SearchInvitableProfiles(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	var rows []map[string]any
	if err := client.RPC(r.Context(), "search_invitable_part_time_profiles", map[string]any{
		"p_team_id": teamID,
		"p_query":   query,
		"p_limit":   25,
	}, &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"results": rows})
}

func (h *API) CreateTeamInvite(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	var payload struct {
		InviteeID string `json:"invitee_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	body := map[string]any{"team_id": teamID, "invitee_id": payload.InviteeID, "status": "pending"}
	var rows []map[string]any
	if err := client.Post(r.Context(), "/rest/v1/team_invites", nil, body, "return=representation", &rows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"invite": firstMap(rows)})
}

func (h *API) AcceptTeamInvite(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	inviteID := routeparams.Param(r, "id")
	var out any
	if err := client.RPC(r.Context(), "accept_team_invite", map[string]any{"invite_id": inviteID}, &out); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) DeclineTeamInvite(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	inviteID := routeparams.Param(r, "id")
	var out any
	if err := client.RPC(r.Context(), "decline_team_invite", map[string]any{"invite_id": inviteID}, &out); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) RevokeTeamInvite(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	inviteID := routeparams.Param(r, "id")
	var out any
	if err := client.RPC(r.Context(), "revoke_team_invite", map[string]any{"invite_id": inviteID}, &out); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) RemoveTeamMember(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	teamID := routeparams.Param(r, "id")
	userID := routeparams.Param(r, "userId")
	query := url.Values{}
	query.Set("team_id", "eq."+teamID)
	query.Set("user_id", "eq."+userID)
	if err := client.Delete(r.Context(), "/rest/v1/team_members", query, "", nil); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) CreateSessionShare(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	payload["shared_by"] = client.User.ID
	if err := client.Post(r.Context(), "/rest/v1/session_shares", nil, payload, "", nil); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
