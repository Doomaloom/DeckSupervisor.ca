package contract

import "strings"

// ---- instructors, linkable profiles and instructor assignments ----

const sessAsg2ID = "00000000-0000-4000-8000-0000000000c2"

const sessLinkedAccount = `{"id":"` + sessAcctID + `","first_name":"Pat","last_name":"Parttime","email":"pat@example.test"}`

// sessEditGate builds the shared gate of the four instructor routes: the
// caller's token asks can_edit_session first; every failure of that call is
// a 403 "Forbidden".
func sessEditGateScenarios(prefix string, req, anon Request) []Scenario {
	list := sessCommonDenials(prefix, req, anon)
	list = append(list,
		sessSc(prefix+"_not_permitted", sessUp(sessAuth, sessCanEdit(false)), req),
		sessSc(prefix+"_other_account_not_permitted", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessCanEdit(false)), req),
		sessSc(prefix+"_permission_answer_null_is_403", sessUp(sessAuth, sessRPC("can_edit_session", 200, `null`)), req),
		sessSc(prefix+"_permission_answer_not_boolean_is_403", sessUp(sessAuth, sessRPC("can_edit_session", 200, `"true"`)), req),
	)
	for _, outcome := range sessFailures {
		outcome := outcome
		list = append(list, sessSc(prefix+"_permission_check_"+outcome.slug+"_is_403", func(f *Fake) {
			sessAuth(f)
			outcome.apply(f, "POST", "/rest/v1/rpc/can_edit_session")
		}, req))
	}
	return list
}

// sessRPCFailures: failures of the second (data) RPC, after permission.
func sessRPCFailures(prefix, rpc string, req Request) []Scenario {
	var list []Scenario
	for _, outcome := range sessFailures {
		outcome := outcome
		list = append(list, sessSc(prefix+"_"+outcome.slug, func(f *Fake) {
			sessAuth(f)
			sessCanEdit(true)(f)
			outcome.apply(f, "POST", "/rest/v1/rpc/"+rpc)
		}, req))
	}
	return list
}

func sessInstructorScenarios() []Scenario {
	var all []Scenario
	all = append(all, sessInstructorsListScenarios()...)
	all = append(all, sessLinkableScenarios()...)
	all = append(all, sessAssignmentListScenarios()...)
	all = append(all, sessAssignmentLinkScenarios()...)
	return all
}

func sessInstructorsListScenarios() []Scenario {
	path := "/api/sessions/" + sessSID + "/instructors"
	get := sessReq("GET", path, "")
	allowed := sessUp(sessAuth, sessCanEdit(true))
	roster := `[{"id":"` + sessAsgID + `","name":"Instructor One","account_id":"` + sessAcctID + `","account":` + sessLinkedAccount + `,"class_count":2},` +
		`{"id":"` + sessAsg2ID + `","name":"Instructor Two","account_id":null,"account":null,"class_count":0}]`
	list := []Scenario{
		sessSc("sessions_instructors_success_linked_and_unlinked", sessUp(allowed, sessRPC("session_instructor_roster", 200, roster)), get),
		sessSc("sessions_instructors_success_empty", sessUp(allowed, sessRPC("session_instructor_roster", 200, `[]`)), get),
		sessSc("sessions_instructors_upstream_null_is_empty_list", sessUp(allowed, sessRPC("session_instructor_roster", 200, `null`)), get),
		sessSc("sessions_instructors_extra_columns_passed_through", sessUp(allowed, sessRPC("session_instructor_roster", 200, `[{"id":"`+sessAsgID+`","name":"Instructor One","internal_note":"kept","class_count":1}]`)), get),
		sessSc("sessions_instructors_query_string_ignored", sessUp(allowed, sessRPC("session_instructor_roster", 200, `[]`)), sessReq("GET", path+"?session=other", "")),
		sessSc("sessions_instructors_id_not_a_uuid_is_403", sessUp(sessAuth, sessRPC("can_edit_session", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"not-a-uuid\""}`)), sessReq("GET", "/api/sessions/not-a-uuid/instructors", "")),
		sessRefreshScenario("sessions_instructors_internal_refresh_sets_no_cookies", sessUp(sessCanEdit(true), sessRPC("session_instructor_roster", 200, `[]`)), get),
	}
	list = append(list, sessEditGateScenarios("sessions_instructors", get, sessAnon("GET", path, ""))...)
	list = append(list, sessRPCFailures("sessions_instructors_roster", "session_instructor_roster", get)...)
	return list
}

func sessLinkableScenarios() []Scenario {
	path := "/api/sessions/" + sessSID + "/linkable-profiles"
	get := func(query string) Request { return sessReq("GET", path+query, "") }
	allowed := sessUp(sessAuth, sessCanEdit(true))
	search := sessSearchEcho
	list := []Scenario{
		sessSc("sessions_linkable_success", sessUp(allowed, search), get("?q=pat")),
		sessSc("sessions_linkable_no_match", sessUp(allowed, sessRPC("search_linkable_part_time_profiles", 200, `[]`)), get("?q=nobody")),
		sessSc("sessions_linkable_upstream_null_is_empty_list", sessUp(allowed, sessRPC("search_linkable_part_time_profiles", 200, `null`)), get("?q=pat")),
		sessSc("sessions_linkable_no_query_still_calls_search", sessUp(allowed, search), get("")),
		sessSc("sessions_linkable_blank_query_trimmed", sessUp(allowed, search), get("?q=%20%20")),
		sessSc("sessions_linkable_query_padded_trimmed", sessUp(allowed, search), get("?q=%20pat%20")),
		sessSc("sessions_linkable_first_q_wins", sessUp(allowed, search), get("?q=pat&q=other")),
		sessSc("sessions_linkable_unicode_and_wildcards_forwarded", sessUp(allowed, search), get("?q=%C3%A9%25_%5C")),
		sessSc("sessions_linkable_limit_parameter_ignored", sessUp(allowed, search), get("?q=pat&limit=500")),
		sessSc("sessions_linkable_long_query_not_limited", sessUp(allowed, search), get("?q="+strings.Repeat("a", 8192))),
		sessSc("sessions_linkable_extra_profile_columns_passed_through", sessUp(allowed, sessRPC("search_linkable_part_time_profiles", 200, `[{"id":"`+sessAcctID+`","first_name":"Pat","last_name":"Parttime","email":"pat@example.test","phone":"555-0100"}]`)), get("?q=pat")),
		sessRefreshScenario("sessions_linkable_internal_refresh_sets_no_cookies", sessUp(sessCanEdit(true), search), get("?q=pat")),
	}
	list = append(list, sessEditGateScenarios("sessions_linkable", get("?q=pat"), sessAnon("GET", path+"?q=pat", ""))...)
	list = append(list, sessRPCFailures("sessions_linkable_search", "search_linkable_part_time_profiles", get("?q=pat"))...)
	return list
}

func sessAssignmentListScenarios() []Scenario {
	path := "/api/sessions/" + sessSID + "/instructor-assignments"
	get := sessReq("GET", path, "")
	allowed := sessUp(sessAuth, sessCanEdit(true))
	accounts := `[{"id":"` + sessAsgID + `","name":"Instructor One","account_id":"` + sessAcctID + `","account":` + sessLinkedAccount + `},` +
		`{"id":"` + sessAsg2ID + `","name":"Instructor Two","account_id":null,"account":null}]`
	list := []Scenario{
		sessSc("sessions_assignments_list_success", sessUp(allowed, sessRPC("instructor_assignment_accounts", 200, accounts)), get),
		sessSc("sessions_assignments_list_empty", sessUp(allowed, sessRPC("instructor_assignment_accounts", 200, `[]`)), get),
		sessSc("sessions_assignments_list_upstream_null_is_empty_list", sessUp(allowed, sessRPC("instructor_assignment_accounts", 200, `null`)), get),
		sessSc("sessions_assignments_list_query_string_ignored", sessUp(allowed, sessRPC("instructor_assignment_accounts", 200, `[]`)), sessReq("GET", path+"?account_id=x", "")),
		sessRefreshScenario("sessions_assignments_list_internal_refresh_sets_no_cookies", sessUp(sessCanEdit(true), sessRPC("instructor_assignment_accounts", 200, `[]`)), get),
	}
	list = append(list, sessEditGateScenarios("sessions_assignments_list", get, sessAnon("GET", path, ""))...)
	list = append(list, sessRPCFailures("sessions_assignments_list", "instructor_assignment_accounts", get)...)
	return list
}

func sessAssignmentLinkScenarios() []Scenario {
	path := "/api/sessions/" + sessSID + "/instructor-assignments/" + sessAsgID
	patch := func(body string) Request { return sessReq("PATCH", path, body) }
	allowed := sessUp(sessAuth, sessCanEdit(true))
	link := sessLinkEcho
	unlink := sessLinkEcho
	linkBody := `{"account_id":"` + sessAcctID + `"}`
	sized := func(name string, n int) Scenario {
		s := sessSc(name, sessUp(allowed, unlink), patch(""))
		s.Request.Body = sessPad(`{"account_id":null,"pad":"`, `"}`, n)
		s.Request.WantBodyLen = n
		return s
	}

	list := []Scenario{
		sessSc("sessions_assignments_link_success", sessUp(allowed, link), patch(linkBody)),
		sessSc("sessions_assignments_link_unlink_with_null", sessUp(allowed, unlink), patch(`{"account_id":null}`)),
		sessSc("sessions_assignments_link_missing_account_id_unlinks", sessUp(allowed, unlink), patch(`{}`)),
		sessSc("sessions_assignments_link_unknown_fields_ignored", sessUp(allowed, link), patch(`{"account_id":"`+sessAcctID+`","name":"Renamed","active":false}`)),
		sessSc("sessions_assignments_link_trailing_data_ignored", sessUp(allowed, link), patch(linkBody+` {"account_id":null}`)),
		sessSc("sessions_assignments_link_form_content_type_still_parsed", sessUp(allowed, link), withSessHeader(patch(linkBody), "Content-Type", "text/plain")),
		sessSc("sessions_assignments_link_account_not_a_uuid_forwarded", sessUp(allowed, sessRPC("link_session_instructor_assignment", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"abc\""}`)), patch(`{"account_id":"abc"}`)),
		sessSc("sessions_assignments_link_account_not_part_time", sessUp(allowed, sessRPC("link_session_instructor_assignment", 400, `{"code":"23514","message":"Instructor links require a part-time account"}`)), patch(linkBody)),
		sessSc("sessions_assignments_link_assignment_from_another_session", sessUp(allowed, sessRPC("link_session_instructor_assignment", 400, `{"code":"23514","message":"Select a session instructor for this column first"}`)), patch(linkBody)),
		sessSc("sessions_assignments_link_assignment_id_not_a_uuid", sessUp(allowed, sessRPC("link_session_instructor_assignment", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"not-a-uuid\""}`)), sessReq("PATCH", "/api/sessions/"+sessSID+"/instructor-assignments/not-a-uuid", linkBody)),
		sessSc("sessions_assignments_link_function_returns_no_rows", sessUp(allowed, sessRPC("link_session_instructor_assignment", 200, `[]`)), patch(linkBody)),
		sessSc("sessions_assignments_link_function_returns_null_is_empty_list", sessUp(allowed, sessRPC("link_session_instructor_assignment", 200, `null`)), patch(linkBody)),
		sessSc("sessions_assignments_link_not_permitted_beats_invalid_body", sessUp(sessAuth, sessCanEdit(false)), patch(`{"account_id":`)),
		// Body errors come after authentication and the permission check.
		sessSc("sessions_assignments_link_invalid_json", allowed, patch(`{"account_id":`)),
		sessSc("sessions_assignments_link_empty_body", allowed, patch("")),
		sessSc("sessions_assignments_link_json_array", allowed, patch(`[]`)),
		sessSc("sessions_assignments_link_json_null_unlinks", sessUp(allowed, unlink), patch(`null`)),
		sessSc("sessions_assignments_link_account_id_wrong_type", allowed, patch(`{"account_id":42}`)),
		sessSc("sessions_assignments_link_account_id_object", allowed, patch(`{"account_id":{"id":"`+sessAcctID+`"}}`)),
		sessSc("sessions_assignments_link_invalid_json_without_credentials_is_401", noUpstream, sessAnon("PATCH", path, `{"account_id":`)),
		// 4 KiB limit on the body.
		sized("sessions_assignments_link_body_4095", 4095),
		sized("sessions_assignments_link_body_4096", 4096),
		sized("sessions_assignments_link_body_4097", 4097),
		sized("sessions_assignments_link_body_8192", 8192),
		sessRefreshScenario("sessions_assignments_link_internal_refresh_sets_no_cookies", sessUp(sessCanEdit(true), link), patch(linkBody)),
	}
	list = append(list, sessEditGateScenarios("sessions_assignments_link", patch(linkBody), sessAnon("PATCH", path, linkBody))...)
	list = append(list, sessRPCFailures("sessions_assignments_link", "link_session_instructor_assignment", patch(linkBody))...)
	return list
}
