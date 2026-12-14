package contract

import "net/http"

// ---- POST /api/session-shares and GET /api/session-shares/today ----

// sessShareInsert accepts the insert only when the backend overwrote shared_by
// with the caller, whatever the client sent.
func sessShareInsert(f *Fake) {
	f.On("POST", "/rest/v1/session_shares", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		if body["shared_by"] != sessUserID {
			sessReply(w, 400, `{"message":"shared_by was not set to the caller"}`)
			return
		}
		sessReply(w, 201, ``)
	})
}

func sessShareScenarios() []Scenario {
	const path = "/api/session-shares"
	post := func(body string) Request { return sessReq("POST", path, body) }
	shareBody := `{"session_id":"` + sessSID + `","shared_with":"` + sessOtherID + `","share_date":"2026-12-14","allow_roster_edits":false}`

	list := []Scenario{
		sessSc("sessions_share_create_success", sessUp(sessAuth, sessShareInsert), post(shareBody)),
		sessSc("sessions_share_create_with_roster_edits", sessUp(sessAuth, sessShareInsert), post(`{"session_id":"`+sessSID+`","shared_with":"`+sessOtherID+`","share_date":"2026-12-14","allow_roster_edits":true}`)),
		sessSc("sessions_share_create_client_shared_by_overwritten", sessUp(sessAuth, sessShareInsert), post(`{"session_id":"`+sessSID+`","shared_with":"`+sessOtherID+`","shared_by":"`+sessOtherID+`"}`)),
		sessSc("sessions_share_create_with_self_not_checked", sessUp(sessAuth, sessShareInsert), post(`{"session_id":"`+sessSID+`","shared_with":"`+sessUserID+`"}`)),
		sessSc("sessions_share_create_no_ownership_check_before_insert", sessUp(sessAuth, sessShareInsert), post(`{"session_id":"`+sessOtherID+`","shared_with":"`+sessOtherID+`"}`)),
		sessSc("sessions_share_create_unknown_fields_forwarded", sessUp(sessAuth, sessShareInsert), post(`{"session_id":"`+sessSID+`","shared_with":"`+sessOtherID+`","id":"`+sessAsgID+`","favourite_colour":"blue"}`)),
		sessSc("sessions_share_create_empty_object", sessUp(sessAuth, sessShareInsert), post(`{}`)),
		sessSc("sessions_share_create_trailing_data_ignored", sessUp(sessAuth, sessShareInsert), post(shareBody+` {"shared_by":"`+sessOtherID+`"}`)),
		sessSc("sessions_share_create_form_content_type_still_parsed", sessUp(sessAuth, sessShareInsert), withSessHeader(post(shareBody), "Content-Type", "text/plain")),
		sessSc("sessions_share_create_duplicate_share_409", sessUp(sessAuth, sessRest("POST", "session_shares", 409, `{"code":"23505","message":"duplicate key value violates unique constraint \"session_shares_session_id_shared_with_share_date_key\""}`)), post(shareBody)),
		sessSc("sessions_share_create_not_owner_rls_denied", sessUp(sessAuth, sessRest("POST", "session_shares", 403, `{"code":"42501","message":"new row violates row-level security policy for table \"session_shares\""}`)), post(shareBody)),
		sessSc("sessions_share_create_unknown_user_foreign_key", sessUp(sessAuth, sessRest("POST", "session_shares", 409, `{"code":"23503","message":"insert or update on table \"session_shares\" violates foreign key constraint"}`)), post(shareBody)),
		sessSc("sessions_share_create_bad_date_rejected_by_database", sessUp(sessAuth, sessRest("POST", "session_shares", 400, `{"code":"22007","message":"invalid input syntax for type date: \"tomorrow\""}`)), post(`{"session_id":"`+sessSID+`","shared_with":"`+sessOtherID+`","share_date":"tomorrow"}`)),
		sessSc("sessions_share_create_no_profile_lookup_for_other_account", sessUp(sessAuthAs(sessOtherID, "other@example.test"), sessRest("POST", "session_shares", 201, ``)), post(shareBody)),
		sessSc("sessions_share_create_invalid_json", sessAuthUp(), post(`{"session_id":`)),
		sessSc("sessions_share_create_empty_body", sessAuthUp(), post("")),
		sessSc("sessions_share_create_json_array", sessAuthUp(), post(`[]`)),
		sessSc("sessions_share_create_json_string", sessAuthUp(), post(`"share"`)),
		sessSc("sessions_share_create_invalid_json_without_credentials_is_401", noUpstream, sessAnon("POST", path, `{"session_id":`)),
		sessSized2(sessSc("sessions_share_create_body_1mib_plus_1", sessUp(sessAuth, sessRest("POST", "session_shares", 201, ``)), post("")), sessMiB+1),
		sessRefreshScenario("sessions_share_create_internal_refresh_sets_no_cookies", sessShareInsert, post(shareBody)),
	}
	list = append(list, sessCommonDenials("sessions_share_create", post(shareBody), sessAnon("POST", path, shareBody))...)
	for _, s := range sessFailureScenarios("sessions_share_create", sessAuth, "POST", "/rest/v1/session_shares", post(shareBody)) {
		if s.Name == "sessions_share_create_upstream_success_not_json" {
			continue // the response body is never read
		}
		list = append(list, s)
	}
	return list
}

func sessAuthUp() func(*Fake) { return sessAuth }

func sessSized2(s Scenario, n int) Scenario {
	s.Request.Body = sessPad(`{"session_id":"`+sessSID+`","notes":"`, `"}`, n)
	s.Request.WantBodyLen = n
	return s
}

func sessShareTodayScenarios() []Scenario {
	const path = "/api/session-shares/today"
	get := sessReq("GET", path, "")
	today := sessSetToday
	rows := func(body string) func(*Fake) {
		return sessUp(sessAuth, today, sessRest("GET", "session_shares", 200, body))
	}
	embedded := `{"id":"` + sessAsgID + `","share_date":"` + "2026-12-14" + `","allow_roster_edits":false,"sessions":` + sessRow(sessOtherID, `"Lakeside Pool"`, `[]`) + `}`

	list := []Scenario{
		sessSc("sessions_share_today_success", rows(`[`+embedded+`]`), get),
		sessSc("sessions_share_today_success_empty", rows(`[]`), get),
		sessSc("sessions_share_today_upstream_null_is_null", rows(`null`), get),
		sessSc("sessions_share_today_session_hidden_by_rls_is_null_member", rows(`[{"id":"`+sessAsgID+`","share_date":"2026-12-14","allow_roster_edits":true,"sessions":null}]`), get),
		sessSc("sessions_share_today_extra_columns_passed_through", rows(`[{"id":"`+sessAsgID+`","share_date":"2026-12-14","allow_roster_edits":true,"sessions":null,"shared_by":"`+sessOtherID+`"}]`), get),
		sessSc("sessions_share_today_other_account", sessUp(sessAuthAs(sessOtherID, "other@example.test"), today, sessRest("GET", "session_shares", 200, `[]`)), get),
		sessSc("sessions_share_today_query_string_ignored", rows(`[]`), sessReq("GET", path+"?shared_with=someone-else&share_date=2000-01-01", "")),
		sessRefreshScenario("sessions_share_today_internal_refresh_sets_no_cookies", sessUp(today, sessRest("GET", "session_shares", 200, `[]`)), get),
	}
	list = append(list, sessCommonDenials("sessions_share_today", get, sessAnon("GET", path, ""))...)
	list = append(list, sessFailureScenarios("sessions_share_today", sessUp(sessAuth, today), "GET", "/rest/v1/session_shares", get)...)
	return list
}
