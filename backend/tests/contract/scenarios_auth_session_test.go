package contract

import (
	"net/http"
	"time"
)

// Session and sign-out cases beyond the first covered ones: access-only,
// refresh-only, refresh after a refused access token, forwarded HTTPS, and
// configuration errors.

func cookieOnly(name, value string) map[string]string {
	return map[string]string{"Cookie": name + "=" + value}
}

func logoutOK(f *Fake) {
	f.On("POST", "/auth/v1/logout", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
}

func sessionMoreScenarios() []Scenario {
	vars := sessionVars()
	vars["NEWACCESS"] = syntheticJWT(farFutureExp + 1)
	vars["NEWREFRESH"] = "refresh-rotated-placeholder"
	get := func(h map[string]string) Request { return Request{Method: "GET", Path: "/api/auth/session", Header: h} }
	post := func(h map[string]string) Request {
		return Request{Method: "POST", Path: "/api/auth/sign-out", Header: h}
	}
	rotate := onToken(200, tokenBody(vars["NEWACCESS"], vars["NEWREFRESH"], farFutureExp+1, 3600))
	sc := func(name string, up func(*Fake), req Request) Scenario {
		s := authSc(name, up, req)
		s.Vars = vars
		return s
	}
	rotating := func(s Scenario) Scenario {
		s.Gen, s.Rules = []Gen{refreshExpiry}, sessionRules
		return s
	}
	expired := syntheticJWT(time.Now().Add(-48 * time.Hour).Unix())
	both := cookieHeader(vars)
	refreshOnly := cookieOnly("decksupervisor_refresh_token", vars["REFRESH"])
	accessOnly := cookieOnly("decksupervisor_access_token", vars["ACCESS"])
	expiredVars := map[string]string{"EXPIRED": expired}
	expiredAccess := cookieOnly("decksupervisor_access_token", "{{VAR:EXPIRED}}")

	missing := sc("session_config_missing", noUpstream, get(both))
	missing.Env = map[string]string{"SUPABASE_URL": ""}
	signOutMissing := sc("sign_out_config_missing", noUpstream, post(both))
	signOutMissing.Env = map[string]string{"SUPABASE_URL": ""}
	expiredNoRefresh := sc("session_expired_access_provider_down_no_refresh", func(f *Fake) { f.JSON("GET", "/auth/v1/user", 503, `{"msg":"down"}`) }, get(expiredAccess))
	expiredNoRefresh.Vars = expiredVars

	return []Scenario{
		sc("session_access_only", providerUserOK, get(accessOnly)),
		rotating(sc("session_refresh_only", rotate, get(refreshOnly))),
		rotating(sc("session_refresh_only_forwarded_https", rotate, withHeader(get(refreshOnly), "X-Forwarded-Proto", "https"))),
		rotating(sc("session_access_refused_refresh_succeeds", func(f *Fake) {
			f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`)
			rotate(f)
		}, get(both))),
		rotating(sc("session_success_forwarded_https", providerUserOK, withHeader(get(both), "X-Forwarded-Proto", "https"))),
		sc("session_refresh_only_provider_unavailable", onToken(503, `{"msg":"down"}`), get(refreshOnly)),
		sc("session_refresh_only_refused", onToken(400, `{"error":"invalid_grant","error_description":"Invalid Refresh Token"}`), get(refreshOnly)),
		sc("session_access_unavailable_no_refresh_cookie", func(f *Fake) { f.JSON("GET", "/auth/v1/user", 503, `{"msg":"down"}`) }, get(accessOnly)),
		expiredNoRefresh,
		sc("session_garbage_access_refused", func(f *Fake) { f.JSON("GET", "/auth/v1/user", 401, `{"msg":"bad"}`) }, get(cookieOnly("decksupervisor_access_token", "not-a-jwt"))),
		sc("session_provider_user_without_id", func(f *Fake) { f.JSON("GET", "/auth/v1/user", 200, `{}`) }, get(accessOnly)),
		missing,
		sc("session_unknown_query_ignored", providerUserOK, Request{Method: "GET", Path: "/api/auth/session?refresh=1&x=%00", Header: accessOnly}),
		// Sign-out variants.
		sc("sign_out_access_only", func(f *Fake) { providerUserOK(f); logoutOK(f) }, post(accessOnly)),
		sc("sign_out_refresh_only", func(f *Fake) { rotate(f); logoutOK(f) }, post(refreshOnly)),
		sc("sign_out_forwarded_https", func(f *Fake) { providerUserOK(f); logoutOK(f) }, withHeader(post(both), "X-Forwarded-Proto", "https")),
		sc("sign_out_provider_unavailable", providerOutage, post(both)),
		signOutMissing,
	}
}
