package contract

import "strings"

const staffEntryNotSaved = "Entry was not saved; it may no longer be accessible"

func staffCreateScenarios(k staffKind) []Scenario {
	p := "create_" + k.name + "_"
	rest := k.rest()
	stored := func(check func([]byte) string) func(*Fake) {
		return staffWrite("POST", rest, 201, `[`+k.one+`]`, "return=representation", check)
	}
	want := sameObject(k.createWant, k.timeKeys...)
	post := sreq("POST", k.list, k.createBody)
	ok := stored(want)
	var all []Scenario
	all = append(all, staffCommon(staffRoute{p + "route", post, ok, []string{"PUT"}})...)
	all = append(all,
		sc(p+"success", staffAuthed(ok), post),
		sc(p+"client_owner_and_server_fields_not_forwarded", staffAuthed(ok), sreq("POST", k.list,
			withExtra(k.createBody, `"created_by":"someone-else","author":{"email":"x@example.test"},"team_id":"`+staffTeamID+`","id":"client-chosen","created_at":"2000-01-01T00:00:00Z","updated_at":"2000-01-01T00:00:00Z","unknown":1`))),
		sc(p+"session_id_not_checked_by_handler_upstream_decides", staffAuthed(stored(sameObject(staffWithSession(k.createWant, "50000000-0000-4000-8000-0000000000ff"), k.timeKeys...))), sreq("POST", k.list, strings.Replace(k.createBody, staffSessionID, "50000000-0000-4000-8000-0000000000ff", 1))),
		sc(p+"only_session_id_is_enough_for_handler", staffAuthed(stored(sameObject(k.createOnlySI, k.timeKeys...))), sreq("POST", k.list, `{"session_id":"`+staffSessionID+`"}`)),
		sc(p+"wrong_field_types_forwarded_untouched", staffAuthed(stored(rawHas(k.wrongFrag))), sreq("POST", k.list, k.wrongTypes)),
		sc(p+"trailing_data_accepted", staffAuthed(ok), sreq("POST", k.list, k.createBody+` {"ignored":true}`)),
		sc(p+"invalid_json", staffAuthed(), sreq("POST", k.list, `{bad`)),
		sc(p+"empty_body", staffAuthed(), sreq("POST", k.list, ``)),
		sc(p+"null_body", staffAuthed(), sreq("POST", k.list, `null`)),
		sc(p+"array_body", staffAuthed(), sreq("POST", k.list, `[]`)),
		sc(p+"empty_object_no_editable_fields", staffAuthed(), sreq("POST", k.list, `{}`)),
		sc(p+"only_unknown_fields_no_editable_fields", staffAuthed(), sreq("POST", k.list, `{"foo":1,"created_by":"x"}`)),
		sc(p+"missing_session_id", staffAuthed(), sreq("POST", k.list, `{`+k.extraEdits+`}`)),
		sc(p+"blank_session_id", staffAuthed(), sreq("POST", k.list, `{"session_id":"   "}`)),
		sc(p+"session_id_wrong_type", staffAuthed(), sreq("POST", k.list, `{"session_id":42,`+k.extraEdits+`}`)),
		sc(p+"invalid_body_without_cookies_unauthorized_wins", noUpstream, anonReq(sreq("POST", k.list, `{bad`))),
		sc(p+"upstream_returns_no_row", staffAuthed(staffWrite("POST", rest, 201, `[]`, "return=representation", nil)), post),
		sc(p+"upstream_returns_two_rows", staffAuthed(staffWrite("POST", rest, 201, `[`+k.one+`,`+k.one+`]`, "return=representation", nil)), post),
		sc(p+"no_size_limit_over_1MiB_accepted", staffAuthed(stored(bigField(k.bigField, 1<<20+1))), sreq("POST", k.list, staffBigBody(k, "session_id", staffSessionID))),
	)
	all = append(all, staffFailures(p+"final", post, nil, "POST", rest)...)
	return all
}

// withExtra adds already-encoded members to a JSON object body.
func withExtra(body, members string) string {
	return strings.TrimSuffix(body, "}") + "," + members + "}"
}

// staffBigBody builds a validly shaped create body with one value over 1 MiB.
func staffBigBody(k staffKind, idField, id string) string {
	if k.name == "notes" {
		return `{"` + idField + `":"` + id + `","text":"` + strings.Repeat("t", 1<<20+1) + `"}`
	}
	return `{"` + idField + `":"` + id + `","report_data":{"blob":"` + strings.Repeat("r", 1<<20+1) + `"}}`
}

func staffUpdateScenarios(k staffKind) []Scenario {
	p := "update_" + k.name + "_"
	rest := k.rest()
	idPath := k.list + "/" + k.itemID
	stored := func(check func([]byte) string) func(*Fake) {
		return staffWrite("PATCH", rest, 200, `[`+k.one+`]`, "return=representation", check)
	}
	want := sameObject(k.updateWant, k.timeKeys...)
	patch := sreq("PATCH", idPath, k.updateBody)
	ok := stored(want)
	var all []Scenario
	all = append(all, staffCommon(staffRoute{p + "route", patch, ok, []string{"GET", "PUT", "POST"}})...)
	all = append(all,
		sc(p+"success_author", staffAuthed(ok), patch),
		sc(p+"partial_fields", staffAuthed(stored(sameObject(k.partialWant, k.timeKeys...))), sreq("PATCH", idPath, k.partialBody)),
		sc(p+"null_value_forwarded_to_clear_field", staffAuthed(stored(sameObject(k.nullWant, k.timeKeys...))), sreq("PATCH", idPath, k.nullBody)),
		sc(p+"create_only_and_server_fields_not_forwarded", staffAuthed(stored(sameObject(k.partialWant, k.timeKeys...))),
			sreq("PATCH", idPath, withExtra(k.partialBody, `"session_id":"50000000-0000-4000-8000-0000000000ff","note_type":"x","created_by":"someone-else","author":{},"id":"other","created_at":"2000-01-01T00:00:00Z","updated_at":"2000-01-01T00:00:00Z"`))),
		sc(p+"wrong_field_types_forwarded_untouched", staffAuthed(stored(rawHas(k.wrongFrag))), sreq("PATCH", idPath, strings.Replace(k.wrongTypes, `"session_id":"`+staffSessionID+`",`, "", 1))),
		sc(p+"only_non_editable_fields", staffAuthed(), sreq("PATCH", idPath, k.onlyNonEdit)),
		sc(p+"empty_object", staffAuthed(), sreq("PATCH", idPath, `{}`)),
		sc(p+"null_body", staffAuthed(), sreq("PATCH", idPath, `null`)),
		sc(p+"array_body", staffAuthed(), sreq("PATCH", idPath, `[]`)),
		sc(p+"invalid_json", staffAuthed(), sreq("PATCH", idPath, `{bad`)),
		sc(p+"empty_body", staffAuthed(), sreq("PATCH", idPath, ``)),
		sc(p+"trailing_data_accepted", staffAuthed(ok), sreq("PATCH", idPath, k.updateBody+`{"x":1}`)),
		sc(p+"invalid_body_without_cookies_unauthorized_wins", noUpstream, anonReq(sreq("PATCH", idPath, `{bad`))),
		sc(p+"other_account_or_not_visible_rls_returns_no_row", staffAuthed(staffWrite("PATCH", rest, 200, `[]`, "return=representation", nil)), patch),
		sc(p+"upstream_returns_two_rows", staffAuthed(staffWrite("PATCH", rest, 200, `[`+k.one+`,`+k.one+`]`, "return=representation", nil)), patch),
		sc(p+"upstream_204_no_body", staffAuthed(staffWrite("PATCH", rest, 204, ``, "return=representation", nil)), patch),
		sc(p+"odd_id_is_filter_value", staffAuthed(stored(nil)), sreq("PATCH", k.list+"/a%2Cb%20c", k.updateBody)),
		sc(p+"no_size_limit_over_1MiB_accepted", staffAuthed(stored(bigField(k.bigField, 1<<20+1))), sreq("PATCH", idPath, strings.Replace(staffBigBody(k, "x", "y"), `"x":"y",`, "", 1))),
	)
	all = append(all, staffFailures(p+"final", patch, nil, "PATCH", rest)...)
	return all
}

func staffDeleteScenarios(k staffKind) []Scenario {
	p := "delete_" + k.name + "_"
	rest := k.rest()
	idPath := k.list + "/" + k.itemID
	del := sreq("DELETE", idPath, "")
	removed := staffWrite("DELETE", rest, 200, `[{"id":"`+k.itemID+`"}]`, "return=representation", nil)
	var all []Scenario
	all = append(all, staffCommon(staffRoute{p + "route", del, removed, []string{"GET", "PUT", "POST"}})...)
	all = append(all,
		sc(p+"success_author", staffAuthed(removed), del),
		sc(p+"other_account_or_not_visible_rls_returns_no_row", staffAuthed(staffWrite("DELETE", rest, 200, `[]`, "return=representation", nil)), del),
		sc(p+"upstream_returns_two_rows", staffAuthed(staffWrite("DELETE", rest, 200, `[{"id":"a"},{"id":"b"}]`, "return=representation", nil)), del),
		sc(p+"upstream_204_no_body", staffAuthed(staffWrite("DELETE", rest, 204, ``, "return=representation", nil)), del),
		sc(p+"odd_id_is_filter_value", staffAuthed(removed), sreq("DELETE", k.list+"/a%2Cb%20c", "")),
		sc(p+"body_ignored", staffAuthed(removed), sreq("DELETE", idPath, `{bad`)),
	)
	all = append(all, staffFailures(p+"final", del, nil, "DELETE", rest)...)
	return all
}

func staffWithSession(m map[string]any, id string) map[string]any {
	out := map[string]any{}
	for key, v := range m {
		out[key] = v
	}
	out["session_id"] = id
	return out
}
