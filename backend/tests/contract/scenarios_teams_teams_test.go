package contract

// POST /api/teams, GET /api/teams/current|owned|member and PATCH /api/teams/{id}.

func teamsCreateScenarios() []Scenario {
	post := func(body string) Request { return tmBody("POST", "/api/teams", body) }
	const ok = `{"name":"Harbour Seals","available_locations":["Harbour Pool","Lakeview Pool"]}`
	big := `{"name":"` + tmBigString(tmMiB+1) + `"}`
	list := []Scenario{
		tmSc("teams_create_success", "owner", nil, post(ok)),
		tmSc("teams_create_name_only", "owner", nil, post(`{"name":"Solo"}`)),
		tmSc("teams_create_empty_name_accepted_by_go", "owner", nil, post(`{"name":""}`)),
		tmSc("teams_create_owner_id_overridden", "owner", nil, post(`{"name":"Mine","owner_id":"`+tmOwner2ID+`"}`)),
		// The whole body is forwarded (only owner_id is replaced): a client can send
		// any column of the table, including id and created_at.
		tmSc("teams_create_all_columns_forwarded", "owner", nil, post(`{"id":"`+tmUnknownID+`","name":"Chosen id","available_locations":[],"created_at":"2020-01-01T00:00:00+00:00"}`)),
		tmSc("teams_create_unknown_column_forwarded", "owner", nil, post(`{"name":"Extra","role":"admin"}`)),
		tmSc("teams_create_existing_id_conflict", "owner", nil, post(`{"id":"`+tmTeam2+`","name":"Takeover"}`)),
		tmSc("teams_create_missing_name", "owner", nil, post(`{}`)),
		tmSc("teams_create_part_time_refused_upstream", "member", nil, post(ok)),
		tmSc("teams_create_trailing_data_ignored", "owner", nil, post(ok+` {"name":"Other"}`)),
		tmSc("teams_create_no_content_type", "owner", nil, Request{Method: "POST", Path: "/api/teams", Body: ok}),
		tmSc("teams_create_query_string_ignored", "owner", nil, tmBody("POST", "/api/teams?owner_id="+tmOwner2ID, ok)),
		tmSc("teams_create_invalid_json", "owner", nil, post(`{"name":`)),
		tmSc("teams_create_empty_body", "owner", nil, post(``)),
		tmSc("teams_create_array_body", "owner", nil, post(`[{"name":"x"}]`)),
		tmSc("teams_create_string_body", "owner", nil, post(`"x"`)),
		tmSc("teams_create_upstream_returns_no_rows", "owner", tmRaw("POST", "/rest/v1/teams", 201, `[]`), post(ok)),
		tmSc("teams_create_upstream_returns_null", "owner", tmRaw("POST", "/rest/v1/teams", 201, `null`), post(ok)),
		tmSc("teams_create_upstream_returns_two_rows", "owner", tmRaw("POST", "/rest/v1/teams", 201,
			`[{"id":"`+tmTeam1+`","name":"A","owner_id":"`+tmOwnerID+`","available_locations":[]},{"id":"`+tmTeam3+`","name":"B","owner_id":"`+tmOwnerID+`","available_locations":[]}]`), post(ok)),
		tmSc("teams_create_upstream_row_without_locations", "owner", tmRaw("POST", "/rest/v1/teams", 201,
			`[{"id":"`+tmTeam1+`","name":"A","owner_id":"`+tmOwnerID+`"}]`), post(ok)),
		func() Scenario {
			s := tmSc("teams_create_body_over_1mib_accepted", "owner", nil, post(big))
			s.Request.WantBodyLen = len(big)
			return s
		}(),
	}
	list = append(list, tmAuthFailures("teams_create", post(ok))...)
	list = append(list, tmBodyAuthFailures("teams_create", "POST", "/api/teams")...)
	list = append(list, tmRefreshScenarios("teams_create", "owner", post(ok))...)
	list = append(list, tmUpstreamFailures("teams_create", "owner", post(ok), "POST", "/rest/v1/teams", "teams")...)
	return list
}

func teamsListScenarios() []Scenario {
	var list []Scenario
	// GET /api/teams/current. The handler merges owned and member teams through a
	// Go map, so the order of a multi-team answer is random: those answers are
	// checked by TestTeamsCurrentOrderInsensitive, not by a golden. The goldens
	// here use answers with at most one team, whose bytes are deterministic.
	cur := tmGet("/api/teams/current")
	teamsPath := "/rest/v1/teams"
	list = append(list,
		tmSc("teams_current_member_only_one_team", "member2", nil, cur),
		tmSc("teams_current_owner_only_one_team", "owner2", nil, cur),
		tmSc("teams_current_no_teams", "stranger", nil, cur),
		tmSc("teams_current_pending_invite_is_not_a_team", "invitee", nil, cur),
		tmSc("teams_current_query_ignored", "member2", nil, tmGet("/api/teams/current?team=x")),
		tmSc("teams_current_member_and_owned_same_team_collapses", "owner2", func(w *tmWorld) {
			w.members = append(w.members, map[string]any{"team_id": tmTeam2, "user_id": tmOwner2ID, "role": "member"})
		}, cur),
		tmSc("teams_current_blank_team_ids_skipped", "member2", tmRaw("GET", "/rest/v1/team_members", 200,
			`[{"team_id":""},{"team_id":null},{"team_id":"`+tmTeam1+`"},{"team_id":"`+tmTeam1+`"}]`), cur),
		tmSc("teams_current_duplicate_team_rows_collapse", "member2", func(w *tmWorld) {
			w.failOn("GET", teamsPath, 200, `[{"id":"`+tmTeam1+`","name":"Lakeview Dolphins","available_locations":["Lakeview Pool"]},{"id":"`+tmTeam1+`","name":"Lakeview Dolphins","available_locations":["Lakeview Pool"]}]`)
		}, cur),
		tmSc("teams_current_member_query_returns_nothing", "member2", func(w *tmWorld) {
			// Only the second teams query (the id list) is affected in practice; the
			// owned query returns [] anyway for this user.
			w.failOn("GET", teamsPath, 200, `[]`)
		}, cur),
		tmSc("teams_current_owned_null", "stranger", tmRaw("GET", teamsPath, 200, `null`), cur),
		tmSc("teams_current_members_upstream_503", "member2", tmRaw("GET", "/rest/v1/team_members", 503, `{"message":"members unavailable"}`), cur),
		tmSc("teams_current_members_table_missing", "member2", tmRaw("GET", "/rest/v1/team_members", 404, `{"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table 'public.team_members' in the schema cache"}`), cur),
		tmPorted(tmSc("teams_current_members_connection_dropped", "member2", tmDropMut("GET", "/rest/v1/team_members"), cur)),
		tmSc("teams_current_teams_upstream_503", "member2", tmRaw("GET", teamsPath, 503, `{"message":"teams unavailable"}`), cur),
		tmSc("teams_current_teams_forbidden", "member2", tmRaw("GET", teamsPath, 403, `{"code":"42501","details":null,"hint":null,"message":"permission denied for table teams"}`), cur),
	)
	list = append(list, tmAuthFailures("teams_current", cur)...)
	list = append(list, tmRefreshScenarios("teams_current", "member2", cur)...)
	list = append(list, tmUpstreamFailures("teams_current_teams", "member2", cur, "GET", teamsPath, "teams")...)

	// GET /api/teams/owned
	owned := tmGet("/api/teams/owned")
	list = append(list,
		tmSc("teams_owned_two_teams_ordered_by_creation", "owner", nil, owned),
		tmSc("teams_owned_one_team", "owner2", nil, owned),
		tmSc("teams_owned_none_is_empty_array", "member", nil, owned),
		tmSc("teams_owned_query_ignored", "owner2", nil, tmGet("/api/teams/owned?owner_id="+tmOwnerID)),
		tmSc("teams_owned_html_and_unicode_names", "owner2", func(w *tmWorld) {
			w.team(tmTeam2)["name"] = "Rays & <Dolphins> Équipe"
		}, owned),
		tmSc("teams_owned_null_locations", "owner2", func(w *tmWorld) { w.team(tmTeam2)["available_locations"] = nil }, owned),
		tmSc("teams_owned_extra_columns", "owner2", tmRaw("GET", teamsPath, 200,
			`[{"id":"`+tmTeam2+`","name":"Harbour Rays","owner_id":"`+tmOwner2ID+`","available_locations":[],"created_at":"2026-02-02T00:00:00+00:00","secret":"x"}]`), owned),
		tmSc("teams_owned_upstream_null", "owner2", tmRaw("GET", teamsPath, 200, `null`), owned),
		tmSc("teams_owned_upstream_not_json", "owner2", tmRaw("GET", teamsPath, 200, `not json`), owned),
	)
	list = append(list, tmAuthFailures("teams_owned", owned)...)
	list = append(list, tmRefreshScenarios("teams_owned", "owner2", owned)...)
	list = append(list, tmUpstreamFailures("teams_owned", "owner2", owned, "GET", teamsPath, "teams")...)

	// GET /api/teams/member
	member := tmGet("/api/teams/member")
	list = append(list,
		tmSc("teams_memberof_two_teams", "member", nil, member),
		tmSc("teams_memberof_owner_listed_as_member_of_other_team", "owner", nil, member),
		tmSc("teams_memberof_none_is_empty_array", "stranger", nil, member),
		tmSc("teams_memberof_owner_without_membership_row", "owner2", nil, member),
		tmSc("teams_memberof_pending_invite_is_not_membership", "invitee", nil, member),
		tmSc("teams_memberof_query_ignored", "member2", nil, tmGet("/api/teams/member?user_id="+tmMemberID)),
		tmSc("teams_memberof_team_not_visible", "member2", tmRaw("GET", "/rest/v1/team_members", 200,
			`[{"team_id":"`+tmTeam1+`","teams":null},{"team_id":"`+tmTeam2+`"}]`), member),
		tmSc("teams_memberof_upstream_null", "member", tmRaw("GET", "/rest/v1/team_members", 200, `null`), member),
	)
	list = append(list, tmAuthFailures("teams_memberof", member)...)
	list = append(list, tmRefreshScenarios("teams_memberof", "member", member)...)
	list = append(list, tmUpstreamFailures("teams_memberof", "member", member, "GET", "/rest/v1/team_members", "team_members")...)
	return list
}

func teamsUpdateScenarios() []Scenario {
	path := "/api/teams/" + tmTeam1
	patch := func(body string) Request { return tmBody("PATCH", path, body) }
	const ok = `{"name":"Lakeview Dolphins Elite","available_locations":["Lakeview Pool"]}`
	big := `{"name":"` + tmBigString(tmMiB+1) + `"}`
	other := func(team, body string) Request { return tmBody("PATCH", "/api/teams/"+team, body) }
	list := []Scenario{
		tmSc("teams_update_owner_renames", "owner", nil, patch(`{"name":"Lakeview Dolphins Elite"}`)),
		tmSc("teams_update_owner_changes_locations", "owner", nil, patch(`{"available_locations":["Lakeview Pool"]}`)),
		tmSc("teams_update_owner_both_fields", "owner", nil, patch(ok)),
		// Row-level security filters the row away: the Go layer reports 200 with an empty list.
		tmSc("teams_update_member_matches_no_row", "member", nil, patch(ok)),
		tmSc("teams_update_non_member_matches_no_row", "stranger", nil, patch(ok)),
		tmSc("teams_update_other_owner_matches_no_row", "owner2", nil, patch(ok)),
		tmSc("teams_update_unknown_team_matches_no_row", "owner", nil, other(tmUnknownID, ok)),
		tmSc("teams_update_invalid_team_id_refused_upstream", "owner", nil, other("not-a-uuid", ok)),
		tmSc("teams_update_team_id_with_slash_is_not_routed", "owner", nil, other("a%2Fb", ok)),
		// The body is forwarded unchanged: owner_id, id and unknown columns reach PostgREST.
		tmSc("teams_update_owner_id_forwarded_refused_upstream", "owner", nil, patch(`{"owner_id":"`+tmOwner2ID+`"}`)),
		tmSc("teams_update_owner_id_same_forwarded", "owner", nil, patch(`{"owner_id":"`+tmOwnerID+`","name":"Same owner"}`)),
		tmSc("teams_update_id_forwarded", "owner", nil, patch(`{"id":"`+tmUnknownID+`","name":"New id"}`)),
		tmSc("teams_update_unknown_column_forwarded", "owner", nil, patch(`{"role":"admin"}`)),
		tmSc("teams_update_empty_object", "owner", nil, patch(`{}`)),
		tmSc("teams_update_json_null_forwarded", "owner", nil, patch(`null`)),
		tmSc("teams_update_trailing_data_ignored", "owner", nil, patch(`{"name":"First"} {"name":"Second"}`)),
		tmSc("teams_update_query_string_ignored", "owner", nil, tmBody("PATCH", path+"?id=eq."+tmTeam3, `{"name":"Query"}`)),
		tmSc("teams_update_invalid_json", "owner", nil, patch(`{"name":`)),
		tmSc("teams_update_empty_body", "owner", nil, patch(``)),
		tmSc("teams_update_array_body", "owner", nil, patch(`[]`)),
		tmSc("teams_update_string_body", "owner", nil, patch(`"x"`)),
		tmSc("teams_update_upstream_returns_null", "owner", tmRaw("PATCH", "/rest/v1/teams", 200, `null`), patch(ok)),
		tmSc("teams_update_upstream_returns_two_rows", "owner", tmRaw("PATCH", "/rest/v1/teams", 200,
			`[{"id":"`+tmTeam1+`","name":"A","owner_id":"`+tmOwnerID+`","available_locations":[]},{"id":"`+tmTeam3+`","name":"B","owner_id":"`+tmOwnerID+`","available_locations":null}]`), patch(ok)),
		tmSc("teams_update_upstream_no_content", "owner", tmRaw("PATCH", "/rest/v1/teams", 204, ``), patch(ok)),
		func() Scenario {
			s := tmSc("teams_update_body_over_1mib_accepted", "owner", nil, patch(big))
			s.Request.WantBodyLen = len(big)
			return s
		}(),
	}
	list = append(list, tmAuthFailures("teams_update", patch(ok))...)
	list = append(list, tmBodyAuthFailures("teams_update", "PATCH", path)...)
	list = append(list, tmRefreshScenarios("teams_update", "owner", patch(ok))...)
	list = append(list, tmUpstreamFailures("teams_update", "owner", patch(ok), "PATCH", "/rest/v1/teams", "teams")...)
	return list
}
