package contract

import (
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Sign-in and sign-up scenarios, and wrong verbs for every auth route.

const credsBody = `{"email":"swimmer@example.test","password":"correct-horse"}`

func jsonReq(method, path, body string) Request {
	return Request{Method: method, Path: path, Header: map[string]string{"Content-Type": "application/json"}, Body: body}
}

func withHeader(r Request, name, value string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	h[name] = value
	r.Header = h
	return r
}

// authSc builds a scenario that records upstream JSON field names.
func authSc(name string, up func(*Fake), req Request) Scenario {
	return Scenario{Name: name, Upstream: up, Request: req, UpstreamFields: true}
}

func noUpstream(*Fake) {}

func signInScenarios() []Scenario {
	vars := sessionVars()
	signIn := func(body string) Request { return jsonReq("POST", "/api/auth/sign-in", body) }
	ok := onToken(200, tokenBody(vars["ACCESS"], vars["REFRESH"], farFutureExp, 3600))
	withSession := func(s Scenario) Scenario {
		s.Vars, s.Gen, s.Rules = vars, []Gen{refreshExpiry}, sessionRules
		return s
	}
	plain := func(name string, up func(*Fake), req Request) Scenario {
		s := authSc(name, up, req)
		s.Vars = vars
		return s
	}
	refuse := func(status int, body string) func(*Fake) { return onToken(status, body) }

	list := []Scenario{
		withSession(authSc("sign_in_success", ok, signIn(credsBody))),
		withSession(authSc("sign_in_success_forwarded_https", ok, withHeader(signIn(credsBody), "X-Forwarded-Proto", "https"))),
		withSession(authSc("sign_in_success_forwarded_https_uppercase", ok, withHeader(signIn(credsBody), "X-Forwarded-Proto", "HTTPS"))),
		withSession(authSc("sign_in_forwarded_proto_http_not_secure", ok, withHeader(signIn(credsBody), "X-Forwarded-Proto", "http"))),
		withSession(authSc("sign_in_forwarded_header_not_trusted", ok, withHeader(signIn(credsBody), "Forwarded", "proto=https"))),
		withSession(authSc("sign_in_cors_allowed_origin", ok, withHeader(signIn(credsBody), "Origin", "http://localhost:3000"))),
		plain("sign_in_provider_refreshless_session", onToken(200, tokenBody(vars["ACCESS"], "", farFutureExp, 3600)), signIn(credsBody)),
		// Provider gives no expires_at: the access cookie and body expires_at come from "now + expires_in".
		func() Scenario {
			s := withSession(authSc("sign_in_expires_in_only", onToken(200, tokenBody(vars["ACCESS"], vars["REFRESH"], 0, 3600)), signIn(credsBody)))
			s.Gen = []Gen{refreshExpiry, accessExpiry, bodyExpiresAt}
			s.Rules = map[string]GenRule{"refresh_expires": sessionRules["refresh_expires"], "access_expires": ExpiresBetween(time.Hour, time.Hour), "body_expires_at": {Pattern: `\d{10}`}}
			return s
		}(),
		// Neither expires_at nor expires_in: the access cookie expires at the moment it is set.
		func() Scenario {
			s := withSession(authSc("sign_in_provider_no_expiry", onToken(200, tokenBody(vars["ACCESS"], vars["REFRESH"], 0, 0)), signIn(credsBody)))
			s.Gen = []Gen{refreshExpiry, accessExpiry, bodyExpiresAt}
			s.Rules = map[string]GenRule{"refresh_expires": sessionRules["refresh_expires"], "access_expires": ExpiresBetween(0, 0), "body_expires_at": {Pattern: `\d{10}`}}
			return s
		}(),
		// Denials: every provider refusal becomes 401 with the provider's message.
		plain("sign_in_wrong_credentials", refuse(400, `{"error":"invalid_grant","error_description":"Invalid login credentials"}`), signIn(credsBody)),
		plain("sign_in_provider_msg_field", refuse(400, `{"code":400,"msg":"Email not confirmed","error":"ignored"}`), signIn(credsBody)),
		plain("sign_in_provider_error_field_only", refuse(400, `{"error":"invalid_request"}`), signIn(credsBody)),
		plain("sign_in_provider_error_without_message", refuse(400, `{}`), signIn(credsBody)),
		plain("sign_in_provider_error_not_json", refuse(400, `nope`), signIn(credsBody)),
		plain("sign_in_provider_status_403", refuse(403, `{"msg":"Forbidden"}`), signIn(credsBody)),
		// Unavailable: the handler maps it to 401, not 503.
		plain("sign_in_provider_unavailable_503", refuse(503, `{"msg":"upstream unavailable"}`), signIn(credsBody)),
		plain("sign_in_provider_rate_limited_429", refuse(429, `{"msg":"rate limit"}`), signIn(credsBody)),
		plain("sign_in_provider_unreachable", func(f *Fake) { f.On("POST", "/auth/v1/token", dropConnection) }, signIn(credsBody)),
		plain("sign_in_provider_success_not_json", func(f *Fake) {
			f.On("POST", "/auth/v1/token", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("<html>")) })
		}, signIn(credsBody)),
		func() Scenario {
			s := withSession(authSc("sign_in_provider_success_empty_object", onToken(200, `{}`), signIn(credsBody)))
			s.Gen = []Gen{refreshExpiry, accessExpiry, bodyExpiresAt}
			s.Rules = map[string]GenRule{"refresh_expires": sessionRules["refresh_expires"], "access_expires": ExpiresBetween(0, 0), "body_expires_at": {Pattern: `\d{10}`}}
			return s
		}(),
		// Malformed input.
		authSc("sign_in_invalid_json", noUpstream, signIn(`{`)),
		authSc("sign_in_empty_body", noUpstream, signIn(``)),
		authSc("sign_in_wrong_field_type", noUpstream, signIn(`{"email":1,"password":"x"}`)),
		authSc("sign_in_json_array", noUpstream, signIn(`[]`)),
		authSc("sign_in_form_encoded_body", noUpstream, withHeader(signIn(`email=swimmer%40example.test&password=x`), "Content-Type", "application/x-www-form-urlencoded")),
		plain("sign_in_missing_fields", refuse(400, `{"error":"invalid_grant","error_description":"Invalid login credentials"}`), signIn(`{}`)),
		plain("sign_in_json_null", refuse(400, `{"error":"invalid_grant","error_description":"Invalid login credentials"}`), signIn(`null`)),
		withSession(authSc("sign_in_wrong_content_type_still_parsed", ok, withHeader(signIn(credsBody), "Content-Type", "text/plain"))),
		withSession(authSc("sign_in_no_content_type_still_parsed", ok, Request{Method: "POST", Path: "/api/auth/sign-in", Body: credsBody})),
		withSession(authSc("sign_in_trailing_data_ignored", ok, signIn(credsBody+` {"garbage":true} trailing`))),
		withSession(authSc("sign_in_unknown_fields_ignored", ok, signIn(`{"email":"swimmer@example.test","password":"correct-horse","redirect_to":"https://evil.example.test","admin":true}`))),
		// No body limit on sign-in: 256 KiB of padding in an unknown field is accepted.
		withSession(authSc("sign_in_large_body_unbounded", ok, signIn(`{"email":"swimmer@example.test","password":"correct-horse","pad":"`+strings.Repeat("x", 256*1024)+`"}`))),
		// Mixed inputs: which error wins.
		authSc("sign_in_invalid_json_without_credentials", noUpstream, signIn(`{"email":`)),
		plain("sign_in_missing_credentials_and_provider_down", refuse(503, `{"msg":"upstream unavailable"}`), signIn(`{}`)),
	}
	missingConfig := authSc("sign_in_config_missing_beats_invalid_json", noUpstream, signIn(`{`))
	missingConfig.Env = map[string]string{"SUPABASE_URL": ""}
	list = append(list, missingConfig)
	return list
}

var (
	accessExpiry  = Gen{Name: "access_expires", Find: regexp.MustCompile(`decksupervisor_access_token=[^;]*; Path=/; Expires=([^;]+)`)}
	bodyExpiresAt = Gen{Name: "body_expires_at", Find: regexp.MustCompile(`"expires_at":(\d+)`)}
)

func signUpScenarios() []Scenario {
	vars := sessionVars()
	signUp := func(body string) Request { return jsonReq("POST", "/api/auth/sign-up", body) }
	withSession := func(s Scenario) Scenario {
		s.Vars, s.Gen, s.Rules = vars, []Gen{refreshExpiry}, sessionRules
		return s
	}
	plain := func(name string, up func(*Fake), req Request) Scenario {
		s := authSc(name, up, req)
		s.Vars = vars
		return s
	}
	withTokens := onSignup(200, tokenBody(vars["ACCESS"], vars["REFRESH"], farFutureExp, 3600))
	pending := onSignup(200, providerUserFull)
	list := []Scenario{
		withSession(authSc("sign_up_with_session", withTokens, signUp(credsBody))),
		withSession(authSc("sign_up_with_session_forwarded_https", withTokens, withHeader(signUp(credsBody), "X-Forwarded-Proto", "https"))),
		plain("sign_up_confirmation_pending", pending, signUp(credsBody)),
		plain("sign_up_confirmation_pending_forwarded_https", pending, withHeader(signUp(credsBody), "X-Forwarded-Proto", "https")),
		plain("sign_up_provider_empty_object", onSignup(200, `{}`), signUp(credsBody)),
		plain("sign_up_session_without_refresh_token", onSignup(200, tokenBody(vars["ACCESS"], "", farFutureExp, 3600)), signUp(credsBody)),
		// Denials: every provider failure becomes 400 with the provider's message.
		plain("sign_up_already_registered", onSignup(422, `{"code":422,"error_code":"user_already_exists","msg":"User already registered"}`), signUp(credsBody)),
		plain("sign_up_weak_password", onSignup(422, `{"code":422,"error_code":"weak_password","msg":"Password should be at least 8 characters."}`), signUp(credsBody)),
		plain("sign_up_provider_error_not_json", onSignup(400, `nope`), signUp(credsBody)),
		// Unavailable: the handler maps it to 400, not 503.
		plain("sign_up_provider_unavailable_503", onSignup(503, `{"msg":"upstream unavailable"}`), signUp(credsBody)),
		plain("sign_up_provider_rate_limited_429", onSignup(429, `{"msg":"rate limit"}`), signUp(credsBody)),
		plain("sign_up_provider_unreachable", func(f *Fake) { f.On("POST", "/auth/v1/signup", dropConnection) }, signUp(credsBody)),
		plain("sign_up_provider_success_not_json", func(f *Fake) {
			f.On("POST", "/auth/v1/signup", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("<html>")) })
		}, signUp(credsBody)),
		// Malformed input.
		authSc("sign_up_invalid_json", noUpstream, signUp(`{`)),
		authSc("sign_up_empty_body", noUpstream, signUp(``)),
		authSc("sign_up_wrong_field_type", noUpstream, signUp(`{"email":"a@example.test","password":false}`)),
		plain("sign_up_missing_fields", pending, signUp(`{}`)),
		plain("sign_up_wrong_content_type_still_parsed", pending, withHeader(signUp(credsBody), "Content-Type", "text/plain")),
		plain("sign_up_trailing_data_ignored", pending, signUp(credsBody+` trailing`)),
		plain("sign_up_unknown_fields_ignored", pending, signUp(`{"email":"swimmer@example.test","password":"correct-horse","data":{"role":"admin"}}`)),
	}
	missingConfig := authSc("sign_up_config_missing", noUpstream, signUp(credsBody))
	missingConfig.Env = map[string]string{"SUPABASE_ANON_KEY": "", "VITE_SUPABASE_ANON_KEY": ""}
	list = append(list, missingConfig)
	return list
}

// Wrong verbs through the production-shaped handler, for every auth route.
func wrongVerbScenarios() []Scenario {
	var list []Scenario
	add := func(name, method, path string) {
		list = append(list, authSc(name, noUpstream, Request{Method: method, Path: path}))
	}
	for _, route := range []struct{ slug, path string }{
		{"sign_in", "/api/auth/sign-in"}, {"sign_up", "/api/auth/sign-up"}, {"sign_out", "/api/auth/sign-out"},
		{"recovery_request", "/api/auth/recovery/request"}, {"recovery_verify", "/api/auth/recovery/verify"}, {"recovery_reset", "/api/auth/recovery/reset"},
	} {
		add(route.slug+"_wrong_verb_get", "GET", route.path)
		add(route.slug+"_wrong_verb_put", "PUT", route.path)
	}
	for _, route := range []struct{ slug, path string }{
		{"session", "/api/auth/session"}, {"recovery_status", "/api/auth/recovery/status"},
	} {
		add(route.slug+"_wrong_verb_post", "POST", route.path)
		add(route.slug+"_wrong_verb_head", "HEAD", route.path)
		add(route.slug+"_wrong_verb_delete", "DELETE", route.path)
	}
	return list
}
