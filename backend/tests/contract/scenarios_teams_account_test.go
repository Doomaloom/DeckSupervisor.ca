package contract

// GET /api/account and PUT /api/profile.

func accountScenarios() []Scenario {
	get := tmGet("/api/account")
	profilesGet := "/rest/v1/profiles"
	hide := func(w *tmWorld) { w.hideProfiles = true }
	dropProfile := func(user string) func(*tmWorld) {
		return func(w *tmWorld) {
			var kept []map[string]any
			for _, p := range w.profiles {
				if p["id"] != tmUserID(user) {
					kept = append(kept, p)
				}
			}
			w.profiles = kept
		}
	}
	list := []Scenario{
		tmSc("account_get_part_time", "member", nil, get),
		tmSc("account_get_full_time", "owner", nil, get),
		tmSc("account_get_pending_invites", "invitee", nil, get),
		tmSc("account_get_other_account_no_teams", "cand", nil, get),
		tmSc("account_get_query_ignored", "member", nil, tmGet("/api/account?refresh=1&team=x")),
		// An unknown or empty account type gets neither workflow capability.
		tmSc("account_get_unknown_account_type", "member", tmRaw("GET", profilesGet, 200,
			`[{"id":"`+tmMemberID+`","email":"member@example.test","first_name":"Mia","last_name":"Member","location":"Lakeview Pool","account_type":"admin","role":"admin","created_at":"2026-01-01T00:00:00+00:00"}]`), get),
		tmSc("account_get_null_account_type_and_names", "member", tmRaw("GET", profilesGet, 200,
			`[{"id":"`+tmMemberID+`","email":null,"first_name":null,"last_name":null,"location":null,"account_type":null}]`), get),
		tmSc("account_get_extra_profile_rows_ignored", "member", tmRaw("GET", profilesGet, 200,
			`[{"id":"`+tmMemberID+`","email":"member@example.test","first_name":"Mia","last_name":"Member","location":null,"account_type":"part_time"},{"id":"`+tmOwnerID+`","email":"owner@example.test","first_name":"Olive","last_name":"Ownerton","location":null,"account_type":"full_time"}]`), get),
		tmSc("account_get_invite_team_not_visible", "invitee", tmRaw("GET", "/rest/v1/team_invites", 200,
			`[{"id":"`+tmInvite1+`","team_id":"`+tmTeam1+`","status":"pending","teams":null}]`), get),
		tmSc("account_get_null_lists", "member", tmMany(
			tmRaw("GET", "/rest/v1/team_invites", 200, `null`),
			tmRaw("GET", "/rest/v1/team_members", 200, `null`)), get),
		// A signed-in user with no profile row: the profile is created, then read again.
		tmSc("account_get_profile_missing_is_created", "stranger", dropProfile("stranger"), get),
		tmSc("account_get_profile_missing_insert_refused", "stranger", tmMany(dropProfile("stranger"),
			tmRaw("POST", profilesGet, 403, `{"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"profiles\""}`)), get),
		tmSc("account_get_profile_missing_after_insert", "stranger", tmMany(dropProfile("stranger"), hide), get),
		tmSc("account_get_profile_insert_conflict", "stranger", tmMany(dropProfile("stranger"),
			tmRaw("POST", profilesGet, 409, `{"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"profiles_pkey\""}`)), get),
		tmSc("account_get_profile_not_json", "member", tmRaw("GET", profilesGet, 200, `not json`), get),
		tmSc("account_get_invites_upstream_503", "member", tmRaw("GET", "/rest/v1/team_invites", 503, `{"message":"invites unavailable"}`), get),
		tmSc("account_get_invites_table_missing", "member", tmRaw("GET", "/rest/v1/team_invites", 404, `{"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table 'public.team_invites' in the schema cache"}`), get),
		tmSc("account_get_memberships_upstream_503", "member", tmRaw("GET", "/rest/v1/team_members", 503, `{"message":"memberships unavailable"}`), get),
		tmSc("account_get_memberships_forbidden", "member", tmRaw("GET", "/rest/v1/team_members", 403, `{"code":"42501","details":null,"hint":null,"message":"permission denied for table team_members"}`), get),
		tmPorted(tmSc("account_get_memberships_connection_dropped", "member", tmDropMut("GET", "/rest/v1/team_members"), get)),
	}
	list = append(list, tmAuthFailures("account_get", get)...)
	list = append(list, tmRefreshScenarios("account_get", "owner", get)...)
	list = append(list, tmUpstreamFailures("account_get_profile", "member", get, "GET", profilesGet, "profiles")...)
	return list
}

func tmUserID(key string) string {
	for _, u := range tmUsers() {
		if u.Key == key {
			return u.ID
		}
	}
	return ""
}

func profileScenarios() []Scenario {
	put := func(body string) Request { return tmBody("PUT", "/api/profile", body) }
	const ok = `{"first_name":"Mia","last_name":"Swimmer","location":"Harbour Pool"}`
	bigName := tmBigString(tmMiB + 1)
	big := `{"first_name":"` + bigName + `","last_name":"Big","location":null}`
	list := []Scenario{
		tmSc("profile_put_success", "member", nil, put(ok)),
		tmSc("profile_put_full_time_account", "owner", nil, put(ok)),
		tmSc("profile_put_names_trimmed", "member", nil, put(`{"first_name":"  Mia  ","last_name":"\tSwimmer\n","location":"  Harbour Pool  "}`)),
		tmSc("profile_put_location_null", "member", nil, put(`{"first_name":"Mia","last_name":"Swimmer","location":null}`)),
		tmSc("profile_put_location_omitted", "member", nil, put(`{"first_name":"Mia","last_name":"Swimmer"}`)),
		tmSc("profile_put_location_empty_string", "member", nil, put(`{"first_name":"Mia","last_name":"Swimmer","location":""}`)),
		tmSc("profile_put_empty_object_blanks_names", "member", nil, put(`{}`)),
		tmSc("profile_put_json_null_blanks_names", "member", nil, put(`null`)),
		tmSc("profile_put_unicode_and_html", "member", nil, put(`{"first_name":"Zoë <b>","last_name":"O'Brien & Co","location":"Café Pool"}`)),
		// Only first_name, last_name and location are read from the body; everything
		// else is dropped before the upstream call (the call carries id and email
		// from the verified session, never from the body).
		tmSc("profile_put_privileged_fields_not_forwarded", "member", nil, put(
			`{"first_name":"Mia","last_name":"Swimmer","location":"Harbour Pool","account_type":"full_time","role":"admin","employment":"full_time","employment_type":"full_time","is_admin":true,"id":"`+tmOwnerID+`","email":"owner@example.test","owner_id":"`+tmOwnerID+`"}`)),
		tmSc("profile_put_trailing_data_ignored", "member", nil, put(ok+` {"first_name":"Other"}`)),
		tmSc("profile_put_no_content_type", "member", nil, Request{Method: "PUT", Path: "/api/profile", Body: ok}),
		tmSc("profile_put_form_encoded_body", "member", nil, Request{Method: "PUT", Path: "/api/profile", Header: map[string]string{"Content-Type": "application/x-www-form-urlencoded"}, Body: "first_name=Mia&last_name=Swimmer"}),
		tmSc("profile_put_query_string_ignored", "member", nil, tmBody("PUT", "/api/profile?first_name=Zed&account_type=full_time", ok)),
		tmSc("profile_put_profile_missing_is_created", "stranger", func(w *tmWorld) { w.profiles = nil }, put(ok)),
		// Malformed input.
		tmSc("profile_put_invalid_json", "member", nil, put(`{"first_name":`)),
		tmSc("profile_put_empty_body", "member", nil, put(``)),
		tmSc("profile_put_array_body", "member", nil, put(`[]`)),
		tmSc("profile_put_string_body", "member", nil, put(`"Mia"`)),
		tmSc("profile_put_first_name_wrong_type", "member", nil, put(`{"first_name":5,"last_name":"Swimmer"}`)),
		tmSc("profile_put_last_name_null_is_blank", "member", nil, put(`{"first_name":"Mia","last_name":null}`)),
		tmSc("profile_put_location_wrong_type", "member", nil, put(`{"first_name":"Mia","last_name":"Swimmer","location":["Pool"]}`)),
		tmSc("profile_put_unknown_fields_ignored", "member", nil, put(`{"first_name":"Mia","last_name":"Swimmer","favourite_stroke":"fly"}`)),
		// Upstream outcomes.
		tmSc("profile_put_upstream_returns_no_rows", "member", tmRaw("POST", "/rest/v1/profiles", 201, `[]`), put(ok)),
		tmSc("profile_put_upstream_returns_null", "member", tmRaw("POST", "/rest/v1/profiles", 201, `null`), put(ok)),
		tmSc("profile_put_upstream_returns_extra_fields", "member", tmRaw("POST", "/rest/v1/profiles", 201,
			`[{"id":"`+tmMemberID+`","email":"member@example.test","first_name":"Mia","last_name":"Swimmer","location":null,"account_type":"full_time","created_at":"2026-01-01T00:00:00+00:00","role":"admin"}]`), put(ok)),
		tmSc("profile_put_upstream_returns_two_rows", "member", tmRaw("POST", "/rest/v1/profiles", 201,
			`[{"id":"a","email":"a@example.test","first_name":"A","last_name":"A","location":null,"account_type":"part_time"},{"id":"b","email":"b@example.test","first_name":"B","last_name":"B","location":null,"account_type":"part_time"}]`), put(ok)),
		tmSc("profile_put_upstream_email_conflict", "member", tmRaw("POST", "/rest/v1/profiles", 409,
			`{"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"profiles_email_key\""}`), put(ok)),
		tmSc("profile_put_upstream_rls_refused", "member", tmRaw("POST", "/rest/v1/profiles", 403,
			`{"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"profiles\""}`), put(ok)),
		tmSc("profile_put_upstream_returns_text", "member", tmRaw("POST", "/rest/v1/profiles", 200, `not json`), put(ok)),
		// Size: the handler reads the whole body (no limit), so just over 1 MiB is accepted.
		func() Scenario {
			s := tmSc("profile_put_body_over_1mib_accepted", "member", nil, put(big))
			s.Request.WantBodyLen = len(big)
			return s
		}(),
	}
	list = append(list, tmAuthFailures("profile_put", put(ok))...)
	list = append(list, tmBodyAuthFailures("profile_put", "PUT", "/api/profile")...)
	list = append(list, tmRefreshScenarios("profile_put", "member", put(ok))...)
	list = append(list, tmUpstreamFailures("profile_put", "member", put(ok), "POST", "/rest/v1/profiles", "profiles")...)
	return list
}
