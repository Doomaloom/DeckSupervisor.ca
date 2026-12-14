package contract

import (
	"net/http"
	"regexp"
	"strings"
)

func init() { registerFamily("teams", teamsScenarios) }

// teamsScenarios builds every scenario of the teams family: account, profile,
// teams and team invites (16 method/path pairs). Scenario names are prefixed
// account_, profile_, teams_ or invites_ and are unique across families.
func teamsScenarios() []Scenario {
	var all []Scenario
	all = append(all, accountScenarios()...)
	all = append(all, profileScenarios()...)
	all = append(all, teamsCreateScenarios()...)
	all = append(all, teamsListScenarios()...)
	all = append(all, teamsUpdateScenarios()...)
	all = append(all, teamsReadScenarios()...)
	all = append(all, teamsMemberScenarios()...)
	all = append(all, teamsInviteScenarios()...)
	all = append(all, teamsWrongVerbScenarios()...)
	return all
}

// ---- request helpers ----

func tmGet(path string) Request { return Request{Method: "GET", Path: path} }

func tmBody(method, path, body string) Request {
	return Request{Method: method, Path: path, Header: map[string]string{"Content-Type": "application/json"}, Body: body}
}

// tmAs presents the user's access token as the browser cookie.
func tmAs(user string, r Request) Request {
	return tmWith(r, "Cookie", "decksupervisor_access_token={{VAR:"+strings.ToUpper(user)+"}}")
}

func tmWith(r Request, name, value string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	h[name] = value
	r.Header = h
	return r
}

// tmSc builds a scenario against the stateful model with the caller's cookie.
// mutate may reshape the model or inject upstream failures.
func tmSc(name, user string, mutate func(*tmWorld), req Request) Scenario {
	vars := tmVars()
	if _, hasCookie := req.Header["Cookie"]; user != "" && !hasCookie {
		req = tmAs(user, req)
	}
	return Scenario{
		Name: name, Vars: vars, UpstreamFields: true, Request: req,
		Upstream: func(f *Fake) {
			w := tmNewWorld(vars)
			if mutate != nil {
				mutate(w)
			}
			w.install(f)
		},
	}
}

// tmSteps adds requests that run first (their status is asserted, not frozen).
func tmSteps(s Scenario, steps ...Step) Scenario {
	s.Before = steps
	return s
}

func tmStep(user string, r Request, want int) Step {
	return Step{Request: tmAs(user, r), WantStatus: want}
}

var tmPortGen = Gen{Name: "port", Find: regexp.MustCompile(`http://127\.0\.0\.1:(\d+)/`)}

// tmPorted marks the ephemeral fake port inside a transport error message.
func tmPorted(s Scenario) Scenario {
	s.Gen = []Gen{tmPortGen}
	s.Rules = map[string]GenRule{"port": {Pattern: `\d{4,5}`}}
	return s
}

// tmRaw makes one upstream call answer a fixed response.
func tmRaw(method, path string, status int, body string) func(*tmWorld) {
	return func(w *tmWorld) { w.failOn(method, path, status, body) }
}

func tmMany(muts ...func(*tmWorld)) func(*tmWorld) {
	return func(w *tmWorld) {
		for _, m := range muts {
			m(w)
		}
	}
}

func tmDropMut(method, path string) func(*tmWorld) { return tmRaw(method, path, -1, "") }

// tmAuthFailures are the refusals that happen before any data call: no
// cookie, a session the provider refuses, a provider outage, missing server
// configuration and a bearer header (which is not a credential here).
func tmAuthFailures(prefix string, req Request) []Scenario {
	vars := sessionVars()
	with := func(name string, up func(*Fake), r Request, env map[string]string) Scenario {
		s := Scenario{Name: name, Vars: vars, Upstream: up, Request: r, UpstreamFields: true, Env: env}
		return s
	}
	cookie := tmWith(req, "Cookie", cookieHeader(vars)["Cookie"])
	bearer := tmWith(req, "Authorization", "Bearer {{VAR:ACCESS}}")
	return []Scenario{
		with(prefix+"_no_cookie", noUpstream, req, nil),
		with(prefix+"_provider_refuses", providerRefuses, cookie, nil),
		with(prefix+"_provider_unavailable", providerOutage, cookie, nil),
		with(prefix+"_config_missing", noUpstream, cookie, map[string]string{"SUPABASE_URL": ""}),
		with(prefix+"_bearer_header_is_not_a_credential", noUpstream, bearer, nil),
	}
}

// tmBodyAuthFailures freeze which error wins when the body is invalid and the
// caller is not signed in.
func tmBodyAuthFailures(prefix, method, path string) []Scenario {
	vars := sessionVars()
	bad := tmBody(method, path, `{"broken":`)
	return []Scenario{
		{Name: prefix + "_invalid_json_without_credentials", Vars: vars, Upstream: noUpstream, Request: bad, UpstreamFields: true},
		{Name: prefix + "_invalid_json_session_refused", Vars: vars, Upstream: providerRefuses,
			Request: tmWith(bad, "Cookie", cookieHeader(vars)["Cookie"]), UpstreamFields: true},
	}
}

// tmRefreshScenarios: a data request whose access token is expired and whose
// refresh cookie is valid refreshes inside the server and sets no cookie.
func tmRefreshScenarios(prefix, user string, req Request) []Scenario {
	expired := tmSc(prefix+"_expired_access_refreshes_without_cookies", user, nil,
		tmWith(req, "Cookie", "decksupervisor_access_token={{VAR:EXPIRED}}; decksupervisor_refresh_token={{VAR:REFRESH_"+strings.ToUpper(user)+"}}"))
	only := tmSc(prefix+"_refresh_cookie_only_refreshes_without_cookies", user, nil,
		tmWith(req, "Cookie", "decksupervisor_refresh_token={{VAR:REFRESH_"+strings.ToUpper(user)+"}}"))
	return []Scenario{expired, only}
}

// tmUpstreamFailures covers one upstream call failing in each way the handlers
// distinguish (they all map to 400 with the upstream message).
func tmUpstreamFailures(prefix, user string, req Request, method, path, table string) []Scenario {
	pre := func(name string, mut func(*tmWorld)) Scenario { return tmSc(prefix+name, user, mut, req) }
	forbidden := `permission denied for table ` + table
	missing := `{"code":"PGRST205","details":null,"hint":"Perhaps you meant the table 'public.profiles'","message":"Could not find the table 'public.` + table + `' in the schema cache"}`
	if rpc := strings.TrimPrefix(path, "/rest/v1/rpc/"); rpc != path {
		forbidden = `permission denied for function ` + rpc
		missing = `{"code":"PGRST202","details":null,"hint":null,"message":"Could not find the function public.` + rpc + ` in the schema cache"}`
	}
	return []Scenario{
		pre("_upstream_json_error", tmRaw(method, path, 503, `{"message":"service temporarily unavailable"}`)),
		pre("_upstream_html_error", tmRaw(method, path, 502, `<html>bad gateway</html>`)),
		pre("_upstream_jwt_expired", tmRaw(method, path, 401, `{"code":"PGRST301","details":null,"hint":null,"message":"JWT expired"}`)),
		pre("_upstream_forbidden", tmRaw(method, path, 403, `{"code":"42501","details":null,"hint":null,"message":"`+forbidden+`"}`)),
		pre("_upstream_table_missing", tmRaw(method, path, 404, missing)),
		tmPorted(pre("_upstream_connection_dropped", tmDropMut(method, path))),
	}
}

func tmWrongVerb(name, method, path string) Scenario {
	return Scenario{Name: name, Upstream: noUpstream, Request: Request{Method: method, Path: path}, UpstreamFields: true}
}

// tmBigString is n bytes of ASCII.
func tmBigString(n int) string { return strings.Repeat("x", n) }

const tmMiB = 1 << 20

var _ = http.StatusOK
