package contract

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

// Password recovery: request, verify, status, reset. The backend keeps its
// rate limiter in process-global memory keyed by client IP and email, so every
// scenario here sets IsolateClientIP and uses {{RUN}} in emails. That gives each
// scenario its own counters without weakening any assertion.

const (
	pathRequest = "/api/auth/recovery/request"
	pathVerify  = "/api/auth/recovery/verify"
	pathStatus  = "/api/auth/recovery/status"
	pathReset   = "/api/auth/recovery/reset"

	strongPassword = "correct-horse-battery"
	cookieHeaderRC = "decksupervisor_recovery={{VAR:RECOVERY}}"
)

var (
	recoveryGens = []Gen{
		{Name: "recovery_sealed", Find: regexp.MustCompile(`decksupervisor_recovery=([^;]+); Path`)},
		{Name: "recovery_max_age", Find: regexp.MustCompile(`\{\{GEN:recovery_sealed\}\}; Path=/api/auth/recovery; Max-Age=(\d+)`)},
	}
)

func recoveryRules(maxAge string) map[string]GenRule {
	return map[string]GenRule{
		"recovery_sealed":  {Pattern: fmt.Sprintf(`[A-Za-z0-9_-]{%d}`, sealedLen(len(syntheticJWT(farFutureExp))))},
		"recovery_max_age": {Pattern: maxAge},
	}
}

// recoveryVars returns run values: a provider access token, and a forged,
// valid recovery cookie for a pending grant.
func recoveryVars(label string) map[string]string {
	vars := sessionVars()
	vars["GRANT"] = grantFor(label)
	vars["RECOVERY"] = sealRecoveryCookie(recoveryKeyBytes, "decksupervisor_recovery", vars["ACCESS"], vars["GRANT"], time.Now().Add(10*time.Minute).Unix())
	return vars
}

type recoveryOpt func(*recoveryProvider)

// rec builds a recovery scenario: fresh stateful provider, recovery
// configuration, isolated client address.
func rec(name string, vars map[string]string, req Request, opts ...recoveryOpt) Scenario {
	p := newRecoveryProvider(vars)
	if g := vars["GRANT"]; g != "" {
		p.seed(g)
	}
	for _, o := range opts {
		o(p)
	}
	return Scenario{
		Name: name, Vars: vars, Env: recoveryEnv(), Upstream: p.install, Request: req,
		IsolateClientIP: true, UpstreamFields: true,
	}
}

func env(s Scenario, kv ...string) Scenario {
	s.Env = recoveryEnv(kv...)
	return s
}

func withBefore(s Scenario, steps ...Step) Scenario {
	s.Before = append(s.Before, steps...)
	return s
}

func withVerifyCookie(s Scenario) Scenario {
	s.Gen, s.Rules = recoveryGens, recoveryRules(`89[6-9]|900`)
	return s
}

func repeatStep(n int, step func(i int) Step) []Step {
	var steps []Step
	for i := 0; i < n; i++ {
		steps = append(steps, step(i))
	}
	return steps
}

func pad(total int, head string) string {
	body := head + `,"pad":"`
	rest := total - len(strings.ReplaceAll(body, "{{RUN}}", "000000")) - len(`"}`)
	return body + strings.Repeat("x", rest) + `"}`
}

func sized(r Request, total int, head string) Request {
	r.Body = pad(total, head)
	r.WantBodyLen = total
	return r
}

const emailRun = "swimmer-{{RUN}}@example.test"

func requestBody(email string) string { return `{"email":"` + email + `"}` }

func resetBody(password string) string {
	return fmt.Sprintf(`{"password":%q,"confirm_password":%q}`, password, password)
}

func recoveryScenarios() []Scenario {
	var all []Scenario
	all = append(all, recoveryRequestScenarios()...)
	all = append(all, recoveryVerifyScenarios()...)
	all = append(all, recoveryStatusScenarios()...)
	all = append(all, recoveryResetScenarios()...)
	all = append(all, recoveryFlowScenarios()...)
	return all
}

func recoveryRequestScenarios() []Scenario {
	vars := map[string]string{}
	req := func(body string) Request { return jsonReq("POST", pathRequest, body) }
	good := req(requestBody(emailRun))
	okReq := func(i int) Step { // distinct email per call, to exercise only the IP key
		return Step{Request: req(requestBody(fmt.Sprintf("swimmer-%d-{{RUN}}@example.test", i))), WantStatus: 200}
	}
	same := Step{Request: good, WantStatus: 200}
	badConfig := func(name string, kv ...string) Scenario { return env(rec(name, vars, good), kv...) }
	invalidEmail := func(name, email string) Scenario { return rec(name, vars, req(requestBody(email))) }

	list := []Scenario{
		rec("recovery_request_success", vars, good),
		rec("recovery_request_success_forwarded_https", vars, withHeader(good, "X-Forwarded-Proto", "https")),
		// Generic reply: identical for every provider outcome.
		rec("recovery_request_provider_rejects", vars, good, func(p *recoveryProvider) { p.RecoverStatus = 400 }),
		rec("recovery_request_provider_unavailable", vars, good, func(p *recoveryProvider) { p.RecoverStatus = 503 }),
		rec("recovery_request_provider_unreachable", vars, good, func(p *recoveryProvider) { p.RecoverStatus = -1 }),
		// Server-selected redirect: a browser-supplied redirect, Host, Origin and Referer change nothing.
		rec("recovery_request_redirect_not_client_selected", vars, withHeader(withHeader(withHeader(
			req(`{"email":"`+emailRun+`","redirect_to":"https://evil.example.test/reset-password"}`),
			"Origin", "https://evil.example.test"), "Referer", "https://evil.example.test/x"), "X-Forwarded-Host", "evil.example.test")),
		env(rec("recovery_request_redirect_https_config", vars, good), "SUPABASE_RECOVERY_REDIRECT_URL", "https://app.example.test/reset-password"),
		env(rec("recovery_request_redirect_loopback_config", vars, good), "SUPABASE_RECOVERY_REDIRECT_URL", "http://127.0.0.1:5173/reset-password"),
		// Configuration errors.
		badConfig("recovery_request_redirect_missing", "SUPABASE_RECOVERY_REDIRECT_URL", ""),
		badConfig("recovery_request_redirect_wrong_path", "SUPABASE_RECOVERY_REDIRECT_URL", "https://app.example.test/elsewhere"),
		badConfig("recovery_request_redirect_with_query", "SUPABASE_RECOVERY_REDIRECT_URL", "https://app.example.test/reset-password?x=1"),
		badConfig("recovery_request_redirect_plain_http_remote", "SUPABASE_RECOVERY_REDIRECT_URL", "http://app.example.test/reset-password"),
		badConfig("recovery_request_key_missing", "AUTH_RECOVERY_KEY", ""),
		badConfig("recovery_request_key_wrong_length", "AUTH_RECOVERY_KEY", "c2hvcnQ="),
		badConfig("recovery_request_supabase_url_missing", "SUPABASE_URL", ""),
		// Malformed input: every decode or address failure is the same 400.
		rec("recovery_request_invalid_json", vars, req(`{"email":`)),
		rec("recovery_request_empty_body", vars, req(``)),
		rec("recovery_request_missing_email", vars, req(`{}`)),
		rec("recovery_request_wrong_type", vars, req(`{"email":42}`)),
		invalidEmail("recovery_request_not_an_address", "not-an-address"),
		invalidEmail("recovery_request_display_name_form", "Swimmer <swimmer@example.test>"),
		invalidEmail("recovery_request_email_over_254", strings.Repeat("a", 250)+"@example.test"),
		rec("recovery_request_email_exactly_254", vars, req(requestBody("{{RUN}}"+strings.Repeat("a", 58)+"@"+strings.Repeat("b", 63)+"."+strings.Repeat("c", 63)+"."+strings.Repeat("d", 57)+".com"))),
		rec("recovery_request_surrounding_spaces_trimmed", vars, req(requestBody("  "+emailRun+"  "))),
		rec("recovery_request_wrong_content_type_still_parsed", vars, withHeader(good, "Content-Type", "text/plain")),
		rec("recovery_request_trailing_data_ignored", vars, req(requestBody(emailRun)+` trailing`)),
		rec("recovery_request_unknown_fields_ignored", vars, req(`{"email":"`+emailRun+`","extra":[1,2,3]}`)),
		// Body limit 4 KiB, validly shaped JSON padded in an unknown field.
		rec("recovery_request_body_4095", vars, sized(good, 4095, `{"email":"`+emailRun+`"`)),
		rec("recovery_request_body_4096", vars, sized(good, 4096, `{"email":"`+emailRun+`"`)),
		rec("recovery_request_body_4097", vars, sized(good, 4097, `{"email":"`+emailRun+`"`)),
		// Rate limit: 3 per email, 10 per IP, per 15 minutes (the window itself needs a clock the black box cannot move).
		withBefore(rec("recovery_request_email_third_allowed", vars, good), same, same),
		withBefore(rec("recovery_request_email_fourth_blocked", vars, good), same, same, same),
		withBefore(rec("recovery_request_email_limit_is_case_insensitive", vars, req(requestBody("SWIMMER-{{RUN}}@EXAMPLE.TEST"))), same, same, same),
		withBefore(rec("recovery_request_ip_tenth_allowed", vars, good), repeatStep(9, okReq)...),
		withBefore(rec("recovery_request_ip_eleventh_blocked", vars, good), repeatStep(10, okReq)...),
		// Mixed inputs: which error wins.
		withBefore(rec("recovery_request_invalid_body_beats_rate_limit", vars, req(`{`)), repeatStep(10, okReq)...),
		withBefore(env(rec("recovery_request_rate_limit_beats_config_error", vars, good), "SUPABASE_RECOVERY_REDIRECT_URL", ""),
			Step{Request: good, WantStatus: 503}, Step{Request: good, WantStatus: 503}, Step{Request: good, WantStatus: 503}),
		env(rec("recovery_request_invalid_body_beats_config_error", vars, req(`{`)), "SUPABASE_RECOVERY_REDIRECT_URL", ""),
		withBefore(rec("recovery_request_verify_attempts_do_not_share_budget", vars, good), repeatStep(10, func(int) Step {
			return Step{Request: jsonReq("POST", pathVerify, `{}`), WantStatus: 400}
		})...),
	}
	return list
}

func recoveryVerifyScenarios() []Scenario {
	vars := recoveryVars("verify")
	hash := func(i int) string { return fmt.Sprintf("token-hash-%d-{{RUN}}", i) }
	req := func(body string) Request { return jsonReq("POST", pathVerify, body) }
	good := req(`{"token_hash":"` + hash(0) + `"}`)
	badStep := Step{Request: req(`{}`), WantStatus: 400}
	goodStep := func(i int) Step {
		return Step{Request: req(`{"token_hash":"` + hash(i) + `"}`), WantStatus: 200}
	}
	cookies := func(s Scenario) Scenario { return withVerifyCookie(s) }

	list := []Scenario{
		cookies(rec("recovery_verify_success", vars, good)),
		cookies(rec("recovery_verify_success_forwarded_https", vars, withHeader(good, "X-Forwarded-Proto", "https"))),
		func() Scenario { // provider session expiring in about two minutes caps the cookie lifetime
			s := rec("recovery_verify_expiry_capped_by_provider_session", vars, good, func(p *recoveryProvider) { p.Verify = "short" })
			s.Gen, s.Rules = recoveryGens, recoveryRules(`11[5-9]|120`)
			return s
		}(),
		// Denials: every failure after the body parses clears the recovery cookie and answers 400.
		rec("recovery_verify_provider_rejects", vars, good, func(p *recoveryProvider) { p.Verify = "reject" }),
		rec("recovery_verify_provider_unavailable", vars, good, func(p *recoveryProvider) { p.Verify = "outage" }),
		rec("recovery_verify_provider_session_without_user", vars, good, func(p *recoveryProvider) { p.Verify = "nouser" }),
		rec("recovery_verify_provider_session_without_access_token", vars, good, func(p *recoveryProvider) { p.Verify = "empty_access" }),
		withBefore(rec("recovery_verify_token_hash_replay", vars, good), Step{Request: good, WantStatus: 200}),
		rec("recovery_verify_grant_registration_denied", vars, good, func(p *recoveryProvider) { p.RegisterStatus = 403 }),
		rec("recovery_verify_grant_registration_unavailable", vars, good, func(p *recoveryProvider) { p.RegisterStatus = 503 }),
		env(rec("recovery_verify_key_missing", vars, good), "AUTH_RECOVERY_KEY", ""),
		env(rec("recovery_verify_supabase_url_missing", vars, good), "SUPABASE_URL", ""),
		// Malformed input.
		rec("recovery_verify_invalid_json", vars, req(`{"token_hash":`)),
		rec("recovery_verify_empty_body", vars, req(``)),
		rec("recovery_verify_missing_token_hash", vars, req(`{}`)),
		rec("recovery_verify_empty_token_hash", vars, req(`{"token_hash":""}`)),
		rec("recovery_verify_wrong_type", vars, req(`{"token_hash":7}`)),
		cookies(rec("recovery_verify_token_hash_1024", vars, req(`{"token_hash":"`+strings.Repeat("h", 1024)+`"}`))),
		rec("recovery_verify_token_hash_1025", vars, req(`{"token_hash":"`+strings.Repeat("h", 1025)+`"}`)),
		cookies(rec("recovery_verify_wrong_content_type_still_parsed", vars, withHeader(good, "Content-Type", "text/plain"))),
		cookies(rec("recovery_verify_trailing_data_ignored", vars, req(`{"token_hash":"`+hash(0)+`"} trailing`))),
		cookies(rec("recovery_verify_unknown_fields_ignored", vars, req(`{"token_hash":"`+hash(0)+`","type":"signup","email":"a@example.test"}`))),
		// Body limit 4 KiB.
		cookies(rec("recovery_verify_body_4095", vars, sized(good, 4095, `{"token_hash":"`+hash(0)+`"`))),
		cookies(rec("recovery_verify_body_4096", vars, sized(good, 4096, `{"token_hash":"`+hash(0)+`"`))),
		rec("recovery_verify_body_4097", vars, sized(good, 4097, `{"token_hash":"`+hash(0)+`"`)),
		// Rate limit: 10 per IP per 15 minutes, counted before the body is read, so malformed bodies spend it too.
		cookies(withBefore(rec("recovery_verify_tenth_allowed", vars, good), repeatStep(9, func(int) Step { return badStep })...)),
		withBefore(rec("recovery_verify_eleventh_blocked", vars, good), repeatStep(10, func(int) Step { return badStep })...),
		withBefore(rec("recovery_verify_rate_limit_beats_invalid_body", vars, req(`{`)), repeatStep(10, func(int) Step { return badStep })...),
		withBefore(rec("recovery_verify_successes_spend_budget_too", vars, good), repeatStep(10, goodStep)...),
		// Mixed inputs.
		env(rec("recovery_verify_invalid_body_beats_missing_key", vars, req(`{`)), "AUTH_RECOVERY_KEY", ""),
	}
	return list
}

func recoveryStatusScenarios() []Scenario {
	vars := recoveryVars("status")
	cookie := func(value string) Request {
		return Request{Method: "GET", Path: pathStatus, Header: map[string]string{"Cookie": "decksupervisor_recovery=" + value}}
	}
	valid := cookie("{{VAR:RECOVERY}}")
	forged := func(name, key, aad, token, grant string, expires int64) Scenario {
		v := recoveryVars("status")
		v["BAD"] = sealRecoveryCookie([]byte(key), aad, token, grant, expires)
		s := rec(name, v, cookie("{{VAR:BAD}}"))
		return s
	}
	future := time.Now().Add(10 * time.Minute).Unix()
	access := vars["ACCESS"]
	grant := vars["GRANT"]
	tampered := recoveryVars("status")
	tampered["BAD"] = tampered["RECOVERY"][:20] + map[bool]string{true: "B", false: "A"}[tampered["RECOVERY"][20] == 'A'] + tampered["RECOVERY"][21:]

	list := []Scenario{
		rec("recovery_status_success", vars, valid),
		// Grant and cookie denials: always 400 with the same text, never a cleared cookie.
		rec("recovery_status_no_cookie", vars, Request{Method: "GET", Path: pathStatus}),
		rec("recovery_status_session_cookies_do_not_count", vars, Request{Method: "GET", Path: pathStatus, Header: cookieHeader(vars)}),
		rec("recovery_status_cookie_not_base64", vars, cookie("not*base64")),
		rec("recovery_status_cookie_too_short", vars, cookie("AAAA")),
		func() Scenario {
			s := rec("recovery_status_cookie_tampered", tampered, cookie("{{VAR:BAD}}"))
			return s
		}(),
		forged("recovery_status_cookie_expired", string(recoveryKeyBytes), "decksupervisor_recovery", access, grant, time.Now().Add(-time.Minute).Unix()),
		forged("recovery_status_cookie_other_key", "another-synthetic-key-0123456789", "decksupervisor_recovery", access, grant, future),
		forged("recovery_status_cookie_other_aad", string(recoveryKeyBytes), "decksupervisor_other", access, grant, future),
		forged("recovery_status_cookie_empty_token", string(recoveryKeyBytes), "decksupervisor_recovery", "", grant, future),
		forged("recovery_status_cookie_short_grant", string(recoveryKeyBytes), "decksupervisor_recovery", access, grant[:63], future),
		rec("recovery_status_grant_not_pending", vars, valid, func(p *recoveryProvider) { p.grants[vars["GRANT"]] = "used" }),
		rec("recovery_status_grant_unknown", vars, valid, func(p *recoveryProvider) { delete(p.grants, vars["GRANT"]) }),
		rec("recovery_status_two_rows", vars, valid, func(p *recoveryProvider) { p.RowsMode = "two" }),
		rec("recovery_status_grant_query_fails", vars, valid, func(p *recoveryProvider) { p.RowsMode = "error" }),
		rec("recovery_status_provider_refuses_user", vars, valid, func(p *recoveryProvider) { p.UserStatus = 401 }),
		rec("recovery_status_provider_unavailable", vars, valid, func(p *recoveryProvider) { p.UserStatus = 503 }),
		env(rec("recovery_status_key_missing", vars, valid), "AUTH_RECOVERY_KEY", ""),
		env(rec("recovery_status_supabase_url_missing", vars, valid), "SUPABASE_URL", ""),
		// No rate limit on status: twelve calls, the last still succeeds.
		withBefore(rec("recovery_status_not_rate_limited", vars, valid), repeatStep(11, func(int) Step { return Step{Request: valid, WantStatus: 200} })...),
	}
	return list
}

func recoveryResetScenarios() []Scenario {
	vars := recoveryVars("reset")
	valid := map[string]string{"Cookie": cookieHeaderRC, "Content-Type": "application/json"}
	req := func(body string) Request {
		return Request{Method: "POST", Path: pathReset, Header: valid, Body: body}
	}
	good := req(resetBody(strongPassword))
	noCookie := func(body string) Request { return jsonReq("POST", pathReset, body) }
	attempt := Step{Request: noCookie(resetBody(strongPassword)), WantStatus: 400}
	attempts := func(n int) []Step { return repeatStep(n, func(int) Step { return attempt }) }

	list := []Scenario{
		rec("recovery_reset_success", vars, good),
		rec("recovery_reset_success_forwarded_https", vars, withHeader(good, "X-Forwarded-Proto", "https")),
		rec("recovery_reset_success_six_characters", vars, req(resetBody("abc123")), func(p *recoveryProvider) { p.UpdateStatus = 200 }),
		rec("recovery_reset_success_six_multibyte_runes", vars, req(resetBody("éééééé")), func(p *recoveryProvider) { p.UpdateStatus = 200 }),
		rec("recovery_reset_provider_logout_fails_ignored", vars, good, func(p *recoveryProvider) { p.LogoutStatus = 500 }),
		rec("recovery_reset_finish_fails_ignored", vars, good, func(p *recoveryProvider) { p.FinishStatus = 500 }),
		// Provider policy: failed reset releases the grant, retry succeeds.
		rec("recovery_reset_provider_rejects_password", vars, req(resetBody("abc123"))),
		withBefore(rec("recovery_reset_retry_after_failed_reset", vars, good), Step{Request: req(resetBody("abc123")), WantStatus: 400}),
		withBefore(rec("recovery_reset_replay_after_success", vars, good), Step{Request: good, WantStatus: 200}),
		withBefore(rec("recovery_status_after_successful_reset", vars, Request{Method: "GET", Path: pathStatus, Header: map[string]string{"Cookie": cookieHeaderRC}}), Step{Request: good, WantStatus: 200}),
		// Denials.
		rec("recovery_reset_no_cookie", vars, noCookie(resetBody(strongPassword))),
		rec("recovery_reset_cookie_expired", func() map[string]string {
			v := recoveryVars("reset")
			v["RECOVERY"] = sealRecoveryCookie(recoveryKeyBytes, "decksupervisor_recovery", v["ACCESS"], v["GRANT"], time.Now().Add(-time.Minute).Unix())
			return v
		}(), good),
		rec("recovery_reset_user_refused", vars, good, func(p *recoveryProvider) { p.UserStatus = 401 }),
		rec("recovery_reset_user_unavailable", vars, good, func(p *recoveryProvider) { p.UserStatus = 503 }),
		rec("recovery_reset_claim_false", vars, good, func(p *recoveryProvider) { p.ClaimFalse = true }),
		rec("recovery_reset_claim_unavailable", vars, good, func(p *recoveryProvider) { p.ClaimStatus = 503 }),
		rec("recovery_reset_grant_unknown", vars, good, func(p *recoveryProvider) { delete(p.grants, vars["GRANT"]) }),
		rec("recovery_reset_password_update_unavailable", vars, good, func(p *recoveryProvider) { p.UpdateStatus = 503 }),
		env(rec("recovery_reset_key_missing_is_invalid_not_503", vars, good), "AUTH_RECOVERY_KEY", ""),
		env(rec("recovery_reset_supabase_url_missing_is_invalid_not_503", vars, good), "SUPABASE_URL", ""),
		// Validation: reported before the cookie is looked at.
		rec("recovery_reset_passwords_differ", vars, req(`{"password":"correct-horse-battery","confirm_password":"correct-horse-batterz"}`)),
		rec("recovery_reset_confirm_missing", vars, req(`{"password":"correct-horse-battery"}`)),
		rec("recovery_reset_invalid_json", vars, req(`{"password":`)),
		rec("recovery_reset_empty_body", vars, req(``)),
		rec("recovery_reset_wrong_type", vars, req(`{"password":1,"confirm_password":1}`)),
		rec("recovery_reset_missing_fields", vars, req(`{}`)),
		rec("recovery_reset_five_characters", vars, req(resetBody("abc12"))),
		rec("recovery_reset_five_multibyte_runes", vars, req(resetBody("éééé"+"é"))),
		rec("recovery_reset_password_1024_bytes", vars, req(resetBody(strings.Repeat("p", 1024)))),
		rec("recovery_reset_password_1025_bytes", vars, req(resetBody(strings.Repeat("p", 1025)))),
		rec("recovery_reset_wrong_content_type_still_parsed", vars, withHeader(good, "Content-Type", "text/plain")),
		rec("recovery_reset_trailing_data_ignored", vars, req(resetBody(strongPassword)+` trailing`)),
		rec("recovery_reset_unknown_fields_ignored", vars, req(`{"password":"`+strongPassword+`","confirm_password":"`+strongPassword+`","token":"x","email":"a@example.test"}`)),
		// Body limit 8 KiB.
		rec("recovery_reset_body_8191", vars, sized(good, 8191, `{"password":"`+strongPassword+`","confirm_password":"`+strongPassword+`"`)),
		rec("recovery_reset_body_8192", vars, sized(good, 8192, `{"password":"`+strongPassword+`","confirm_password":"`+strongPassword+`"`)),
		rec("recovery_reset_body_8193", vars, sized(good, 8193, `{"password":"`+strongPassword+`","confirm_password":"`+strongPassword+`"`)),
		// Rate limit: 10 per IP per 15 minutes, counted after validation, spent by failed attempts too.
		withBefore(rec("recovery_reset_tenth_allowed", vars, good), attempts(9)...),
		withBefore(rec("recovery_reset_eleventh_blocked", vars, good), attempts(10)...),
		withBefore(rec("recovery_reset_rate_limit_beats_missing_cookie", vars, noCookie(resetBody(strongPassword))), attempts(10)...),
		withBefore(rec("recovery_reset_invalid_body_beats_rate_limit", vars, req(`{`)), attempts(10)...),
		withBefore(rec("recovery_reset_weak_password_beats_rate_limit", vars, req(resetBody("abc12"))), attempts(10)...),
	}
	return list
}

// Complete flows: verify then use the cookie the server really set.
func recoveryFlowScenarios() []Scenario {
	vars := sessionVars()
	verify := Step{
		Request:    jsonReq("POST", pathVerify, `{"token_hash":"token-hash-{{RUN}}"}`),
		WantStatus: 200,
		Capture:    map[string]string{"RECOVERY": "decksupervisor_recovery"},
	}
	status := Request{Method: "GET", Path: pathStatus, Header: map[string]string{"Cookie": cookieHeaderRC}}
	reset := func(password string) Request {
		return Request{Method: "POST", Path: pathReset, Header: map[string]string{"Cookie": cookieHeaderRC, "Content-Type": "application/json"}, Body: resetBody(password)}
	}
	resetStep := func(password string, want int) Step { return Step{Request: reset(password), WantStatus: want} }
	return []Scenario{
		withBefore(rec("recovery_flow_verify_then_status", vars, status), verify),
		withBefore(rec("recovery_flow_verify_then_reset", vars, reset(strongPassword)), verify),
		withBefore(rec("recovery_flow_reset_replay_rejected", vars, reset(strongPassword)), verify, resetStep(strongPassword, 200)),
		withBefore(rec("recovery_flow_failed_reset_then_retry", vars, reset(strongPassword)), verify, resetStep("abc123", 400)),
		withBefore(rec("recovery_flow_failed_reset_then_status_still_pending", vars, status), verify, resetStep("abc123", 400)),
		withBefore(rec("recovery_flow_two_failed_resets_then_success", vars, reset(strongPassword)), verify, resetStep("abc123", 400), resetStep("abc124", 400)),
	}
}
