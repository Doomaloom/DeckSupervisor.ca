package contract

import (
	"fmt"
	"regexp"
	"strings"
)

func init() { registerFamily("rosters", rostersScenarios) }

// rostersScenarios builds every scenario of the rosters family (12 method/path
// pairs): roster edits, roster print updates and hashes, schematics and the
// schematic maker. Scenario names are prefixed re_ (roster edits), pu_ (print
// updates), rh_ (roster hashes), sc_ (schematics) or sm_ (schematic maker) and
// are unique across families.
func rostersScenarios() []Scenario {
	var all []Scenario
	all = append(all, rsEditReadScenarios()...)
	all = append(all, rsEditWriteScenarios()...)
	all = append(all, rsEditDeleteScenarios()...)
	all = append(all, rsPrintUpdateScenarios()...)
	all = append(all, rsHashScenarios()...)
	all = append(all, rsSchematicScenarios()...)
	all = append(all, rsMakerScenarios()...)
	return all
}

// ---- request helpers ----

func rsGet(path string) Request { return Request{Method: "GET", Path: path} }

func rsBody(method, path, body string) Request {
	return Request{Method: method, Path: path, Header: map[string]string{"Content-Type": "application/json"}, Body: body}
}

// rsAs presents the user's access token as the browser cookie.
func rsAs(user string, r Request) Request {
	return rsWith(r, "Cookie", "decksupervisor_access_token={{VAR:"+strings.ToUpper(user)+"}}")
}

func rsWith(r Request, name, value string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	h[name] = value
	r.Header = h
	return r
}

// rsSc builds a scenario against the stateful model with the caller's cookie.
// mutate may reshape the model or inject upstream failures.
func rsSc(name, user string, mutate func(*rsWorld), req Request) Scenario {
	vars := rsVars()
	if _, hasCookie := req.Header["Cookie"]; user != "" && !hasCookie {
		req = rsAs(user, req)
	}
	return Scenario{
		Name: name, Vars: vars, UpstreamFields: true, Request: req,
		Upstream: func(f *Fake) {
			w := rsNewWorld(vars)
			if mutate != nil {
				mutate(w)
			}
			w.install(f)
		},
	}
}

// rsSteps adds requests that run first (their status is asserted, not frozen).
func rsSteps(s Scenario, steps ...Step) Scenario {
	s.Before = steps
	return s
}

func rsStep(user string, r Request, want int) Step {
	return Step{Request: rsAs(user, r), WantStatus: want}
}

var rsPortGen = Gen{Name: "port", Find: regexp.MustCompile(`http://127\.0\.0\.1:(\d+)/`)}

// rsPorted marks the ephemeral fake port inside a transport error message.
func rsPorted(s Scenario) Scenario {
	s.Gen = append(s.Gen, rsPortGen)
	if s.Rules == nil {
		s.Rules = map[string]GenRule{}
	}
	s.Rules["port"] = GenRule{Pattern: `\d{4,5}`}
	return s
}

// rsRaw makes one upstream call answer a fixed response.
func rsRaw(method, path string, status int, body string) func(*rsWorld) {
	return func(w *rsWorld) { w.failOn(method, path, status, body) }
}

func rsMany(muts ...func(*rsWorld)) func(*rsWorld) {
	return func(w *rsWorld) {
		for _, m := range muts {
			m(w)
		}
	}
}

func rsDropMut(method, path string) func(*rsWorld) { return rsRaw(method, path, -1, "") }

// rsAuthFailures are the refusals that happen before any data call.
func rsAuthFailures(prefix string, req Request) []Scenario {
	vars := sessionVars()
	with := func(name string, up func(*Fake), r Request, env map[string]string) Scenario {
		return Scenario{Name: name, Vars: vars, Upstream: up, Request: r, UpstreamFields: true, Env: env}
	}
	cookie := rsWith(req, "Cookie", cookieHeader(vars)["Cookie"])
	bearer := rsWith(req, "Authorization", "Bearer {{VAR:ACCESS}}")
	return []Scenario{
		with(prefix+"_no_cookie", noUpstream, req, nil),
		with(prefix+"_provider_refuses", providerRefuses, cookie, nil),
		with(prefix+"_provider_unavailable", providerOutage, cookie, nil),
		with(prefix+"_config_missing", noUpstream, cookie, map[string]string{"SUPABASE_URL": ""}),
		with(prefix+"_bearer_header_is_not_a_credential", noUpstream, bearer, nil),
	}
}

// rsBodyAuthFailures freeze which error wins when the body is invalid and the
// caller is not signed in.
func rsBodyAuthFailures(prefix, method, path string) []Scenario {
	vars := sessionVars()
	bad := rsBody(method, path, `{"broken":`)
	return []Scenario{
		{Name: prefix + "_invalid_json_without_credentials", Vars: vars, Upstream: noUpstream, Request: bad, UpstreamFields: true},
		{Name: prefix + "_invalid_json_session_refused", Vars: vars, Upstream: providerRefuses,
			Request: rsWith(bad, "Cookie", cookieHeader(vars)["Cookie"]), UpstreamFields: true},
	}
}

// rsRefreshScenarios: a data request whose access token is expired and whose
// refresh cookie is valid refreshes inside the server and sets no cookie.
func rsRefreshScenarios(prefix, user string, req Request) []Scenario {
	expired := rsSc(prefix+"_expired_access_refreshes_without_cookies", user, nil,
		rsWith(req, "Cookie", "decksupervisor_access_token={{VAR:EXPIRED}}; decksupervisor_refresh_token={{VAR:REFRESH_"+strings.ToUpper(user)+"}}"))
	only := rsSc(prefix+"_refresh_cookie_only_refreshes_without_cookies", user, nil,
		rsWith(req, "Cookie", "decksupervisor_refresh_token={{VAR:REFRESH_"+strings.ToUpper(user)+"}}"))
	return []Scenario{expired, only}
}

// rsUpstreamFailures covers one upstream call failing in each way a handler
// might distinguish.
func rsUpstreamFailures(prefix, user string, req Request, method, path, table string) []Scenario {
	pre := func(name string, mut func(*rsWorld)) Scenario { return rsSc(prefix+name, user, mut, req) }
	forbidden := `permission denied for table ` + table
	missing := `{"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table 'public.` + table + `' in the schema cache"}`
	if rpc := strings.TrimPrefix(path, "/rest/v1/rpc/"); rpc != path {
		forbidden = `permission denied for function ` + rpc
		missing = `{"code":"PGRST202","details":null,"hint":null,"message":"Could not find the function public.` + rpc + ` in the schema cache"}`
	}
	return []Scenario{
		pre("_upstream_json_error", rsRaw(method, path, 503, `{"message":"service temporarily unavailable"}`)),
		pre("_upstream_html_error", rsRaw(method, path, 502, `<html>bad gateway</html>`)),
		pre("_upstream_bad_request", rsRaw(method, path, 400, `{"code":"22023","details":null,"hint":null,"message":"bad request detail"}`)),
		pre("_upstream_jwt_expired", rsRaw(method, path, 401, `{"code":"PGRST301","details":null,"hint":null,"message":"JWT expired"}`)),
		pre("_upstream_forbidden", rsRaw(method, path, 403, `{"code":"42501","details":null,"hint":null,"message":"`+forbidden+`"}`)),
		pre("_upstream_table_missing", rsRaw(method, path, 404, missing)),
		pre("_upstream_conflict", rsRaw(method, path, 409, `{"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"example_key\""}`)),
		rsPorted(pre("_upstream_connection_dropped", rsDropMut(method, path))),
	}
}

func rsWrongVerb(name, method, path string) Scenario {
	return Scenario{Name: name, Upstream: noUpstream, Request: Request{Method: method, Path: path}, UpstreamFields: true}
}

const rsMiB = 1 << 20

// rsPad returns n bytes of ASCII.
func rsPad(n int) string { return strings.Repeat("x", n) }

// rsEchoGen turns a whole (large) text body into {{GEN:echo}}; rsEchoRule then
// checks it by length and affixes instead of freezing megabytes in a golden.
var rsEchoGen = Gen{Name: "echo", Find: regexp.MustCompile(`^(\{"schematic":\{"session_id":"[0-9a-f-]{36}","data":\{"pad":"x+"\}\}\}\n)$`)}

func rsEchoRule(prefix, suffix string, length int) GenRule {
	return GenRule{
		Pattern: `[\s\S]*`,
		Check: func(value string, _ Window) error {
			switch {
			case len(value) != length:
				return rsErrf("body is %d bytes, want %d", len(value), length)
			case !strings.HasPrefix(value, prefix):
				return rsErrf("body does not start with %.60q", prefix)
			case !strings.HasSuffix(value, suffix):
				return rsErrf("body does not end with %.60q", suffix)
			case strings.Trim(value[len(prefix):len(value)-len(suffix)], "x") != "":
				return rsErrf("padding is not all x")
			}
			return nil
		},
	}
}

func rsErrf(format string, args ...any) error { return fmt.Errorf(format, args...) }
