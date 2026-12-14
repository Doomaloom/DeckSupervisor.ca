package contract

import "net/http"

func init() { registerFamily("auth", authScenarios) }

func authScenarios() []Scenario {
	var all []Scenario
	all = append(all, sessionScenarios()...)
	all = append(all, signOutScenarios()...)
	all = append(all, sessionMoreScenarios()...)
	all = append(all, signInScenarios()...)
	all = append(all, signUpScenarios()...)
	all = append(all, wrongVerbScenarios()...)
	all = append(all, recoveryScenarios()...)
	return all
}

func sessionScenarios() []Scenario {
	vars := sessionVars()
	signedIn := Request{Method: "GET", Path: "/api/auth/session", Header: cookieHeader(vars)}
	return []Scenario{
		{
			Name: "session_success", Vars: vars,
			Upstream: providerUserOK, Request: signedIn,
			Gen: []Gen{refreshExpiry}, Rules: sessionRules,
		},
		{
			Name: "session_provider_refuses", Vars: vars, Upstream: providerRefuses, Request: signedIn,
		},
		{
			Name: "session_provider_unavailable", Vars: vars, Upstream: providerOutage, Request: signedIn,
		},
		{
			Name: "session_no_cookies", Upstream: func(*Fake) {},
			Request: Request{Method: "GET", Path: "/api/auth/session"},
		},
	}
}

func signOutScenarios() []Scenario {
	vars := sessionVars()
	signedIn := Request{Method: "POST", Path: "/api/auth/sign-out", Header: cookieHeader(vars)}
	return []Scenario{
		{
			Name: "sign_out_success", Vars: vars,
			Upstream: func(f *Fake) {
				providerUserOK(f)
				f.On("POST", "/auth/v1/logout", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
			},
			Request: signedIn,
		},
		{
			// Logout is best effort: a provider failure must not change the response.
			Name: "sign_out_provider_logout_fails", Vars: vars,
			Upstream: func(f *Fake) {
				providerUserOK(f)
				f.JSON("POST", "/auth/v1/logout", 500, `{"msg":"boom"}`)
			},
			Request: signedIn,
		},
		{
			Name: "sign_out_invalid_session", Vars: vars, Upstream: providerRefuses, Request: signedIn,
		},
		{
			Name: "sign_out_no_cookies", Upstream: func(*Fake) {},
			Request: Request{Method: "POST", Path: "/api/auth/sign-out"},
		},
	}
}
