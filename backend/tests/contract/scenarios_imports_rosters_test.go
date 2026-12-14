package contract

import "strings"

// ---- POST /api/custom-rosters, POST /api/custom-rosters/resolve,
// DELETE /api/custom-rosters/{id} ----

const (
	impRostersPath  = "/api/custom-rosters"
	impResolvePath  = "/api/custom-rosters/resolve"
	impHashSam      = "8bf6143a89f0bc4f4ab7c580470a5b5cb3a210ff5a0e80981e6a8d8f011d617a" // "sam swimmer"
	impHashAlex     = "1ce88b9dc47f82ba508f702121785244b9b4bf552282f5481db9bf65bbefccd5" // "alex o neil"
	impHashCasey    = "6cae48828fb8ed3001d9e6f8caaac2132410f10b068cfc97431cf9117a3f8d03" // "casey chen"
	impRosterCreate = "2026-09-01T12:00:00Z"
)

func impDeletePath(id, sessionID string) string {
	p := impRostersPath + "/" + id
	if sessionID != "" {
		p += "?sessionId=" + sessionID
	}
	return p
}

func impSaveBody(names string) string {
	return `{"sessionId":"` + impSID + `","day":"Monday","roster":{"id":"` + impRosterID + `","serviceName":"Splash 1 Group","instructor":" Ivy Instructor ","sourceCodes":["90001","90002"],"studentNames":` + names + `,"createdAt":"2026-01-01T00:00:00Z"}}`
}

func impResolveBody(students string) string {
	return `{"sessionId":"` + impSID + `","day":"Monday","students":` + students + `}`
}

func impBearer(r Request) Request {
	h := map[string]string{"Authorization": "Bearer {{VAR:ACCESS}}"}
	for k, v := range r.Header {
		if k != "Cookie" {
			h[k] = v
		}
	}
	r.Header = h
	return r
}

func impSeedRoster(owner string, hashes ...string) impRosterRow2 {
	return impRosterRow2{ID: impRosterID, SessionID: impSID, OwnerID: owner, Day: "Monday", ServiceName: "Splash 1 Group", Instructor: "Ivy Instructor", SourceCodes: []string{"90001"}, StudentHashes: hashes, CreatedAt: impRosterCreate}
}

// impLegacyEdit / impLegacyRead answer the fallback table reads used when the
// access RPC errors.
func impLegacySessions(body string) func(*Fake) { return impRest("GET", "sessions", 200, body) }

func impRosterScenarios() []Scenario {
	var all []Scenario
	all = append(all, impSaveScenarios()...)
	all = append(all, impResolveScenarios()...)
	all = append(all, impRosterDeleteScenarios()...)
	all = append(all, impWrongVerbs("rosters_save", impRostersPath, true, "GET", "PUT", "DELETE", "PATCH", "HEAD")...)
	all = append(all, impWrongVerbs("rosters_resolve", impResolvePath, true, "GET", "PUT", "DELETE", "PATCH", "HEAD")...)
	all = append(all, impWrongVerbs("rosters_delete", impRostersPath+"/"+impRosterID, true, "GET", "POST", "PUT", "PATCH", "HEAD")...)
	return all
}

// impRosterCredentialMatrix are the identity outcomes the three routes share.
// up is what the route calls after authentication (success path).
func impRosterCredentialMatrix(prefix string, cookie Request, ok func(*Fake)) []Scenario {
	bearer := impBearer(cookie)
	anon := cookie
	anon.Header = map[string]string{}
	for k, v := range cookie.Header {
		if k != "Cookie" {
			anon.Header[k] = v
		}
	}
	authOnly := func(withUser func(*Fake)) func(*Fake) { return impUp(withUser, ok) }
	list := []Scenario{
		impRosterSc(prefix+"_bearer_success", impUp(impAuth, ok), bearer),
		impRosterSc(prefix+"_bearer_wins_over_cookie_in_the_same_request", impUp(impAuth, ok), impWithHeader(cookie, "Authorization", "Bearer {{VAR:ACCESS}}")),
		impRosterSc(prefix+"_malformed_header_blocks_valid_cookie", noUpstream, impWithHeader(cookie, "Authorization", "Token {{VAR:ACCESS}}")),
		impRosterSc(prefix+"_lowercase_bearer_scheme_rejected", noUpstream, impWithHeader(anon, "Authorization", "bearer {{VAR:ACCESS}}")),
		impRosterSc(prefix+"_basic_scheme_rejected", noUpstream, impWithHeader(anon, "Authorization", "Basic dXNlcjpwYXNz")),
		impRosterSc(prefix+"_empty_bearer_token_rejected", noUpstream, impWithHeader(anon, "Authorization", "Bearer   ")),
		impRosterSc(prefix+"_whitespace_authorization_header_falls_back_to_cookie", authOnly(impAuth), impWithHeader(cookie, "Authorization", "   ")),
		impRosterSc(prefix+"_bearer_refused_by_provider", impUp(func(f *Fake) { f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`) }), bearer),
		impRosterSc(prefix+"_bearer_provider_outage_is_401", impUp(func(f *Fake) { f.JSON("GET", "/auth/v1/user", 503, `{"msg":"upstream unavailable"}`) }), bearer),
		impRosterSc(prefix+"_bearer_user_response_without_id", impUp(func(f *Fake) { f.JSON("GET", "/auth/v1/user", 200, `{"email":"swimmer@example.test"}`) }), bearer),
		impRosterSc(prefix+"_bearer_user_response_not_json", impUp(func(f *Fake) { f.JSON("GET", "/auth/v1/user", 200, `<html>ok</html>`) }), bearer),
		impRosterSc(prefix+"_no_credentials", noUpstream, anon),
		impRosterSc(prefix+"_cookie_session_refused", providerRefuses, cookie),
		impRosterSc(prefix+"_cookie_auth_outage_is_401", providerOutage, cookie),
		impRefreshScenarioEnv(prefix+"_internal_refresh_sets_no_cookies", ok, cookie),
		impWithEnv(impSc(prefix+"_config_missing_pepper_is_500", impUp(impAuth, ok), cookie), "CUSTOM_ROSTER_PEPPER", ""),
		impRosterSc(prefix+"_config_missing_supabase_url_is_500", noUpstream, cookie),
		impRosterSc(prefix+"_config_service_key_missing_is_500", noUpstream, cookie),
		impRosterSc(prefix+"_config_service_key_not_service_role_is_500", noUpstream, cookie),
	}
	// config scenarios need their own environment; patch them in place.
	for i := range list {
		switch list[i].Name {
		case prefix + "_config_missing_supabase_url_is_500":
			list[i] = impWithEnv(impSc(list[i].Name, noUpstream, cookie), "CUSTOM_ROSTER_PEPPER", impPepper, "SUPABASE_URL", "")
		case prefix + "_config_service_key_missing_is_500":
			list[i] = impWithEnv(impSc(list[i].Name, noUpstream, cookie), "CUSTOM_ROSTER_PEPPER", impPepper, "SUPABASE_SERVICE_ROLE_KEY", "")
		case prefix + "_config_service_key_not_service_role_is_500":
			list[i] = impWithEnv(impSc(list[i].Name, noUpstream, cookie), "CUSTOM_ROSTER_PEPPER", impPepper, "SUPABASE_SERVICE_ROLE_KEY", "not-a-service-key")
		}
	}
	return list
}

func impRefreshScenarioEnv(name string, rest func(*Fake), req Request) Scenario {
	return impRefreshScenario(name, rest, req, "CUSTOM_ROSTER_PEPPER", impPepper)
}

// ---- save ----

func impSaveScenarios() []Scenario {
	post := func(body string) Request { return impReq("POST", impRostersPath, body) }
	names := `["Sam Swimmer"," sam  swimmer ","","   ","Alex O'Neil"]`
	good := post(impSaveBody(names))
	store := func(seed ...impRosterRow2) *impRosterStore {
		s := newImpRosterStore(seed...)
		s.expect = []string{impHashSam, impHashAlex}
		return s
	}
	insertPath := func(seed ...impRosterRow2) func(*Fake) { return store(seed...).register }
	saveReady := func(extra ...func(*Fake)) func(*Fake) {
		return impUp(append([]func(*Fake){impAuth, impAccess("can_edit_session", true), insertPath()}, extra...)...)
	}
	list := []Scenario{
		impRosterSc("imports_rosters_save_inserts_new_roster", saveReady(), good),
		impRosterSc("imports_rosters_save_updates_existing_owner_roster", impUp(impAuth, impAccess("can_edit_session", true), insertPath(impSeedRoster(impUserID, impHashCasey))), good),
		impRosterSc("imports_rosters_save_existing_roster_of_another_owner_inserts_new_row", impUp(impAuth, impAccess("can_edit_session", true), insertPath(impSeedRoster(impOtherID, impHashCasey))), good),
		impRosterSc("imports_rosters_save_names_normalised_trimmed_and_deduplicated_before_hashing", saveReady(), post(impSaveBody(`["SAM   SWIMMER","alex o'neil"]`))),
		impRosterSc("imports_rosters_save_no_students_sends_empty_hash_list", impUp(impAuth, impAccess("can_edit_session", true), func(f *Fake) { s := newImpRosterStore(); s.register(f) }), post(impSaveBody(`[]`))),
		impRosterSc("imports_rosters_save_student_names_null_sends_empty_hash_list", impUp(impAuth, impAccess("can_edit_session", true), func(f *Fake) { s := newImpRosterStore(); s.register(f) }), post(impSaveBody(`null`))),
		impRosterSc("imports_rosters_save_source_codes_null_sent_as_empty_list", saveReady(), post(strings.Replace(impSaveBody(names), `["90001","90002"]`, `null`, 1))),
		impRosterSc("imports_rosters_save_unknown_fields_ignored", saveReady(), post(strings.Replace(impSaveBody(names), `"day":"Monday"`, `"day":"Monday","ownerId":"`+impOtherID+`","extra":1`, 1))),
		impRosterSc("imports_rosters_save_client_owner_id_and_created_at_ignored", saveReady(), post(strings.Replace(impSaveBody(names), `"serviceName"`, `"owner_id":"`+impOtherID+`","created_at":"1999-01-01","serviceName"`, 1))),
		impRosterSc("imports_rosters_save_trailing_data_ignored", saveReady(), post(impSaveBody(names)+` {"x":1}`)),
		impRosterSc("imports_rosters_save_form_content_type_still_parsed", saveReady(), impWithHeader(good, "Content-Type", "text/plain")),
		impRosterSc("imports_rosters_save_no_content_type_still_parsed", saveReady(), func() Request { r := good; r.Header = map[string]string{"Cookie": impCookies}; return r }()),
		// permission
		impRosterSc("imports_rosters_save_not_permitted_is_forbidden", impUp(impAuth, impAccess("can_edit_session", false)), good),
		impRosterSc("imports_rosters_save_permission_answer_object_result", impUp(impAuth, impRPC("can_edit_session", 200, `{"result":true}`), insertPath()), good),
		impRosterSc("imports_rosters_save_permission_answer_row_list", impUp(impAuth, impRPC("can_edit_session", 200, `[{"can_edit_session":true}]`), insertPath()), good),
		impRosterSc("imports_rosters_save_permission_answer_not_boolean_falls_back_to_owner_lookup", impUp(impAuth, impRPC("can_edit_session", 200, `"yes"`), impLegacySessions(`[{"id":"`+impSID+`"}]`), insertPath()), good),
		impRosterSc("imports_rosters_save_rpc_error_falls_back_owner_lookup_allows", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impLegacySessions(`[{"id":"`+impSID+`"}]`), insertPath()), good),
		impRosterSc("imports_rosters_save_rpc_missing_falls_back_owner_lookup_allows", impUp(impAuth, impRPC("can_edit_session", 404, `{"code":"PGRST202","message":"missing"}`), impLegacySessions(`[{"id":"`+impSID+`"}]`), insertPath()), good),
		impRosterSc("imports_rosters_save_rpc_error_falls_back_owner_lookup_denies", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impLegacySessions(`[]`)), good),
		impRosterSc("imports_rosters_save_rpc_error_and_fallback_error", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impRest("GET", "sessions", 500, `{"message":"boom"}`)), good),
		impRosterSc("imports_rosters_save_rpc_error_and_fallback_not_json", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impRest("GET", "sessions", 200, `<html>ok</html>`)), good),
		// validation
		impRosterSc("imports_rosters_save_missing_roster_id", impUp(impAuth), post(strings.Replace(impSaveBody(names), `"id":"`+impRosterID+`",`, ``, 1))),
		impRosterSc("imports_rosters_save_missing_session_id", impUp(impAuth), post(strings.Replace(impSaveBody(names), `"sessionId":"`+impSID+`",`, ``, 1))),
		impRosterSc("imports_rosters_save_missing_day", impUp(impAuth), post(strings.Replace(impSaveBody(names), `"day":"Monday",`, ``, 1))),
		impRosterSc("imports_rosters_save_missing_service_name", impUp(impAuth), post(strings.Replace(impSaveBody(names), `"serviceName":"Splash 1 Group",`, ``, 1))),
		impRosterSc("imports_rosters_save_empty_object", impUp(impAuth), post(`{}`)),
		impRosterSc("imports_rosters_save_json_null_body", impUp(impAuth), post(`null`)),
		impRosterSc("imports_rosters_save_whitespace_only_service_name_accepted", saveReady(), post(strings.Replace(impSaveBody(names), `Splash 1 Group`, `   `, 1))),
		impRosterSc("imports_rosters_save_empty_body", impUp(impAuth), post("")),
		impRosterSc("imports_rosters_save_invalid_json", impUp(impAuth), post(`{"sessionId":`)),
		impRosterSc("imports_rosters_save_json_array_body", impUp(impAuth), post(`[]`)),
		impRosterSc("imports_rosters_save_wrong_type_student_names", impUp(impAuth), post(impSaveBody(`"Sam Swimmer"`))),
		impRosterSc("imports_rosters_save_wrong_type_source_codes", impUp(impAuth), post(strings.Replace(impSaveBody(names), `["90001","90002"]`, `"90001"`, 1))),
		impRosterSc("imports_rosters_save_wrong_type_roster_id_number", impUp(impAuth), post(strings.Replace(impSaveBody(names), `"id":"`+impRosterID+`"`, `"id":7`, 1))),
		impRosterSc("imports_rosters_save_roster_is_not_an_object", impUp(impAuth), post(`{"sessionId":"`+impSID+`","day":"Monday","roster":"x"}`)),
		// which error wins
		impRosterSc("imports_rosters_save_invalid_json_without_credentials_is_401", noUpstream, impAnon("POST", impRostersPath, `{"sessionId":`)),
		impWithEnv(impSc("imports_rosters_save_invalid_json_without_pepper_is_500", noUpstream, post(`{"sessionId":`)), "CUSTOM_ROSTER_PEPPER", ""),
		impRosterSc("imports_rosters_save_missing_fields_beat_permission_check", impUp(impAuth), post(`{"sessionId":"`+impSID+`"}`)),
		// upstream failures after permission
		impRosterSc("imports_rosters_save_update_upstream_not_json", impUp(impAuth, impAccess("can_edit_session", true), impRest("PATCH", "custom_rosters", 200, `<html>ok</html>`)), good),
		impRosterSc("imports_rosters_save_update_upstream_returns_null", impUp(impAuth, impAccess("can_edit_session", true), impRest("PATCH", "custom_rosters", 200, `null`), impRest("POST", "custom_rosters", 201, `[]`)), good),
	}
	list = append(list, impRosterCredentialMatrix("imports_rosters_save", good, saveReadyOnly())...)
	// failures of the update and insert calls
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_save_update_"+o.slug, func(f *Fake) {
			impUp(impAuth, impAccess("can_edit_session", true))(f)
			o.apply(f, "PATCH", "/rest/v1/custom_rosters")
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		if o.slug == "upstream_success_not_json" {
			continue // covered above
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_save_insert_"+o.slug, func(f *Fake) {
			impUp(impAuth, impAccess("can_edit_session", true), impRest("PATCH", "custom_rosters", 200, `[]`))(f)
			o.apply(f, "POST", "/rest/v1/custom_rosters")
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		if o.slug == "upstream_success_not_json" {
			s.Name = "imports_rosters_save_insert_upstream_success_not_json_is_ignored"
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_save_permission_rpc_"+o.slug+"_then_legacy_unavailable", func(f *Fake) {
			impAuth(f)
			o.apply(f, "POST", "/rest/v1/rpc/can_edit_session")
			impRest("GET", "sessions", 500, `{"message":"boom"}`)(f)
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	// sizes: the handler decodes the JSON body without a cap
	sized := func(name string, total int) Scenario {
		body := impPad(impSaveBody(names)[:len(impSaveBody(names))-1], "}", total)
		s := impRosterSc(name, saveReady(), post(body))
		s.Request.WantBodyLen = total
		return s
	}
	list = append(list,
		sized("imports_rosters_save_body_1mib_minus_1", 1<<20-1),
		sized("imports_rosters_save_body_1mib", 1<<20),
		sized("imports_rosters_save_body_1mib_plus_1", 1<<20+1),
		sized("imports_rosters_save_body_4mib_has_no_limit", 4<<20),
	)
	return list
}

// saveReadyOnly is the post-authentication path of a save: permission, update miss, insert.
func saveReadyOnly() func(*Fake) {
	return impUp(impAccess("can_edit_session", true), func(f *Fake) {
		s := newImpRosterStore()
		s.expect = []string{impHashSam, impHashAlex}
		s.register(f)
	})
}

// ---- resolve ----

func impResolveScenarios() []Scenario {
	post := func(body string) Request { return impReq("POST", impResolvePath, body) }
	students := `[{"id":"stu-1","name":"Sam  SWIMMER"},{"id":"stu-3","name":"Casey Chen"},{"id":"","name":"No Id"},{"id":"stu-5","name":"   "}]`
	good := post(impResolveBody(students))
	seed := func(rows ...impRosterRow2) func(*Fake) { return newImpRosterStore(rows...).register }
	canRead := impAccess("can_read_session", true)
	ready := func(rows ...impRosterRow2) func(*Fake) {
		return impUp(impAuth, canRead, impTodayVar, seed(rows...))
	}
	row := impSeedRoster(impUserID, impHashSam)
	list := []Scenario{
		impRosterSc("imports_rosters_resolve_matches_students_by_name_hash", ready(row), good),
		impRosterSc("imports_rosters_resolve_two_rosters_in_store_order", ready(row, func() impRosterRow2 {
			r := impSeedRoster(impOtherID, impHashCasey)
			r.ID = "00000000-0000-4000-8000-0000000000f2"
			r.Instructor = ""
			r.SourceCodes = nil
			return r
		}()), good),
		impRosterSc("imports_rosters_resolve_roster_without_matching_students_has_empty_id_list", ready(impSeedRoster(impUserID, impHashAlex)), good),
		impRosterSc("imports_rosters_resolve_no_rosters_is_empty_list", ready(), good),
		impRosterSc("imports_rosters_resolve_other_day_not_returned", ready(func() impRosterRow2 { r := row; r.Day = "Tuesday"; return r }()), good),
		impRosterSc("imports_rosters_resolve_other_session_not_returned", ready(func() impRosterRow2 { r := row; r.SessionID = "00000000-0000-4000-8000-0000000000a9"; return r }()), good),
		impRosterSc("imports_rosters_resolve_roster_of_another_owner_in_same_session_is_returned", ready(impSeedRoster(impOtherID, impHashSam)), good),
		impRosterSc("imports_rosters_resolve_students_null_or_empty", ready(row), post(impResolveBody(`null`))),
		impRosterSc("imports_rosters_resolve_students_omitted", ready(row), post(`{"sessionId":"`+impSID+`","day":"Monday"}`)),
		impRosterSc("imports_rosters_resolve_unknown_fields_ignored", ready(row), post(strings.Replace(impResolveBody(students), `"day"`, `"extra":true,"day"`, 1))),
		impRosterSc("imports_rosters_resolve_trailing_data_ignored", ready(row), post(impResolveBody(students)+` []`)),
		impRosterSc("imports_rosters_resolve_day_and_session_are_url_escaped_in_the_query", impUp(impAuth, impRPC("can_read_session", 200, `true`), seed()), post(`{"sessionId":"a b&c=d","day":"x y/z"}`)),
		// permission
		impRosterSc("imports_rosters_resolve_not_permitted_is_forbidden", impUp(impAuth, impAccess("can_read_session", false)), good),
		impRosterSc("imports_rosters_resolve_rpc_error_falls_back_to_owner_lookup", impUp(impAuth, impRPC("can_read_session", 500, `{"message":"boom"}`), impLegacySessions(`[{"id":"`+impSID+`"}]`), impTodayVar, seed(row)), good),
		impRosterSc("imports_rosters_resolve_rpc_error_falls_back_to_todays_share", impUp(impAuth, impRPC("can_read_session", 500, `{"message":"boom"}`), impLegacySessions(`[]`), impShares(`[{"id":"share-1"}]`), seed(row)), good),
		impRosterSc("imports_rosters_resolve_rpc_error_no_owner_no_share_is_forbidden", impUp(impAuth, impRPC("can_read_session", 500, `{"message":"boom"}`), impLegacySessions(`[]`), impShares(`[]`)), good),
		impRosterSc("imports_rosters_resolve_rpc_error_owner_lookup_fails", impUp(impAuth, impRPC("can_read_session", 500, `{"message":"boom"}`), impRest("GET", "sessions", 500, `{"message":"boom"}`)), good),
		impRosterSc("imports_rosters_resolve_rpc_error_share_lookup_fails", impUp(impAuth, impRPC("can_read_session", 500, `{"message":"boom"}`), impLegacySessions(`[]`), impTodayVar, impRest("GET", "session_shares", 500, `{"message":"boom"}`)), good),
		// validation
		impRosterSc("imports_rosters_resolve_missing_day", impUp(impAuth), post(`{"sessionId":"`+impSID+`","students":[]}`)),
		impRosterSc("imports_rosters_resolve_missing_session_id", impUp(impAuth), post(`{"day":"Monday","students":[]}`)),
		impRosterSc("imports_rosters_resolve_empty_object", impUp(impAuth), post(`{}`)),
		impRosterSc("imports_rosters_resolve_json_null_body", impUp(impAuth), post(`null`)),
		impRosterSc("imports_rosters_resolve_empty_body", impUp(impAuth), post("")),
		impRosterSc("imports_rosters_resolve_invalid_json", impUp(impAuth), post(`{"sessionId":`)),
		impRosterSc("imports_rosters_resolve_json_array_body", impUp(impAuth), post(`[]`)),
		impRosterSc("imports_rosters_resolve_wrong_type_students", impUp(impAuth), post(impResolveBody(`"Sam"`))),
		impRosterSc("imports_rosters_resolve_wrong_type_student_id", impUp(impAuth), post(impResolveBody(`[{"id":1,"name":"Sam"}]`))),
		impRosterSc("imports_rosters_resolve_invalid_json_without_credentials_is_401", noUpstream, impAnon("POST", impResolvePath, `{"sessionId":`)),
		impWithEnv(impSc("imports_rosters_resolve_invalid_json_without_pepper_is_500", noUpstream, post(`{"sessionId":`)), "CUSTOM_ROSTER_PEPPER", ""),
		// upstream shape
		impRosterSc("imports_rosters_resolve_row_with_null_columns", impUp(impAuth, canRead, impRest("GET", "custom_rosters", 200, `[{"id":"r1","service_name":"Splash","instructor":null,"source_codes":null,"student_hashes":null,"created_at":"2026-09-01T12:00:00Z"}]`)), good),
		impRosterSc("imports_rosters_resolve_row_with_unexpected_columns", impUp(impAuth, canRead, impRest("GET", "custom_rosters", 200, `[{"id":"r1","service_name":"Splash","instructor":"Ivy","source_codes":["1"],"student_hashes":["`+impHashSam+`"],"created_at":"x","owner_id":"`+impOtherID+`"}]`)), good),
		impRosterSc("imports_rosters_resolve_fetch_not_json", impUp(impAuth, canRead, impRest("GET", "custom_rosters", 200, `<html>ok</html>`)), good),
		impRosterSc("imports_rosters_resolve_fetch_returns_object", impUp(impAuth, canRead, impRest("GET", "custom_rosters", 200, `{"message":"no"}`)), good),
	}
	list = append(list, impRosterCredentialMatrix("imports_rosters_resolve", good, impUp(canRead, impTodayVar, seed(row)))...)
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_resolve_fetch_"+o.slug, func(f *Fake) {
			impUp(impAuth, canRead)(f)
			o.apply(f, "GET", "/rest/v1/custom_rosters")
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		if o.slug == "upstream_success_not_json" {
			continue
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_resolve_permission_rpc_"+o.slug+"_then_legacy_unavailable", func(f *Fake) {
			impAuth(f)
			o.apply(f, "POST", "/rest/v1/rpc/can_read_session")
			impRest("GET", "sessions", 500, `{"message":"boom"}`)(f)
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	sized := func(name string, total int) Scenario {
		body := impResolveBody(students)
		s := impRosterSc(name, ready(row), post(impPad(body[:len(body)-1], "}", total)))
		s.Request.WantBodyLen = total
		return s
	}
	list = append(list,
		sized("imports_rosters_resolve_body_1mib_minus_1", 1<<20-1),
		sized("imports_rosters_resolve_body_1mib", 1<<20),
		sized("imports_rosters_resolve_body_1mib_plus_1", 1<<20+1),
		sized("imports_rosters_resolve_body_4mib_has_no_limit", 4<<20),
	)
	return list
}

// ---- delete ----

func impRosterDeleteScenarios() []Scenario {
	del := func(path string) Request { return impReq("DELETE", path, "") }
	good := del(impDeletePath(impRosterID, impSID))
	seed := func(rows ...impRosterRow2) func(*Fake) { return newImpRosterStore(rows...).register }
	canEdit := impAccess("can_edit_session", true)
	ready := func(rows ...impRosterRow2) func(*Fake) { return impUp(impAuth, canEdit, seed(rows...)) }
	own := impSeedRoster(impUserID, impHashSam)
	resolveAfter := impReq("POST", impResolvePath, impResolveBody(`[{"id":"stu-1","name":"Sam Swimmer"}]`))
	withBefore := func(s Scenario, before ...Request) Scenario {
		for _, b := range before {
			s.Before = append(s.Before, Step{Request: b, WantStatus: 204})
		}
		return s
	}
	list := []Scenario{
		impRosterSc("imports_rosters_delete_owner_roster", ready(own), good),
		impRosterSc("imports_rosters_delete_roster_that_does_not_exist_is_204", ready(), good),
		impRosterSc("imports_rosters_delete_roster_of_another_owner_is_204_and_deletes_nothing", ready(impSeedRoster(impOtherID, impHashSam)), good),
		withBefore(impRosterSc("imports_rosters_delete_removes_own_roster_for_later_resolve", impUp(impAuth, canEdit, impAccess("can_read_session", true), impTodayVar, seed(own)), resolveAfter), good),
		withBefore(impRosterSc("imports_rosters_delete_leaves_another_owners_roster_for_later_resolve", impUp(impAuth, canEdit, impAccess("can_read_session", true), impTodayVar, seed(impSeedRoster(impOtherID, impHashSam))), resolveAfter), good),
		impRosterSc("imports_rosters_delete_not_permitted_is_forbidden", impUp(impAuth, impAccess("can_edit_session", false)), good),
		impRosterSc("imports_rosters_delete_rpc_error_falls_back_owner_lookup_allows", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impLegacySessions(`[{"id":"`+impSID+`"}]`), seed(own)), good),
		impRosterSc("imports_rosters_delete_rpc_error_falls_back_owner_lookup_denies", impUp(impAuth, impRPC("can_edit_session", 500, `{"message":"boom"}`), impLegacySessions(`[]`)), good),
		impRosterSc("imports_rosters_delete_missing_session_id", impUp(impAuth), del(impDeletePath(impRosterID, ""))),
		impRosterSc("imports_rosters_delete_blank_session_id", impUp(impAuth), del(impRostersPath+"/"+impRosterID+"?sessionId=")),
		impRosterSc("imports_rosters_delete_session_id_in_body_not_used", impUp(impAuth), impReq("DELETE", impDeletePath(impRosterID, ""), `{"sessionId":"`+impSID+`"}`)),
		impRosterSc("imports_rosters_delete_first_session_id_wins", ready(own), del(impDeletePath(impRosterID, impSID)+"&sessionId=other")),
		impRosterSc("imports_rosters_delete_id_is_url_escaped_in_the_query", impUp(impAuth, impRPC("can_edit_session", 200, `true`), seed()), del(impDeletePath("a%20b%2Bc", "s%26x%3Dy"))),
		impRosterSc("imports_rosters_delete_body_ignored", ready(own), impReq("DELETE", impDeletePath(impRosterID, impSID), `{"id":"other"}`)),
		impRosterSc("imports_rosters_delete_id_with_encoded_slash_does_not_route", noUpstream, del(impRostersPath+"/a%2Fb?sessionId="+impSID)),
		impRosterSc("imports_rosters_delete_trailing_slash_does_not_route", noUpstream, del(impRostersPath+"/"+impRosterID+"/?sessionId="+impSID)),
		impRosterSc("imports_rosters_delete_on_the_resolve_path_treats_resolve_as_a_roster_id", impUp(impAuth), del(impRostersPath+"/resolve")),
		impRosterSc("imports_rosters_delete_invalid_json_body_irrelevant_without_credentials_is_401", noUpstream, impAnon("DELETE", impDeletePath(impRosterID, ""), `{`)),
		impRosterSc("imports_rosters_delete_missing_session_id_without_credentials_is_401", noUpstream, impAnon("DELETE", impDeletePath(impRosterID, ""), "")),
	}
	list = append(list, impRosterCredentialMatrix("imports_rosters_delete", good, impUp(canEdit, seed(own)))...)
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_delete_"+o.slug, func(f *Fake) {
			impUp(impAuth, canEdit)(f)
			o.apply(f, "DELETE", "/rest/v1/custom_rosters")
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		if o.slug == "upstream_success_not_json" {
			s.Name = "imports_rosters_delete_upstream_success_not_json_is_ignored"
		}
		list = append(list, s)
	}
	for _, o := range impFailures {
		o := o
		s := impRosterSc("imports_rosters_delete_permission_rpc_"+o.slug+"_then_legacy_unavailable", func(f *Fake) {
			impAuth(f)
			o.apply(f, "POST", "/rest/v1/rpc/can_edit_session")
			impRest("GET", "sessions", 500, `{"message":"boom"}`)(f)
		}, good)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	return list
}
