package contract

import (
	"fmt"
	"net/http"
	"strings"
)

// ---- GET /api/instructor/sessions, GET .../classes, GET and PUT .../plans/{week} ----
//
// The upstream is a small world (newImpWorld) that models what RLS does: each
// synthetic account has its own access token, the fake Auth resolves it, and
// the tables and RPCs answer by caller. Instructor Ivy is linked to two
// classes, Pat Peer to a third; the session owner and an unrelated account have
// no links.

const (
	impInstructorSessionsPath = "/api/instructor/sessions"
)

func impClassesPath(session string) string {
	return impInstructorSessionsPath + "/" + session + "/classes"
}

func impPlanPath(session, class, week string) string {
	return impClassesPath(session) + "/" + class + "/plans/" + week
}

// impIScenario is a scenario for a caller identified by token.
func impIScenario(name, token string, req Request, extra ...func(*Fake)) Scenario {
	s := impSc(name, func(f *Fake) {
		w := newImpWorld()
		w.register(f)
		for _, e := range extra {
			e(f)
		}
	}, req)
	s.Vars = impVarsFor(token)
	return s
}

// impIWith lets a scenario seed the world (for example an existing plan).
func impIWith(name, token string, req Request, seed func(*impWorld), extra ...func(*Fake)) Scenario {
	s := impSc(name, func(f *Fake) {
		w := newImpWorld()
		if seed != nil {
			seed(w)
		}
		w.register(f)
		for _, e := range extra {
			e(f)
		}
	}, req)
	s.Vars = impVarsFor(token)
	return s
}

func impInstructorScenarios() []Scenario {
	var all []Scenario
	all = append(all, impInstructorSessionsScenarios()...)
	all = append(all, impInstructorClassesScenarios()...)
	all = append(all, impInstructorPlanGetScenarios()...)
	all = append(all, impInstructorPlanPutScenarios()...)
	all = append(all, impWrongVerbs("instructor_sessions", impInstructorSessionsPath, false, "POST", "PUT", "DELETE", "PATCH", "HEAD")...)
	all = append(all, impWrongVerbs("instructor_classes", impClassesPath(impSID), false, "POST", "PUT", "DELETE", "PATCH", "HEAD")...)
	all = append(all, impWrongVerbs("instructor_plan", impPlanPath(impSID, impClassID, impWeek), false, "POST", "PATCH", "DELETE", "HEAD")...)
	return all
}

// impInstructorDenials: identity outcomes shared by the four instructor routes
// (the handlers answer 401 "Unauthorized" for every one of them).
func impInstructorDenials(prefix string, req Request) []Scenario {
	anon := req
	anon.Header = map[string]string{}
	for k, v := range req.Header {
		if k != "Cookie" {
			anon.Header[k] = v
		}
	}
	return []Scenario{
		impSc(prefix+"_no_cookies", noUpstream, anon),
		impSc(prefix+"_bearer_header_alone_is_not_accepted", noUpstream, impWithHeader(anon, "Authorization", "Bearer {{VAR:ACCESS}}")),
		impSc(prefix+"_session_refused", providerRefuses, req),
		impSc(prefix+"_auth_outage_is_401", providerOutage, req),
		impWithEnv(impSc(prefix+"_config_missing_is_401", noUpstream, req), "SUPABASE_URL", ""),
	}
}

func impInstructorFailure(prefix string, token string, req Request, extra func(*Fake), method, path string) []Scenario {
	var list []Scenario
	for _, o := range impFailures {
		o := o
		s := impIScenario(prefix+"_"+o.slug, token, req, func(f *Fake) {
			if extra != nil {
				extra(f)
			}
			o.apply(f, method, path)
		})
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	return list
}

func impInstructorSessionsScenarios() []Scenario {
	get := impReq("GET", impInstructorSessionsPath, "")
	list := []Scenario{
		impIScenario("imports_instructor_sessions_assigned_instructor_sees_its_session", impTokenInstructor, get),
		impIScenario("imports_instructor_sessions_other_instructor_sees_its_own_session", impTokenPeer, get),
		impIScenario("imports_instructor_sessions_session_owner_without_link_sees_nothing", impTokenOwner, get),
		impIScenario("imports_instructor_sessions_unassigned_account_sees_nothing", impTokenOther, get),
		impIScenario("imports_instructor_sessions_upstream_null_is_empty_list", impTokenInstructor, get, impRPC("instructor_sessions", 200, `null`)),
		impIScenario("imports_instructor_sessions_extra_columns_passed_through", impTokenInstructor, get, impRPC("instructor_sessions", 200, `[{"session_id":"`+impSID+`","internal_note":"kept","nested":{"a":[1,2]}}]`)),
		impIScenario("imports_instructor_sessions_query_string_ignored", impTokenInstructor, impReq("GET", impInstructorSessionsPath+"?session=other&limit=1", "")),
		impIScenario("imports_instructor_sessions_request_body_ignored", impTokenInstructor, impReq("GET", impInstructorSessionsPath, `{"x":1}`)),
		impRefreshScenario("imports_instructor_sessions_internal_refresh_sets_no_cookies", impRPC("instructor_sessions", 200, `[]`), get),
	}
	list = append(list, impInstructorDenials("imports_instructor_sessions", get)...)
	list = append(list, impInstructorFailure("imports_instructor_sessions_rpc", impTokenInstructor, get, nil, "POST", "/rest/v1/rpc/instructor_sessions")...)
	return list
}

func impInstructorClassesScenarios() []Scenario {
	path := impClassesPath(impSID)
	get := impReq("GET", path, "")
	bothLinks := func(f *Fake) {
		// the account is linked to both assignments (for example after a re-link)
		f.On("GET", "/rest/v1/instructor_assignments", func(w http.ResponseWriter, _ *http.Request) {
			impReply(w, 200, fmt.Sprintf(`[{"id":%q,"name":"Ivy Instructor"},{"id":%q,"name":"Pat Peer"}]`, impAsgID, impAsg2ID))
		})
	}
	list := []Scenario{
		impIScenario("imports_instructor_classes_assigned_instructor_sees_its_classes_ordered_by_start_time", impTokenInstructor, get),
		impIScenario("imports_instructor_classes_other_instructor_sees_only_its_own_class", impTokenPeer, get),
		impIScenario("imports_instructor_classes_session_owner_without_link_sees_nothing", impTokenOwner, get),
		impIScenario("imports_instructor_classes_unassigned_account_sees_nothing", impTokenOther, get),
		impIScenario("imports_instructor_classes_two_assignments_concatenate_in_assignment_order", impTokenInstructor, get, bothLinks),
		impIScenario("imports_instructor_classes_no_assignments_is_empty_list", impTokenInstructor, get, impRest("GET", "instructor_assignments", 200, `[]`)),
		impIScenario("imports_instructor_classes_assignments_null_is_empty_list", impTokenInstructor, get, impRest("GET", "instructor_assignments", 200, `null`)),
		impIScenario("imports_instructor_classes_assignment_without_classes_is_empty_list", impTokenInstructor, get, impRest("GET", "instructor_classes", 200, `[]`)),
		impIScenario("imports_instructor_classes_classes_null_is_empty_list", impTokenInstructor, get, impRest("GET", "instructor_classes", 200, `null`)),
		impIScenario("imports_instructor_classes_instructor_name_overrides_a_row_column", impTokenInstructor, get, impRest("GET", "instructor_classes", 200, `[{"id":"`+impClassID+`","instructor":"column value","code":"90001"}]`)),
		impIScenario("imports_instructor_classes_other_session_id_sees_nothing", impTokenInstructor, impReq("GET", impClassesPath("00000000-0000-4000-8000-0000000000a9"), "")),
		impIScenario("imports_instructor_classes_session_id_not_a_uuid_is_forwarded", impTokenInstructor, impReq("GET", impClassesPath("not-a-uuid"), "")),
		impIScenario("imports_instructor_classes_query_string_ignored", impTokenInstructor, impReq("GET", path+"?account_id="+impOtherID, "")),
		impIScenario("imports_instructor_classes_assignment_filter_always_the_callers_account", impTokenOwner, impReq("GET", path+"?account_id="+impInstructorID, "")),
		impRefreshScenario("imports_instructor_classes_internal_refresh_sets_no_cookies", impUp(impRest("GET", "instructor_assignments", 200, `[{"id":"`+impAsgID+`","name":"Ivy Instructor"}]`), impRest("GET", "instructor_classes", 200, `[]`)), get),
	}
	list = append(list, impInstructorDenials("imports_instructor_classes", get)...)
	list = append(list, impInstructorFailure("imports_instructor_classes_assignments", impTokenInstructor, get, nil, "GET", "/rest/v1/instructor_assignments")...)
	list = append(list, impInstructorFailure("imports_instructor_classes_classes", impTokenInstructor, get, nil, "GET", "/rest/v1/instructor_classes")...)
	return list
}

// ---- plans ----

const impOneRow = `{"skill":"Front float","activity":"Float on back with support","location":"Lane 1","duration":10}`

func impPlanBody(rows string, level string) string {
	return `{"rows":[` + rows + `],"curriculum_level":` + level + `}`
}

func impRowsN(n int) string {
	rows := make([]string, n)
	for i := range rows {
		rows[i] = impOneRow
	}
	return strings.Join(rows, ",")
}

func impSeedPlan(w *impWorld) {
	w.seedPlan(impSID, impClassID, impWeek, `[`+impOneRow+`]`)
}

func impInstructorPlanGetScenarios() []Scenario {
	path := impPlanPath(impSID, impClassID, impWeek)
	get := impReq("GET", path, "")
	getWeek := func(week string) Request { return impReq("GET", impPlanPath(impSID, impClassID, week), "") }
	list := []Scenario{
		impIWith("imports_instructor_plan_get_existing_plan", impTokenInstructor, get, impSeedPlan),
		impIWith("imports_instructor_plan_get_week_without_plan_is_null", impTokenInstructor, get, nil),
		impIWith("imports_instructor_plan_get_second_week", impTokenInstructor, getWeek(impWeek2), func(w *impWorld) { w.seedPlan(impSID, impClassID, impWeek2, `[]`) }),
		impIWith("imports_instructor_plan_get_two_rows_first_used", impTokenInstructor, get, nil, impRest("GET", "instructor_plans", 200, `[{"session_id":"`+impSID+`","week":"`+impWeek+`","rows":[]},{"session_id":"other"}]`)),
		impIWith("imports_instructor_plan_get_extra_columns_passed_through", impTokenInstructor, get, nil, impRest("GET", "instructor_plans", 200, `[{"session_id":"`+impSID+`","class_id":"`+impClassID+`","week":"`+impWeek+`","rows":[],"curriculum_level":null,"updated_at":"x","updated_by":"`+impOtherID+`"}]`)),
		impIWith("imports_instructor_plan_get_query_string_ignored", impTokenInstructor, impReq("GET", path+"?week=2026-09-21", ""), impSeedPlan),
		impIWith("imports_instructor_plan_get_body_ignored", impTokenInstructor, impReq("GET", path, `{"rows":[]}`), impSeedPlan),
		// who may read which class
		impIWith("imports_instructor_plan_get_other_instructors_class_is_403", impTokenPeer, get, impSeedPlan),
		impIWith("imports_instructor_plan_get_session_owner_without_link_is_403", impTokenOwner, get, impSeedPlan),
		impIWith("imports_instructor_plan_get_unassigned_account_is_403", impTokenOther, get, impSeedPlan),
		impIWith("imports_instructor_plan_get_peer_reads_its_own_class", impTokenPeer, impReq("GET", impPlanPath(impSID, impPeerClassID, impWeek), ""), nil),
		impIWith("imports_instructor_plan_get_second_class_of_same_assignment", impTokenInstructor, impReq("GET", impPlanPath(impSID, impClass2ID, impWeek), ""), nil),
		impIWith("imports_instructor_plan_get_unknown_class_is_403", impTokenInstructor, impReq("GET", impPlanPath(impSID, "00000000-0000-4000-8000-0000000000e9", impWeek), ""), nil),
		impIWith("imports_instructor_plan_get_other_session_is_403", impTokenInstructor, impReq("GET", impPlanPath("00000000-0000-4000-8000-0000000000a9", impClassID, impWeek), ""), nil),
		impIWith("imports_instructor_plan_get_class_id_not_a_uuid_is_403", impTokenInstructor, impReq("GET", impPlanPath(impSID, "not-a-uuid", impWeek), ""), nil),
		impIWith("imports_instructor_plan_get_session_id_not_a_uuid_is_403", impTokenInstructor, impReq("GET", impPlanPath("not-a-uuid", impClassID, impWeek), ""), nil),
		// the week segment is a date; the handler forwards it untouched and any refusal is a 403
		impIWith("imports_instructor_plan_get_week_outside_the_session_is_403", impTokenInstructor, getWeek("2027-09-13"), nil),
		impIWith("imports_instructor_plan_get_week_not_a_lesson_day_is_403", impTokenInstructor, getWeek("2026-09-15"), nil),
		impIWith("imports_instructor_plan_get_week_zero_is_403", impTokenInstructor, getWeek("0"), nil),
		impIWith("imports_instructor_plan_get_week_one_is_403", impTokenInstructor, getWeek("1"), nil),
		impIWith("imports_instructor_plan_get_week_numeric_max_is_403", impTokenInstructor, getWeek("9223372036854775807"), nil),
		impIWith("imports_instructor_plan_get_week_numeric_overflow_is_403", impTokenInstructor, getWeek("9223372036854775808"), nil),
		impIWith("imports_instructor_plan_get_week_non_numeric_is_403", impTokenInstructor, getWeek("abc"), nil),
		impIWith("imports_instructor_plan_get_week_impossible_date_is_403", impTokenInstructor, getWeek("2026-02-30"), nil),
		impIWith("imports_instructor_plan_get_week_unpadded_date_is_403", impTokenInstructor, getWeek("2026-9-14"), nil),
		impIWith("imports_instructor_plan_get_week_timestamp_is_403", impTokenInstructor, getWeek("2026-09-14T00:00:00Z"), nil),
		impIWith("imports_instructor_plan_get_week_percent_encoded_space_is_403", impTokenInstructor, getWeek("2026-09-14%20"), nil),
		impIWith("imports_instructor_plan_get_week_negative_is_403", impTokenInstructor, getWeek("-1"), nil),
		impIWith("imports_instructor_plan_get_week_encoded_slash_does_not_route", impTokenInstructor, getWeek("2026%2F09"), nil),
		// the permission answer
		impIWith("imports_instructor_plan_get_permission_answer_null_is_403", impTokenInstructor, get, nil, impRPC("can_plan_class", 200, `null`)),
		impIWith("imports_instructor_plan_get_permission_answer_string_true_is_403", impTokenInstructor, get, nil, impRPC("can_plan_class", 200, `"true"`)),
		impIWith("imports_instructor_plan_get_permission_answer_object_is_403", impTokenInstructor, get, nil, impRPC("can_plan_class", 200, `{"can_plan_class":true}`)),
		impIWith("imports_instructor_plan_get_permission_answer_list_is_403", impTokenInstructor, get, nil, impRPC("can_plan_class", 200, `[true]`)),
		impIWith("imports_instructor_plan_get_permission_answer_false_is_403", impTokenInstructor, get, nil, impRPC("can_plan_class", 200, `false`)),
		impRefreshScenario("imports_instructor_plan_get_internal_refresh_sets_no_cookies", impUp(impRPC("can_plan_class", 200, `true`), impRest("GET", "instructor_plans", 200, `[]`)), get),
	}
	list = append(list, impInstructorDenials("imports_instructor_plan_get", get)...)
	list = append(list, impInstructorDenials("imports_instructor_plan_get_invalid_week_without_credentials", getWeek("abc"))[:1]...)
	for _, o := range impFailures {
		o := o
		s := impIWith("imports_instructor_plan_get_permission_rpc_"+o.slug+"_is_403", impTokenInstructor, get, nil, func(f *Fake) { o.apply(f, "POST", "/rest/v1/rpc/can_plan_class") })
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impIWith("imports_instructor_plan_get_fetch_"+o.slug+"_is_400", impTokenInstructor, get, nil, func(f *Fake) { o.apply(f, "GET", "/rest/v1/instructor_plans") })
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	return list
}

func impLessonRow(location string, duration int) string {
	return fmt.Sprintf(`{"skill":"Front float","activity":"Float","location":%q,"duration":%d}`, location, duration)
}

func impInstructorPlanPutScenarios() []Scenario {
	path := impPlanPath(impSID, impClassID, impWeek)
	put := func(body string) Request { return impReq("PUT", path, body) }
	putWeek := func(week, body string) Request { return impReq("PUT", impPlanPath(impSID, impClassID, week), body) }
	good := put(impPlanBody(impOneRow, `"Splash1"`))
	get := impReq("GET", path, "")
	try := func(name, body string) Scenario { return impIWith(name, impTokenInstructor, put(body), nil) }
	pad := func(s string, total int) string {
		return impPad(s[:len(s)-1], "}", total)
	}
	sized := func(name string, total int, rows string) Scenario {
		s := impIWith(name, impTokenInstructor, put(pad(impPlanBody(rows, `null`), total)), nil)
		s.Request.WantBodyLen = total
		return s
	}
	longText := func(n int) string { return strings.Repeat("a", n) }
	rowWith := func(skill, activity, location string, duration int, extra string) string {
		return fmt.Sprintf(`{"skill":%q,"activity":%q,"location":%q,"duration":%d%s}`, skill, activity, location, duration, extra)
	}
	workout := func(extra string) string {
		return `"workout":{"version":1,"title":"Kick set","sections":{"warmUp":[{"repetitions":2,"distance":25,"activity":"Easy kick","notes":""}],"mainSet":[{"repetitions":4,"distance":25,"activity":"Kick","notes":"fast"` + extra + `}],"coolDown":[{"repetitions":1,"distance":25,"activity":"Float","notes":""}]}}`
	}
	list := []Scenario{
		impIWith("imports_instructor_plan_put_success_creates_plan", impTokenInstructor, good, nil),
		impIWith("imports_instructor_plan_put_success_replaces_existing_plan", impTokenInstructor, good, impSeedPlan),
		impIWith("imports_instructor_plan_put_curriculum_level_null", impTokenInstructor, put(impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_curriculum_level_omitted", impTokenInstructor, put(`{"rows":[`+impOneRow+`]}`), nil),
		impIWith("imports_instructor_plan_put_empty_rows_clears_the_plan", impTokenInstructor, put(`{"rows":[],"curriculum_level":null}`), nil),
		impIWith("imports_instructor_plan_put_second_week", impTokenInstructor, putWeek(impWeek2, impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_second_class_of_same_assignment", impTokenInstructor, impReq("PUT", impPlanPath(impSID, impClass2ID, impWeek), impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_with_equipment_activities_and_workout", impTokenInstructor, put(`{"rows":[`+
			rowWith("Kicking", "Kick on back\n\nKick on front", "Shallow end", 20, `,"equipment":["Kickboard","Pull buoy"],"activities":[{"kind":"library","text":"Kick on back"},{"kind":"custom","text":"Kick on front"}]`)+`,`+
			rowWith("Workout", "", "Lane 12", 30, `,`+workout(``))+`],"curriculum_level":"TeenAdult3"}`), nil),
		impIWith("imports_instructor_plan_put_updated_by_is_always_the_caller", impTokenInstructor, put(`{"rows":[`+impOneRow+`],"curriculum_level":null}`), nil),
		impIWith("imports_instructor_plan_put_upstream_returns_no_rows_is_null_plan", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 201, `[]`)),
		impIWith("imports_instructor_plan_put_upstream_returns_empty_body_is_400", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 201, ``)),
		impIWith("imports_instructor_plan_put_upstream_returns_two_rows_first_used", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 201, `[{"session_id":"first"},{"session_id":"second"}]`)),
		impIWith("imports_instructor_plan_put_trailing_data_ignored", impTokenInstructor, put(impPlanBody(impOneRow, `null`)+` {"rows":[]}`), nil),
		impIWith("imports_instructor_plan_put_form_content_type_still_parsed", impTokenInstructor, impWithHeader(good, "Content-Type", "text/plain"), nil),
		impIWith("imports_instructor_plan_put_query_string_ignored", impTokenInstructor, impReq("PUT", path+"?week=2026-09-21", impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_body_session_and_class_ids_rejected_as_unknown_fields", impTokenInstructor, put(`{"rows":[],"session_id":"`+impSID+`","class_id":"`+impClassID+`"}`), nil),
		// who may write which class
		impIWith("imports_instructor_plan_put_other_instructors_class_is_403", impTokenPeer, good, nil),
		impIWith("imports_instructor_plan_put_session_owner_without_link_is_403", impTokenOwner, good, nil),
		impIWith("imports_instructor_plan_put_unassigned_account_is_403", impTokenOther, good, nil),
		impIWith("imports_instructor_plan_put_peer_writes_its_own_class", impTokenPeer, impReq("PUT", impPlanPath(impSID, impPeerClassID, impWeek), impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_week_outside_the_session_is_403", impTokenInstructor, putWeek("2027-09-13", impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_week_zero_is_403", impTokenInstructor, putWeek("0", impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_week_non_numeric_is_403", impTokenInstructor, putWeek("abc", impPlanBody(impOneRow, `null`)), nil),
		impIWith("imports_instructor_plan_put_week_numeric_overflow_is_403", impTokenInstructor, putWeek("9223372036854775808", impPlanBody(impOneRow, `null`)), nil),
		// which error wins: permission is checked before the body
		impIWith("imports_instructor_plan_put_invalid_body_without_permission_is_403", impTokenOther, put(`not json`), nil),
		impIWith("imports_instructor_plan_put_invalid_json_without_credentials_is_401", impTokenInstructor, impAnon("PUT", path, `not json`), nil),
		impIWith("imports_instructor_plan_put_invalid_week_beats_invalid_body", impTokenInstructor, putWeek("abc", `not json`), nil),
		// body shape
		try("imports_instructor_plan_put_empty_body", ""),
		try("imports_instructor_plan_put_invalid_json", `{"rows":`),
		try("imports_instructor_plan_put_json_null_body", `null`),
		try("imports_instructor_plan_put_json_array_body", `[]`),
		try("imports_instructor_plan_put_empty_object", `{}`),
		try("imports_instructor_plan_put_rows_null", `{"rows":null}`),
		try("imports_instructor_plan_put_rows_not_an_array", `{"rows":"x"}`),
		try("imports_instructor_plan_put_unknown_top_level_field", `{"rows":[],"extra":1}`),
		try("imports_instructor_plan_put_unknown_row_field", `{"rows":[{"skill":"s","activity":"a","location":"Lane 1","duration":10,"note":"x"}]}`),
		try("imports_instructor_plan_put_row_not_an_object", `{"rows":["x"]}`),
		try("imports_instructor_plan_put_duration_not_an_integer", `{"rows":[`+strings.Replace(impOneRow, `"duration":10`, `"duration":1.5`, 1)+`]}`),
		try("imports_instructor_plan_put_duration_as_string", `{"rows":[`+strings.Replace(impOneRow, `"duration":10`, `"duration":"10"`, 1)+`]}`),
		try("imports_instructor_plan_put_curriculum_level_not_a_string", `{"rows":[],"curriculum_level":5}`),
		try("imports_instructor_plan_put_missing_row_fields_use_zero_values", `{"rows":[{"skill":"s"}]}`),
		// curriculum level
		try("imports_instructor_plan_put_curriculum_level_unsupported", impPlanBody(impOneRow, `"Splash99"`)),
		try("imports_instructor_plan_put_curriculum_level_empty_string", impPlanBody(impOneRow, `""`)),
		try("imports_instructor_plan_put_curriculum_level_wrong_case", impPlanBody(impOneRow, `"splash1"`)),
		try("imports_instructor_plan_put_curriculum_level_checked_before_rows", `{"rows":[{"skill":"s"}],"curriculum_level":"nope"}`),
		// rows: counts and field limits
		impIWith("imports_instructor_plan_put_200_rows_accepted", impTokenInstructor, put(impPlanBody(impRowsN(200), `null`)), nil),
		impIWith("imports_instructor_plan_put_201_rows_rejected", impTokenInstructor, put(impPlanBody(impRowsN(201), `null`)), nil),
		impIWith("imports_instructor_plan_put_skill_2000_bytes_accepted", impTokenInstructor, put(impPlanBody(rowWith(longText(2000), "a", "Lane 1", 10, ``), `null`)), nil),
		try("imports_instructor_plan_put_skill_2001_bytes_rejected", impPlanBody(rowWith(longText(2001), "a", "Lane 1", 10, ``), `null`)),
		impIWith("imports_instructor_plan_put_activity_10000_bytes_accepted", impTokenInstructor, put(impPlanBody(rowWith("s", longText(10000), "Lane 1", 10, ``), `null`)), nil),
		try("imports_instructor_plan_put_activity_10001_bytes_rejected", impPlanBody(rowWith("s", longText(10001), "Lane 1", 10, ``), `null`)),
		impIWith("imports_instructor_plan_put_duration_1_accepted", impTokenInstructor, put(impPlanBody(impLessonRow("Lane 1", 1), `null`)), nil),
		impIWith("imports_instructor_plan_put_duration_240_accepted", impTokenInstructor, put(impPlanBody(impLessonRow("Lane 1", 240), `null`)), nil),
		try("imports_instructor_plan_put_duration_0_rejected", impPlanBody(impLessonRow("Lane 1", 0), `null`)),
		try("imports_instructor_plan_put_duration_241_rejected", impPlanBody(impLessonRow("Lane 1", 241), `null`)),
		try("imports_instructor_plan_put_duration_negative_rejected", impPlanBody(impLessonRow("Lane 1", -5), `null`)),
		impIWith("imports_instructor_plan_put_location_plain_lane_accepted", impTokenInstructor, put(impPlanBody(impLessonRow("Lane", 10), `null`)), nil),
		impIWith("imports_instructor_plan_put_location_lane_99_accepted", impTokenInstructor, put(impPlanBody(impLessonRow("Lane 99", 10), `null`)), nil),
		impIWith("imports_instructor_plan_put_location_deep_end_accepted", impTokenInstructor, put(impPlanBody(impLessonRow("Deep end", 10), `null`)), nil),
		try("imports_instructor_plan_put_location_lane_0_rejected", impPlanBody(impLessonRow("Lane 0", 10), `null`)),
		try("imports_instructor_plan_put_location_lane_100_rejected", impPlanBody(impLessonRow("Lane 100", 10), `null`)),
		try("imports_instructor_plan_put_location_lowercase_rejected", impPlanBody(impLessonRow("lane 1", 10), `null`)),
		try("imports_instructor_plan_put_location_trailing_newline_rejected", impPlanBody(impLessonRow("Lane 1\n", 10), `null`)),
		try("imports_instructor_plan_put_location_empty_rejected", impPlanBody(impLessonRow("", 10), `null`)),
		// equipment
		impIWith("imports_instructor_plan_put_equipment_50_items_accepted", impTokenInstructor, put(impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":[`+equipmentList(50, "")+`]`), `null`)), nil),
		try("imports_instructor_plan_put_equipment_51_items_rejected", impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":[`+equipmentList(51, "")+`]`), `null`)),
		try("imports_instructor_plan_put_equipment_duplicate_case_insensitive_rejected", impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":["Kickboard"," kickboard "]`), `null`)),
		try("imports_instructor_plan_put_equipment_blank_item_rejected", impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":["Kickboard","  "]`), `null`)),
		impIWith("imports_instructor_plan_put_equipment_item_100_runes_accepted", impTokenInstructor, put(impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":["`+strings.Repeat("é", 100)+`"]`), `null`)), nil),
		try("imports_instructor_plan_put_equipment_item_101_runes_rejected", impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":["`+strings.Repeat("é", 101)+`"]`), `null`)),
		try("imports_instructor_plan_put_equipment_not_an_array", impPlanBody(rowWith("s", "a", "Lane 1", 10, `,"equipment":"Kickboard"`), `null`)),
		// activities and workout
		impIWith("imports_instructor_plan_put_activities_100_accepted", impTokenInstructor, put(impPlanBody(activitiesRow(100, "kind"), `null`)), nil),
		try("imports_instructor_plan_put_activities_101_rejected", impPlanBody(activitiesRow(101, "kind"), `null`)),
		try("imports_instructor_plan_put_activity_kind_unknown", impPlanBody(rowWith("s", "x", "Lane 1", 10, `,"activities":[{"kind":"other","text":"x"}]`), `null`)),
		try("imports_instructor_plan_put_activity_text_blank", impPlanBody(rowWith("s", " ", "Lane 1", 10, `,"activities":[{"kind":"custom","text":" "}]`), `null`)),
		try("imports_instructor_plan_put_activity_text_over_10000", impPlanBody(rowWith("s", longText(10001), "Lane 1", 10, `,"activities":[{"kind":"custom","text":"`+longText(10001)+`"}]`), `null`)),
		try("imports_instructor_plan_put_activities_must_join_to_activity_text", impPlanBody(rowWith("s", "different", "Lane 1", 10, `,"activities":[{"kind":"custom","text":"x"}]`), `null`)),
		try("imports_instructor_plan_put_workout_and_activities_together_rejected", impPlanBody(rowWith("s", "x", "Lane 1", 10, `,"activities":[{"kind":"custom","text":"x"},`+`{"kind":"library","text":"y"}],`+workout(``)), `null`)),
		try("imports_instructor_plan_put_workout_wrong_version", impPlanBody(strings.Replace(rowWith("s", "", "Lane 1", 10, `,`+workout(``)), `"version":1`, `"version":2`, 1), `null`)),
		try("imports_instructor_plan_put_workout_blank_title", impPlanBody(strings.Replace(rowWith("s", "", "Lane 1", 10, `,`+workout(``)), `"title":"Kick set"`, `"title":" "`, 1), `null`)),
		try("imports_instructor_plan_put_workout_empty_section", impPlanBody(`{"skill":"s","activity":"","location":"Lane 1","duration":10,"workout":{"version":1,"title":"t","sections":{"warmUp":[],"mainSet":[{"repetitions":1,"distance":25,"activity":"a","notes":""}],"coolDown":[{"repetitions":1,"distance":25,"activity":"a","notes":""}]}}}`, `null`)),
		try("imports_instructor_plan_put_workout_repetitions_1001", impPlanBody(strings.Replace(rowWith("s", "", "Lane 1", 10, `,`+workout(``)), `"repetitions":4`, `"repetitions":1001`, 1), `null`)),
		try("imports_instructor_plan_put_workout_timing_kind_unknown", impPlanBody(rowWith("s", "", "Lane 1", 10, `,`+workout(`,"timing":{"kind":"sprint","seconds":30}`)), `null`)),
		impIWith("imports_instructor_plan_put_workout_timing_rest_accepted", impTokenInstructor, put(impPlanBody(rowWith("s", "", "Lane 1", 10, `,`+workout(`,"timing":{"kind":"rest","seconds":30}`)), `null`)), nil),
		// size: the body is limited to 3 MiB
		sized("imports_instructor_plan_put_body_1mib_accepted", 1<<20, impOneRow),
		sized("imports_instructor_plan_put_body_3mib_minus_1", 3<<20-1, impOneRow),
		sized("imports_instructor_plan_put_body_3mib_exactly", 3<<20, impOneRow),
		sized("imports_instructor_plan_put_body_3mib_plus_1", 3<<20+1, impOneRow),
		sized("imports_instructor_plan_put_body_4mib", 4<<20, impOneRow),
		sized("imports_instructor_plan_put_200_rows_at_3mib", 3<<20, impRowsN(200)),
		impRefreshScenario("imports_instructor_plan_put_internal_refresh_sets_no_cookies", impUp(impRPC("can_plan_class", 200, `true`), impRest("POST", "instructor_plans", 201, `[]`)), good),
	}
	// Before steps: save, then read back and overwrite (no version token, last write wins).
	list = append(list,
		withPlanBefore(impIWith("imports_instructor_plan_put_then_get_returns_the_saved_plan", impTokenInstructor, impReq("GET", path, ""), nil), 200, good),
		withPlanBefore(impIWith("imports_instructor_plan_put_overwrite_has_no_version_or_conflict_check", impTokenInstructor, put(impPlanBody(impLessonRow("Lane 2", 20), `"Splash2A"`)), nil), 200, good),
		func() Scenario {
			s := withPlanBefore(impIWith("imports_instructor_plan_put_by_other_instructor_cannot_replace_the_plan", impTokenPeer, put(impPlanBody(impLessonRow("Lane 2", 20), `null`)), nil), 200, impWithHeader(good, "Cookie", "decksupervisor_access_token={{VAR:ACCESS_INSTRUCTOR}}; decksupervisor_refresh_token={{VAR:REFRESH}}"))
			s.Vars["ACCESS_INSTRUCTOR"] = impTokenInstructor
			return s
		}(),
		func() Scenario {
			s := withPlanBefore(impIWith("imports_instructor_plan_get_by_other_instructor_cannot_read_the_saved_plan", impTokenPeer, get, nil), 200, impWithHeader(good, "Cookie", "decksupervisor_access_token={{VAR:ACCESS_INSTRUCTOR}}; decksupervisor_refresh_token={{VAR:REFRESH}}"))
			s.Vars["ACCESS_INSTRUCTOR"] = impTokenInstructor
			return s
		}(),
	)
	list = append(list, impInstructorDenials("imports_instructor_plan_put", good)...)
	for _, o := range impFailures {
		o := o
		s := impIWith("imports_instructor_plan_put_permission_rpc_"+o.slug+"_is_403", impTokenInstructor, good, nil, func(f *Fake) { o.apply(f, "POST", "/rest/v1/rpc/can_plan_class") })
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impIWith("imports_instructor_plan_put_save_"+o.slug+"_is_400", impTokenInstructor, good, nil, func(f *Fake) { o.apply(f, "POST", "/rest/v1/instructor_plans") })
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	list = append(list,
		impIWith("imports_instructor_plan_put_database_check_violation_is_not_relayed", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 400, `{"code":"23514","message":"Invalid activity row"}`)),
		impIWith("imports_instructor_plan_put_database_too_many_activities_check_violation_is_not_relayed", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 400, `{"code":"23514","message":"Too many activities"}`)),
		impIWith("imports_instructor_plan_put_database_curriculum_constraint_is_not_relayed", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 400, `{"code":"23514","message":"new row for relation \"instructor_plans\" violates check constraint \"instructor_plan_curriculum_level\""}`)),
		impIWith("imports_instructor_plan_put_foreign_key_violation_is_not_relayed", impTokenInstructor, good, nil, impRest("POST", "instructor_plans", 409, `{"code":"23503","message":"insert or update on table \"instructor_plans\" violates foreign key constraint"}`)),
	)
	return list
}

func repeat(s string, n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = s
	}
	return out
}

func equipmentList(n int, prefix string) string {
	items := make([]string, n)
	for i := range items {
		items[i] = fmt.Sprintf(`"Item%03d"`, i)
	}
	return strings.Join(items, ",")
}

// activitiesRow builds one row whose activity text is the "\n\n" join of n activities.
func activitiesRow(n int, _ string) string {
	texts := make([]string, n)
	acts := make([]string, n)
	for i := range texts {
		texts[i] = fmt.Sprintf("Step %d", i)
		acts[i] = fmt.Sprintf(`{"kind":"custom","text":%q}`, texts[i])
	}
	return fmt.Sprintf(`{"skill":"s","activity":%q,"location":"Lane 1","duration":10,"activities":[%s]}`, strings.Join(texts, "\n\n"), strings.Join(acts, ","))
}

func withPlanBefore(s Scenario, want int, before Request) Scenario {
	s.Before = append(s.Before, Step{Request: before, WantStatus: want})
	return s
}
