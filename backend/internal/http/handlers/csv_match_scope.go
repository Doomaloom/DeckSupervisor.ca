package handlers

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"cob-aquatics/internal/csvmatch"
	supabasesvc "cob-aquatics/internal/services/supabase"
)

func loadCSVMatchScopeSessions(r *http.Request, client *supabasesvc.Client, profile *profileRow) ([]sessionRow, error) {
	if profile.AccountType == "full_time" {
		teamID := strings.TrimSpace(r.FormValue("teamId"))
		termSeason := strings.ToLower(strings.TrimSpace(r.FormValue("termSeason")))
		termYear, _ := strconv.Atoi(strings.TrimSpace(r.FormValue("termYear")))

		query := url.Values{}
		query.Set("team_id", "eq."+teamID)
		query.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at")
		var rows []sessionRow
		if err := client.Get(r.Context(), "/rest/v1/sessions", query, &rows); err != nil {
			return nil, err
		}

		filtered := make([]sessionRow, 0, len(rows))
		for _, row := range rows {
			if termSeason != "" && termYear > 0 {
				season := strings.ToLower(strings.TrimSpace(csvmatch.StringValue(row.SessionSeason)))
				year := csvmatch.SessionYearValue(row)
				if season != termSeason || year != termYear {
					continue
				}
			}
			filtered = append(filtered, row)
		}
		return filtered, nil
	}

	ownQuery := url.Values{}
	ownQuery.Set("created_by", "eq."+profile.ID)
	ownQuery.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at")
	var ownRows []sessionRow
	if err := client.Get(r.Context(), "/rest/v1/sessions", ownQuery, &ownRows); err != nil {
		return nil, err
	}

	shareQuery := url.Values{}
	shareQuery.Set("shared_with", "eq."+client.User.ID)
	shareQuery.Set("share_date", "eq."+torontoToday())
	shareQuery.Set("select", "sessions(id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at)")
	var sharedRows []struct {
		Sessions *sessionRow `json:"sessions"`
	}
	if err := client.Get(r.Context(), "/rest/v1/session_shares", shareQuery, &sharedRows); err != nil {
		return nil, err
	}

	merged := make(map[string]sessionRow)
	for _, row := range ownRows {
		merged[row.ID] = row
	}
	for _, row := range sharedRows {
		if row.Sessions == nil || strings.TrimSpace(row.Sessions.ID) == "" {
			continue
		}
		merged[row.Sessions.ID] = *row.Sessions
	}

	rows := make([]sessionRow, 0, len(merged))
	for _, row := range merged {
		rows = append(rows, row)
	}
	return rows, nil
}
