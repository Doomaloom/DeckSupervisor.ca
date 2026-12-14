package contract

import "net/url"

// Roster edits: GET /api/roster-edits, POST /api/roster-edits/{class,level,student}
// and DELETE /api/roster-edits/student.

func rsEditBody(session, code, level string) string {
	return `{"session_id":"` + session + `","code":"` + code + `","level":"` + level + `"}`
}

func rsStudentBody(session, code, hash, level string) string {
	return `{"session_id":"` + session + `","code":"` + code + `","student_name_hash":"` + hash + `","level":"` + level + `"}`
}

var rsCallers = []string{"owner", "teamer", "parttimer", "shareed", "sharero", "shareold", "instr", "stranger", "owner2"}

func rsEditReadScenarios() []Scenario {
	var list []Scenario
	read := func(session string) Request { return rsGet("/api/roster-edits?sessionId=" + session) }
	for _, user := range rsCallers {
		list = append(list, rsSc("re_get_"+user, user, nil, read(rsSession1)))
	}
	list = append(list,
		rsSc("re_get_owner2_own_session", "owner2", nil, read(rsSession2)),
		rsSc("re_get_unknown_session_is_empty", "owner", nil, read(rsUnknown)),
		rsSc("re_get_missing_session_id", "owner", nil, rsGet("/api/roster-edits")),
		rsSc("re_get_empty_session_id", "owner", nil, rsGet("/api/roster-edits?sessionId=")),
		rsSc("re_get_snake_case_param_is_not_read", "owner", nil, rsGet("/api/roster-edits?session_id="+rsSession1)),
		rsSc("re_get_session_id_not_uuid_refused_upstream", "owner", nil, read("not-a-uuid")),
		rsSc("re_get_session_id_with_filter_syntax_refused_upstream", "owner", nil, read(url.QueryEscape("in.("+rsSession1+")"))),
		rsSc("re_get_repeated_param_uses_first", "owner", nil, rsGet("/api/roster-edits?sessionId="+rsSession1+"&sessionId="+rsSession2)),
		rsSc("re_get_extra_params_ignored", "owner", nil, rsGet("/api/roster-edits?sessionId="+rsSession1+"&code=C100&limit=1")),
		rsSc("re_get_no_edits_is_empty_lists", "owner", func(w *rsWorld) { w.levelEdits, w.studentEdit = nil, nil }, read(rsSession1)),
		rsSc("re_get_upstream_null_lists", "owner", rsMany(
			rsRaw("GET", "/rest/v1/roster_level_edits", 200, `null`),
			rsRaw("GET", "/rest/v1/roster_student_level_edits", 200, `null`)), read(rsSession1)),
		rsSc("re_get_extra_upstream_columns_dropped", "owner", rsRaw("GET", "/rest/v1/roster_level_edits", 200,
			`[{"code":"C100","level":"Level 3","created_by":"someone","note":"extra"}]`), read(rsSession1)),
		rsSc("re_get_student_edits_wrong_shape_is_400", "owner", rsRaw("GET", "/rest/v1/roster_student_level_edits", 200,
			`{"not":"a list"}`), read(rsSession1)),
		rsSteps(rsSc("re_get_after_upserts_shows_merged_rows", "owner", nil, read(rsSession1)),
			rsStep("owner", rsBody("POST", "/api/roster-edits/level", rsEditBody(rsSession1, "C100", "Level 7")), 204),
			rsStep("owner", rsBody("POST", "/api/roster-edits/level", rsEditBody(rsSession1, "C400", "Level 1")), 204),
			rsStep("shareed", rsBody("POST", "/api/roster-edits/student", rsStudentBody(rsSession1, "C100", rsNameHash("Swimmer One"), "Level 9")), 204)),
	)
	list = append(list, rsAuthFailures("re_get", read(rsSession1))...)
	list = append(list, rsRefreshScenarios("re_get", "owner", read(rsSession1))...)
	list = append(list, rsUpstreamFailures("re_get_levels", "owner", read(rsSession1), "GET", "/rest/v1/roster_level_edits", "roster_level_edits")...)
	list = append(list, rsUpstreamFailures("re_get_students", "owner", read(rsSession1), "GET", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsWrongVerb("re_get_wrong_verb_post", "POST", "/api/roster-edits"),
		rsWrongVerb("re_get_wrong_verb_put", "PUT", "/api/roster-edits"),
		rsWrongVerb("re_get_wrong_verb_delete", "DELETE", "/api/roster-edits"))
	return list
}

func rsEditWriteScenarios() []Scenario {
	var list []Scenario
	cls := func(body string) Request { return rsBody("POST", "/api/roster-edits/class", body) }
	lvl := func(body string) Request { return rsBody("POST", "/api/roster-edits/level", body) }
	stu := func(body string) Request { return rsBody("POST", "/api/roster-edits/student", body) }
	hash1 := rsNameHash("Swimmer One")

	// ---- POST /api/roster-edits/class ----
	list = append(list,
		rsSc("re_class_set_level_replaces_swimmer_edits", "owner", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_set_level_no_swimmer_edits", "owner", nil, cls(rsEditBody(rsSession1, "C300", "Level 2"))),
		rsSc("re_class_clear_level", "owner", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_clear_level_nothing_saved", "owner", nil, cls(rsEditBody(rsSession1, "C300", ""))),
		rsSc("re_class_level_whitespace_clears", "owner", nil, cls(rsEditBody(rsSession1, "C100", "   "))),
		rsSc("re_class_code_and_level_trimmed", "owner", nil, cls(rsEditBody(rsSession1, " C100 ", "  Level 4  "))),
		rsSc("re_class_level_missing_clears", "owner", nil, cls(`{"session_id":"`+rsSession1+`","code":"C200"}`)),
		rsSc("re_class_unknown_and_extra_fields_ignored", "owner", nil, cls(`{"session_id":"`+rsSession1+`","code":"C300","level":"Level 2","created_by":"`+rsOwner2ID+`","student_name_hash":"x"}`)),
		rsSc("re_class_trailing_data_ignored", "owner", nil, cls(rsEditBody(rsSession1, "C300", "Level 2")+` {"more":true}`)),
		rsSc("re_class_shared_with_roster_edits", "shareed", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_shared_with_roster_edits_clear", "shareed", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_shared_read_only_set_is_403", "sharero", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_shared_read_only_clear_is_403_not_removed", "sharero", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_shared_read_only_clear_nothing_saved_is_204", "sharero", nil, cls(rsEditBody(rsSession1, "C300", ""))),
		rsSc("re_class_team_member_set_is_403", "teamer", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_team_member_clear_is_403_not_removed", "teamer", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_part_time_member_set_is_403", "parttimer", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_part_time_member_clear_is_silent_204", "parttimer", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_expired_share_set_is_403", "shareold", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_assigned_instructor_set_is_403", "instr", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_stranger_set_is_403", "stranger", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_other_account_set_is_403", "owner2", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_other_account_clear_is_silent_204", "owner2", nil, cls(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_class_unknown_session_set_is_403", "owner", nil, cls(rsEditBody(rsUnknown, "C100", "Level 4"))),
		rsSteps(rsSc("re_class_replay_is_idempotent", "owner", nil, cls(rsEditBody(rsSession1, "C100", "Level 4"))),
			rsStep("owner", cls(rsEditBody(rsSession1, "C100", "Level 4")), 204)),
		rsSteps(rsSc("re_class_after_swimmer_edit_clears_it", "owner", nil, cls(rsEditBody(rsSession1, "C300", "Level 2"))),
			rsStep("owner", stu(rsStudentBody(rsSession1, "C300", hash1, "Level 8")), 204)),
		// validation
		rsSc("re_class_missing_session_id", "owner", nil, cls(`{"code":"C100","level":"Level 4"}`)),
		rsSc("re_class_missing_code", "owner", nil, cls(`{"session_id":"`+rsSession1+`","level":"Level 4"}`)),
		rsSc("re_class_blank_code", "owner", nil, cls(rsEditBody(rsSession1, "   ", "Level 4"))),
		rsSc("re_class_empty_object", "owner", nil, cls(`{}`)),
		rsSc("re_class_session_id_not_uuid_set", "owner", nil, cls(rsEditBody("not-a-uuid", "C100", "Level 4"))),
		rsSc("re_class_session_id_not_uuid_clear", "owner", nil, cls(rsEditBody("not-a-uuid", "C100", ""))),
		rsSc("re_class_invalid_json", "owner", nil, cls(`{"session_id":`)),
		rsSc("re_class_empty_body", "owner", nil, cls(``)),
		rsSc("re_class_json_null_is_missing_fields", "owner", nil, cls(`null`)),
		rsSc("re_class_json_array_body", "owner", nil, cls(`[]`)),
		rsSc("re_class_json_string_body", "owner", nil, cls(`"text"`)),
		rsSc("re_class_level_wrong_type", "owner", nil, cls(`{"session_id":"`+rsSession1+`","code":"C100","level":4}`)),
		rsSc("re_class_code_wrong_type", "owner", nil, cls(`{"session_id":"`+rsSession1+`","code":100,"level":"Level 4"}`)),
		rsSc("re_class_session_id_wrong_type", "owner", nil, cls(`{"session_id":1,"code":"C100","level":"Level 4"}`)),
		rsSc("re_class_null_fields_are_empty", "owner", nil, cls(`{"session_id":null,"code":null,"level":null}`)),
		rsSc("re_class_form_encoded_body", "owner", nil, Request{Method: "POST", Path: "/api/roster-edits/class",
			Header: map[string]string{"Content-Type": "application/x-www-form-urlencoded"}, Body: "session_id=" + rsSession1 + "&code=C100&level=Level+4"}),
		rsSc("re_class_content_type_not_required", "owner", nil, Request{Method: "POST", Path: "/api/roster-edits/class", Body: rsEditBody(rsSession1, "C300", "Level 2")}),
		// partial failures: the class level may be written before the swimmer edits fail
		rsSc("re_class_swimmer_check_fails_after_level_written", "owner", rsRaw("GET", "/rest/v1/roster_student_level_edits", 503, `{"message":"swimmer edits unavailable"}`), cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_swimmer_delete_refused_after_level_written", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 403,
			`{"code":"42501","details":null,"hint":null,"message":"permission denied for table roster_student_level_edits"}`), cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_swimmer_delete_removes_nothing_is_403", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 200, `[]`), cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_swimmer_delete_removes_partly_is_403", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 200, `[{"code":"C100"}]`), cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_swimmer_delete_null_result_is_403", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 200, `null`), cls(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_class_clear_level_delete_removes_nothing_is_403", "owner", rsRaw("DELETE", "/rest/v1/roster_level_edits", 200, `[]`), cls(rsEditBody(rsSession1, "C100", ""))),
	)
	list = append(list, rsAuthFailures("re_class", cls(rsEditBody(rsSession1, "C100", "Level 4")))...)
	list = append(list, rsBodyAuthFailures("re_class", "POST", "/api/roster-edits/class")...)
	list = append(list, rsRefreshScenarios("re_class", "owner", cls(rsEditBody(rsSession1, "C100", "Level 4")))...)
	list = append(list, rsUpstreamFailures("re_class_set_upsert", "owner", cls(rsEditBody(rsSession1, "C100", "Level 4")), "POST", "/rest/v1/roster_level_edits", "roster_level_edits")...)
	list = append(list, rsUpstreamFailures("re_class_set_swimmer_check", "owner", cls(rsEditBody(rsSession1, "C100", "Level 4")), "GET", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsUpstreamFailures("re_class_swimmer_delete", "owner", cls(rsEditBody(rsSession1, "C100", "Level 4")), "DELETE", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsUpstreamFailures("re_class_clear_level_check", "owner", cls(rsEditBody(rsSession1, "C100", "")), "GET", "/rest/v1/roster_level_edits", "roster_level_edits")...)
	list = append(list, rsUpstreamFailures("re_class_clear_level_delete", "owner", cls(rsEditBody(rsSession1, "C100", "")), "DELETE", "/rest/v1/roster_level_edits", "roster_level_edits")...)
	list = append(list, rsWrongVerb("re_class_wrong_verb_get", "GET", "/api/roster-edits/class"),
		rsWrongVerb("re_class_wrong_verb_put", "PUT", "/api/roster-edits/class"),
		rsWrongVerb("re_class_wrong_verb_delete", "DELETE", "/api/roster-edits/class"))

	// ---- POST /api/roster-edits/level (the body is forwarded as given) ----
	list = append(list,
		rsSc("re_level_owner", "owner", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_new_class", "owner", nil, lvl(rsEditBody(rsSession1, "C400", "Level 1"))),
		rsSc("re_level_shared_with_roster_edits", "shareed", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_shared_read_only_is_400_not_403", "sharero", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_team_member_is_400", "teamer", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_part_time_member_is_400", "parttimer", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_expired_share_is_400", "shareold", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_assigned_instructor_is_400", "instr", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_stranger_is_400", "stranger", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_other_account_is_400", "owner2", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
		rsSc("re_level_other_account_own_session", "owner2", nil, lvl(rsEditBody(rsSession2, "C900", "Level 3"))),
		rsSc("re_level_unknown_session_is_400", "owner", nil, lvl(rsEditBody(rsUnknown, "C100", "Level 4"))),
		rsSc("re_level_created_by_and_updated_at_overwritten", "owner", nil, lvl(`{"session_id":"`+rsSession1+`","code":"C100","level":"Level 4","created_by":"`+rsOwner2ID+`","updated_at":"2000-01-01T00:00:00Z"}`)),
		rsSc("re_level_unknown_field_forwarded_and_refused", "owner", nil, lvl(`{"session_id":"`+rsSession1+`","code":"C100","level":"Level 4","note":"extra"}`)),
		rsSc("re_level_id_field_forwarded", "owner", nil, lvl(`{"id":"`+rsUnknown+`","session_id":"`+rsSession1+`","code":"C100","level":"Level 4"}`)),
		rsSc("re_level_code_not_trimmed", "owner", nil, lvl(rsEditBody(rsSession1, " C100 ", "Level 4"))),
		rsSc("re_level_empty_level_stored", "owner", nil, lvl(rsEditBody(rsSession1, "C100", ""))),
		rsSc("re_level_missing_level", "owner", nil, lvl(`{"session_id":"`+rsSession1+`","code":"C100"}`)),
		rsSc("re_level_missing_code", "owner", nil, lvl(`{"session_id":"`+rsSession1+`","level":"Level 4"}`)),
		rsSc("re_level_missing_session_id", "owner", nil, lvl(`{"code":"C100","level":"Level 4"}`)),
		rsSc("re_level_session_id_not_uuid", "owner", nil, lvl(rsEditBody("not-a-uuid", "C100", "Level 4"))),
		rsSc("re_level_number_is_coerced_upstream", "owner", nil, lvl(`{"session_id":"`+rsSession1+`","code":"C100","level":4}`)),
		rsSc("re_level_session_id_wrong_type", "owner", nil, lvl(`{"session_id":7,"code":"C100","level":"Level 4"}`)),
		rsSc("re_level_empty_object", "owner", nil, lvl(`{}`)),
		rsSc("re_level_invalid_json", "owner", nil, lvl(`{"session_id":`)),
		rsSc("re_level_empty_body", "owner", nil, lvl(``)),
		rsSc("re_level_json_array_body", "owner", nil, lvl(`[]`)),
		rsSc("re_level_json_string_body", "owner", nil, lvl(`"text"`)),
		rsSc("re_level_trailing_data_ignored", "owner", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4")+` garbage`)),
		rsSc("re_level_body_over_1mib_accepted", "owner", nil, Request{Method: "POST", Path: "/api/roster-edits/level",
			Header: map[string]string{"Content-Type": "application/json"}, Body: rsEditBody(rsSession1, "C100", rsPad(2*rsMiB))}),
		rsSteps(rsSc("re_level_replay_merges_duplicate", "owner", nil, lvl(rsEditBody(rsSession1, "C100", "Level 4"))),
			rsStep("owner", lvl(rsEditBody(rsSession1, "C100", "Level 4")), 204)),
		rsSteps(rsSc("re_level_conflicting_edit_last_write_wins", "owner", nil, lvl(rsEditBody(rsSession1, "C100", "Level 6"))),
			rsStep("owner", lvl(rsEditBody(rsSession1, "C100", "Level 2")), 204),
			rsStep("shareed", lvl(rsEditBody(rsSession1, "C100", "Level 4")), 204)),
	)
	list = append(list, rsAuthFailures("re_level", lvl(rsEditBody(rsSession1, "C100", "Level 4")))...)
	list = append(list, rsBodyAuthFailures("re_level", "POST", "/api/roster-edits/level")...)
	list = append(list, rsRefreshScenarios("re_level", "owner", lvl(rsEditBody(rsSession1, "C100", "Level 4")))...)
	list = append(list, rsUpstreamFailures("re_level", "owner", lvl(rsEditBody(rsSession1, "C100", "Level 4")), "POST", "/rest/v1/roster_level_edits", "roster_level_edits")...)
	list = append(list, rsWrongVerb("re_level_wrong_verb_get", "GET", "/api/roster-edits/level"),
		rsWrongVerb("re_level_wrong_verb_put", "PUT", "/api/roster-edits/level"),
		rsWrongVerb("re_level_wrong_verb_delete", "DELETE", "/api/roster-edits/level"))

	// ---- POST /api/roster-edits/student ----
	std := func(session, code, hash, level string) Request { return stu(rsStudentBody(session, code, hash, level)) }
	list = append(list,
		rsSc("re_student_owner", "owner", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_new_swimmer", "owner", nil, std(rsSession1, "C100", rsNameHash("Swimmer Four"), "Level 3")),
		rsSc("re_student_shared_with_roster_edits", "shareed", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_shared_read_only_is_400_not_403", "sharero", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_team_member_is_400", "teamer", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_part_time_member_is_400", "parttimer", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_expired_share_is_400", "shareold", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_assigned_instructor_is_400", "instr", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_stranger_is_400", "stranger", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_other_account_is_400", "owner2", nil, std(rsSession1, "C100", hash1, "Level 5")),
		rsSc("re_student_hash_is_not_validated", "owner", nil, std(rsSession1, "C100", "Swimmer One", "Level 5")),
		rsSc("re_student_unknown_field_forwarded_and_refused", "owner", nil, stu(`{"session_id":"`+rsSession1+`","code":"C100","student_name_hash":"`+hash1+`","level":"Level 5","student_name":"Swimmer One"}`)),
		rsSc("re_student_missing_hash", "owner", nil, stu(`{"session_id":"`+rsSession1+`","code":"C100","level":"Level 5"}`)),
		rsSc("re_student_missing_level", "owner", nil, stu(`{"session_id":"`+rsSession1+`","code":"C100","student_name_hash":"`+hash1+`"}`)),
		rsSc("re_student_missing_session_id", "owner", nil, stu(`{"code":"C100","student_name_hash":"`+hash1+`","level":"Level 5"}`)),
		rsSc("re_student_session_id_not_uuid", "owner", nil, std("not-a-uuid", "C100", hash1, "Level 5")),
		rsSc("re_student_empty_object", "owner", nil, stu(`{}`)),
		rsSc("re_student_invalid_json", "owner", nil, stu(`{"session_id":`)),
		rsSc("re_student_empty_body", "owner", nil, stu(``)),
		rsSc("re_student_json_array_body", "owner", nil, stu(`[]`)),
		rsSc("re_student_trailing_data_ignored", "owner", nil, stu(rsStudentBody(rsSession1, "C100", hash1, "Level 5")+`{}`)),
		rsSteps(rsSc("re_student_replay_merges_duplicate", "owner", nil, std(rsSession1, "C100", hash1, "Level 5")),
			rsStep("owner", std(rsSession1, "C100", hash1, "Level 5"), 204)),
		rsSteps(rsSc("re_student_conflicting_edit_last_write_wins", "owner", nil, std(rsSession1, "C100", hash1, "Level 6")),
			rsStep("shareed", std(rsSession1, "C100", hash1, "Level 2"), 204)),
	)
	list = append(list, rsAuthFailures("re_student", std(rsSession1, "C100", hash1, "Level 5"))...)
	list = append(list, rsBodyAuthFailures("re_student", "POST", "/api/roster-edits/student")...)
	list = append(list, rsRefreshScenarios("re_student", "owner", std(rsSession1, "C100", hash1, "Level 5"))...)
	list = append(list, rsUpstreamFailures("re_student", "owner", std(rsSession1, "C100", hash1, "Level 5"), "POST", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsWrongVerb("re_student_wrong_verb_get", "GET", "/api/roster-edits/student"),
		rsWrongVerb("re_student_wrong_verb_put", "PUT", "/api/roster-edits/student"),
		rsWrongVerb("re_student_wrong_verb_patch", "PATCH", "/api/roster-edits/student"))
	return list
}

func rsEditDeleteScenarios() []Scenario {
	var list []Scenario
	hash1 := rsNameHash("Swimmer One")
	del := func(session, code, hash string) Request {
		return Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + session + "&code=" + code + "&studentNameHash=" + hash}
	}
	for _, user := range rsCallers {
		list = append(list, rsSc("re_delete_"+user, user, nil, del(rsSession1, "C100", hash1)))
	}
	std := del(rsSession1, "C100", hash1)
	list = append(list,
		rsSc("re_delete_nothing_saved_is_204", "owner", nil, del(rsSession1, "C100", rsNameHash("Swimmer Missing"))),
		rsSc("re_delete_other_account_session_is_silent_204", "owner2", nil, std),
		rsSc("re_delete_unknown_session_is_204", "owner", nil, del(rsUnknown, "C100", hash1)),
		rsSc("re_delete_session_id_not_uuid", "owner", nil, del("not-a-uuid", "C100", hash1)),
		rsSc("re_delete_hash_is_not_validated", "owner", nil, del(rsSession1, "C100", "nobody")),
		rsSc("re_delete_query_encoded_values", "owner", nil, del(rsSession1, url.QueryEscape("C 100&x=1"), hash1)),
		rsSc("re_delete_repeated_params_use_first", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + rsSession1 + "&sessionId=" + rsSession2 + "&code=C100&studentNameHash=" + hash1}),
		rsSc("re_delete_extra_params_ignored", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + rsSession1 + "&code=C100&studentNameHash=" + hash1 + "&all=true"}),
		rsSc("re_delete_json_body_is_not_read", "owner", nil, rsBody("DELETE", "/api/roster-edits/student", rsStudentBody(rsSession1, "C100", hash1, "Level 4"))),
		rsSc("re_delete_body_ignored_when_query_present", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + rsSession1 + "&code=C100&studentNameHash=" + hash1,
			Header: map[string]string{"Content-Type": "application/json"}, Body: `{"sessionId":"` + rsSession2 + `"}`}),
		rsSc("re_delete_snake_case_params_not_read", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?session_id=" + rsSession1 + "&code=C100&student_name_hash=" + hash1}),
		rsSc("re_delete_check_returns_rows_but_delete_returns_null", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 200, `null`), std),
		rsSc("re_delete_removes_more_than_checked_is_204", "owner", rsRaw("DELETE", "/rest/v1/roster_student_level_edits", 200, `[{"code":"C100"},{"code":"C100"}]`), std),
		rsSc("re_delete_check_wrong_shape_is_400", "owner", rsRaw("GET", "/rest/v1/roster_student_level_edits", 200, `{"not":"a list"}`), std),
		rsSteps(rsSc("re_delete_replay_second_is_204_nothing_saved", "owner", nil, std),
			rsStep("owner", std, 204)),
	)
	list = append(list,
		rsSc("re_delete_missing_all_params", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student"}),
		rsSc("re_delete_missing_session_id_param", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?code=C100&studentNameHash=" + hash1}),
		rsSc("re_delete_missing_code_param", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + rsSession1 + "&studentNameHash=" + hash1}),
		rsSc("re_delete_missing_hash_param", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=" + rsSession1 + "&code=C100"}),
		rsSc("re_delete_empty_params", "owner", nil, Request{Method: "DELETE", Path: "/api/roster-edits/student?sessionId=&code=&studentNameHash="}),
	)
	list = append(list, rsAuthFailures("re_delete", std)...)
	list = append(list, rsRefreshScenarios("re_delete", "owner", std)...)
	list = append(list, rsUpstreamFailures("re_delete_check", "owner", std, "GET", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsUpstreamFailures("re_delete_rows", "owner", std, "DELETE", "/rest/v1/roster_student_level_edits", "roster_student_level_edits")...)
	list = append(list, rsWrongVerb("re_delete_wrong_verb_get", "GET", "/api/roster-edits/student"),
		rsWrongVerb("re_delete_wrong_verb_put", "PUT", "/api/roster-edits/student"))
	return list
}
