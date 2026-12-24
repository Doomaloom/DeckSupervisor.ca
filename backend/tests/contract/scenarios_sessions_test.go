package contract

import (
	"net/http"
	"strings"
	"testing"
)

func init() { registerFamily("sessions", sessionsScenarios) }

func sessionsScenarios() []Scenario {
	var all []Scenario
	all = append(all, sessCreateScenarios()...)
	all = append(all, sessMineScenarios()...)
	all = append(all, sessCurrentScenarios()...)
	all = append(all, sessUpdateScenarios()...)
	all = append(all, sessDeleteScenarios()...)
	all = append(all, sessShareScenarios()...)
	all = append(all, sessShareTodayScenarios()...)
	all = append(all, sessInstructorScenarios()...)
	all = append(all, sessWrongVerbScenarios()...)
	return all
}

// ---- shared builders ----

const sessCookieHeader = "decksupervisor_access_token={{VAR:ACCESS}}; decksupervisor_refresh_token={{VAR:REFRESH}}"

// sessReq is a signed-in request (both session cookies); a body is sent as JSON.
func sessReq(method, path, body string) Request {
	h := map[string]string{"Cookie": sessCookieHeader}
	if body != "" {
		h["Content-Type"] = "application/json"
	}
	return Request{Method: method, Path: path, Header: h, Body: body}
}

// sessAnon is the same request without cookies.
func sessAnon(method, path, body string) Request {
	r := sessReq(method, path, body)
	delete(r.Header, "Cookie")
	return r
}

func sessSc(name string, up func(*Fake), req Request) Scenario {
	return Scenario{Name: name, Vars: sessionVars(), Upstream: up, Request: req, UpstreamFields: true}
}

func sessWithPort(s Scenario) Scenario {
	s.Gen, s.Rules = []Gen{sessPortGen}, sessPortRules
	return s
}

func sessWithEnv(s Scenario, kv ...string) Scenario {
	s.Env = map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		s.Env[kv[i]] = kv[i+1]
	}
	return s
}

// sessCommonDenials are the credential outcomes shared by every cookie route:
// nothing to authenticate with, a refused session, a provider outage and a
// missing server configuration. up is whatever the route would call after
// authentication; none of it must be reached.
func sessCommonDenials(prefix string, req Request, anon Request) []Scenario {
	outage := sessSc(prefix+"_auth_outage_is_401", providerOutage, req)
	missing := sessWithEnv(sessSc(prefix+"_config_missing_is_401", noUpstream, req), "SUPABASE_URL", "")
	return []Scenario{
		sessSc(prefix+"_no_cookies", noUpstream, anon),
		sessSc(prefix+"_session_refused", providerRefuses, req),
		outage,
		missing,
	}
}

// sessProfileOutcomes: the profile lookup every session route performs first.
func sessProfileOutcomes(prefix string, req Request) []Scenario {
	return []Scenario{
		sessSc(prefix+"_profile_lookup_fails", sessUp(sessAuth, sessRest("GET", "profiles", 500, `{"message":"boom"}`)), req),
		sessSc(prefix+"_profile_insert_fails", sessUp(sessAuth, sessRest("GET", "profiles", 200, `[]`), sessRest("POST", "profiles", 403, `{"message":"new row violates row-level security policy for table \"profiles\""}`)), req),
		sessSc(prefix+"_profile_still_missing_after_insert", sessUp(sessAuth, sessRest("GET", "profiles", 200, `[]`), sessRest("POST", "profiles", 201, ``)), req),
	}
}

// sessFailureScenarios expands sessFailures for one upstream call that follows
// `before`. The dropped-connection scenario carries the port allowlist.
func sessFailureScenarios(prefix string, before func(*Fake), method, path string, req Request) []Scenario {
	var list []Scenario
	for _, outcome := range sessFailures {
		outcome := outcome
		s := sessSc(prefix+"_"+outcome.slug, func(f *Fake) {
			before(f)
			outcome.apply(f, method, path)
		}, req)
		if outcome.slug == "upstream_dropped" {
			s = sessWithPort(s)
		}
		list = append(list, s)
	}
	return list
}

// sessRefreshScenario: expired access token, valid refresh cookie. The data
// request refreshes internally and the response sets no browser cookies.
// Every data call must carry the rotated access token, not the cookie's.
func sessRefreshScenario(name string, rest func(*Fake), req Request) Scenario {
	return sessSc(name, func(f *Fake) {
		sessRefreshing(f)
		rest(f)
		sessRequireRotatedToken(f)
	}, req)
}

const sessBody = `{"session_day":"Monday","session_season":"Fall","session_year":2026,"start_date":"2026-09-14","end_date":"2026-12-07","location":"Lakeside Pool","session_start_time24":"17:30","session_end_time24":"18:30","instructors":[{"name":"Instructor One"}]}`

const sessMiB = 1 << 20

// ---- POST /api/sessions ----

func sessCreateScenarios() []Scenario {
	const path = "/api/sessions"
	post := func(body string) Request { return sessReq("POST", path, body) }
	base := sessUp(sessAuth, sessProfile)
	personal := sessUp(base, sessEchoSessions("POST", 201))
	teamBody := `{"team_id":"` + sessTeamID + `","session_day":"Tuesday","location":"Lakeside Pool"}`
	owner := sessRest("GET", "teams", 200, `[{"id":"`+sessTeamID+`"}]`)
	noTeams := sessRest("GET", "teams", 200, `[]`)
	member := sessRest("GET", "team_members", 200, `[{"team_id":"`+sessTeamID+`"}]`)
	noMember := sessRest("GET", "team_members", 200, `[]`)
	fixedRow := sessRest("POST", "sessions", 201, `[`+sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool"]`)+`]`)

	list := []Scenario{
		sessSc("sessions_create_success_personal", personal, post(sessBody)),
		sessSc("sessions_create_success_team_owner", sessUp(base, owner, sessEchoSessions("POST", 201)), post(teamBody)),
		sessSc("sessions_create_success_team_member", sessUp(base, noTeams, member, sessEchoSessions("POST", 201)), post(teamBody)),
		sessSc("sessions_create_team_owner_lookup_fails_member_allowed", sessUp(base, sessRest("GET", "teams", 500, `{"message":"boom"}`), member, sessEchoSessions("POST", 201)), post(teamBody)),
		sessSc("sessions_create_team_not_owner_not_member", sessUp(base, noTeams, noMember), post(teamBody)),
		sessSc("sessions_create_team_both_lookups_fail", sessUp(base, sessRest("GET", "teams", 500, `{"message":"boom"}`), sessRest("GET", "team_members", 500, `{"message":"boom"}`)), post(teamBody)),
		sessSc("sessions_create_team_id_blank_is_personal", personal, post(`{"team_id":"   ","session_day":"Monday"}`)),
		sessSc("sessions_create_team_id_padded_forwarded_untrimmed", sessUp(base, owner, sessEchoSessions("POST", 201)), post(`{"team_id":" `+sessTeamID+` ","session_day":"Monday"}`)),
		sessSc("sessions_create_team_id_not_a_string_is_personal", personal, post(`{"team_id":12345,"session_day":"Monday"}`)),
		sessSc("sessions_create_team_id_null_is_personal", personal, post(`{"team_id":null,"session_day":"Monday"}`)),
		sessSc("sessions_create_created_by_always_the_caller", personal, post(`{"created_by":"`+sessOtherID+`","session_day":"Monday"}`)),
		sessSc("sessions_create_client_fields_forwarded_to_privileged_insert", personal, post(`{"id":"`+sessOtherID+`","owner_id":"`+sessOtherID+`","is_admin":true,"updated_at":"2000-01-01T00:00:00Z","session_day":"Monday"}`)),
		sessSc("sessions_create_dates_times_seasons_not_validated", personal, post(`{"session_day":"Blursday","session_season":"Smarch","session_year":-5,"start_date":"not-a-date","end_date":"2026-13-45","session_start_time24":"25:99","session_end_time24":"later"}`)),
		sessSc("sessions_create_database_rejects_bad_date", sessUp(base, sessRest("POST", "sessions", 400, `{"code":"22007","message":"invalid input syntax for type date: \"not-a-date\""}`)), post(`{"start_date":"not-a-date"}`)),
		sessSc("sessions_create_location_normalised", personal, post(`{"location":"  Lakeside Pool  ","source_locations":["  Deep End ","deep end","","  ","Shallow End"],"session_day":"Monday"}`)),
		sessSc("sessions_create_location_blank_becomes_null", personal, post(`{"location":"   ","session_day":"Monday"}`)),
		sessSc("sessions_create_location_derives_source_locations", personal, post(`{"location":"Lakeside Pool"}`)),
		sessSc("sessions_create_source_locations_wrong_type", personal, post(`{"location":"Lakeside Pool","source_locations":"Deep End"}`)),
		sessSc("sessions_create_source_locations_mixed_items", personal, post(`{"source_locations":["Deep End",1,null,"Shallow End",{"a":1}]}`)),
		sessSc("sessions_create_location_wrong_type", personal, post(`{"location":5,"source_locations":["Deep End"]}`)),
		sessSc("sessions_create_empty_object", personal, post(`{}`)),
		sessSc("sessions_create_unknown_fields_forwarded", personal, post(`{"session_day":"Monday","favourite_colour":"blue"}`)),
		sessSc("sessions_create_trailing_data_ignored", personal, post(sessBody+` {"created_by":"`+sessOtherID+`"}`)),
		sessSc("sessions_create_form_content_type_still_parsed", personal, withSessHeader(post(sessBody), "Content-Type", "application/x-www-form-urlencoded")),
		// Body errors come after authentication and the profile lookup.
		sessSc("sessions_create_invalid_json", base, post(`{"session_day":`)),
		sessSc("sessions_create_empty_body", base, post("")),
		sessSc("sessions_create_json_array", base, post(`[1,2]`)),
		sessSc("sessions_create_json_string", base, post(`"Monday"`)),
		sessSc("sessions_create_invalid_json_without_credentials_is_401", noUpstream, sessAnon("POST", path, `{"session_day":`)),
		// Service credential and its configuration (checked after the team check).
		sessWithEnv(sessSc("sessions_create_service_key_missing", sessUp(base), post(sessBody)), "SUPABASE_SERVICE_ROLE_KEY", ""),
		sessWithEnv(sessSc("sessions_create_service_key_not_service_role", sessUp(base), post(sessBody)), "SUPABASE_SERVICE_ROLE_KEY", "not-a-service-key"),
		sessWithEnv(sessSc("sessions_create_team_forbidden_beats_missing_service_key", sessUp(base, noTeams, noMember), post(teamBody)), "SUPABASE_SERVICE_ROLE_KEY", ""),
		sessSc("sessions_create_insert_returns_no_rows", sessUp(base, sessRest("POST", "sessions", 201, `[]`)), post(sessBody)),
		sessSc("sessions_create_insert_returns_two_rows_first_used", sessUp(base, sessRest("POST", "sessions", 201,
			`[`+sessRow(sessUserID, `"A"`, `["A"]`)+`,`+sessRow(sessOtherID, `"B"`, `["B"]`)+`]`)), post(sessBody)),
		sessSc("sessions_create_profile_created_on_first_use", sessUp(sessAuth, sessProfileCreatedOnFirstUse, sessEchoSessions("POST", 201)), post(sessBody)),
		sessSc("sessions_create_other_account_is_creator", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessProfileAs(sessOtherID, "other@example.test", "part_time"), sessEchoSessions("POST", 201)), post(`{"created_by":"`+sessUserID+`","session_day":"Monday"}`)),
		// Size: the handler reads the whole body (no limit), so 1 MiB is not special.
		sessSized(sessSc("sessions_create_body_1mib_minus_1", sessUp(base, fixedRow), post("")), sessMiB-1),
		sessSized(sessSc("sessions_create_body_1mib", sessUp(base, fixedRow), post("")), sessMiB),
		sessSized(sessSc("sessions_create_body_1mib_plus_1", sessUp(base, fixedRow), post("")), sessMiB+1),
		sessSized(sessSc("sessions_create_body_4mib", sessUp(base, fixedRow), post("")), 4*sessMiB),
		sessRefreshScenario("sessions_create_internal_refresh_sets_no_cookies", sessUp(sessProfile, sessEchoSessions("POST", 201)), post(sessBody)),
	}
	list = append(list, sessCommonDenials("sessions_create", post(sessBody), sessAnon("POST", path, sessBody))...)
	list = append(list, sessProfileOutcomes("sessions_create", post(sessBody))...)
	list = append(list, sessFailureScenarios("sessions_create_insert", base, "POST", "/rest/v1/sessions", post(sessBody))...)
	return list
}

// sessSized gives a scenario a JSON body of exactly n bytes (padding inside one
// string field) and proves the length.
func sessSized(s Scenario, n int) Scenario {
	s.Request.Body = sessPad(`{"session_day":"Monday","notes":"`, `"}`, n)
	s.Request.WantBodyLen = n
	return s
}

func withSessHeader(r Request, name, value string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	h[name] = value
	r.Header = h
	return r
}

// ---- GET /api/sessions/mine ----

func sessMineScenarios() []Scenario {
	const path = "/api/sessions/mine"
	get := sessReq("GET", path, "")
	base := sessUp(sessAuth, sessProfile)
	rows := func(body string) func(*Fake) { return sessUp(base, sessRest("GET", "sessions", 200, body)) }

	list := []Scenario{
		sessSc("sessions_mine_success", rows(`[`+sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool","Deep End"]`)+`,`+sessRow(sessUserID, `"Hillcrest"`, `[]`)+`]`), get),
		sessSc("sessions_mine_success_empty", rows(`[]`), get),
		sessSc("sessions_mine_upstream_null_is_null", rows(`null`), get),
		sessSc("sessions_mine_source_locations_derived_from_location", rows(`[`+sessRow(sessUserID, `"  Lakeside Pool "`, `null`)+`]`), get),
		sessSc("sessions_mine_source_locations_normalised", rows(`[`+sessRow(sessUserID, `"Lakeside Pool"`, `[" Deep End","deep end","","Shallow End "]`)+`]`), get),
		sessSc("sessions_mine_no_location_no_sources", rows(`[`+sessRow(sessUserID, `null`, `null`)+`]`), get),
		sessSc("sessions_mine_blank_location_no_sources", rows(`[`+sessRow(sessUserID, `"   "`, `[]`)+`]`), get),
		sessSc("sessions_mine_team_session_row_passed_through", rows(`[`+strings.Replace(sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool"]`), `"team_id":null`, `"team_id":"`+sessTeamID+`"`, 1)+`]`), get),
		sessSc("sessions_mine_other_account_filters_by_its_own_id", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessProfileAs(sessOtherID, "other@example.test", "part_time"), sessRest("GET", "sessions", 200, `[]`)), get),
		sessSc("sessions_mine_query_string_ignored", rows(`[]`), sessReq("GET", path+"?created_by=someone-else&select=*", "")),
		sessSc("sessions_mine_profile_created_on_first_use", sessUp(sessAuth, sessProfileCreatedOnFirstUse, sessRest("GET", "sessions", 200, `[]`)), get),
		sessRefreshScenario("sessions_mine_internal_refresh_sets_no_cookies", sessUp(sessProfile, sessRest("GET", "sessions", 200, `[]`)), get),
	}
	list = append(list, sessCommonDenials("sessions_mine", get, sessAnon("GET", path, ""))...)
	list = append(list, sessProfileOutcomes("sessions_mine", get)...)
	list = append(list, sessFailureScenarios("sessions_mine", base, "GET", "/rest/v1/sessions", get)...)
	return list
}

// ---- GET /api/sessions/current/{id} ----

func sessCurrentScenarios() []Scenario {
	path := "/api/sessions/current/" + sessSID
	get := sessReq("GET", path, "")
	base := sessUp(sessAuth, sessProfile)
	own := sessRest("GET", "sessions", 200, `[`+sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool"]`)+`]`)
	others := sessRest("GET", "sessions", 200, `[`+sessRow(sessOtherID, `"Lakeside Pool"`, `[]`)+`]`)
	noShare := sessRest("GET", "session_shares", 200, `[]`)
	today := func(f *Fake) { sessSetToday(f) }

	list := []Scenario{
		sessSc("sessions_current_owner", sessUp(base, own), get),
		sessSc("sessions_current_shared_read_only", sessUp(base, others, sessShareToday(false)), get),
		sessSc("sessions_current_shared_with_roster_edits", sessUp(base, others, sessShareToday(true)), get),
		sessSc("sessions_current_visible_but_not_owner_not_shared_mode_none", sessUp(base, others, noShare, today), get),
		sessSc("sessions_current_not_visible_to_caller_404", sessUp(base, sessRest("GET", "sessions", 200, `[]`)), get),
		sessSc("sessions_current_upstream_null_is_404", sessUp(base, sessRest("GET", "sessions", 200, `null`)), get),
		sessSc("sessions_current_other_account_sees_row_but_mode_none", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessProfileAs(sessOtherID, "other@example.test", "part_time"), own, noShare, today), get),
		sessSc("sessions_current_team_session_for_member_mode_none", sessUp(base, sessRest("GET", "sessions", 200, `[`+strings.Replace(sessRow(sessOtherID, `"Lakeside Pool"`, `["Lakeside Pool"]`), `"team_id":null`, `"team_id":"`+sessTeamID+`"`, 1)+`]`), noShare, today), get),
		sessSc("sessions_current_source_locations_derived", sessUp(base, sessRest("GET", "sessions", 200, `[`+sessRow(sessUserID, `"Lakeside Pool"`, `null`)+`]`)), get),
		sessSc("sessions_current_share_lookup_fails", sessUp(base, others, sessRest("GET", "session_shares", 500, `{"message":"boom"}`), today), get),
		sessSc("sessions_current_share_row_without_fields", sessUp(base, others, sessRest("GET", "session_shares", 200, `[{}]`), today), get),
		sessSc("sessions_current_id_not_a_uuid_rejected_by_database", sessUp(base, sessRest("GET", "sessions", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"not-a-uuid\""}`)), sessReq("GET", "/api/sessions/current/not-a-uuid", "")),
		sessSc("sessions_current_blank_id_is_400", base, sessReq("GET", "/api/sessions/current/%20", "")),
		sessSc("sessions_current_id_with_filter_syntax_forwarded", sessUp(base, sessRest("GET", "sessions", 200, `[]`)), sessReq("GET", "/api/sessions/current/x%26select%3D%2A", "")),
		sessSc("sessions_current_query_string_ignored", sessUp(base, own), sessReq("GET", path+"?select=*", "")),
		sessRefreshScenario("sessions_current_internal_refresh_sets_no_cookies", sessUp(sessProfile, own), get),
	}
	list = append(list, sessCommonDenials("sessions_current", get, sessAnon("GET", path, ""))...)
	list = append(list, sessProfileOutcomes("sessions_current", get)...)
	list = append(list, sessFailureScenarios("sessions_current", base, "GET", "/rest/v1/sessions", get)...)
	list = append(list, sessFailureScenarios("sessions_current_share", sessUp(base, others, today), "GET", "/rest/v1/session_shares", get)...)
	return list
}

// ---- PATCH /api/sessions/{id} ----

func sessUpdateScenarios() []Scenario {
	path := "/api/sessions/" + sessSID
	patch := func(body string) Request { return sessReq("PATCH", path, body) }
	base := sessUp(sessAuth, sessProfile)
	echo := sessUp(base, sessEchoSessions("PATCH", 200))
	editable := sessUp(base, sessCanEdit(true))
	rosterBody := `{"session_day":"Monday","instructors":[{"name":"stale"}],"instructor_roster":[{"id":"` + sessAsgID + `","name":"Instructor One","account_id":null}]}`
	savedRow := sessRPC("save_session_with_instructors", 200, sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool"]`))
	syncBody := `{"session_day":"Tuesday","report_card_sync":{"previousSessionLabel":"Fall 2026","previousSessionDay":"Monday","nextSessionLabel":"Fall 2026","nextSessionDay":"Tuesday","previousTeamId":"` + sessTeamID + `","nextTeamId":""}}`

	list := []Scenario{
		sessSc("sessions_update_success", echo, patch(sessBody)),
		sessSc("sessions_update_single_field_still_rewrites_locations", echo, patch(`{"session_day":"Wednesday"}`)),
		sessSc("sessions_update_empty_object_clears_locations", echo, patch(`{}`)),
		sessSc("sessions_update_location_normalised", echo, patch(`{"location":" Hillcrest ","source_locations":["Hillcrest","hillcrest"," "]}`)),
		sessSc("sessions_update_created_by_and_team_forwarded_unchecked", echo, patch(`{"created_by":"`+sessOtherID+`","team_id":"`+sessTeamID+`","id":"`+sessOtherID+`"}`)),
		sessSc("sessions_update_dates_times_not_validated", echo, patch(`{"start_date":"not-a-date","session_start_time24":"25:99","session_season":"Smarch"}`)),
		sessSc("sessions_update_unknown_fields_forwarded", echo, patch(`{"favourite_colour":"blue"}`)),
		sessSc("sessions_update_trailing_data_ignored", echo, patch(`{"session_day":"Friday"} {"session_day":"Sunday"}`)),
		sessSc("sessions_update_not_owner_or_hidden_by_rls_is_403", sessUp(base, sessRest("PATCH", "sessions", 200, `[]`)), patch(sessBody)),
		sessSc("sessions_update_upstream_null_is_403", sessUp(base, sessRest("PATCH", "sessions", 200, `null`)), patch(sessBody)),
		sessSc("sessions_update_other_account_filters_by_its_own_id", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessProfileAs(sessOtherID, "other@example.test", "part_time"), sessRest("PATCH", "sessions", 200, `[]`)), patch(sessBody)),
		sessSc("sessions_update_id_not_a_uuid_rejected_by_database", sessUp(base, sessRest("PATCH", "sessions", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"not-a-uuid\""}`)), sessReq("PATCH", "/api/sessions/not-a-uuid", sessBody)),
		sessSc("sessions_update_database_rejects_team_move", sessUp(base, sessRest("PATCH", "sessions", 403, `{"code":"42501","message":"Cannot move session into another team"}`)), patch(`{"team_id":"`+sessTeamID+`"}`)),
		// Report-card sync after an update.
		sessSc("sessions_update_report_card_sync", sessUp(echo, sessRest("DELETE", "report_cards", 204, ``), sessRest("PATCH", "report_cards", 204, ``)), patch(syncBody)),
		sessSc("sessions_update_report_card_sync_incomplete_is_skipped", echo, patch(`{"session_day":"Tuesday","report_card_sync":{"previousSessionLabel":"Fall 2026"}}`)),
		sessSc("sessions_update_report_card_sync_not_an_object_is_skipped", echo, patch(`{"session_day":"Tuesday","report_card_sync":"yes"}`)),
		sessSc("sessions_update_report_card_clear_fails", sessUp(echo, sessRest("DELETE", "report_cards", 500, `{"message":"boom"}`)), patch(syncBody)),
		sessSc("sessions_update_report_card_move_fails", sessUp(echo, sessRest("DELETE", "report_cards", 204, ``), sessRest("PATCH", "report_cards", 409, `{"message":"duplicate key value violates unique constraint \"report_cards_key\""}`)), patch(syncBody)),
		// Instructor roster branch (database function).
		sessSc("sessions_update_roster_success", sessUp(editable, sessSaveEcho), patch(rosterBody)),
		sessSc("sessions_update_roster_success_fixed_row", sessUp(editable, savedRow), patch(rosterBody)),
		sessSc("sessions_update_roster_null_still_takes_function_path", sessUp(editable, savedRow), patch(`{"session_day":"Monday","instructor_roster":null}`)),
		sessSc("sessions_update_roster_not_allowed", sessUp(base, sessCanEdit(false)), patch(rosterBody)),
		sessSc("sessions_update_roster_permission_check_fails_is_403", sessUp(base, sessRPC("can_edit_session", 500, `{"message":"boom"}`)), patch(rosterBody)),
		sessSc("sessions_update_roster_permission_function_missing_is_403", sessUp(base, sessRPC("can_edit_session", 404, `{"code":"PGRST202","message":"Could not find the function public.can_edit_session"}`)), patch(rosterBody)),
		sessSc("sessions_update_roster_permission_answer_null_is_403", sessUp(base, sessRPC("can_edit_session", 200, `null`)), patch(rosterBody)),
		sessSc("sessions_update_roster_function_rejects", sessUp(editable, sessRPC("save_session_with_instructors", 400, `{"code":"23514","message":"Duplicate instructor identity"}`)), patch(rosterBody)),
		sessSc("sessions_update_roster_function_conflict_409", sessUp(editable, sessRPC("save_session_with_instructors", 409, `{"code":"40001","message":"could not serialize access due to concurrent update"}`)), patch(rosterBody)),
		sessSc("sessions_update_roster_function_missing", sessUp(editable, sessRPC("save_session_with_instructors", 404, `{"code":"PGRST202","message":"Could not find the function public.save_session_with_instructors"}`)), patch(rosterBody)),
		sessSc("sessions_update_roster_function_returns_null_is_403", sessUp(editable, sessRPC("save_session_with_instructors", 200, `null`)), patch(rosterBody)),
		sessSc("sessions_update_roster_with_report_card_sync", sessUp(editable, savedRow, sessRest("DELETE", "report_cards", 204, ``), sessRest("PATCH", "report_cards", 204, ``)),
			patch(`{"session_day":"Tuesday","instructor_roster":[],"report_card_sync":{"previousSessionLabel":"Fall 2026","previousSessionDay":"Monday","nextSessionLabel":"Fall 2026","nextSessionDay":"Tuesday"}}`)),
		sessWithPort(sessSc("sessions_update_roster_function_dropped", sessUp(editable, sessDrop("POST", "/rest/v1/rpc/save_session_with_instructors")), patch(rosterBody))),
		// Body errors come after authentication and the profile lookup.
		sessSc("sessions_update_invalid_json", base, patch(`{"session_day":`)),
		sessSc("sessions_update_empty_body", base, patch("")),
		sessSc("sessions_update_json_array", base, patch(`[1]`)),
		sessSc("sessions_update_json_string", base, patch(`"x"`)),
		sessSc("sessions_update_invalid_json_without_credentials_is_401", noUpstream, sessAnon("PATCH", path, `{"session_day":`)),
		sessSc("sessions_update_body_1mib_plus_1_accepted", sessUp(base, sessRest("PATCH", "sessions", 200, `[`+sessRow(sessUserID, `"Lakeside Pool"`, `["Lakeside Pool"]`)+`]`)), func() Request {
			r := patch(sessPad(`{"session_day":"Monday","notes":"`, `"}`, sessMiB+1))
			r.WantBodyLen = sessMiB + 1
			return r
		}()),
		sessRefreshScenario("sessions_update_internal_refresh_sets_no_cookies", sessUp(sessProfile, sessEchoSessions("PATCH", 200)), patch(sessBody)),
	}
	list = append(list, sessCommonDenials("sessions_update", patch(sessBody), sessAnon("PATCH", path, sessBody))...)
	list = append(list, sessProfileOutcomes("sessions_update", patch(sessBody))...)
	list = append(list, sessFailureScenarios("sessions_update", base, "PATCH", "/rest/v1/sessions", patch(sessBody))...)
	return list
}

// ---- DELETE /api/sessions/{id} ----

func sessDeleteScenarios() []Scenario {
	path := "/api/sessions/" + sessSID
	del := sessReq("DELETE", path, "")
	base := sessUp(sessAuth, sessProfile)

	list := []Scenario{
		sessSc("sessions_delete_owner", sessUp(base, sessRest("DELETE", "sessions", 204, ``)), del),
		sessSc("sessions_delete_owner_upstream_returns_rows", sessUp(base, sessRest("DELETE", "sessions", 200, `[`+sessRow(sessUserID, `"Lakeside Pool"`, `[]`)+`]`)), del),
		sessSc("sessions_delete_not_owner_nothing_deleted_still_204", sessUp(base, sessRest("DELETE", "sessions", 204, ``)), del),
		sessSc("sessions_delete_other_account_filters_by_its_own_id", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessProfileAs(sessOtherID, "other@example.test", "part_time"), sessRest("DELETE", "sessions", 204, ``)), del),
		sessSc("sessions_delete_id_not_a_uuid_rejected_by_database", sessUp(base, sessRest("DELETE", "sessions", 400, `{"code":"22P02","message":"invalid input syntax for type uuid: \"not-a-uuid\""}`)), sessReq("DELETE", "/api/sessions/not-a-uuid", "")),
		sessSc("sessions_delete_body_ignored", sessUp(base, sessRest("DELETE", "sessions", 204, ``)), sessReq("DELETE", path, `{"created_by":"`+sessOtherID+`"}`)),
		sessSc("sessions_delete_query_string_ignored", sessUp(base, sessRest("DELETE", "sessions", 204, ``)), sessReq("DELETE", path+"?created_by=someone-else", "")),
		sessSc("sessions_delete_database_refuses_with_foreign_key_conflict", sessUp(base, sessRest("DELETE", "sessions", 409, `{"code":"23503","message":"update or delete on table \"sessions\" violates foreign key constraint"}`)), del),
		sessRefreshScenario("sessions_delete_internal_refresh_sets_no_cookies", sessUp(sessProfile, sessRest("DELETE", "sessions", 204, ``)), del),
	}
	list = append(list, sessCommonDenials("sessions_delete", del, sessAnon("DELETE", path, ""))...)
	list = append(list, sessProfileOutcomes("sessions_delete", del)...)
	for _, s := range sessFailureScenarios("sessions_delete", base, "DELETE", "/rest/v1/sessions", del) {
		if s.Name == "sessions_delete_upstream_success_not_json" {
			continue // a delete never reads the response body
		}
		list = append(list, s)
	}
	list = append(list, sessSc("sessions_delete_upstream_success_not_json_is_ignored", sessUp(base, sessRest("DELETE", "sessions", 200, `<html>ok</html>`)), del))
	return list
}

// A rejected write stops after authentication. A later valid write on
// the same session still checks caller visibility and the expected revision.
func TestSessionsValidateWrites(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impUserID)
		const path = "/api/sessions/" + sessSID
		for _, tc := range []struct{ method, path, body string }{
			{"POST", "/api/sessions", "null"},
			{"PATCH", path, "null"},
			{"PATCH", path, `{"season":"Winter"}`},
		} {
			checkGuardedCalls(t, c.json(t, tc.method, tc.path, tc.body), 400)
		}
		// Session shares are retired and must not call any provider.
		retired := c.json(t, "POST", "/api/session-shares", "null")
		if retired.Status != 404 || retired.Body != `{"error":"not_found"}`+"\n" || len(retired.Upstream) != 0 {
			t.Fatal("retired session sharing should return a fixed 404 without upstream calls")
		}

		fake.JSON("POST", "/rest/v1/rpc/create_csv_session", 200, `"`+sessSID+`"`)
		fake.JSON("POST", "/rest/v1/rpc/my_session_snapshot", 200,
			`{"account_id":"`+impUserID+`","centres":[],"instructors":[],"classes":[],"pools":[],
            "sessions":[{"id":"`+sessSID+`","centre_name":"Test Pool","responsible":true,"revision":1}]}`)
		body := `{"program_id":"` + guardedProgram + `","centre_id":"` + guardedCentre + `",
            "weekday":1,"start_date":"2026-09-14","end_date":"2026-12-07","start_time":"17:30","end_time":"18:30"}`
		checkGuardedCalls(t, c.json(t, "POST", "/api/sessions", body), 403)
		body = strings.Replace(body, "{", `{"csv":true,`, 1)
		created := c.json(t, "POST", "/api/sessions", body)
		checkGuardedCalls(t, created, 200, "POST /rest/v1/rpc/create_csv_session", "POST /rest/v1/rpc/my_session_snapshot")
		if !strings.Contains(created.Body, `"id":"`+sessSID+`"`) {
			t.Fatal("missing saved session")
		}

		fake.On("POST", "/rest/v1/rpc/update_session", func(w http.ResponseWriter, r *http.Request) {
			args := jsonBody(r)
			if args["p_session"] != sessSID || args["p_expected_revision"] != float64(1) {
				t.Error("wrong session or revision forwarded to update_session")
			}
			impReply(w, 200, `{"id":"`+sessSID+`","season":"Winter","revision":2}`)
		})
		patch := `{"season":"Winter","expected_revision":1}`
		saved := c.json(t, "PATCH", path, patch)
		checkGuardedCalls(t, saved, 200, "POST /rest/v1/rpc/update_session")
		if !strings.Contains(saved.Body, `"revision":2`) {
			t.Fatal("missing updated revision")
		}
		fake.JSON("POST", "/rest/v1/rpc/update_session", 409, `{"code":"40001","message":"private detail"}`)
		stale := c.json(t, "PATCH", path, patch)
		checkGuardedCalls(t, stale, 409, "POST /rest/v1/rpc/update_session")
		if stale.Body != `{"error":"stale"}`+"\n" {
			t.Fatal("stale revision should return a fixed error")
		}
	})
}

// ---- wrong verbs, through the production-shaped handler ----

func sessWrongVerbScenarios() []Scenario {
	var list []Scenario
	add := func(slug, method, path string) {
		list = append(list, sessSc("sessions_"+slug+"_wrong_verb_"+strings.ToLower(method), noUpstream, Request{Method: method, Path: path}))
	}
	sid := "/api/sessions/" + sessSID
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		add("create", m, "/api/sessions")
	}
	for _, m := range []string{"POST", "PUT", "HEAD"} {
		add("mine", m, "/api/sessions/mine")
	}
	for _, m := range []string{"POST", "PUT", "DELETE", "PATCH", "HEAD"} {
		add("current", m, "/api/sessions/current/"+sessSID)
		add("share_today", m, "/api/session-shares/today")
		add("instructors", m, sid+"/instructors")
		add("linkable", m, sid+"/linkable-profiles")
	}
	for _, m := range []string{"GET", "PUT", "POST"} {
		add("update", m, sid)
		add("delete", m, sid)
	}
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		add("share_create", m, "/api/session-shares")
	}
	for _, m := range []string{"POST", "PUT", "DELETE", "PATCH", "HEAD"} {
		add("assignments_list", m, sid+"/instructor-assignments")
	}
	for _, m := range []string{"GET", "PUT", "POST", "DELETE"} {
		add("assignments_link", m, sid+"/instructor-assignments/"+sessAsgID)
	}
	return list
}
