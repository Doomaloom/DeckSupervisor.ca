package contract

// DELETE /api/teams/{id}/members/{userId}, POST /api/teams/{id}/invites and
// POST /api/team-invites/{id}/accept|decline|revoke.

func teamsMemberScenarios() []Scenario {
	var list []Scenario
	remove := func(team, user string) Request {
		return Request{Method: "DELETE", Path: "/api/teams/" + team + "/members/" + user}
	}
	listMembers := tmGet("/api/teams/" + tmTeam1 + "/members")
	membersPath := "/rest/v1/team_members"
	list = append(list,
		tmSc("teams_member_remove_owner_removes_member", "owner", nil, remove(tmTeam1, tmMemberID)),
		// Row-level security allows only the owner to delete; every other caller
		// still gets 204 and nothing is deleted. The follow-up read proves it.
		tmSteps(tmSc("teams_member_remove_then_list_owner_removed_member", "owner", nil, listMembers),
			tmStep("owner", remove(tmTeam1, tmMemberID), 204)),
		tmSteps(tmSc("teams_member_remove_self_is_noop_then_list", "owner", nil, listMembers),
			tmStep("member", remove(tmTeam1, tmMemberID), 204)),
		tmSc("teams_member_remove_self_as_member", "member", nil, remove(tmTeam1, tmMemberID)),
		tmSc("teams_member_remove_other_member_as_member", "member", nil, remove(tmTeam1, tmMember2ID)),
		tmSteps(tmSc("teams_member_remove_by_member_then_list_unchanged", "owner", nil, listMembers),
			tmStep("member", remove(tmTeam1, tmMember2ID), 204)),
		tmSc("teams_member_remove_owner_from_own_team", "owner", nil, remove(tmTeam1, tmOwnerID)),
		tmSc("teams_member_remove_non_member_as_owner", "owner", nil, remove(tmTeam1, tmStrangerID)),
		tmSc("teams_member_remove_unknown_user", "owner", nil, remove(tmTeam1, tmUnknownID)),
		tmSc("teams_member_remove_as_non_member", "stranger", nil, remove(tmTeam1, tmMemberID)),
		tmSc("teams_member_remove_as_other_owner", "owner2", nil, remove(tmTeam1, tmMemberID)),
		tmSc("teams_member_remove_owner_of_other_team_member_row", "owner", nil, remove(tmTeam2, tmOwnerID)),
		tmSc("teams_member_remove_invalid_team_id_refused_upstream", "owner", nil, remove("not-a-uuid", tmMemberID)),
		tmSc("teams_member_remove_invalid_user_id_refused_upstream", "owner", nil, remove(tmTeam1, "not-a-uuid")),
		tmSc("teams_member_remove_user_id_with_slash_is_not_routed", "owner", nil, remove(tmTeam1, "a%2Fb")),
		tmSc("teams_member_remove_query_and_body_ignored", "owner", nil, Request{
			Method: "DELETE", Path: "/api/teams/" + tmTeam1 + "/members/" + tmMemberID + "?user_id=" + tmMember2ID,
			Header: map[string]string{"Content-Type": "application/json"}, Body: `{"user_id":"` + tmMember2ID + `"}`}),
		tmSc("teams_member_remove_upstream_returns_body_ignored", "owner", tmRaw("DELETE", membersPath, 200, `[{"team_id":"x"}]`), remove(tmTeam1, tmMemberID)),
	)
	list = append(list, tmAuthFailures("teams_member_remove", remove(tmTeam1, tmMemberID))...)
	list = append(list, tmRefreshScenarios("teams_member_remove", "owner", remove(tmTeam1, tmMemberID))...)
	list = append(list, tmUpstreamFailures("teams_member_remove", "owner", remove(tmTeam1, tmMemberID), "DELETE", membersPath, "team_members")...)
	return list
}

func teamsInviteScenarios() []Scenario {
	var list []Scenario
	invitesPath := "/rest/v1/team_invites"
	create := func(team, body string) Request { return tmBody("POST", "/api/teams/"+team+"/invites", body) }
	inviteBody := func(id string) string { return `{"invitee_id":"` + id + `"}` }
	big := `{"invitee_id":"` + tmCand2ID + `","note":"` + tmBigString(tmMiB+1) + `"}`

	list = append(list,
		tmSc("teams_invite_create_success", "owner", nil, create(tmTeam1, inviteBody(tmCand2ID))),
		tmSteps(tmSc("teams_invite_create_then_invitee_sees_it", "cand2", nil, tmGet("/api/account")),
			tmStep("owner", create(tmTeam1, inviteBody(tmCand2ID)), 200)),
		tmSc("teams_invite_create_client_team_and_status_ignored", "owner", nil, create(tmTeam1,
			`{"invitee_id":"`+tmCand2ID+`","team_id":"`+tmTeam2+`","status":"accepted","id":"`+tmUnknownID+`"}`)),
		tmSc("teams_invite_create_again_after_decline_conflicts", "owner", nil, create(tmTeam1, inviteBody(tmCandID))),
		tmSc("teams_invite_create_already_pending_conflicts", "owner", nil, create(tmTeam1, inviteBody(tmInviteeID))),
		tmSc("teams_invite_create_existing_member_accepted_upstream", "owner", nil, create(tmTeam1, inviteBody(tmMemberID))),
		tmSc("teams_invite_create_unknown_invitee_refused_upstream", "owner", nil, create(tmTeam1, inviteBody(tmUnknownID))),
		tmSc("teams_invite_create_member_caller_refused_upstream", "member", nil, create(tmTeam1, inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_non_member_caller_refused_upstream", "stranger", nil, create(tmTeam1, inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_other_owner_refused_upstream", "owner2", nil, create(tmTeam1, inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_unknown_team_refused_upstream", "owner", nil, create(tmUnknownID, inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_invalid_team_id_refused_upstream", "owner", nil, create("not-a-uuid", inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_invalid_invitee_id_refused_upstream", "owner", nil, create(tmTeam1, inviteBody("not-a-uuid"))),
		tmSc("teams_invite_create_missing_invitee_id", "owner", nil, create(tmTeam1, `{}`)),
		tmSc("teams_invite_create_null_invitee_id", "owner", nil, create(tmTeam1, `{"invitee_id":null}`)),
		tmSc("teams_invite_create_json_null_body", "owner", nil, create(tmTeam1, `null`)),
		tmSc("teams_invite_create_invitee_id_wrong_type", "owner", nil, create(tmTeam1, `{"invitee_id":5}`)),
		tmSc("teams_invite_create_trailing_data_ignored", "owner", nil, create(tmTeam1, inviteBody(tmCand2ID)+` {"invitee_id":"`+tmCandID+`"}`)),
		tmSc("teams_invite_create_unknown_fields_ignored", "owner", nil, create(tmTeam1, `{"invitee_id":"`+tmCand2ID+`","role":"owner"}`)),
		tmSc("teams_invite_create_no_content_type", "owner", nil, Request{Method: "POST", Path: "/api/teams/" + tmTeam1 + "/invites", Body: inviteBody(tmCand2ID)}),
		tmSc("teams_invite_create_invalid_json", "owner", nil, create(tmTeam1, `{"invitee_id":`)),
		tmSc("teams_invite_create_empty_body", "owner", nil, create(tmTeam1, ``)),
		tmSc("teams_invite_create_array_body", "owner", nil, create(tmTeam1, `[]`)),
		tmSc("teams_invite_create_upstream_returns_no_rows", "owner", tmRaw("POST", invitesPath, 201, `[]`), create(tmTeam1, inviteBody(tmCand2ID))),
		tmSc("teams_invite_create_upstream_returns_null", "owner", tmRaw("POST", invitesPath, 201, `null`), create(tmTeam1, inviteBody(tmCand2ID))),
		func() Scenario {
			s := tmSc("teams_invite_create_body_over_1mib_accepted", "owner", nil, create(tmTeam1, big))
			s.Request.WantBodyLen = len(big)
			return s
		}(),
	)
	list = append(list, tmAuthFailures("teams_invite_create", create(tmTeam1, inviteBody(tmCand2ID)))...)
	list = append(list, tmBodyAuthFailures("teams_invite_create", "POST", "/api/teams/"+tmTeam1+"/invites")...)
	list = append(list, tmRefreshScenarios("teams_invite_create", "owner", create(tmTeam1, inviteBody(tmCand2ID)))...)
	list = append(list, tmUpstreamFailures("teams_invite_create", "owner", create(tmTeam1, inviteBody(tmCand2ID)), "POST", invitesPath, "team_invites")...)

	// Accept, decline and revoke are RPCs whose own checks decide who may act.
	for _, action := range []string{"accept", "decline", "revoke"} {
		action := action
		act := func(id string) Request {
			return Request{Method: "POST", Path: "/api/team-invites/" + id + "/" + action}
		}
		prefix := "invites_" + action
		rpc := "/rest/v1/rpc/" + action + "_team_invite"
		// The caller that is allowed to act on invite 1 (to team 1, for the invitee).
		allowed, denied := "invitee", []string{"stranger", "member", "owner2"}
		if action == "revoke" {
			allowed, denied = "owner", []string{"invitee", "member", "owner2", "stranger"}
		}
		list = append(list,
			tmSc(prefix+"_by_"+allowed, allowed, nil, act(tmInvite1)),
			tmSc(prefix+"_rpc_returns_200_null", allowed, tmRaw("POST", rpc, 200, `null`), act(tmInvite1)),
			tmSc(prefix+"_rpc_returns_200_empty_body", allowed, tmRaw("POST", rpc, 200, ``), act(tmInvite1)),
			tmSc(prefix+"_rpc_returns_200_json_body_ignored", allowed, tmRaw("POST", rpc, 200, `{"ignored":true}`), act(tmInvite1)),
			tmSc(prefix+"_unknown_invite", allowed, nil, act(tmUnknownID)),
			tmSc(prefix+"_invalid_invite_id_refused_upstream", allowed, nil, act("not-a-uuid")),
			tmSc(prefix+"_already_declined_invite_not_pending", "cand", nil, act(tmInvite3)),
			tmSteps(tmSc(prefix+"_twice_second_is_not_pending", allowed, nil, act(tmInvite1)),
				tmStep(allowed, act(tmInvite1), 204)),
			tmSc(prefix+"_query_and_body_ignored", allowed, nil, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/" + action + "?invite_id=" + tmInvite2,
				Header: map[string]string{"Content-Type": "application/json"}, Body: `{"invite_id":"` + tmInvite2 + `"}`}),
			tmSc(prefix+"_rpc_missing", allowed, tmRaw("POST", rpc, 404,
				`{"code":"PGRST202","details":null,"hint":null,"message":"Could not find the function public.`+action+`_team_invite(invite_id) in the schema cache"}`), act(tmInvite1)),
		)
		for _, who := range denied {
			list = append(list, tmSc(prefix+"_by_"+who+"_refused", who, nil, act(tmInvite1)))
		}
		list = append(list, tmAuthFailures(prefix, act(tmInvite1))...)
		list = append(list, tmRefreshScenarios(prefix, allowed, act(tmInvite1))...)
		list = append(list, tmUpstreamFailures(prefix, allowed, act(tmInvite1), "POST", rpc, action)...)
	}
	// Effects across calls.
	invitee, owner := "invitee", "owner"
	list = append(list,
		tmSteps(tmSc("invites_accept_then_owner_lists_new_member", owner, nil, tmGet("/api/teams/"+tmTeam1+"/members")),
			tmStep(invitee, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}, 204)),
		tmSteps(tmSc("invites_accept_then_invitee_account_shows_membership", invitee, nil, tmGet("/api/account")),
			tmStep(invitee, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}, 204)),
		tmSteps(tmSc("invites_decline_then_accept_is_not_pending", invitee, nil, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}),
			tmStep(invitee, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/decline"}, 204)),
		tmSteps(tmSc("invites_revoke_then_accept_is_not_pending", invitee, nil, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}),
			tmStep(owner, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/revoke"}, 204)),
		tmSteps(tmSc("invites_accept_then_revoke_is_not_pending", owner, nil, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/revoke"}),
			tmStep(invitee, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}, 204)),
		tmSteps(tmSc("invites_revoke_then_invitee_account_has_no_invite", invitee, nil, tmGet("/api/account")),
			tmStep(owner, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/revoke"}, 204)),
		tmSteps(tmSc("invites_second_invite_unaffected_by_first_accept", invitee, nil, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite2 + "/accept"}),
			tmStep(invitee, Request{Method: "POST", Path: "/api/team-invites/" + tmInvite1 + "/accept"}, 204)),
	)
	return list
}

func teamsWrongVerbScenarios() []Scenario {
	var list []Scenario
	add := func(slug, path string, verbs ...string) {
		for _, v := range verbs {
			list = append(list, tmWrongVerb(slug+"_wrong_verb_"+tmLower(v), v, path))
		}
	}
	id, user, invite := tmTeam1, tmMemberID, tmInvite1
	add("account", "/api/account", "POST", "PUT", "DELETE", "HEAD")
	add("profile", "/api/profile", "GET", "POST", "PATCH", "DELETE")
	add("teams_create", "/api/teams", "GET", "PUT", "PATCH", "DELETE")
	add("teams_current", "/api/teams/current", "POST", "PUT", "DELETE", "HEAD")
	add("teams_owned", "/api/teams/owned", "POST", "PUT", "DELETE", "HEAD")
	add("teams_memberof", "/api/teams/member", "POST", "PUT", "DELETE", "HEAD")
	add("teams_update", "/api/teams/"+id, "GET", "POST", "PUT", "DELETE")
	add("teams_details", "/api/teams/"+id+"/details", "POST", "PUT", "DELETE", "HEAD")
	add("teams_members", "/api/teams/"+id+"/members", "POST", "PUT", "PATCH", "DELETE", "HEAD")
	add("teams_member_remove", "/api/teams/"+id+"/members/"+user, "GET", "POST", "PUT", "PATCH")
	add("teams_sessions", "/api/teams/"+id+"/sessions", "POST", "PUT", "DELETE", "HEAD")
	add("teams_invitable", "/api/teams/"+id+"/invitable-profiles", "POST", "PUT", "DELETE", "HEAD")
	add("teams_invite_create", "/api/teams/"+id+"/invites", "GET", "PUT", "PATCH", "DELETE")
	add("invites_accept", "/api/team-invites/"+invite+"/accept", "GET", "PUT", "PATCH", "DELETE")
	add("invites_decline", "/api/team-invites/"+invite+"/decline", "GET", "PUT", "PATCH", "DELETE")
	add("invites_revoke", "/api/team-invites/"+invite+"/revoke", "GET", "PUT", "PATCH", "DELETE")
	return list
}

func tmLower(s string) string {
	out := []byte(s)
	for i, c := range out {
		if c >= 'A' && c <= 'Z' {
			out[i] = c + 32
		}
	}
	return string(out)
}
