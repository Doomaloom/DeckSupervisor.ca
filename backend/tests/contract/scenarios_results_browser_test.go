package contract

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

// Browser routes: results snapshot and writes, grants, classes, conflict
// resolution, identities and device lesson plans. The caller is the cookie
// session; the upstream credential is the caller's own bearer with the anon key.

var (
	resResultsPath    = "/api/sessions/" + resSession + "/results"
	resClassesPath    = "/api/sessions/" + resSession + "/result-classes"
	resGrantsPath     = "/api/sessions/" + resSession + "/result-grants"
	resIdentitiesPath = "/api/sessions/" + resSession + "/result-identities"
	resReconcilePath  = "/api/sessions/" + resSession + "/result-identities/reconcile"
	resResolvePath    = "/api/sessions/" + resSession + "/results/conflicts/" + resConflict + "/resolve"
	resPlansPath      = "/api/sessions/" + resSession + "/device-lesson-plans"
)

// resSessionCases adds the credential variants every cookie-authenticated
// route shares: no cookies, refused, provider outage, missing configuration
// and the internal refresh (which must not set browser cookies).
func resSessionCases(prefix string, rpc func(*Fake), req func(Request) Request, base Request) []Scenario {
	vars := resVars()
	vars["NEWACCESS"] = syntheticJWT(farFutureExp + 1)
	vars["NEWREFRESH"] = "refresh-rotated-placeholder"
	only := func(name, value string) Request {
		r := base
		r.Header = map[string]string{"Cookie": name + "=" + value}
		for k, v := range base.Header {
			if k != "Cookie" {
				r.Header[k] = v
			}
		}
		return req(r)
	}
	refreshOnly := only("decksupervisor_refresh_token", vars["REFRESH"])
	guest := base
	guest.Header = map[string]string{}
	for k, v := range base.Header {
		if k != "Cookie" {
			guest.Header[k] = v
		}
	}
	rotate := resTokenOK(vars["NEWACCESS"], vars["NEWREFRESH"])
	var list []Scenario
	add := func(name string, up func(*Fake), r Request) *Scenario {
		list = append(list, resSc(prefix+"_"+name, up, req(r)))
		return &list[len(list)-1]
	}
	add("no_cookies", noUpstream, guest)
	add("provider_refuses", providerRefuses, base)
	add("provider_outage", providerOutage, base)
	list = append(list, resEnv(resSc(prefix+"_config_missing", noUpstream, req(base)), "SUPABASE_URL", ""))
	add("refresh_only_refreshes_without_setting_cookies", resUp(rotate, rpc), refreshOnly)
	add("access_refused_then_refresh_sets_no_cookies", resUp(func(f *Fake) { f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`) }, rotate, rpc), base)
	add("refresh_only_refused", onToken(400, `{"error":"invalid_grant","error_description":"Invalid Refresh Token"}`), refreshOnly)
	add("refresh_only_provider_down", onToken(503, `{"msg":"down"}`), refreshOnly)
	add("device_bearer_does_not_authenticate_browser_route", noUpstream, func() Request {
		r := guest
		r.Header["Authorization"] = "Bearer {{VAR:DEVTOKEN}}"
		return r
	}())
	for i := range list {
		list[i].Vars = vars
	}
	return list
}

func resUserOnly(rpc func(*Fake)) func(*Fake) { return resUser(rpc) }

func resBrowserResultsScenarios() []Scenario {
	var list []Scenario
	get := resBrowser("GET", resResultsPath, "")
	snapshot := resUser(resRPC("result_snapshot", 200, resSnapshot))
	list = append(list,
		// Owner (creator) sees everything the database returns.
		resSc("res_results_get_owner_snapshot", snapshot, get),
		// A granted instructor gets only their own classes: same shape, filtered by the database.
		resSc("res_results_get_granted_instructor_own_classes_only", resUser(resRPC("result_snapshot", 200, resEmptySnapshot)), resBrowser("GET", resResultsPath+"?classId="+resClass, "")),
		// Another account: the database refuses or answers nothing.
		resSc("res_results_get_other_account_refused_403", resUser(resRPC("result_snapshot", 403, resRefused)), get),
		resSc("res_results_get_other_account_null_is_404", resUser(resRPC("result_snapshot", 200, "null")), get),
		resSc("res_results_get_other_account_empty_snapshot", resUser(resRPC("result_snapshot", 200, resEmptySnapshot)), get),
		resSc("res_results_get_args_session_only", resUser(resEcho("result_snapshot")), get),
		resSc("res_results_get_args_class_filter", resUser(resEcho("result_snapshot")), resBrowser("GET", resResultsPath+"?classId="+resClass, "")),
		resSc("res_results_get_args_empty_class_ignored", resUser(resEcho("result_snapshot")), resBrowser("GET", resResultsPath+"?classId=", "")),
		resSc("res_results_get_args_first_class_wins", resUser(resEcho("result_snapshot")), resBrowser("GET", resResultsPath+"?classId=first&classId=second", "")),
		resSc("res_results_get_args_other_query_ignored", resUser(resEcho("result_snapshot")), resBrowser("GET", resResultsPath+"?token=ignored&p_token=ignored", "")),
		resSc("res_results_get_args_path_session_is_passed_through", resUser(resEcho("result_snapshot")), resBrowser("GET", "/api/sessions/not-a-uuid%20x/results", "")),
		resSc("res_results_get_upstream_rejects_non_uuid_session", resUser(resRPC("result_snapshot", 400, `{"code":"22P02","message":"invalid input syntax for type uuid"}`)), resBrowser("GET", "/api/sessions/not-a-uuid/results", "")),
	)
	list = append(list, resOutcomeMatrix("res_results_get", resUser, "result_snapshot", get, resErrorStatuses, true)...)
	list = append(list, resSessionCases("res_results_get", resRPC("result_snapshot", 200, resEmptySnapshot), func(r Request) Request { return r }, get)...)
	return list
}

func resBrowserUploadScenarios() []Scenario {
	var list []Scenario
	post := func(body string) Request { return resBrowser("POST", resResultsPath, body) }
	one := resBatch(`{"operationId":"op-0001","sessionId":"` + resSession + `","datasetId":"` + resDataset + `","classId":"` + resClass + `","enrollmentId":"enrollment-a","recordId":"attendance:enrollment-a:2026-10-05","kind":"attendance","action":"upsert","baseRevision":0,"lessonDate":"2026-10-05","curriculumVersion":"v1","payload":{"status":"present"}}`)
	add := func(s Scenario) { list = append(list, s) }
	add(resSc("res_results_post_accepted", resUser(resApplyReplay()), post(one)))
	add(resSc("res_results_post_args_url_session_wins_and_no_token", resUser(resEcho("result_apply")), post(resBatch(`{"operationId":"a","sessionId":"`+resSession+`"},{"operationId":"b","sessionId":"other-session"},{"operationId":"c"}`))))
	add(resSc("res_results_post_duplicate_operation_in_one_batch", resUser(resApplyReplay()), post(resBatch(`{"operationId":"op-dup"},{"operationId":"op-dup"}`))))
	replay := resSc("res_results_post_replay_of_accepted_operation", resUser(resApplyReplay()), post(resBatch(`{"operationId":"op-replay"}`)))
	replay.Before = []Step{{Request: replay.Request, WantStatus: 200}}
	add(replay)
	table := map[string]string{
		"op-accepted": "200|{\"operationId\":\"op-accepted\",\"status\":\"accepted\",\"revision\":3}",
		"op-already":  "200|{\"operationId\":\"op-already\",\"status\":\"already_accepted\",\"revision\":3}",
		"op-stale":    "200|{\"operationId\":\"op-stale\",\"status\":\"pending_review\",\"revision\":3}",
		"op-rejected": "200|{\"operationId\":\"op-rejected\",\"status\":\"rejected\",\"revision\":0,\"reason\":\"changed_reuse\"}",
		"op-http-400": "400|" + resRefused,
		"op-http-401": "401|" + resRefused,
		"op-http-403": "403|" + resRefused,
		"op-http-404": "404|" + resRefused,
		"op-http-409": "409|" + resRefused,
		"op-http-500": "500|" + resRefused,
		"op-http-503": "503|" + resRefused,
		"op-drop":     "drop|",
		"op-bad-json": "200|not json",
		"op-null":     "200|null",
	}
	ids := []string{"op-accepted", "op-already", "op-stale", "op-rejected", "op-http-400", "op-http-401", "op-http-403", "op-http-404", "op-http-409", "op-http-500", "op-http-503", "op-drop", "op-bad-json", "op-null", "op-unlisted"}
	mixed := make([]string, len(ids))
	for i, id := range ids {
		mixed[i] = `{"operationId":"` + id + `"}`
	}
	add(resSc("res_results_post_every_receipt_outcome_in_one_batch", resUser(resApplyByID(table)), post(resBatch(strings.Join(mixed, ",")))))
	add(resSc("res_results_post_operation_not_an_object", resUser(resEcho("result_apply")), post(resBatch(`5,"text",null,[],true`))))
	// The caller is checked after the body but before any RPC.
	add(resSc("res_results_post_no_cookies", noUpstream, resGuest("POST", resResultsPath, one)))
	add(resSc("res_results_post_invalid_body_without_cookies", noUpstream, resGuest("POST", resResultsPath, "{")))
	add(resSc("res_results_post_provider_refuses", providerRefuses, post(one)))
	add(resSc("res_results_post_provider_outage", providerOutage, post(one)))
	add(resEnv(resSc("res_results_post_config_missing", noUpstream, post(one)), "SUPABASE_URL", ""))
	add(resSc("res_results_post_refresh_only_sets_no_cookies", resUp(resTokenOK(syntheticJWT(farFutureExp+1), "refresh-rotated-placeholder"), resApplyReplay()), func() Request {
		r := post(one)
		r.Header["Cookie"] = "decksupervisor_refresh_token=" + resVars()["REFRESH"]
		return r
	}()))
	add(resSc("res_results_post_device_bearer_does_not_authenticate", noUpstream, func() Request {
		r := resGuest("POST", resResultsPath, one)
		r.Header["Authorization"] = "Bearer {{VAR:DEVTOKEN}}"
		return r
	}()))
	for _, status := range []int{401, 403, 404, 409, 500, 503} {
		add(resSc(fmt.Sprintf("res_results_post_all_operations_upstream_%d", status), resUser(resRPC("result_apply", status, resRefused)), post(resBatch(`{"operationId":"op-0001"},{"operationId":"op-0002"}`))))
	}
	add(resSc("res_results_post_all_operations_upstream_drop", resUser(resRPCDrop("result_apply")), post(resBatch(`{"operationId":"op-0001"}`))))

	bad := map[string]string{
		"empty_body": ``, "not_json": `nope`, "truncated": `{"schemaVersion":1,"operations":[`, "array_root": `[]`, "null_body": `null`, "empty_object": `{}`,
		"unknown_top_level":     `{"schemaVersion":1,"operations":[{}],"name":"no"}`,
		"trailing_value":        resBatch(`{}`) + ` {}`,
		"trailing_garbage":      resBatch(`{}`) + `x`,
		"schema_version_2":      `{"schemaVersion":2,"operations":[{}]}`,
		"schema_version_string": `{"schemaVersion":"1","operations":[{}]}`,
		"schema_version_absent": `{"operations":[{}]}`,
		"operations_absent":     `{"schemaVersion":1}`,
		"operations_null":       `{"schemaVersion":1,"operations":null}`,
		"operations_empty":      `{"schemaVersion":1,"operations":[]}`,
		"operations_object":     `{"schemaVersion":1,"operations":{}}`,
	}
	for _, name := range resSortedKeys(bad) {
		add(resSc("res_results_post_body_"+name, resUser(resEcho("result_apply")), post(bad[name])))
	}
	add(resSc("res_results_post_201_operations", noUpstream, post(resBatch(resOps(201)))))
	add(resSc("res_results_post_200_operations", resUser(resApplyReplay()), post(resBatch(resOps(200)))))
	for _, c := range []struct {
		name string
		n    int
	}{{"below_2MiB", 2<<20 - 1}, {"at_2MiB", 2 << 20}, {"over_2MiB", 2<<20 + 1}} {
		r := post(resPadTo(c.n, `{"schemaVersion":1,"operations":[{"operationId":"op-size","pad":"`, `"}]}`))
		r.WantBodyLen = c.n
		add(resSc("res_results_post_body_"+c.name, resUser(resApplyReplay()), r))
	}
	return list
}

func resAdminScenarios() []Scenario {
	var list []Scenario
	add := func(s Scenario) { list = append(list, s) }
	admin := func(status int, body string) func(*Fake) { return resUser(resRPC("result_admin", status, body)) }
	adminStatuses := []int{400, 401, 403, 404, 409, 500, 503}

	// result-classes (supervisor only; the database decides)
	classes := resBrowser("GET", resClassesPath, "")
	add(resSc("res_classes_get_success", admin(200, `{"classes":[{"id":"`+resClass+`","code":"S4A","instructorId":"instructor-a"}]}`), classes))
	add(resSc("res_classes_get_args_classes_action", resUser(resEcho("result_admin")), classes))
	add(resSc("res_classes_get_null_is_200_null", admin(200, `null`), classes))
	add(resSc("res_classes_get_not_supervisor_403", admin(403, resRefused), classes))
	list = append(list, resOutcomeMatrix("res_classes_get", resUser, "result_admin", classes, adminStatuses, true)...)
	list = append(list, resSessionCases("res_classes_get", resRPC("result_admin", 200, `{"classes":[]}`), func(r Request) Request { return r }, classes)[:5]...)

	// result-grants list
	grants := resBrowser("GET", resGrantsPath, "")
	add(resSc("res_grants_get_success", admin(200, `{"grants":[{"id":"`+resGrant+`","instructorId":"instructor-a","expiresAt":"2026-12-20T00:00:00Z","revoked":false},{"id":"50000000-0000-4000-8000-0000000000e2","instructorId":"instructor-b","expiresAt":"2026-12-10T00:00:00Z","revoked":true}]}`), grants))
	add(resSc("res_grants_get_empty", admin(200, `{"grants":[]}`), grants))
	add(resSc("res_grants_get_args_grants_action", resUser(resEcho("result_admin")), grants))
	add(resSc("res_grants_get_ignores_query", resUser(resEcho("result_admin")), resBrowser("GET", resGrantsPath+"?id=x&action=revoke", "")))
	add(resSc("res_grants_get_not_owner_403", admin(403, resRefused), grants))
	list = append(list, resOutcomeMatrix("res_grants_get", resUser, "result_admin", grants, adminStatuses, true)...)
	list = append(list, resSessionCases("res_grants_get", resRPC("result_admin", 200, `{"grants":[]}`), func(r Request) Request { return r }, grants)[:5]...)

	// result-grants revoke
	revoke := resBrowser("DELETE", resGrantsPath+"/"+resGrant, "")
	add(resSc("res_grant_delete_success_upstream_json", admin(200, `{"revoked":true}`), revoke))
	add(resSc("res_grant_delete_success_upstream_204", func(f *Fake) {
		providerUserOK(f)
		f.On("POST", "/rest/v1/rpc/result_admin", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	}, revoke))
	add(resSc("res_grant_delete_success_upstream_null", admin(200, `null`), revoke))
	add(resSc("res_grant_delete_args_revoke_action", resUser(resEcho("result_admin")), revoke))
	add(resSc("res_grant_delete_ignores_request_body", resUser(resEcho("result_admin")), resBrowser("DELETE", resGrantsPath+"/"+resGrant, `{"id":"other"}`)))
	add(resSc("res_grant_delete_unknown_grant_is_still_204", admin(200, `{"revoked":false}`), resBrowser("DELETE", resGrantsPath+"/unknown-grant", "")))
	add(resSc("res_grant_delete_not_owner_403", admin(403, resRefused), revoke))
	add(resSc("res_grant_delete_upstream_empty_200_is_502", func(f *Fake) { providerUserOK(f); resRawRPC("result_admin", 200, "", "")(f) }, revoke))
	list = append(list, resOutcomeMatrix("res_grant_delete", resUser, "result_admin", revoke, adminStatuses, false)...)
	list = append(list, resSessionCases("res_grant_delete", resRPC("result_admin", 200, `{"revoked":true}`), func(r Request) Request { return r }, revoke)[:5]...)

	// conflict resolve
	resolve := func(body string) Request { return resBrowser("POST", resResolvePath, body) }
	okBody := `{"choice":"current","expectedRevision":3}`
	add(resSc("res_resolve_success_current", admin(200, `{"resolved":true}`), resolve(okBody)))
	add(resSc("res_resolve_success_incoming", admin(200, `{"resolved":true}`), resolve(`{"choice":"incoming","expectedRevision":0}`)))
	add(resSc("res_resolve_args_all_fields", resUser(resEcho("result_admin")), resolve(okBody)))
	add(resSc("res_resolve_args_without_expected_revision", resUser(resEcho("result_admin")), resolve(`{"choice":"incoming"}`)))
	add(resSc("res_resolve_args_null_expected_revision_omitted", resUser(resEcho("result_admin")), resolve(`{"choice":"incoming","expectedRevision":null}`)))
	add(resSc("res_resolve_args_negative_revision_forwarded", resUser(resEcho("result_admin")), resolve(`{"choice":"incoming","expectedRevision":-1}`)))
	add(resSc("res_resolve_args_empty_choice_forwarded", resUser(resEcho("result_admin")), resolve(`{"expectedRevision":1}`)))
	add(resSc("res_resolve_args_any_choice_forwarded", resUser(resEcho("result_admin")), resolve(`{"choice":"bogus","expectedRevision":1}`)))
	add(resSc("res_resolve_args_conflict_id_is_the_path_value", resUser(resEcho("result_admin")), resBrowser("POST", "/api/sessions/"+resSession+"/results/conflicts/not-a-uuid/resolve", okBody)))
	add(resSc("res_resolve_invalid_choice_rejected_by_database", admin(400, `{"code":"P0001","message":"Invalid choice"}`), resolve(`{"choice":"bogus","expectedRevision":1}`)))
	add(resSc("res_resolve_conflict_changed_is_409_with_plain_words", admin(400, `{"code":"P0001","message":"Conflict changed or already resolved"}`), resolve(okBody)))
	add(resSc("res_resolve_conflict_changed_prefix_is_case_sensitive", admin(400, `{"code":"P0001","message":"conflict changed"}`), resolve(okBody)))
	add(resSc("res_resolve_conflict_changed_message_on_403_is_not_special", admin(403, `{"message":"Conflict changed"}`), resolve(okBody)))
	add(resSc("res_resolve_conflict_changed_message_on_409_uses_generic_409", admin(409, `{"message":"Conflict changed"}`), resolve(okBody)))
	add(resSc("res_resolve_unknown_conflict_null", admin(200, `null`), resolve(okBody)))
	add(resSc("res_resolve_not_supervisor_403", admin(403, resRefused), resolve(okBody)))
	for _, status := range []int{400, 401, 404, 409, 422, 500, 503} {
		add(resSc(fmt.Sprintf("res_resolve_upstream_%d", status), admin(status, resRefused), resolve(okBody)))
	}
	add(resSc("res_resolve_upstream_drop", resUser(resRPCDrop("result_admin")), resolve(okBody)))
	add(resSc("res_resolve_upstream_invalid_json", func(f *Fake) { providerUserOK(f); resRawRPC("result_admin", 200, "application/json", "not json")(f) }, resolve(okBody)))
	for name, body := range map[string]string{
		"empty_body": ``, "not_json": `nope`, "truncated": `{"choice":`, "array_root": `[]`, "null_body": `null`,
		"unknown_field":      `{"choice":"current","expectedRevision":1,"note":"x"}`,
		"unknown_field_case": `{"Choice":"current","EXPECTEDREVISION":1}`,
		"trailing_value":     okBody + ` {}`,
		"trailing_garbage":   okBody + `x`,
		"revision_string":    `{"choice":"current","expectedRevision":"3"}`,
		"revision_float":     `{"choice":"current","expectedRevision":1.5}`,
		"revision_too_large": `{"choice":"current","expectedRevision":99999999999999999999}`,
		"choice_number":      `{"choice":1}`,
		"choice_null_ok":     `{"choice":null,"expectedRevision":1}`,
	} {
		add(resSc("res_resolve_body_"+name, resUser(resEcho("result_admin")), resolve(body)))
	}
	add(resSc("res_resolve_invalid_body_without_cookies", noUpstream, resGuest("POST", resResolvePath, "{")))
	add(resSc("res_resolve_valid_body_without_cookies", noUpstream, resGuest("POST", resResolvePath, okBody)))
	for _, c := range []struct {
		name string
		n    int
	}{{"below_1KiB", 1023}, {"at_1KiB", 1024}, {"over_1KiB", 1025}} {
		r := resolve(resPadTo(c.n, `{"choice":"`, `","expectedRevision":1}`))
		r.WantBodyLen = c.n
		add(resSc("res_resolve_body_"+c.name, admin(200, `{"resolved":true}`), r))
	}
	list = append(list, resSessionCases("res_resolve", resRPC("result_admin", 200, `{"resolved":true}`), func(r Request) Request { return r }, resolve(okBody))...)
	return list
}

func resRegistryScenarios() []Scenario {
	var list []Scenario
	add := func(s Scenario) { list = append(list, s) }
	registry := func(status int, body string) func(*Fake) { return resUser(resRPC("result_registry", status, body)) }
	regStatuses := []int{400, 401, 403, 404, 409, 422, 500, 503}
	get := resBrowser("GET", resIdentitiesPath, "")
	doc := `{"schemaVersion":1,"sessionId":"` + resSession + `","datasetId":"` + resDataset + `","courses":[{"sourceId":"course-a","classId":"` + resClass + `","instructorId":"instructor-a","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"swimmer-a","enrollmentId":"enrollment-a","matchKey":"0000000000000000000000000000000000000000000000000000000000000001","active":true}]}]}`
	// GET
	add(resSc("res_identities_get_success", registry(200, resRegistry), get))
	add(resSc("res_identities_get_instructor_scoped_registry", registry(200, `{"schemaVersion":1,"sessionId":"`+resSession+`","datasetId":"`+resDataset+`","courses":[{"sourceId":"course-a","classId":"`+resClass+`","instructorId":"instructor-a","lessonDates":[],"swimmers":[{"sourceId":"swimmer-a","enrollmentId":"enrollment-a","matchKey":"0000000000000000000000000000000000000000000000000000000000000001","active":false}]}]}`), get))
	add(resSc("res_identities_get_not_registered_is_404", registry(200, `null`), get))
	add(resSc("res_identities_get_other_account_403", registry(403, resRefused), get))
	add(resSc("res_identities_get_args_session_only", resUser(resEcho("result_registry")), get))
	add(resSc("res_identities_get_ignores_query_and_body", resUser(resEcho("result_registry")), resBrowser("GET", resIdentitiesPath+"?p_reconcile=true", `{"x":1}`)))
	list = append(list, resOutcomeMatrix("res_identities_get", resUser, "result_registry", get, regStatuses, true)...)
	list = append(list, resSessionCases("res_identities_get", resRPC("result_registry", 200, resRegistry), func(r Request) Request { return r }, get)...)
	// PUT
	put := func(body string) Request { return resBrowser("PUT", resIdentitiesPath, body) }
	add(resSc("res_identities_put_success", registry(200, resRegistry), put(doc)))
	add(resSc("res_identities_put_args_body_and_no_reconcile", resUser(resEcho("result_registry")), put(doc)))
	add(resSc("res_identities_put_not_supervisor_403", registry(403, resRefused), put(doc)))
	add(resSc("res_identities_put_database_rejects_invalid_registry_400", registry(400, `{"message":"Invalid registry"}`), put(doc)))
	add(resSc("res_identities_put_upstream_null_is_404", registry(200, `null`), put(doc)))
	for _, status := range []int{401, 404, 409, 500, 503} {
		add(resSc(fmt.Sprintf("res_identities_put_upstream_%d", status), registry(status, resRefused), put(doc)))
	}
	add(resSc("res_identities_put_upstream_drop", resUser(resRPCDrop("result_registry")), put(doc)))
	// The handler forwards any JSON value (even unknown fields); the database validates.
	for name, body := range map[string]string{
		"array_forwarded": `[1,2]`, "string_forwarded": `"text"`, "number_forwarded": `7`, "null_forwarded": `null`, "empty_object_forwarded": `{}`,
		"unknown_fields_forwarded": `{"extra":true,"names":["Swimmer Example One"]}`,
		"empty_body":               ``, "not_json": `nope`, "truncated": `{"courses":[`,
		"trailing_value": doc + ` {}`, "trailing_garbage": doc + `x`,
	} {
		add(resSc("res_identities_put_body_"+name, resUser(resEcho("result_registry")), put(body)))
	}
	add(resSc("res_identities_put_invalid_body_without_cookies", noUpstream, resGuest("PUT", resIdentitiesPath, "{")))
	add(resSc("res_identities_put_valid_body_without_cookies", noUpstream, resGuest("PUT", resIdentitiesPath, doc)))
	for _, c := range []struct {
		name string
		n    int
	}{{"below_2MiB", 2<<20 - 1}, {"at_2MiB", 2 << 20}, {"over_2MiB", 2<<20 + 1}} {
		r := put(resPadTo(c.n, `{"schemaVersion":1,"pad":"`, `"}`))
		r.WantBodyLen = c.n
		add(resSc("res_identities_put_body_"+c.name, registry(200, `{"saved":true}`), r))
	}
	list = append(list, resSessionCases("res_identities_put", resRPC("result_registry", 200, resRegistry), func(r Request) Request { return r }, put(doc))...)
	// reconcile
	rec := func(body string) Request { return resBrowser("POST", resReconcilePath, body) }
	alias := `{"courseId":"course-a","swimmerId":"swimmer-a","enrollmentId":"enrollment-a","matchKey":"0000000000000000000000000000000000000000000000000000000000000002"}`
	add(resSc("res_reconcile_success", registry(200, `{"reconciled":true}`), rec(alias)))
	add(resSc("res_reconcile_args_body_and_reconcile_flag", resUser(resEcho("result_registry")), rec(alias)))
	add(resSc("res_reconcile_not_supervisor_403", registry(403, resRefused), rec(alias)))
	add(resSc("res_reconcile_unknown_enrollment_400", registry(400, `{"message":"Unknown enrollment"}`), rec(alias)))
	add(resSc("res_reconcile_null_is_404", registry(200, `null`), rec(alias)))
	for _, status := range []int{401, 404, 409, 500, 503} {
		add(resSc(fmt.Sprintf("res_reconcile_upstream_%d", status), registry(status, resRefused), rec(alias)))
	}
	add(resSc("res_reconcile_upstream_drop", resUser(resRPCDrop("result_registry")), rec(alias)))
	for name, body := range map[string]string{"empty_body": ``, "not_json": `nope`, "trailing_value": alias + ` {}`, "array_forwarded": `[]`, "null_forwarded": `null`, "unknown_fields_forwarded": `{"extra":1}`} {
		add(resSc("res_reconcile_body_"+name, resUser(resEcho("result_registry")), rec(body)))
	}
	add(resSc("res_reconcile_invalid_body_without_cookies", noUpstream, resGuest("POST", resReconcilePath, "{")))
	add(resSc("res_reconcile_valid_body_without_cookies", noUpstream, resGuest("POST", resReconcilePath, alias)))
	for _, c := range []struct {
		name string
		n    int
	}{{"below_2MiB", 2<<20 - 1}, {"at_2MiB", 2 << 20}, {"over_2MiB", 2<<20 + 1}} {
		r := rec(resPadTo(c.n, `{"courseId":"course-a","pad":"`, `"}`))
		r.WantBodyLen = c.n
		add(resSc("res_reconcile_body_"+c.name, registry(200, `{"reconciled":true}`), r))
	}
	list = append(list, resSessionCases("res_reconcile", resRPC("result_registry", 200, `{"reconciled":true}`), func(r Request) Request { return r }, rec(alias))...)
	return list
}

func resLessonPlanScenarios() []Scenario {
	var list []Scenario
	add := func(s Scenario) { list = append(list, s) }
	get := resBrowser("GET", resPlansPath, "")
	assignments := `[{"id":"asg-a","name":"Alex Example"},{"id":"asg-b","name":"Sam Example"}]`
	classes := `[{"id":"cls-1","code":"S4A","level":"Splash 4","assignment_id":"asg-a"},{"id":"cls-2","code":"S5B","level":"Splash 5","assignment_id":"asg-b"},{"id":"cls-3","code":"S6C","level":"Splash 6","assignment_id":"asg-x"}]`
	plan := func(class string, week int) string {
		return fmt.Sprintf(`{"session_id":"%s","class_id":"%s","week":%d,"rows":[{"skill":"Float on back","note":"Synthetic lesson note"}],"curriculum_level":"v1","updated_at":"2026-10-0%dT12:00:00Z"}`, resSession, class, week, week)
	}
	plans := "[" + plan("cls-1", 1) + "," + plan("cls-1", 2) + "," + plan("cls-2", 1) + "," + plan("cls-3", 1) + "," + plan("cls-unknown", 1) + "]"
	tables := func(can string, assign, cls, pl func(*Fake)) func(*Fake) {
		return resUp(providerUserOK, resRPC("can_edit_session", 200, can), assign, cls, pl)
	}
	jsonGet := func(path string, status int, body string) func(*Fake) {
		return func(f *Fake) { f.JSON("GET", path, status, body) }
	}
	okA, okC, okP := jsonGet("/rest/v1/instructor_assignments", 200, assignments), jsonGet("/rest/v1/instructor_classes", 200, classes), jsonGet("/rest/v1/instructor_plans", 200, plans)
	add(resSc("res_lesson_plans_success_joined_with_instructor_names", tables("true", okA, okC, okP), get))
	add(resSc("res_lesson_plans_empty", tables("true", jsonGet("/rest/v1/instructor_assignments", 200, `[]`), jsonGet("/rest/v1/instructor_classes", 200, `[]`), jsonGet("/rest/v1/instructor_plans", 200, `[]`)), get))
	add(resSc("res_lesson_plans_null_tables_give_empty_plans", tables("true", jsonGet("/rest/v1/instructor_assignments", 200, `null`), jsonGet("/rest/v1/instructor_classes", 200, `null`), jsonGet("/rest/v1/instructor_plans", 200, `null`)), get))
	// Permission is the database's can_edit_session answer for the caller.
	add(resSc("res_lesson_plans_cannot_edit_403", resUp(providerUserOK, resRPC("can_edit_session", 200, "false")), get))
	add(resSc("res_lesson_plans_can_edit_null_403", resUp(providerUserOK, resRPC("can_edit_session", 200, "null")), get))
	add(resSc("res_lesson_plans_can_edit_not_bool_403", resUp(providerUserOK, resRPC("can_edit_session", 200, `"yes"`)), get))
	for _, status := range []int{400, 401, 403, 404, 500, 503} {
		add(resSc(fmt.Sprintf("res_lesson_plans_permission_upstream_%d_is_403", status), resUp(providerUserOK, resRPC("can_edit_session", status, resRefused)), get))
	}
	add(resSc("res_lesson_plans_permission_drop_is_403", resUp(providerUserOK, resRPCDrop("can_edit_session")), get))
	add(resSc("res_lesson_plans_permission_args", resUp(providerUserOK, resEcho("can_edit_session")), get))
	// Table read failures.
	boom := func(path string) func(*Fake) { return jsonGet(path, 500, `{"message":"`+resSecretText+`"}`) }
	add(resSc("res_lesson_plans_assignments_500", tables("true", boom("/rest/v1/instructor_assignments"), okC, okP), get))
	add(resSc("res_lesson_plans_classes_500", tables("true", okA, boom("/rest/v1/instructor_classes"), okP), get))
	add(resSc("res_lesson_plans_plans_500", tables("true", okA, okC, boom("/rest/v1/instructor_plans")), get))
	add(resSc("res_lesson_plans_assignments_403_is_500", tables("true", jsonGet("/rest/v1/instructor_assignments", 403, resRefused), okC, okP), get))
	add(resSc("res_lesson_plans_assignments_invalid_json_is_500", tables("true", jsonGet("/rest/v1/instructor_assignments", 200, `not json`), okC, okP), get))
	add(resSc("res_lesson_plans_plans_drop_is_500", tables("true", okA, okC, func(f *Fake) { f.On("GET", "/rest/v1/instructor_plans", resDrop) }), get))
	// Pagination: a full page of 1000 rows asks for the next page.
	paged := func(second func(w http.ResponseWriter)) func(*Fake) {
		return func(f *Fake) {
			f.On("GET", "/rest/v1/instructor_plans", func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
				if offset == 0 {
					rows := make([]string, 1000)
					for i := range rows {
						rows[i] = plan("cls-unknown", 1)
					}
					rows[0] = plan("cls-1", 1)
					_, _ = w.Write([]byte("[" + strings.Join(rows, ",") + "]"))
					return
				}
				second(w)
			})
		}
	}
	add(resSc("res_lesson_plans_pagination_second_page_empty", tables("true", okA, okC, paged(func(w http.ResponseWriter) { _, _ = w.Write([]byte(`[]`)) })), get))
	add(resSc("res_lesson_plans_pagination_second_page_has_rows", tables("true", okA, okC, paged(func(w http.ResponseWriter) { _, _ = w.Write([]byte("[" + plan("cls-2", 2) + "]")) })), get))
	add(resSc("res_lesson_plans_pagination_second_page_fails", tables("true", okA, okC, paged(func(w http.ResponseWriter) { w.WriteHeader(500); _, _ = w.Write([]byte(`{"message":"boom"}`)) })), get))
	add(resSc("res_lesson_plans_path_session_is_passed_through", tables("true", okA, okC, okP), resBrowser("GET", "/api/sessions/not-a-uuid%20x/device-lesson-plans?ignored=1", "")))
	// Credentials: any failure to establish the caller (even an outage) is a 401 here.
	add(resSc("res_lesson_plans_no_cookies", noUpstream, resGuest("GET", resPlansPath, "")))
	add(resSc("res_lesson_plans_provider_refuses", providerRefuses, get))
	add(resSc("res_lesson_plans_provider_outage_is_401_not_503", providerOutage, get))
	add(resEnv(resSc("res_lesson_plans_config_missing", noUpstream, get), "SUPABASE_URL", ""))
	add(resSc("res_lesson_plans_refresh_only_sets_no_cookies", resUp(resTokenOK(syntheticJWT(farFutureExp+1), "refresh-rotated-placeholder"), resRPC("can_edit_session", 200, "true"), okA, okC, okP), func() Request {
		r := get
		r.Header = map[string]string{"Cookie": "decksupervisor_refresh_token=" + resVars()["REFRESH"]}
		return r
	}()))
	add(resSc("res_lesson_plans_device_bearer_does_not_authenticate", noUpstream, func() Request {
		r := resGuest("GET", resPlansPath, "")
		r.Header = map[string]string{"Authorization": "Bearer {{VAR:DEVTOKEN}}"}
		return r
	}()))
	return list
}

func resWrongVerbScenarios() []Scenario {
	var list []Scenario
	paths := []struct {
		slug, path string
		allowed    []string
	}{
		{"device_shares", "/api/device-shares", []string{"POST"}},
		{"device_shares_redeem", "/api/device-shares/redeem", []string{"POST"}},
		{"device_shares_heartbeat", "/api/device-shares/room-id/heartbeat", []string{"POST"}},
		{"device_shares_close", "/api/device-shares/room-id/close", []string{"POST"}},
		{"device_results", "/api/device-results", []string{"GET"}},
		{"device_results_upload", "/api/device-results/upload", []string{"POST"}},
		{"device_lesson_plans", resPlansPath, []string{"GET"}},
		{"result_classes", resClassesPath, []string{"GET"}},
		{"results", resResultsPath, []string{"GET", "POST"}},
		{"results_resolve", resResolvePath, []string{"POST"}},
		{"result_grants", resGrantsPath, []string{"GET"}},
		{"result_grant", resGrantsPath + "/" + resGrant, []string{"DELETE"}},
		{"result_identities", resIdentitiesPath, []string{"GET", "PUT"}},
		{"result_identities_reconcile", resReconcilePath, []string{"POST"}},
	}
	for _, p := range paths {
		for _, verb := range []string{"GET", "POST", "PUT", "DELETE", "PATCH"} {
			allowed := false
			for _, a := range p.allowed {
				allowed = allowed || a == verb
			}
			if allowed {
				continue
			}
			list = append(list, resSc("res_wrong_verb_"+p.slug+"_"+strings.ToLower(verb), noUpstream, resBrowser(verb, p.path, "")))
		}
	}
	return list
}
