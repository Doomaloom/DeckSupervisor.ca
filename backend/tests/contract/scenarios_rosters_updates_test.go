package contract

import (
	"fmt"
	"strings"
)

// Roster print updates and roster hashes:
// GET /api/sessions/{sessionId}/print-updates,
// POST /api/sessions/{sessionId}/print-updates/resolve and
// POST /api/sessions/{sessionId}/roster-hashes.

// rsRev1 and rsRev2 are the deterministic revisions the model gives the two
// seeded print updates of session 1 (classes C100 and C200).
const (
	rsRev1 = "00000000-0000-4000-8000-000000900001"
	rsRev2 = "00000000-0000-4000-8000-000000900002"
	rsRev3 = "00000000-0000-4000-8000-000000900003"
)

func rsPrintPath(session, suffix string) string {
	return "/api/sessions/" + session + "/" + suffix
}

func rsResolveBody(pairs ...string) string {
	var items []string
	for i := 0; i+1 < len(pairs); i += 2 {
		items = append(items, `{"code":"`+pairs[i]+`","revision":"`+pairs[i+1]+`"}`)
	}
	return `{"updates":[` + strings.Join(items, ",") + `]}`
}

func rsPrintUpdateScenarios() []Scenario {
	var list []Scenario
	get := func(session string) Request { return rsGet(rsPrintPath(session, "print-updates")) }
	resolve := func(session, body string) Request {
		return rsBody("POST", rsPrintPath(session, "print-updates/resolve"), body)
	}

	// ---- GET print-updates ----
	for _, user := range rsCallers {
		list = append(list, rsSc("pu_get_"+user, user, nil, get(rsSession1)))
	}
	list = append(list,
		rsSc("pu_get_owner2_own_session", "owner2", nil, get(rsSession2)),
		rsSc("pu_get_unknown_session_is_403", "owner", nil, get(rsUnknown)),
		rsSc("pu_get_session_id_not_uuid_is_400", "owner", nil, get("not-a-uuid")),
		rsSc("pu_get_no_updates_is_empty_list", "owner", func(w *rsWorld) { w.updates = nil }, get(rsSession1)),
		rsSc("pu_get_upstream_null_is_empty_list", "owner", rsRaw("GET", "/rest/v1/roster_print_updates", 200, `null`), get(rsSession1)),
		rsSc("pu_get_query_parameters_ignored", "owner", nil, rsGet(rsPrintPath(rsSession1, "print-updates?code=C200&limit=1"))),
		rsSc("pu_get_can_read_answers_null_is_403", "owner", rsRaw("POST", "/rest/v1/rpc/can_read_session", 200, `null`), get(rsSession1)),
		rsSc("pu_get_updates_ordered_by_change_time_then_code", "owner", func(w *rsWorld) {
			w.updates = nil
			w.seedUpdate(rsSession1, "C300", rsNameHash("class C300 roster"))
			w.seedUpdate(rsSession1, "C100", rsNameHash("class C100 roster"))
			w.seedUpdate(rsSession1, "C200", rsNameHash("class C200 roster"))
		}, get(rsSession1)),
		rsSteps(rsSc("pu_get_after_roster_upload_shows_changed_class", "owner", func(w *rsWorld) { w.updates = nil }, get(rsSession1)),
			rsStep("owner", rsBody("POST", rsPrintPath(rsSession1, "roster-hashes"), rsHashBody(rsClassJSON("C100", "Swimmer One;Swimmer Two"), rsClassJSON("C200", "Swimmer Three"), rsClassJSON("C300", "Swimmer Four"))), 200)),
	)
	list = append(list, rsAuthFailures("pu_get", get(rsSession1))...)
	list = append(list, rsRefreshScenarios("pu_get", "owner", get(rsSession1))...)
	list = append(list, rsUpstreamFailures("pu_get_access_check", "owner", get(rsSession1), "POST", "/rest/v1/rpc/can_read_session", "can_read_session")...)
	list = append(list, rsUpstreamFailures("pu_get_rows", "owner", get(rsSession1), "GET", "/rest/v1/roster_print_updates", "roster_print_updates")...)
	list = append(list, rsWrongVerb("pu_get_wrong_verb_post", "POST", rsPrintPath(rsSession1, "print-updates")),
		rsWrongVerb("pu_get_wrong_verb_put", "PUT", rsPrintPath(rsSession1, "print-updates")),
		rsWrongVerb("pu_get_wrong_verb_delete", "DELETE", rsPrintPath(rsSession1, "print-updates")))

	// ---- POST print-updates/resolve ----
	one := resolve(rsSession1, rsResolveBody("C100", rsRev1))
	for _, user := range rsCallers {
		list = append(list, rsSc("pu_resolve_"+user, user, nil, one))
	}
	list = append(list,
		rsSc("pu_resolve_both_classes", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev1, "C200", rsRev2))),
		rsSc("pu_resolve_order_of_request_does_not_matter", "owner", nil, resolve(rsSession1, rsResolveBody("C200", rsRev2, "C100", rsRev1))),
		rsSc("pu_resolve_duplicate_entries_remove_once", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev1, "C100", rsRev1))),
		rsSc("pu_resolve_stale_revision_removes_nothing", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev2))),
		rsSc("pu_resolve_unknown_code_removes_nothing", "owner", nil, resolve(rsSession1, rsResolveBody("C999", rsRev1))),
		rsSc("pu_resolve_mixed_valid_and_stale", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev1, "C200", rsRev1))),
		rsSc("pu_resolve_revision_of_another_session_removes_nothing", "owner", nil, resolve(rsSession1, rsResolveBody("C900", rsRev3))),
		rsSc("pu_resolve_empty_revision_removes_nothing", "owner", nil, resolve(rsSession1, rsResolveBody("C100", ""))),
		rsSc("pu_resolve_missing_revision_field_removes_nothing", "owner", nil, resolve(rsSession1, `{"updates":[{"code":"C100"}]}`)),
		rsSc("pu_resolve_extra_fields_ignored", "owner", nil, resolve(rsSession1, `{"updates":[{"code":"C100","revision":"`+rsRev1+`","extra":1}],"other":true}`)),
		rsSc("pu_resolve_trailing_data_ignored", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev1)+` trailing`)),
		rsSc("pu_resolve_unknown_session_is_403", "owner", nil, resolve(rsUnknown, rsResolveBody("C100", rsRev1))),
		rsSc("pu_resolve_session_id_not_uuid_is_400", "owner", nil, resolve("not-a-uuid", rsResolveBody("C100", rsRev1))),
		rsSc("pu_resolve_upstream_null_is_empty_list", "owner", rsRaw("POST", "/rest/v1/rpc/resolve_roster_print_updates", 200, `null`), one),
		rsSc("pu_resolve_upstream_wrong_shape_is_500", "owner", rsRaw("POST", "/rest/v1/rpc/resolve_roster_print_updates", 200, `{"removed":1}`), one),
		rsSteps(rsSc("pu_resolve_replay_removes_nothing", "owner", nil, one), rsStep("owner", one, 200)),
		rsSteps(rsSc("pu_resolve_then_get_shows_remaining", "owner", nil, get(rsSession1)), rsStep("owner", one, 200)),
		rsSteps(rsSc("pu_resolve_new_upload_issues_new_revision", "owner", nil, resolve(rsSession1, rsResolveBody("C100", rsRev1))),
			rsStep("owner", rsBody("POST", rsPrintPath(rsSession1, "roster-hashes"), rsHashBody(rsClassJSON("C100", "Swimmer Changed"), rsClassJSON("C200", "Swimmer Three"), rsClassJSON("C300", "Swimmer Four"))), 200)),
		// validation: every decode problem and an empty list is the same 400
		rsSc("pu_resolve_empty_updates_list", "owner", nil, resolve(rsSession1, `{"updates":[]}`)),
		rsSc("pu_resolve_updates_null", "owner", nil, resolve(rsSession1, `{"updates":null}`)),
		rsSc("pu_resolve_updates_missing", "owner", nil, resolve(rsSession1, `{}`)),
		rsSc("pu_resolve_invalid_json", "owner", nil, resolve(rsSession1, `{"updates":[`)),
		rsSc("pu_resolve_empty_body", "owner", nil, resolve(rsSession1, ``)),
		rsSc("pu_resolve_json_null_body", "owner", nil, resolve(rsSession1, `null`)),
		rsSc("pu_resolve_json_array_body", "owner", nil, resolve(rsSession1, `[]`)),
		rsSc("pu_resolve_updates_wrong_type", "owner", nil, resolve(rsSession1, `{"updates":"C100"}`)),
		rsSc("pu_resolve_revision_wrong_type", "owner", nil, resolve(rsSession1, `{"updates":[{"code":"C100","revision":1}]}`)),
		rsSc("pu_resolve_code_wrong_type", "owner", nil, resolve(rsSession1, `{"updates":[{"code":["C100"],"revision":"`+rsRev1+`"}]}`)),
		rsSc("pu_resolve_entry_null_is_empty_entry", "owner", nil, resolve(rsSession1, `{"updates":[null]}`)),
		rsSc("pu_resolve_content_type_not_required", "owner", nil, Request{Method: "POST", Path: rsPrintPath(rsSession1, "print-updates/resolve"), Body: rsResolveBody("C100", rsRev1)}),
	)
	// size: the body is limited to 1 MiB (1048576 bytes)
	pad := func(total int) Request {
		head, tail := `{"updates":[{"code":"C100","revision":"`, `"}]}`
		r := resolve(rsSession1, head+rsPad(total-len(head)-len(tail))+tail)
		r.WantBodyLen = total
		return r
	}
	list = append(list,
		rsSc("pu_resolve_body_1mib_minus_1_accepted", "owner", nil, pad(rsMiB-1)),
		rsSc("pu_resolve_body_1mib_accepted", "owner", nil, pad(rsMiB)),
		rsSc("pu_resolve_body_1mib_plus_1_refused", "owner", nil, pad(rsMiB+1)),
		rsSc("pu_resolve_body_4mib_refused", "owner", nil, pad(4*rsMiB)),
	)
	list = append(list, rsAuthFailures("pu_resolve", one)...)
	list = append(list, rsBodyAuthFailures("pu_resolve", "POST", rsPrintPath(rsSession1, "print-updates/resolve"))...)
	list = append(list, rsRefreshScenarios("pu_resolve", "owner", one)...)
	list = append(list, rsUpstreamFailures("pu_resolve", "owner", one, "POST", "/rest/v1/rpc/resolve_roster_print_updates", "resolve_roster_print_updates")...)
	list = append(list, rsWrongVerb("pu_resolve_wrong_verb_get", "GET", rsPrintPath(rsSession1, "print-updates/resolve")),
		rsWrongVerb("pu_resolve_wrong_verb_put", "PUT", rsPrintPath(rsSession1, "print-updates/resolve")),
		rsWrongVerb("pu_resolve_wrong_verb_delete", "DELETE", rsPrintPath(rsSession1, "print-updates/resolve")))
	return list
}

// ---- roster hashes ----

// rsClassJSON builds one class with the given students ("a;b;c", names are
// synthetic). Student fields beyond the name are fixed synthetic values.
func rsClassJSON(code, names string) string {
	var students []string
	if names != "" {
		for i, n := range strings.Split(names, ";") {
			students = append(students, fmt.Sprintf(`{"name":%q,"phone":"555-01%02d","age":"%d","level":"Level 2","waitlist":false}`, n, i, 6+i))
		}
	}
	return `{"code":"` + code + `","serviceName":"Swim Kids","day":"Monday","time":"6:00 PM","location":"Lakeview Pool","schedule":"Jan 5 - Mar 30","instructor":"Inez Instructor","students":[` + strings.Join(students, ",") + `]}`
}

func rsHashBody(classes ...string) string { return `{"classes":[` + strings.Join(classes, ",") + `]}` }

func rsHashScenarios() []Scenario {
	var list []Scenario
	post := func(session, body string) Request {
		return rsBody("POST", rsPrintPath(session, "roster-hashes"), body)
	}
	std := post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One;Swimmer Two"), rsClassJSON("C200", "Swimmer Three")))
	fresh := func(w *rsWorld) { w.hashes, w.updates = nil, nil }
	for _, user := range rsCallers {
		list = append(list, rsSc("rh_post_"+user, user, nil, std))
	}
	one := func(body string) Request { return post(rsSession1, rsHashBody(body)) }
	list = append(list,
		rsSc("rh_first_upload_creates_no_print_updates", "owner", fresh, std),
		rsSc("rh_first_upload_other_account_session", "owner2", nil, post(rsSession2, rsHashBody(rsClassJSON("C900", "Swimmer Nine")))),
		rsSc("rh_missing_classes_get_the_empty_roster_hash", "owner", nil, one(rsClassJSON("C100", "Swimmer One"))),
		rsSc("rh_empty_class_list_empties_every_class", "owner", nil, post(rsSession1, `{"classes":[]}`)),
		rsSc("rh_new_class_after_first_upload_is_a_print_update", "owner", nil, post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One"), rsClassJSON("C500", "Swimmer Five")))),
		// hash definition: normalised fields, sorted rows, duplicates kept
		rsSc("rh_hash_student_order_does_not_matter_a", "owner", fresh, one(rsClassJSON("C100", "Swimmer One;Swimmer Two"))),
		rsSc("rh_hash_student_order_does_not_matter_b_same_hash", "owner", fresh, post(rsSession1, rsHashBody(
			`{"code":"C100","serviceName":"Swim Kids","day":"Monday","time":"6:00 PM","location":"Lakeview Pool","schedule":"Jan 5 - Mar 30","instructor":"Inez Instructor","students":[`+
				`{"name":"Swimmer Two","phone":"555-0101","age":"7","level":"Level 2","waitlist":false},{"name":"Swimmer One","phone":"555-0100","age":"6","level":"Level 2","waitlist":false}]}`))),
		rsSc("rh_hash_case_and_whitespace_are_normalised_same_hash", "owner", fresh, post(rsSession1, rsHashBody(
			`{"code":"C100","serviceName":"Swim Kids","day":"Monday","time":"6:00 PM","location":"Lakeview Pool","schedule":"Jan 5 - Mar 30","instructor":"Inez Instructor","students":[`+
				`{"name":"  SWIMMER   one ","phone":"555-0100 ","age":" 6","level":"LEVEL  2","waitlist":false},{"name":"swimmer two","phone":"555-0101","age":"7","level":"level 2","waitlist":false}]}`))),
		rsSc("rh_hash_waitlist_changes_the_hash", "owner", fresh, post(rsSession1, rsHashBody(
			`{"code":"C100","students":[{"name":"Swimmer One","phone":"555-0100","age":"6","level":"Level 2","waitlist":true}]}`))),
		rsSc("rh_hash_waitlist_false_baseline", "owner", fresh, post(rsSession1, rsHashBody(
			`{"code":"C100","students":[{"name":"Swimmer One","phone":"555-0100","age":"6","level":"Level 2","waitlist":false}]}`))),
		rsSc("rh_hash_duplicate_students_count_twice", "owner", fresh, one(rsClassJSON("C100", "Swimmer One;Swimmer One"))),
		rsSc("rh_hash_single_student_baseline_for_duplicates", "owner", fresh, post(rsSession1, rsHashBody(
			`{"code":"C100","students":[{"name":"Swimmer One","phone":"555-0100","age":"6","level":"Level 2","waitlist":false}]}`))),
		rsSc("rh_hash_empty_students_equals_empty_hash", "owner", fresh, one(rsClassJSON("C100", ""))),
		rsSc("rh_hash_students_null_equals_empty_hash", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100","students":null}`))),
		rsSc("rh_hash_students_missing_equals_empty_hash", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100"}`))),
		rsSc("rh_hash_student_missing_fields_are_empty_strings", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100","students":[{"name":"Swimmer One"}]}`))),
		rsSc("rh_hash_unknown_student_fields_ignored", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100","students":[{"name":"Swimmer One","email":"swimmer@example.test","extra":1}]}`))),
		rsSc("rh_hash_unicode_names", "owner", fresh, one(rsClassJSON("C100", "Zoë Swimmer;Émile Swimmer"))),
		rsSc("rh_class_details_are_forwarded_untrimmed", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100","serviceName":"  Swim Kids  ","day":"Mon","time":"","location":"Lakeview  Pool","schedule":"","instructor":"","students":[]}`))),
		rsSc("rh_class_details_default_to_empty_strings", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"C100"}`))),
		rsSc("rh_class_code_is_trimmed", "owner", fresh, post(rsSession1, rsHashBody(`{"code":"  C100  ","serviceName":"Swim Kids"}`))),
		rsSc("rh_class_details_students_never_forwarded", "owner", fresh, post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One")))),
		// validation
		rsSc("rh_duplicate_class_codes", "owner", nil, post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One"), rsClassJSON("C100", "Swimmer Two")))),
		rsSc("rh_duplicate_class_codes_after_trim", "owner", nil, post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One"), `{"code":" C100"}`))),
		rsSc("rh_blank_class_code", "owner", nil, post(rsSession1, rsHashBody(`{"code":"   "}`))),
		rsSc("rh_missing_class_code", "owner", nil, post(rsSession1, rsHashBody(`{"serviceName":"Swim Kids"}`))),
		rsSc("rh_classes_missing", "owner", nil, post(rsSession1, `{}`)),
		rsSc("rh_classes_null", "owner", nil, post(rsSession1, `{"classes":null}`)),
		rsSc("rh_classes_object", "owner", nil, post(rsSession1, `{"classes":{}}`)),
		rsSc("rh_classes_wrong_element_type", "owner", nil, post(rsSession1, `{"classes":["C100"]}`)),
		rsSc("rh_waitlist_wrong_type", "owner", nil, post(rsSession1, rsHashBody(`{"code":"C100","students":[{"name":"Swimmer One","waitlist":"yes"}]}`))),
		rsSc("rh_student_name_wrong_type", "owner", nil, post(rsSession1, rsHashBody(`{"code":"C100","students":[{"name":7}]}`))),
		rsSc("rh_invalid_json", "owner", nil, post(rsSession1, `{"classes":[`)),
		rsSc("rh_empty_body", "owner", nil, post(rsSession1, ``)),
		rsSc("rh_json_null_body", "owner", nil, post(rsSession1, `null`)),
		rsSc("rh_json_array_body", "owner", nil, post(rsSession1, `[]`)),
		rsSc("rh_unknown_top_level_fields_ignored", "owner", nil, post(rsSession1, `{"classes":[`+rsClassJSON("C100", "Swimmer One")+`],"sessionId":"`+rsSession2+`"}`)),
		rsSc("rh_trailing_data_ignored", "owner", nil, post(rsSession1, rsHashBody(rsClassJSON("C100", "Swimmer One"))+` trailing`)),
		rsSc("rh_path_session_wins_over_body_session", "owner", nil, post(rsSession1, `{"classes":[`+rsClassJSON("C100", "Swimmer One")+`],"session_id":"`+rsSession2+`"}`)),
		rsSc("rh_unknown_session_is_403", "owner", nil, post(rsUnknown, rsHashBody(rsClassJSON("C100", "Swimmer One")))),
		rsSc("rh_session_id_not_uuid_is_400", "owner", nil, post("not-a-uuid", rsHashBody(rsClassJSON("C100", "Swimmer One")))),
		rsSc("rh_upstream_null_is_empty_classes", "owner", rsRaw("POST", "/rest/v1/rpc/sync_roster_class_hashes", 200, `null`), std),
		rsSc("rh_upstream_wrong_shape_is_500", "owner", rsRaw("POST", "/rest/v1/rpc/sync_roster_class_hashes", 200, `{"classes":[]}`), std),
		rsSc("rh_upstream_invalid_hash_check_is_400", "owner", rsRaw("POST", "/rest/v1/rpc/sync_roster_class_hashes", 400,
			`{"code":"23514","details":null,"hint":null,"message":"Invalid roster hashes"}`), std),
		rsSteps(rsSc("rh_replay_same_roster_changes_nothing", "owner", nil, std), rsStep("owner", std, 200)),
		rsSteps(rsSc("rh_second_upload_after_first_reports_change", "owner", fresh, one(rsClassJSON("C100", "Swimmer Changed"))),
			rsStep("owner", std, 200)),
	)
	// size: the body is limited to 16 MiB (16777216 bytes); the padding is a student
	// name, which is hashed and never sent upstream.
	pad := func(total int) Request {
		head, tail := `{"classes":[{"code":"C100","students":[{"name":"`, `"}]}]}`
		r := post(rsSession1, head+rsPad(total-len(head)-len(tail))+tail)
		r.WantBodyLen = total
		return r
	}
	list = append(list,
		rsSc("rh_body_16mib_minus_1_accepted", "owner", nil, pad(16*rsMiB-1)),
		rsSc("rh_body_16mib_accepted", "owner", nil, pad(16*rsMiB)),
		rsSc("rh_body_16mib_plus_1_refused", "owner", nil, pad(16*rsMiB+1)),
	)
	list = append(list, rsAuthFailures("rh", std)...)
	list = append(list, rsBodyAuthFailures("rh", "POST", rsPrintPath(rsSession1, "roster-hashes"))...)
	list = append(list, rsRefreshScenarios("rh", "owner", std)...)
	list = append(list, rsUpstreamFailures("rh", "owner", std, "POST", "/rest/v1/rpc/sync_roster_class_hashes", "sync_roster_class_hashes")...)
	list = append(list, rsWrongVerb("rh_wrong_verb_get", "GET", rsPrintPath(rsSession1, "roster-hashes")),
		rsWrongVerb("rh_wrong_verb_put", "PUT", rsPrintPath(rsSession1, "roster-hashes")),
		rsWrongVerb("rh_wrong_verb_delete", "DELETE", rsPrintPath(rsSession1, "roster-hashes")))
	return list
}
