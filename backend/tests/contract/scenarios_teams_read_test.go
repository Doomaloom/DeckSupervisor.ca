package contract

// GET /api/teams/{id}/details, /members, /sessions and /invitable-profiles.

func teamsReadScenarios() []Scenario {
	var list []Scenario
	team := func(suffix string) string { return "/api/teams/" + tmTeam1 + suffix }
	other := func(id, suffix string) string { return "/api/teams/" + id + suffix }

	// GET /api/teams/{id}/details: pending invites, then members.
	details := tmGet(team("/details"))
	list = append(list,
		tmSc("teams_details_owner", "owner", nil, details),
		tmSc("teams_details_member", "member", nil, details),
		tmSc("teams_details_non_member_sees_only_own_invite", "stranger", nil, details),
		tmSc("teams_details_invitee_sees_only_own_invite", "invitee", nil, details),
		tmSc("teams_details_other_account", "owner2", nil, details),
		tmSc("teams_details_unknown_team_is_empty", "owner", nil, tmGet(other(tmUnknownID, "/details"))),
		tmSc("teams_details_invalid_team_id_refused_upstream", "owner", nil, tmGet(other("not-a-uuid", "/details"))),
		tmSc("teams_details_team_id_with_slash_is_not_routed", "owner", nil, tmGet(other("a%2Fb", "/details"))),
		tmSc("teams_details_query_ignored", "owner", nil, tmGet(team("/details?status=accepted&team_id="+tmTeam2))),
		tmSc("teams_details_profile_not_readable_is_null", "owner", tmRaw("GET", "/rest/v1/team_members", 200,
			`[{"user_id":"`+tmMemberID+`","role":"member","profiles":null}]`), details),
		tmSc("teams_details_null_lists", "owner", tmMany(
			tmRaw("GET", "/rest/v1/team_invites", 200, `null`), tmRaw("GET", "/rest/v1/team_members", 200, `null`)), details),
		tmSc("teams_details_members_upstream_503", "owner", tmRaw("GET", "/rest/v1/team_members", 503, `{"message":"members unavailable"}`), details),
		tmSc("teams_details_members_forbidden", "owner", tmRaw("GET", "/rest/v1/team_members", 403, `{"code":"42501","details":null,"hint":null,"message":"permission denied for table team_members"}`), details),
		tmPorted(tmSc("teams_details_members_connection_dropped", "owner", tmDropMut("GET", "/rest/v1/team_members"), details)),
	)
	list = append(list, tmAuthFailures("teams_details", details)...)
	list = append(list, tmRefreshScenarios("teams_details", "owner", details)...)
	list = append(list, tmUpstreamFailures("teams_details_invites", "owner", details, "GET", "/rest/v1/team_invites", "team_invites")...)

	// GET /api/teams/{id}/members
	members := tmGet(team("/members"))
	list = append(list,
		tmSc("teams_members_owner", "owner", nil, members),
		tmSc("teams_members_member", "member", nil, members),
		tmSc("teams_members_non_member_is_empty", "stranger", nil, members),
		tmSc("teams_members_invitee_is_empty", "invitee", nil, members),
		tmSc("teams_members_other_account_is_empty", "owner2", nil, members),
		tmSc("teams_members_team_with_owner_membership_row", "owner", nil, tmGet(other(tmTeam2, "/members"))),
		tmSc("teams_members_unknown_team_is_empty", "owner", nil, tmGet(other(tmUnknownID, "/members"))),
		tmSc("teams_members_invalid_team_id_refused_upstream", "owner", nil, tmGet(other("not-a-uuid", "/members"))),
		tmSc("teams_members_query_ignored", "owner", nil, tmGet(team("/members?role=owner"))),
		tmSc("teams_members_profile_not_readable_is_null", "owner", tmRaw("GET", "/rest/v1/team_members", 200,
			`[{"user_id":"`+tmMemberID+`","role":"member","profiles":null},{"user_id":"`+tmMember2ID+`","role":"member"}]`), members),
		tmSc("teams_members_upstream_null", "owner", tmRaw("GET", "/rest/v1/team_members", 200, `null`), members),
	)
	list = append(list, tmAuthFailures("teams_members", members)...)
	list = append(list, tmRefreshScenarios("teams_members", "owner", members)...)
	list = append(list, tmUpstreamFailures("teams_members", "owner", members, "GET", "/rest/v1/team_members", "team_members")...)

	// GET /api/teams/{id}/sessions. The select query parameter is forwarded as given.
	sessions := tmGet(team("/sessions"))
	list = append(list,
		tmSc("teams_sessions_owner", "owner", nil, sessions),
		tmSc("teams_sessions_member", "member", nil, sessions),
		tmSc("teams_sessions_non_member_is_empty", "stranger", nil, sessions),
		tmSc("teams_sessions_other_account_is_empty", "owner2", nil, sessions),
		tmSc("teams_sessions_second_team", "owner2", nil, tmGet(other(tmTeam2, "/sessions"))),
		tmSc("teams_sessions_unknown_team_is_empty", "owner", nil, tmGet(other(tmUnknownID, "/sessions"))),
		tmSc("teams_sessions_invalid_team_id_refused_upstream", "owner", nil, tmGet(other("not-a-uuid", "/sessions"))),
		tmSc("teams_sessions_select_columns_forwarded", "owner", nil, tmGet(team("/sessions?select=id,session_day"))),
		tmSc("teams_sessions_select_star_forwarded", "owner", nil, tmGet(team("/sessions?select=*"))),
		tmSc("teams_sessions_select_embed_forwarded", "owner", nil, tmGet(team("/sessions?select=id,teams(id,name,owner_id)"))),
		tmSc("teams_sessions_select_empty_uses_default", "owner", nil, tmGet(team("/sessions?select="))),
		tmSc("teams_sessions_select_repeated_uses_first", "owner", nil, tmGet(team("/sessions?select=id&select=session_day"))),
		tmSc("teams_sessions_select_unknown_column_refused_upstream", "owner", nil, tmGet(team("/sessions?select=bogus"))),
		tmSc("teams_sessions_select_unknown_embed_refused_upstream", "owner", nil, tmGet(team("/sessions?select=id,secrets(*)"))),
		tmSc("teams_sessions_select_malformed_refused_upstream", "owner", nil, tmGet(team("/sessions?select=id,("))),
		tmSc("teams_sessions_other_query_ignored", "owner", nil, tmGet(team("/sessions?created_by=eq."+tmMemberID+"&limit=1"))),
		tmSc("teams_sessions_upstream_null", "owner", tmRaw("GET", "/rest/v1/sessions", 200, `null`), sessions),
	)
	list = append(list, tmAuthFailures("teams_sessions", sessions)...)
	list = append(list, tmRefreshScenarios("teams_sessions", "owner", sessions)...)
	list = append(list, tmUpstreamFailures("teams_sessions", "owner", sessions, "GET", "/rest/v1/sessions", "sessions")...)

	// GET /api/teams/{id}/invitable-profiles: the RPC lists part-time profiles
	// (id, first_name, last_name, email) that are not on the team and have no
	// pending invite, for the team owner only.
	inv := func(query string) Request { return tmGet(team("/invitable-profiles" + query)) }
	list = append(list,
		tmSc("teams_invitable_owner_empty_query_lists_everyone", "owner", nil, inv("")),
		tmSc("teams_invitable_owner_q_empty_value", "owner", nil, inv("?q=")),
		tmSc("teams_invitable_owner_q_name", "owner", nil, inv("?q=ivan")),
		tmSc("teams_invitable_owner_q_case_insensitive", "owner", nil, inv("?q=IDA")),
		tmSc("teams_invitable_owner_q_email_fragment", "owner", nil, inv("?q=example.test")),
		tmSc("teams_invitable_owner_q_trimmed", "owner", nil, inv("?q=%20%20ivan%20%20")),
		tmSc("teams_invitable_owner_q_whitespace_only", "owner", nil, inv("?q=%20%09")),
		tmSc("teams_invitable_owner_q_no_match", "owner", nil, inv("?q=nobody-matches")),
		tmSc("teams_invitable_owner_q_unicode", "owner", nil, inv("?q=%C3%A9")),
		tmSc("teams_invitable_owner_q_repeated_uses_first", "owner", nil, inv("?q=ivan&q=ida")),
		tmSc("teams_invitable_owner_limit_parameter_ignored", "owner", nil, inv("?q=&limit=1&p_limit=500")),
		tmSc("teams_invitable_existing_invite_excluded", "owner", nil, inv("?q=ivy")),
		tmSc("teams_invitable_member_excluded", "owner", nil, inv("?q=mia")),
		tmSc("teams_invitable_full_time_excluded", "owner", nil, inv("?q=fay")),
		tmSc("teams_invitable_member_caller_is_empty", "member", nil, inv("")),
		tmSc("teams_invitable_non_member_caller_is_empty", "stranger", nil, inv("")),
		tmSc("teams_invitable_other_owner_is_empty", "owner2", nil, inv("")),
		tmSc("teams_invitable_unknown_team_is_empty", "owner", nil, tmGet(other(tmUnknownID, "/invitable-profiles"))),
		tmSc("teams_invitable_invalid_team_id_refused_upstream", "owner", nil, tmGet(other("not-a-uuid", "/invitable-profiles"))),
		tmSc("teams_invitable_upstream_null", "owner", tmRaw("POST", "/rest/v1/rpc/search_invitable_part_time_profiles", 200, `null`), inv("")),
		tmSc("teams_invitable_upstream_extra_fields_pass_through", "owner", tmRaw("POST", "/rest/v1/rpc/search_invitable_part_time_profiles", 200,
			`[{"id":"`+tmCandID+`","first_name":"Ivan","last_name":"Candidate","email":"ivan.candidate@example.test","account_type":"part_time","phone":"555-0100"}]`), inv("")),
		tmSc("teams_invitable_rpc_missing", "owner", tmRaw("POST", "/rest/v1/rpc/search_invitable_part_time_profiles", 404,
			`{"code":"PGRST202","details":null,"hint":null,"message":"Could not find the function public.search_invitable_part_time_profiles(p_limit, p_query, p_team_id) in the schema cache"}`), inv("")),
	)
	list = append(list, tmAuthFailures("teams_invitable", inv(""))...)
	list = append(list, tmRefreshScenarios("teams_invitable", "owner", inv(""))...)
	list = append(list, tmUpstreamFailures("teams_invitable", "owner", inv(""), "POST", "/rest/v1/rpc/search_invitable_part_time_profiles", "search")...)
	return list
}
