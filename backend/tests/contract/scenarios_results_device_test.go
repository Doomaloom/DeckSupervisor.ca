package contract

import (
	"fmt"
	"strings"
)

// Tablet routes: GET /api/device-results and POST /api/device-results/upload.
// The caller presents a 64 character bearer; the backend uses the SERVICE
// credential upstream and forwards the raw token for the database to hash.

const (
	resDeviceGet    = "/api/device-results"
	resDeviceUpload = "/api/device-results/upload"
)

// resErrorStatuses are the upstream statuses the shared error mapping sees.
var resErrorStatuses = []int{400, 401, 403, 404, 409, 422, 429, 500, 503}

// resOutcomeMatrix adds one scenario per upstream outcome for a route whose
// single upstream call is the RPC `name`.
func resOutcomeMatrix(prefix string, up func(parts ...func(*Fake)) func(*Fake), name string, req Request, statuses []int, withShapes bool) []Scenario {
	var list []Scenario
	for _, status := range statuses {
		list = append(list, resSc(fmt.Sprintf("%s_upstream_%d", prefix, status), up(resRPC(name, status, resRefused)), req))
	}
	list = append(list, resSc(prefix+"_upstream_drop", up(resRPCDrop(name)), req))
	if withShapes {
		list = append(list,
			resSc(prefix+"_upstream_invalid_json", up(resRawRPC(name, 200, "application/json", "not json")), req),
			resSc(prefix+"_upstream_empty_200", up(resRawRPC(name, 200, "", "")), req),
			resSc(prefix+"_upstream_null", up(resRPC(name, 200, "null")), req),
			resSc(prefix+"_upstream_status_message_only", up(resRawRPC(name, 400, "text/plain", "plain text failure")), req),
		)
	}
	return list
}

func resDeviceOnly(parts ...func(*Fake)) func(*Fake) { return resUp(parts...) }

func resDeviceResultsScenarios() []Scenario {
	var list []Scenario
	get := resDevice("GET", resDeviceGet, "")
	list = append(list,
		resSc("res_device_results_success", resRPC("result_snapshot", 200, resEmptySnapshot), get),
		resSc("res_device_results_snapshot_payload_shape", resRPC("result_snapshot", 200, resSnapshot), get),
		resSc("res_device_results_args_token_only", resEcho("result_snapshot"), get),
		resSc("res_device_results_args_class_filter", resEcho("result_snapshot"), resDevice("GET", resDeviceGet+"?classId="+resClass, "")),
		resSc("res_device_results_args_empty_class_ignored", resEcho("result_snapshot"), resDevice("GET", resDeviceGet+"?classId=", "")),
		resSc("res_device_results_args_session_param_ignored", resEcho("result_snapshot"), resDevice("GET", resDeviceGet+"?sessionId="+resSession, "")),
		resSc("res_device_results_args_first_class_wins", resEcho("result_snapshot"), resDevice("GET", resDeviceGet+"?classId=first&classId=second", "")),
		// Reading twice is the same call twice: the handler consumes nothing.
		func() Scenario {
			s := resSc("res_device_results_read_twice_is_stateless", resRPC("result_snapshot", 200, resEmptySnapshot), get)
			s.Before = []Step{{Request: get, WantStatus: 200}}
			return s
		}(),
		// Bearer shape: only "Bearer " plus exactly 64 characters is accepted;
		// the characters themselves are not checked here.
		resSc("res_device_results_no_authorization", noUpstream, resGuest("GET", resDeviceGet, "")),
		resSc("res_device_results_token_63_chars", noUpstream, Request{Method: "GET", Path: resDeviceGet, Header: map[string]string{"Authorization": "Bearer " + strings.Repeat("a", 63)}}),
		resSc("res_device_results_token_65_chars", noUpstream, Request{Method: "GET", Path: resDeviceGet, Header: map[string]string{"Authorization": "Bearer " + strings.Repeat("a", 65)}}),
		resSc("res_device_results_scheme_lowercase", noUpstream, Request{Method: "GET", Path: resDeviceGet, Header: map[string]string{"Authorization": "bearer " + strings.Repeat("a", 64)}}),
		resSc("res_device_results_scheme_basic", noUpstream, Request{Method: "GET", Path: resDeviceGet, Header: map[string]string{"Authorization": "Basic " + strings.Repeat("a", 65)}}),
		resSc("res_device_results_token_not_hex_is_forwarded", resEcho("result_snapshot"), Request{Method: "GET", Path: resDeviceGet, Header: map[string]string{"Authorization": "Bearer " + strings.Repeat("Z", 64)}}),
		resSc("res_device_results_cookies_do_not_authenticate", noUpstream, resBrowser("GET", resDeviceGet, "")),
		resSc("res_device_results_bearer_wins_over_cookies_no_provider_call", resRPC("result_snapshot", 200, resEmptySnapshot), func() Request {
			r := resDevice("GET", resDeviceGet, "")
			r.Header["Cookie"] = cookieHeader(resVars())["Cookie"]
			return r
		}()),
		resEnv(resSc("res_device_results_service_key_missing", noUpstream, get), "SUPABASE_SERVICE_ROLE_KEY", ""),
		resEnv(resSc("res_device_results_service_key_is_not_a_service_role", noUpstream, get), "SUPABASE_SERVICE_ROLE_KEY", "contract-anon-placeholder"),
		resEnv(resSc("res_device_results_supabase_url_missing", noUpstream, get), "SUPABASE_URL", ""),
	)
	list = append(list, resOutcomeMatrix("res_device_results", resDeviceOnly, "result_snapshot", get, resErrorStatuses, true)...)
	return list
}

func resOps(n int) string {
	ops := make([]string, n)
	for i := range ops {
		ops[i] = fmt.Sprintf(`{"operationId":"op-%04d","sessionId":"%s"}`, i+1, resSession)
	}
	return strings.Join(ops, ",")
}

func resBatch(ops string) string { return `{"schemaVersion":1,"operations":[` + ops + `]}` }

func resDeviceUploadScenarios() []Scenario {
	var list []Scenario
	up := func(body string) Request { return resDevice("POST", resDeviceUpload, body) }
	one := resBatch(`{"operationId":"op-0001","sessionId":"` + resSession + `","datasetId":"` + resDataset + `","classId":"` + resClass + `","enrollmentId":"enrollment-a","recordId":"attendance:enrollment-a:2026-10-05","kind":"attendance","action":"upsert","baseRevision":0,"lessonDate":"2026-10-05","curriculumVersion":"v1","payload":{"status":"present"}}`)
	add := func(s Scenario) { list = append(list, s) }
	add(resSc("res_device_upload_success", resApplyReplay(), up(one)))
	add(resSc("res_device_upload_args_per_operation_session_and_token", resEcho("result_apply"), up(resBatch(`{"operationId":"a","sessionId":"`+resSession+`"},{"operationId":"b","sessionId":"other-session"},{"operationId":"c"}`))))
	add(resSc("res_device_upload_url_has_no_session_scope", resEcho("result_apply"), resDevice("POST", resDeviceUpload+"?sessionId=ignored", resBatch(`{"operationId":"a","sessionId":"`+resSession+`"}`))))
	add(resSc("res_device_upload_duplicate_operation_in_one_batch", resApplyReplay(), up(resBatch(`{"operationId":"op-dup","sessionId":"`+resSession+`"},{"operationId":"op-dup","sessionId":"`+resSession+`"}`))))
	replay := resSc("res_device_upload_replay_of_accepted_operation", resApplyReplay(), up(resBatch(`{"operationId":"op-replay","sessionId":"`+resSession+`"}`)))
	replay.Before = []Step{{Request: replay.Request, WantStatus: 200}}
	add(replay)
	table := map[string]string{
		"op-accepted":   "200|{\"operationId\":\"op-accepted\",\"status\":\"accepted\",\"revision\":2}",
		"op-pending":    "200|{\"operationId\":\"op-pending\",\"status\":\"pending_review\",\"revision\":1}",
		"op-rejected":   "200|{\"operationId\":\"op-rejected\",\"status\":\"rejected\",\"revision\":0,\"reason\":\"stale_base_revision\"}",
		"op-null":       "200|null",
		"op-http-400":   "400|" + resRefused,
		"op-http-401":   "401|" + resRefused,
		"op-http-403":   "403|" + resRefused,
		"op-http-404":   "404|" + resRefused,
		"op-http-409":   "409|" + resRefused,
		"op-http-422":   "422|" + resRefused,
		"op-http-500":   "500|" + resRefused,
		"op-http-503":   "503|" + resRefused,
		"op-drop":       "drop|",
		"op-bad-json":   "200|not json",
		"op-empty-body": "200|",
	}
	ids := []string{"op-accepted", "op-pending", "op-rejected", "op-null", "op-http-400", "op-http-401", "op-http-403", "op-http-404", "op-http-409", "op-http-422", "op-http-500", "op-http-503", "op-drop", "op-bad-json", "op-empty-body", "op-unlisted"}
	mixed := make([]string, len(ids))
	for i, id := range ids {
		mixed[i] = `{"operationId":"` + id + `","sessionId":"` + resSession + `"}`
	}
	add(resSc("res_device_upload_every_receipt_outcome_in_one_batch", resApplyByID(table), up(resBatch(strings.Join(mixed, ",")))))
	add(resSc("res_device_upload_rejected_operation_without_id", resApplyByID(map[string]string{"": "403|" + resRefused}), up(resBatch(`{"sessionId":"`+resSession+`"}`))))
	add(resSc("res_device_upload_operation_not_an_object", resEcho("result_apply"), up(resBatch(`5,"text",null,[],true`))))

	// Caller policy and which error wins.
	add(resSc("res_device_upload_no_authorization", noUpstream, resGuest("POST", resDeviceUpload, one)))
	add(resSc("res_device_upload_invalid_body_without_authorization", noUpstream, resGuest("POST", resDeviceUpload, "{")))
	add(resSc("res_device_upload_cookies_do_not_authenticate", noUpstream, resBrowser("POST", resDeviceUpload, one)))
	add(resSc("res_device_upload_short_token", noUpstream, Request{Method: "POST", Path: resDeviceUpload, Header: map[string]string{"Authorization": "Bearer short"}, Body: one}))
	add(resEnv(resSc("res_device_upload_service_key_missing", noUpstream, up(one)), "SUPABASE_SERVICE_ROLE_KEY", ""))
	add(resEnv(resSc("res_device_upload_invalid_body_wins_over_missing_service_key", noUpstream, up("{")), "SUPABASE_SERVICE_ROLE_KEY", ""))
	add(resEnv(resSc("res_device_upload_invalid_operations_wins_over_missing_service_key", noUpstream, up(`{"schemaVersion":1,"operations":[]}`)), "SUPABASE_SERVICE_ROLE_KEY", ""))

	// Malformed envelopes.
	bad := map[string]string{
		"empty_body":            ``,
		"not_json":              `nope`,
		"truncated":             `{"schemaVersion":1,"operations":[`,
		"array_root":            `[]`,
		"null_body":             `null`,
		"empty_object":          `{}`,
		"unknown_top_level":     `{"schemaVersion":1,"operations":[{}],"name":"no"}`,
		"trailing_value":        resBatch(`{}`) + ` {}`,
		"trailing_garbage":      resBatch(`{}`) + `x`,
		"schema_version_2":      `{"schemaVersion":2,"operations":[{}]}`,
		"schema_version_0":      `{"schemaVersion":0,"operations":[{}]}`,
		"schema_version_string": `{"schemaVersion":"1","operations":[{}]}`,
		"schema_version_float":  `{"schemaVersion":1.5,"operations":[{}]}`,
		"schema_version_absent": `{"operations":[{}]}`,
		"operations_absent":     `{"schemaVersion":1}`,
		"operations_null":       `{"schemaVersion":1,"operations":null}`,
		"operations_empty":      `{"schemaVersion":1,"operations":[]}`,
		"operations_object":     `{"schemaVersion":1,"operations":{}}`,
		"operations_string":     `{"schemaVersion":1,"operations":"x"}`,
		"case_insensitive_keys": `{"SCHEMAVERSION":1,"Operations":[{"operationId":"a","sessionId":"` + resSession + `"}]}`,
	}
	for _, name := range resSortedKeys(bad) {
		add(resSc("res_device_upload_body_"+name, resEcho("result_apply"), up(bad[name])))
	}
	add(resSc("res_device_upload_201_operations", noUpstream, up(resBatch(resOps(201)))))
	add(resSc("res_device_upload_200_operations", resApplyReplay(), up(resBatch(resOps(200)))))
	add(resSc("res_device_upload_1_operation_upstream_fields", resEcho("result_apply"), up(resBatch(`{"operationId":"a","sessionId":"`+resSession+`"}`))))

	// 2 MiB request limit with one padded operation: below, at, over.
	for _, c := range []struct {
		name string
		n    int
	}{{"below_2MiB", 2<<20 - 1}, {"at_2MiB", 2 << 20}, {"over_2MiB", 2<<20 + 1}} {
		r := up(resPadTo(c.n, `{"schemaVersion":1,"operations":[{"operationId":"op-size","sessionId":"`+resSession+`","pad":"`, `"}]}`))
		r.WantBodyLen = c.n
		add(resSc("res_device_upload_body_"+c.name, resApplyReplay(), r))
	}
	return list
}
