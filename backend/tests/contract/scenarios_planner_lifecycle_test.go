package contract

// Join, read, heartbeat, leave and close: the lifecycle of a share.

func plJoinScenarios() []Scenario {
	join := func(name string) Request { return plRoute("join", `{"displayName":"`+name+`"}`) }
	signedVars := sessionVars()
	signedIn := func(s Scenario) Scenario {
		s.Request = plWithHeaders(s.Request, "Cookie", cookieHeader(signedVars)["Cookie"])
		for k, v := range signedVars {
			s.Vars[k] = v
		}
		s.Upstream = plScript(s.Vars, providerUserOK)
		return s
	}
	closeStep := plStep(plRoute("close", by("HOST", "")), 204)
	over := 1<<20 + 1
	return []Scenario{
		plSc("planner_join_success", plRoom(), join("Guest Two")),
		signedIn(plSc("planner_join_signed_in_not_guest", plRoom(), join("Member Two"))),
		plSc("planner_join_blank_name_becomes_guest", plRoom(), plRoute("join", `{"displayName":"   "}`)),
		plSc("planner_join_no_body_fields_becomes_guest", plRoom(), plRoute("join", `{}`)),
		plSc("planner_join_name_trimmed", plRoom(), plRoute("join", `{"displayName":"  Spaced Guest  "}`)),
		plSc("planner_join_third_participant_order", plRoomWithGuest(), join("Guest Three")),
		plSc("planner_join_lowercase_code", plRoom(), plPost("/api/planner-shares/{{VAR:CODE_LC}}/join", `{"displayName":"Guest Two"}`)),
		plSc("planner_join_padded_code", plRoom(), plPost("/api/planner-shares/%20{{VAR:CODE}}%20/join", `{"displayName":"Guest Two"}`)),
		plWithGens(plSc("planner_join_no_origin_uses_host", plRoom(), plWithHeaders(join("Guest Two"), "Origin", "")), plHostGen),
		plSc("planner_join_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/join", `{"displayName":"Guest Two"}`)),
		plSc("planner_join_code_wrong_length", plRoom(), plPost("/api/planner-shares/ABC/join", `{"displayName":"Guest Two"}`)),
		plSc("planner_join_code_outside_alphabet", plRoom(), plPost("/api/planner-shares/OI0L1O/join", `{"displayName":"Guest Two"}`)),
		plSc("planner_join_closed_share", append(plRoom(), closeStep), join("Guest Two")),
		plSc("planner_join_after_last_participant_left", append(plRoom(), plStep(plRoute("leave", by("HOST", "")), 204)), join("Guest Two")),
		plSc("planner_join_invalid_json", plRoom(), plRoute("join", `{"displayName":`)),
		plSc("planner_join_empty_body", plRoom(), plRoute("join", ``)),
		plSc("planner_join_name_wrong_type", plRoom(), plRoute("join", `{"displayName":["x"]}`)),
		plSc("planner_join_trailing_data_accepted", plRoom(), plRoute("join", `{"displayName":"Guest Two"} garbage`)),
		plSc("planner_join_invalid_json_wins_over_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/join", `{"displayName":`)),
		plSc("planner_join_cors_allowed_origin", plRoom(), plWithHeaders(join("Guest Two"), "Origin", "http://localhost:3000")),
		plSc("planner_join_body_over_1mib_accepted", plRoom(), func() Request {
			r := plRoute("join", plBodyOf(`{"displayName":"Guest Two"`, "", over))
			r.WantBodyLen = over
			return r
		}()),
	}
}

func plGetScenarios() []Scenario {
	get := func(id string) Request { return plGet(plCodePath + "?participantId={{VAR:" + id + "}}") }
	gone := plStep(plRoute("leave", by("P2", "")), 204)
	return []Scenario{
		plSc("planner_get_host", plRoom(), get("HOST")),
		plSc("planner_get_guest_sees_whole_room", plRoomWithTwoGuests(), get("P3")),
		plSc("planner_get_lowercase_code", plRoom(), plGet("/api/planner-shares/{{VAR:CODE_LC}}?participantId={{VAR:HOST}}")),
		plSc("planner_get_padded_code", plRoom(), plGet("/api/planner-shares/%20{{VAR:CODE}}%20?participantId={{VAR:HOST}}")),
		plWithGens(plSc("planner_get_no_origin_uses_host", plRoom(), plWithHeaders(get("HOST"), "Origin", "")), plHostGen),
		plSc("planner_get_referer_base", plRoom(), plWithHeaders(get("HOST"), "Origin", "", "Referer", "https://referer.example.test/deep/path")),
		plSc("planner_get_missing_participant_id", plRoom(), plGet(plCodePath)),
		plSc("planner_get_empty_participant_id", plRoom(), plGet(plCodePath+"?participantId=")),
		plSc("planner_get_wrong_participant_id", plRoom(), plGet(plCodePath+"?participantId=NOTAPARTICIPANT")),
		plSc("planner_get_participant_id_is_case_sensitive", plRoom(), plGet(plCodePath+"?participantId={{VAR:HOST}}x")),
		plSc("planner_get_repeated_participant_id_first_wins", plRoom(), plGet(plCodePath+"?participantId={{VAR:HOST}}&participantId=NOTAPARTICIPANT")),
		plSc("planner_get_unknown_code", nil, plGet("/api/planner-shares/NOSUCH?participantId=NOTAPARTICIPANT")),
		plSc("planner_get_unknown_code_without_participant_id", nil, plGet("/api/planner-shares/NOSUCH")),
		plSc("planner_get_code_outside_alphabet", plRoom(), plGet("/api/planner-shares/OI0L1O?participantId={{VAR:HOST}}")),
		plSc("planner_get_participant_who_left", append(plRoomWithGuest(), gone), get("P2")),
		plSc("planner_get_host_after_guest_left", append(plRoomWithGuest(), gone), get("HOST")),
		plSc("planner_get_closed_share", append(plRoomWithGuest(), plStep(plRoute("close", by("HOST", "")), 204)), get("P2")),
		plSc("planner_get_cors_allowed_origin", plRoom(), plWithHeaders(get("HOST"), "Origin", "http://localhost:3000")),
		// Hostile input: path and query are not interpreted.
		plSc("planner_get_code_with_encoded_slash", plRoom(), plGet("/api/planner-shares/%2e%2e%2fhealth?participantId={{VAR:HOST}}")),
	}
}

func plHeartbeatLeaveCloseScenarios() []Scenario {
	hb := func(id string) Request { return plRoute("heartbeat", by(id, "")) }
	leaveStep := func(id string) Step { return plStep(plRoute("leave", by(id, "")), 204) }
	closeStep := func(id string) Step { return plStep(plRoute("close", by(id, "")), 204) }
	getBy := func(id string) Request { return plGet(plCodePath + "?participantId={{VAR:" + id + "}}") }
	list := []Scenario{
		// Heartbeat: same snapshot as GET, no version change.
		plSc("planner_heartbeat_host", plRoom(), hb("HOST")),
		plSc("planner_heartbeat_guest", plRoomWithGuest(), hb("P2")),
		plSc("planner_heartbeat_lowercase_code", plRoom(), plPost("/api/planner-shares/{{VAR:CODE_LC}}/heartbeat", by("HOST", ""))),
		plSc("planner_heartbeat_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/heartbeat", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_heartbeat_non_participant", plRoom(), plRoute("heartbeat", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_heartbeat_missing_participant_id", plRoom(), plRoute("heartbeat", `{}`)),
		plSc("planner_heartbeat_empty_participant_id", plRoom(), plRoute("heartbeat", `{"participantId":""}`)),
		plSc("planner_heartbeat_participant_who_left", append(plRoomWithGuest(), leaveStep("P2")), hb("P2")),
		plSc("planner_heartbeat_closed_share", append(plRoom(), closeStep("HOST")), hb("HOST")),
		plSc("planner_heartbeat_invalid_json", plRoom(), plRoute("heartbeat", `{"participantId":`)),
		plSc("planner_heartbeat_empty_body", plRoom(), plRoute("heartbeat", ``)),
		plSc("planner_heartbeat_wrong_type", plRoom(), plRoute("heartbeat", `{"participantId":7}`)),
		plSc("planner_heartbeat_trailing_data_accepted", plRoom(), plRoute("heartbeat", by("HOST", "")+` junk`)),
		plSc("planner_heartbeat_invalid_json_wins_over_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/heartbeat", `[`)),
		plSc("planner_heartbeat_body_over_1mib_accepted", plRoom(), func() Request {
			r := plRoute("heartbeat", plBodyOf(`{"participantId":"{{VAR:HOST}}"`, "", 1<<20+1-4))
			r.WantBodyLen = 1<<20 + 1
			return r
		}()),

		// Leave.
		plSc("planner_leave_guest", plRoomWithGuest(), plRoute("leave", by("P2", ""))),
		plSc("planner_leave_guest_then_host_reads", append(plRoomWithGuest(), leaveStep("P2")), getBy("HOST")),
		plSc("planner_leave_host_hands_room_to_next_joiner", append(plRoomWithTwoGuests(), leaveStep("HOST")), getBy("P2")),
		plSc("planner_leave_host_then_old_host_reads", append(plRoomWithGuest(), leaveStep("HOST")), getBy("HOST")),
		plSc("planner_leave_last_participant_removes_room", plRoom(), plRoute("leave", by("HOST", ""))),
		plSc("planner_leave_last_participant_then_read", append(plRoom(), leaveStep("HOST")), getBy("HOST")),
		plSc("planner_leave_twice", append(plRoomWithGuest(), leaveStep("P2")), plRoute("leave", by("P2", ""))),
		plSc("planner_leave_non_participant", plRoom(), plRoute("leave", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_leave_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/leave", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_leave_closed_share", append(plRoom(), closeStep("HOST")), plRoute("leave", by("HOST", ""))),
		plSc("planner_leave_empty_participant_id", plRoom(), plRoute("leave", `{}`)),
		plSc("planner_leave_invalid_json", plRoom(), plRoute("leave", `nope`)),
		plSc("planner_leave_empty_body", plRoom(), plRoute("leave", ``)),
		plSc("planner_leave_wrong_type", plRoom(), plRoute("leave", `{"participantId":true}`)),
		// A padded id is found (the lookup trims it) but the delete uses the raw
		// text, so the participant stays: 204 and nothing happens.
		plSc("planner_leave_padded_id_reports_204", plRoomWithGuest(), plRoute("leave", `{"participantId":" {{VAR:P2}} "}`)),
		plSc("planner_leave_padded_id_removes_nobody", append(plRoomWithGuest(), plStep(plRoute("leave", `{"participantId":" {{VAR:P2}} "}`), 204)), getBy("P2")),

		// Close.
		plSc("planner_close_host", plRoomWithGuest(), plRoute("close", by("HOST", ""))),
		plSc("planner_close_then_host_reads", append(plRoomWithGuest(), closeStep("HOST")), getBy("HOST")),
		plSc("planner_close_then_guest_reads", append(plRoomWithGuest(), closeStep("HOST")), getBy("P2")),
		plSc("planner_close_guest_forbidden", plRoomWithGuest(), plRoute("close", by("P2", ""))),
		plSc("planner_close_guest_forbidden_leaves_room_open", append(plRoomWithGuest(), plStep(plRoute("close", by("P2", "")), 403)), getBy("HOST")),
		plSc("planner_close_non_participant", plRoom(), plRoute("close", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_close_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/close", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_close_twice", append(plRoom(), closeStep("HOST")), plRoute("close", by("HOST", ""))),
		plSc("planner_close_by_host_who_left", append(plRoomWithGuest(), leaveStep("HOST")), plRoute("close", by("HOST", ""))),
		plSc("planner_close_by_promoted_host", append(plRoomWithGuest(), leaveStep("HOST")), plRoute("close", by("P2", ""))),
		plSc("planner_close_padded_host_id_forbidden", plRoom(), plRoute("close", `{"participantId":" {{VAR:HOST}} "}`)),
		plSc("planner_close_empty_participant_id", plRoom(), plRoute("close", `{}`)),
		plSc("planner_close_invalid_json", plRoom(), plRoute("close", `{`)),
		plSc("planner_close_empty_body", plRoom(), plRoute("close", ``)),
		plSc("planner_close_wrong_type", plRoom(), plRoute("close", `{"participantId":[]}`)),
		plSc("planner_close_lowercase_code", plRoom(), plPost("/api/planner-shares/{{VAR:CODE_LC}}/close", by("HOST", ""))),
	}
	return list
}
