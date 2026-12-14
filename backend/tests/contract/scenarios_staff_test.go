package contract

import (
	"net/http"
	"strings"
	"time"
)

func init() { registerFamily("staff", staffScenarios) }

func staffScenarios() []Scenario {
	var all []Scenario
	all = append(all, staffAssignmentScenarios()...)
	all = append(all, staffListScenarios(staffNotesKind)...)
	all = append(all, staffListScenarios(staffReportsKind)...)
	all = append(all, staffCreateScenarios(staffNotesKind)...)
	all = append(all, staffCreateScenarios(staffReportsKind)...)
	all = append(all, staffUpdateScenarios(staffNotesKind)...)
	all = append(all, staffUpdateScenarios(staffReportsKind)...)
	all = append(all, staffDeleteScenarios(staffNotesKind)...)
	all = append(all, staffDeleteScenarios(staffReportsKind)...)
	all = append(all, staffCardScenarios()...)
	return all
}

// ---- shared scenario helpers ----

func staffVars() map[string]string {
	v := sessionVars()
	v["EXPIRED"] = syntheticJWT(time.Now().Add(-48 * time.Hour).Unix())
	v["NEWACCESS"] = syntheticJWT(farFutureExp + 1)
	v["NEWREFRESH"] = "refresh-rotated-placeholder"
	return v
}

// sc builds a staff scenario that records upstream JSON field names. The
// caller is signed in (both session cookies) unless the request says otherwise.
func sc(name string, up func(*Fake), req Request) Scenario {
	return Scenario{
		Name: "staff_" + name, Vars: staffVars(), Upstream: up, Request: req,
		UpstreamFields: true, Gen: staffGens, Rules: staffRules,
	}
}

// sreq is a signed-in request with a JSON content type.
func sreq(method, path, body string) Request {
	return Request{
		Method: method, Path: path, Body: body,
		Header: map[string]string{
			"Cookie":       cookieHeader(sessionVars())["Cookie"],
			"Content-Type": "application/json",
		},
	}
}

// anonReq is the same request with no cookies.
func anonReq(r Request) Request {
	r.Header = map[string]string{"Content-Type": "application/json"}
	return r
}

// withExpiredAccess swaps the access cookie for an expired token and keeps the
// refresh cookie, so the backend refreshes the session internally.
func withExpiredAccess(r Request) Request {
	r.Header = map[string]string{
		"Cookie":       "decksupervisor_access_token={{VAR:EXPIRED}}; decksupervisor_refresh_token=" + sessionVars()["REFRESH"],
		"Content-Type": "application/json",
	}
	return r
}

// staffAuthed is a successful identity check followed by the route's own calls.
func staffAuthed(fs ...func(*Fake)) func(*Fake) {
	return staffAll(append([]func(*Fake){providerUserOK}, fs...)...)
}

// staffRoute is one pair's success request and the upstream calls it needs after
// the identity check; the generic denial, refresh and failure cases derive from it.
type staffRoute struct {
	key  string
	req  Request
	ok   func(*Fake)
	verb []string // wrong verbs to probe on this path
}

// staffCommon builds the cases every pair needs: no cookies, refused session,
// provider outage, internal refresh with an expired access token, wrong verbs.
func staffCommon(r staffRoute) []Scenario {
	vars := staffVars()
	rotate := onToken(200, tokenBody(vars["NEWACCESS"], vars["NEWREFRESH"], farFutureExp+1, 3600))
	list := []Scenario{
		sc(r.key+"_no_cookies", noUpstream, anonReq(r.req)),
		sc(r.key+"_session_refused", providerRefuses, r.req),
		sc(r.key+"_provider_unavailable", providerOutage, r.req),
		sc(r.key+"_internal_refresh_expired_access", staffAll(onUser401, rotate, r.ok), withExpiredAccess(r.req)),
	}
	for _, verb := range r.verb {
		w := r.req
		w.Method = verb
		w.Body = ""
		list = append(list, sc(r.key+"_wrong_verb_"+strings.ToLower(verb), noUpstream, w))
	}
	return list
}

func onUser401(f *Fake) { f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`) }

// staffFailures covers the upstream failures of the route's final data call.
func staffFailures(prefix string, req Request, pre func(*Fake), method, path string) []Scenario {
	fail := func(suffix string, status int, body string) Scenario {
		return sc(prefix+suffix, staffAuthed(pre, staffOn(method, path, status, body)), req)
	}
	return []Scenario{
		fail("_upstream_401", 401, `{"message":"JWT expired"}`),
		fail("_upstream_403", 403, `{"code":"42501","message":"new row violates row-level security policy"}`),
		fail("_upstream_404", 404, `{"code":"PGRST205","message":"Could not find the table in the schema cache"}`),
		fail("_upstream_409", 409, `{"code":"23505","message":"duplicate key value violates unique constraint"}`),
		fail("_upstream_500", 500, `{"message":"internal error"}`),
		fail("_upstream_502_not_json", 502, `<html>bad gateway</html>`),
		sc(prefix+"_upstream_dropped", staffAuthed(pre, staffDropOn(method, path)), req),
	}
}

// ---- request assignments ----

const staffAssignRow = `{"id":"` + staffAssignID + `","event_id":"EVT-0001","term":"Winter 2027","location":"Pool A","instructor":"Coach Sample","created_at":"2026-12-01T10:00:00Z","updated_at":"2026-12-02T10:00:00Z"}`
const staffAssignRow2 = `{"id":"a0000000-0000-4000-8000-000000000002","event_id":"EVT-0002","term":"Fall 2026","location":"Pool B","instructor":"Coach Example","created_at":"2026-09-01T10:00:00Z","updated_at":"2026-09-02T10:00:00Z","internal_flag":"dropped-by-handler"}`

const assignPath = "/api/request-assignments"

func staffAssignmentScenarios() []Scenario {
	full, part := staffProfile("full_time"), staffProfile("part_time")
	rest := "/rest/v1/request_assignments"
	listOK := staffOn("GET", rest, 200, `[`+staffAssignRow2+`,`+staffAssignRow+`]`)
	var all []Scenario

	// GET
	get := sreq("GET", assignPath+"?term=Winter%202027&location=Pool%20A", "")
	all = append(all, staffCommon(staffRoute{"assign_list", get, staffAll(full, listOK), []string{"PUT", "PATCH", "DELETE"}})...)
	all = append(all,
		sc("assign_list_success", staffAuthed(full, listOK), get),
		sc("assign_list_no_filters", staffAuthed(full, listOK), sreq("GET", assignPath, "")),
		sc("assign_list_filters_trimmed_blank_ignored", staffAuthed(full, listOK), sreq("GET", assignPath+"?term=%20Winter%202027%20&location=%20%20&unknown=1", "")),
		sc("assign_list_part_time_caller_allowed", staffAuthed(part, listOK), get),
		sc("assign_list_empty", staffAuthed(full, staffOn("GET", rest, 200, `[]`)), get),
		sc("assign_list_upstream_null", staffAuthed(full, staffOn("GET", rest, 200, `null`)), get),
		sc("assign_list_upstream_not_json", staffAuthed(full, staffOn("GET", rest, 200, `not json`)), get),
		sc("assign_list_profile_created_on_first_use", staffAuthed(func(f *Fake) {
			calls := 0
			f.On("GET", "/rest/v1/profiles", func(w http.ResponseWriter, _ *http.Request) {
				calls++
				if calls == 1 {
					staffReply(w, 200, `[]`)
					return
				}
				staffReply(w, 200, `[{"id":"`+staffUserID+`","email":"swimmer@example.test","first_name":"","last_name":"","location":null,"account_type":"part_time"}]`)
			})
			staffOn("POST", "/rest/v1/profiles", 201, "")(f)
			listOK(f)
		}), get),
		sc("assign_list_profile_missing_after_create", staffAuthed(staffOn("GET", "/rest/v1/profiles", 200, `[]`), staffOn("POST", "/rest/v1/profiles", 201, "")), get),
		sc("assign_list_profile_403", staffAuthed(staffOn("GET", "/rest/v1/profiles", 403, `{"message":"permission denied for table profiles"}`)), get),
		sc("assign_list_profile_dropped", staffAuthed(staffDropOn("GET", "/rest/v1/profiles")), get),
		sc("assign_list_invalid_session_with_params_no_cookies", noUpstream, anonReq(sreq("GET", assignPath+"?term=x", ""))),
	)
	all = append(all, staffFailures("assign_list", get, full, "GET", rest)...)

	// POST
	postBody := `{"eventId":" EVT-0001 ","term":"  Winter   2027 ","location":" Pool A ","instructor":" Coach Sample "}`
	post := sreq("POST", assignPath, postBody)
	postWant := sameObject(map[string]any{"event_id": "EVT-0001", "term": "Winter 2027", "location": "Pool A", "instructor": "Coach Sample"}, "updated_at")
	merge := "resolution=merge-duplicates,return=representation"
	created := func(check func([]byte) string) func(*Fake) {
		return staffWrite("POST", rest, 201, `[`+staffAssignRow+`]`, merge, check)
	}
	all = append(all, staffCommon(staffRoute{"assign_create", post, staffAll(full, created(postWant)), []string{"PUT"}})...)
	all = append(all,
		sc("assign_create_success", staffAuthed(full, created(postWant)), post),
		sc("assign_create_extra_client_fields_not_forwarded", staffAuthed(full, created(postWant)),
			sreq("POST", assignPath, `{"id":"client-chosen","created_by":"someone-else","createdAt":"2000-01-01T00:00:00Z","updated_at":"2000-01-01T00:00:00Z","eventId":" EVT-0001 ","term":"  Winter   2027 ","location":" Pool A ","instructor":" Coach Sample "}`)),
		sc("assign_create_part_time_forbidden", staffAuthed(part), post),
		sc("assign_create_part_time_with_invalid_body_forbidden_wins", staffAuthed(part), sreq("POST", assignPath, `{bad`)),
		sc("assign_create_no_cookies_with_invalid_body_unauthorized_wins", noUpstream, anonReq(sreq("POST", assignPath, `{bad`))),
		sc("assign_create_invalid_json", staffAuthed(full), sreq("POST", assignPath, `{bad`)),
		sc("assign_create_empty_body", staffAuthed(full), sreq("POST", assignPath, ``)),
		sc("assign_create_array_body", staffAuthed(full), sreq("POST", assignPath, `[]`)),
		sc("assign_create_null_body_missing_fields", staffAuthed(full), sreq("POST", assignPath, `null`)),
		sc("assign_create_empty_object_missing_fields", staffAuthed(full), sreq("POST", assignPath, `{}`)),
		sc("assign_create_wrong_field_type", staffAuthed(full), sreq("POST", assignPath, `{"eventId":1,"term":"t","location":"l","instructor":"i"}`)),
		sc("assign_create_blank_after_trim", staffAuthed(full), sreq("POST", assignPath, `{"eventId":"E","term":"   ","location":"l","instructor":"i"}`)),
		sc("assign_create_missing_event_id", staffAuthed(full), sreq("POST", assignPath, `{"term":"t","location":"l","instructor":"i"}`)),
		sc("assign_create_missing_term", staffAuthed(full), sreq("POST", assignPath, `{"eventId":"E","location":"l","instructor":"i"}`)),
		sc("assign_create_missing_location", staffAuthed(full), sreq("POST", assignPath, `{"eventId":"E","term":"t","instructor":"i"}`)),
		sc("assign_create_missing_instructor", staffAuthed(full), sreq("POST", assignPath, `{"eventId":"E","term":"t","location":"l"}`)),
		sc("assign_create_trailing_data_accepted", staffAuthed(full, created(postWant)), sreq("POST", assignPath, postBody+` {"ignored":true}`)),
		sc("assign_create_upstream_returns_no_row", staffAuthed(full, staffWrite("POST", rest, 201, `[]`, merge, nil)), post),
		sc("assign_create_profile_403", staffAuthed(staffOn("GET", "/rest/v1/profiles", 403, `{"message":"permission denied for table profiles"}`)), post),
		sc("assign_create_no_size_limit_1MiB_event_id", staffAuthed(full, created(bigField("event_id", 1<<20+1))),
			sreq("POST", assignPath, `{"eventId":"`+strings.Repeat("e", 1<<20+1)+`","term":"Winter 2027","location":"Pool A","instructor":"Coach Sample"}`)),
	)
	all = append(all, staffFailures("assign_create", post, full, "POST", rest)...)

	// PATCH
	idPath := assignPath + "/" + staffAssignID
	patchBody := `{"eventId":" EVT-0009 ","term":" Spring   2027","location":" Pool C ","instructor":" Coach Other "}`
	patch := sreq("PATCH", idPath, patchBody)
	patched := func(check func([]byte) string) func(*Fake) {
		return staffWrite("PATCH", rest, 200, `[`+staffAssignRow+`]`, "return=representation", check)
	}
	patchWant := sameObject(map[string]any{"event_id": "EVT-0009", "term": "Spring 2027", "location": "Pool C", "instructor": "Coach Other"}, "updated_at")
	all = append(all, staffCommon(staffRoute{"assign_update", patch, staffAll(full, patched(patchWant)), []string{"GET", "PUT", "POST"}})...)
	all = append(all,
		sc("assign_update_success", staffAuthed(full, patched(patchWant)), patch),
		sc("assign_update_partial_location_only", staffAuthed(full, patched(sameObject(map[string]any{"location": "Pool C"}, "updated_at"))), sreq("PATCH", idPath, `{"location":" Pool C "}`)),
		sc("assign_update_empty_object_only_touches_updated_at", staffAuthed(full, patched(sameObject(map[string]any{}, "updated_at"))), sreq("PATCH", idPath, `{}`)),
		sc("assign_update_blank_values_forwarded_no_validation", staffAuthed(full, patched(sameObject(map[string]any{"event_id": "", "term": "", "location": "", "instructor": ""}, "updated_at"))), sreq("PATCH", idPath, `{"eventId":"  ","term":"","location":" ","instructor":""}`)),
		sc("assign_update_null_values_ignored", staffAuthed(full, patched(sameObject(map[string]any{}, "updated_at"))), sreq("PATCH", idPath, `{"eventId":null,"term":null}`)),
		sc("assign_update_extra_client_fields_not_forwarded", staffAuthed(full, patched(sameObject(map[string]any{"location": "Pool C"}, "updated_at"))), sreq("PATCH", idPath, `{"id":"other","created_by":"x","updated_at":"2000-01-01T00:00:00Z","location":"Pool C"}`)),
		sc("assign_update_part_time_forbidden", staffAuthed(part), patch),
		sc("assign_update_part_time_with_invalid_body_forbidden_wins", staffAuthed(part), sreq("PATCH", idPath, `{bad`)),
		sc("assign_update_no_cookies_with_invalid_body_unauthorized_wins", noUpstream, anonReq(sreq("PATCH", idPath, `{bad`))),
		sc("assign_update_invalid_json", staffAuthed(full), sreq("PATCH", idPath, `{bad`)),
		sc("assign_update_empty_body", staffAuthed(full), sreq("PATCH", idPath, ``)),
		sc("assign_update_array_body", staffAuthed(full), sreq("PATCH", idPath, `[]`)),
		sc("assign_update_wrong_field_type", staffAuthed(full), sreq("PATCH", idPath, `{"term":5}`)),
		sc("assign_update_trailing_data_accepted", staffAuthed(full, patched(patchWant)), sreq("PATCH", idPath, patchBody+`{"x":1}`)),
		sc("assign_update_no_row_visible_or_matching", staffAuthed(full, staffWrite("PATCH", rest, 200, `[]`, "return=representation", nil)), patch),
		sc("assign_update_odd_id_is_filter_value", staffAuthed(full, staffWrite("PATCH", rest, 200, `[`+staffAssignRow+`]`, "return=representation", nil)), sreq("PATCH", assignPath+"/a%2Cb%20c", patchBody)),
		sc("assign_update_no_size_limit_1MiB_instructor", staffAuthed(full, patched(bigField("instructor", 1<<20+1))), sreq("PATCH", idPath, `{"instructor":"`+strings.Repeat("i", 1<<20+1)+`"}`)),
	)
	all = append(all, staffFailures("assign_update", patch, full, "PATCH", rest)...)

	// DELETE
	del := sreq("DELETE", idPath, "")
	deleted := staffWrite("DELETE", rest, 204, "", "", nil)
	all = append(all, staffCommon(staffRoute{"assign_delete", del, staffAll(full, deleted), []string{"GET", "PUT", "POST"}})...)
	all = append(all,
		sc("assign_delete_success", staffAuthed(full, deleted), del),
		sc("assign_delete_part_time_forbidden", staffAuthed(part), del),
		sc("assign_delete_unknown_id_upstream_still_204", staffAuthed(full, deleted), sreq("DELETE", assignPath+"/does-not-exist", "")),
		sc("assign_delete_odd_id_is_filter_value", staffAuthed(full, deleted), sreq("DELETE", assignPath+"/a%2Cb%20c", "")),
		sc("assign_delete_body_ignored", staffAuthed(full, deleted), sreq("DELETE", idPath, `{bad`)),
		sc("assign_delete_profile_403", staffAuthed(staffOn("GET", "/rest/v1/profiles", 403, `{"message":"permission denied for table profiles"}`)), del),
	)
	all = append(all, staffFailures("assign_delete", del, full, "DELETE", rest)...)
	return all
}
