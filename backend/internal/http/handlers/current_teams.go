package handlers

import (
	"net/http"
	"net/url"
	"strings"
)

func (h *API) CurrentTeams(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	memberQuery := url.Values{}
	memberQuery.Set("user_id", "eq."+client.User.ID)
	memberQuery.Set("select", "team_id")
	var memberRows []struct {
		TeamID string `json:"team_id"`
	}
	if err := client.Get(r.Context(), "/rest/v1/team_members", memberQuery, &memberRows); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ownedQuery := url.Values{}
	ownedQuery.Set("owner_id", "eq."+client.User.ID)
	ownedQuery.Set("select", "id,name,available_locations")
	var owned []teamRow
	if err := client.Get(r.Context(), "/rest/v1/teams", ownedQuery, &owned); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ids := make([]string, 0, len(memberRows)+len(owned))
	seen := make(map[string]struct{})
	for _, row := range memberRows {
		if row.TeamID == "" {
			continue
		}
		if _, ok := seen[row.TeamID]; ok {
			continue
		}
		seen[row.TeamID] = struct{}{}
		ids = append(ids, row.TeamID)
	}
	for _, team := range owned {
		if _, ok := seen[team.ID]; ok {
			continue
		}
		seen[team.ID] = struct{}{}
		ids = append(ids, team.ID)
	}

	allTeams := owned
	if len(ids) > 0 {
		query := url.Values{}
		query.Set("id", "in.("+strings.Join(ids, ",")+")")
		query.Set("select", "id,name,available_locations")
		var memberTeams []teamRow
		if err := client.Get(r.Context(), "/rest/v1/teams", query, &memberTeams); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		merged := make(map[string]teamRow)
		for _, team := range append(owned, memberTeams...) {
			merged[team.ID] = team
		}
		allTeams = make([]teamRow, 0, len(merged))
		for _, team := range merged {
			allTeams = append(allTeams, team)
		}
	}
	writeJSON(w, map[string]any{"teams": allTeams})
}
