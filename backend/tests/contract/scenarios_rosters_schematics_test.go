package contract

import (
	"fmt"
	"net/url"
	"strings"
)

// Schematics: GET /api/schematics, GET /api/schematics/{sessionId} and
// PUT /api/schematics/{sessionId}.

const rsSchematicData = `{"data":{"assignments":[{"id":"` + rsAssign1 + `","name":"Inez Instructor","classes":[{"code":"C100","level":"Level 3","start_time":"18:00","end_time":"18:30"},{"code":"C200","level":"Level 5","start_time":"18:30","end_time":"19:00"}]}],"instructors":["Inez Instructor"],"note":"Café <b>&</b>"}}`

func rsSchematicScenarios() []Scenario {
	var list []Scenario
	listReq := func(q string) Request { return rsGet("/api/schematics" + q) }
	one := func(session string) Request { return rsGet("/api/schematics/" + session) }
	put := func(session, body string) Request { return rsBody("PUT", "/api/schematics/"+session, body) }

	// ---- GET /api/schematics ----
	for _, user := range rsCallers {
		list = append(list, rsSc("sc_list_"+user, user, nil, listReq("")))
	}
	ids := func(parts ...string) string { return "?sessionIds=" + url.QueryEscape(strings.Join(parts, ",")) }
	var many []string
	for i := 0; i < 100; i++ {
		many = append(many, fmt.Sprintf("00000000-0000-4000-8000-%012d", 7000+i))
	}
	list = append(list,
		rsSc("sc_list_filtered_by_session_ids", "owner", nil, listReq(ids(rsSession1, rsSession2))),
		rsSc("sc_list_other_account_filtered", "owner2", nil, listReq(ids(rsSession1, rsSession2))),
		rsSc("sc_list_single_session_id", "owner", nil, listReq(ids(rsSession1))),
		rsSc("sc_list_unreadable_session_is_omitted", "owner", nil, listReq(ids(rsSession2))),
		rsSc("sc_list_unknown_session_is_empty", "owner", nil, listReq(ids(rsUnknown))),
		rsSc("sc_list_ids_trimmed_and_blanks_dropped", "owner", nil, listReq("?sessionIds="+url.QueryEscape(" "+rsSession1+" , ,,"+rsSession2+" "))),
		rsSc("sc_list_empty_session_ids_means_no_filter", "owner", nil, listReq("?sessionIds=")),
		rsSc("sc_list_whitespace_session_ids_means_no_filter", "owner", nil, listReq("?sessionIds=%20%20")),
		rsSc("sc_list_only_commas_means_no_filter", "owner", nil, listReq("?sessionIds=,,")),
		rsSc("sc_list_session_id_not_uuid_refused_upstream", "owner", nil, listReq(ids(rsSession1, "not-a-uuid"))),
		rsSc("sc_list_repeated_param_uses_first", "owner", nil, listReq("?sessionIds="+rsSession1+"&sessionIds="+rsSession2)),
		rsSc("sc_list_singular_param_is_not_read", "owner", nil, listReq("?sessionId="+rsSession2)),
		rsSc("sc_list_duplicate_ids", "owner", nil, listReq(ids(rsSession1, rsSession1))),
		rsSc("sc_list_100_ids", "owner", nil, listReq(ids(many...))),
		rsSc("sc_list_upstream_null", "owner", rsRaw("GET", "/rest/v1/schematics", 200, `null`), listReq("")),
		rsSc("sc_list_upstream_empty", "owner", rsRaw("GET", "/rest/v1/schematics", 200, `[]`), listReq("")),
		rsSc("sc_list_extra_upstream_columns_dropped", "owner", rsRaw("GET", "/rest/v1/schematics", 200,
			`[{"session_id":"`+rsSession1+`","data":{"a":1},"created_by":"someone","updated_at":"2026-03-05T10:00:00+00:00"}]`), listReq("")),
		rsSc("sc_list_data_wrong_type_is_400", "owner", rsRaw("GET", "/rest/v1/schematics", 200,
			`[{"session_id":"`+rsSession1+`","data":[1,2]}]`), listReq("")),
		rsSc("sc_list_data_null_stays_null", "owner", rsRaw("GET", "/rest/v1/schematics", 200,
			`[{"session_id":"`+rsSession1+`","data":null}]`), listReq("")),
		rsSc("sc_list_order_is_the_upstream_order", "owner", rsRaw("GET", "/rest/v1/schematics", 200,
			`[{"session_id":"`+rsSession2+`","data":{"n":2}},{"session_id":"`+rsSession1+`","data":{"n":1}}]`), listReq("")),
	)
	list = append(list, rsAuthFailures("sc_list", listReq(""))...)
	list = append(list, rsRefreshScenarios("sc_list", "owner", listReq(""))...)
	list = append(list, rsUpstreamFailures("sc_list", "owner", listReq(""), "GET", "/rest/v1/schematics", "schematics")...)
	list = append(list, rsWrongVerb("sc_list_wrong_verb_post", "POST", "/api/schematics"),
		rsWrongVerb("sc_list_wrong_verb_put", "PUT", "/api/schematics"),
		rsWrongVerb("sc_list_wrong_verb_delete", "DELETE", "/api/schematics"))

	// ---- GET /api/schematics/{sessionId} ----
	for _, user := range rsCallers {
		list = append(list, rsSc("sc_get_"+user, user, nil, one(rsSession1)))
	}
	list = append(list,
		rsSc("sc_get_other_account_own_session", "owner2", nil, one(rsSession2)),
		rsSc("sc_get_unknown_session_is_null", "owner", nil, one(rsUnknown)),
		rsSc("sc_get_session_without_schematic_is_null", "owner", func(w *rsWorld) { w.schematics = nil }, one(rsSession1)),
		rsSc("sc_get_session_id_not_uuid_is_400", "owner", nil, one("not-a-uuid")),
		rsSc("sc_get_query_parameters_ignored", "owner", nil, rsGet("/api/schematics/"+rsSession1+"?sessionIds="+rsSession2)),
		rsSc("sc_get_upstream_returns_two_rows_first_wins", "owner", rsRaw("GET", "/rest/v1/schematics", 200,
			`[{"session_id":"`+rsSession1+`","data":{"n":1}},{"session_id":"`+rsSession1+`","data":{"n":2}}]`), one(rsSession1)),
		rsSc("sc_get_upstream_null_is_null", "owner", rsRaw("GET", "/rest/v1/schematics", 200, `null`), one(rsSession1)),
		rsSc("sc_get_encoded_slash_in_session_id_is_not_routed", "owner", nil, rsGet("/api/schematics/a%2Fb")),
		rsSteps(rsSc("sc_get_after_put_shows_saved_data", "owner", nil, one(rsSession1)),
			rsStep("owner", put(rsSession1, `{"data":{"saved":true}}`), 200)),
	)
	list = append(list, rsAuthFailures("sc_get", one(rsSession1))...)
	list = append(list, rsRefreshScenarios("sc_get", "owner", one(rsSession1))...)
	list = append(list, rsUpstreamFailures("sc_get", "owner", one(rsSession1), "GET", "/rest/v1/schematics", "schematics")...)
	list = append(list, rsWrongVerb("sc_get_wrong_verb_post", "POST", "/api/schematics/"+rsSession1),
		rsWrongVerb("sc_get_wrong_verb_delete", "DELETE", "/api/schematics/"+rsSession1),
		rsWrongVerb("sc_get_wrong_verb_patch", "PATCH", "/api/schematics/"+rsSession1))

	// ---- PUT /api/schematics/{sessionId} ----
	std := put(rsSession1, rsSchematicData)
	for _, user := range rsCallers {
		list = append(list, rsSc("sc_put_"+user, user, nil, std))
	}
	list = append(list,
		rsSc("sc_put_other_account_own_session", "owner2", nil, put(rsSession2, `{"data":{"assignments":[]}}`)),
		rsSc("sc_put_unknown_session_is_403", "owner", nil, put(rsUnknown, `{"data":{}}`)),
		rsSc("sc_put_session_id_not_uuid_is_400", "owner", nil, put("not-a-uuid", `{"data":{}}`)),
		rsSc("sc_put_new_schematic_for_session_without_one", "owner", func(w *rsWorld) { w.schematics = nil }, std),
		rsSc("sc_put_empty_data_object", "owner", nil, put(rsSession1, `{"data":{}}`)),
		rsSc("sc_put_data_without_assignments", "owner", nil, put(rsSession1, `{"data":{"anything":["goes",1,true,null]}}`)),
		rsSc("sc_put_data_missing_sends_null_upstream_and_is_refused", "owner", nil, put(rsSession1, `{}`)),
		rsSc("sc_put_data_null_sends_null_upstream_and_is_refused", "owner", nil, put(rsSession1, `{"data":null}`)),
		rsSc("sc_put_numbers_are_floats", "owner", nil, put(rsSession1, `{"data":{"big":12345678901234567890,"small":1e-7,"exp":1e21,"int":42,"neg":-0.5}}`)),
		rsSc("sc_put_html_is_escaped_in_the_echo", "owner", nil, put(rsSession1, `{"data":{"t":"<script>&'\"</script>","u":" "}}`)),
		rsSc("sc_put_unknown_top_level_fields_ignored", "owner", nil, put(rsSession1, `{"data":{"a":1},"session_id":"`+rsSession2+`","version":3}`)),
		rsSc("sc_put_trailing_data_ignored", "owner", nil, put(rsSession1, `{"data":{"a":1}} extra`)),
		rsSc("sc_put_content_type_not_required", "owner", nil, Request{Method: "PUT", Path: "/api/schematics/" + rsSession1, Body: `{"data":{"a":1}}`}),
		rsSc("sc_put_assignment_id_not_uuid_is_400", "owner", nil, put(rsSession1, `{"data":{"assignments":[{"id":"nope","classes":[]}]}}`)),
		rsSc("sc_put_removed_instructor_is_409", "owner", nil, put(rsSession1, `{"data":{"assignments":[{"id":"`+rsAssign1+`","instructor_id":"`+rsRemovedIns+`","classes":[]}]}}`)),
		rsSteps(rsSc("sc_put_replay_is_idempotent", "owner", nil, std), rsStep("owner", std, 200)),
		rsSteps(rsSc("sc_put_last_write_wins_without_version_check", "owner", nil, put(rsSession1, `{"data":{"writer":"second"}}`)),
			rsStep("owner", put(rsSession1, `{"data":{"writer":"first"}}`), 200)),
		rsSteps(rsSc("sc_put_version_field_is_not_a_conflict_guard", "owner", nil, put(rsSession1, `{"data":{"n":2},"version":1,"updated_at":"2000-01-01T00:00:00Z"}`)),
			rsStep("owner", put(rsSession1, `{"data":{"n":1}}`), 200)),
		// validation
		rsSc("sc_put_invalid_json", "owner", nil, put(rsSession1, `{"data":`)),
		rsSc("sc_put_empty_body", "owner", nil, put(rsSession1, ``)),
		rsSc("sc_put_json_null_body_sends_null_upstream_and_is_refused", "owner", nil, put(rsSession1, `null`)),
		rsSc("sc_put_json_array_body", "owner", nil, put(rsSession1, `[]`)),
		rsSc("sc_put_data_is_array", "owner", nil, put(rsSession1, `{"data":[1,2]}`)),
		rsSc("sc_put_data_is_string", "owner", nil, put(rsSession1, `{"data":"text"}`)),
		rsSc("sc_put_data_is_number", "owner", nil, put(rsSession1, `{"data":7}`)),
		// upstream refusals (message mapping)
		rsSc("sc_put_removed_instructor_message_passes_as_409", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 400,
			`{"code":"23514","details":null,"hint":null,"message":"Instructor was removed. Reload the session."}`), std),
		rsSc("sc_put_removed_instructor_message_wins_over_status", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 503,
			`{"message":"Instructor was removed. Reload the session."}`), std),
		rsSc("sc_put_database_text_is_hidden", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 409,
			`{"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"instructor_classes_pkey\""}`), std),
		rsSc("sc_put_unauthorized_status_message", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 401,
			`{"code":"PGRST301","details":null,"hint":null,"message":"JWT expired"}`), std),
		rsSc("sc_put_forbidden_status_message", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 403,
			`{"code":"42501","details":null,"hint":null,"message":"Session editing denied"}`), std),
		rsSc("sc_put_html_error_is_400", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 502, `<html>bad gateway</html>`), std),
		rsSc("sc_put_service_unavailable_is_400", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 503, `{"message":"service temporarily unavailable"}`), std),
		rsSc("sc_put_rpc_missing_is_400", "owner", rsRaw("POST", "/rest/v1/rpc/save_instructor_schematic", 404,
			`{"code":"PGRST202","details":null,"hint":null,"message":"Could not find the function public.save_instructor_schematic(p_data, p_session) in the schema cache"}`), std),
		rsPorted(rsSc("sc_put_connection_dropped_is_503", "owner", rsDropMut("POST", "/rest/v1/rpc/save_instructor_schematic"), std)),
	)
	// size: the handler reads the body with no limit
	const head = `{"data":{"pad":"`
	const tail = `"}}`
	padded := func(n int) Request { return put(rsSession1, head+rsPad(n)+tail) }
	echoPrefix := `{"schematic":{"session_id":"` + rsSession1 + `","data":{"pad":"`
	echoSuffix := `"}}}` + "\n"
	for _, c := range []struct {
		name string
		n    int
	}{{"sc_put_body_just_over_1mib_accepted", rsMiB - len(head) - len(tail) + 1}, {"sc_put_body_4mib_accepted", 4 * rsMiB}, {"sc_put_body_20mib_accepted", 20 * rsMiB}} {
		s := rsSc(c.name, "owner", nil, padded(c.n))
		s.Gen = []Gen{rsEchoGen}
		s.Rules = map[string]GenRule{"echo": rsEchoRule(echoPrefix, echoSuffix, len(echoPrefix)+c.n+len(echoSuffix))}
		list = append(list, s)
	}
	list = append(list, rsAuthFailures("sc_put", std)...)
	list = append(list, rsBodyAuthFailures("sc_put", "PUT", "/api/schematics/"+rsSession1)...)
	list = append(list, rsRefreshScenarios("sc_put", "owner", std)...)
	list = append(list, rsWrongVerb("sc_put_wrong_verb_post", "POST", "/api/schematics/"+rsSession1))
	return list
}
