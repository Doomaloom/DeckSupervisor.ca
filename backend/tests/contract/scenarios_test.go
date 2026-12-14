package contract

import (
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"
)

// Request is a scenario's one HTTP call. Path is sent verbatim, so probes such
// as "//api/health" reach the server unchanged.
type Request struct {
	Method string
	Path   string
	Header map[string]string
	Body   string
}

// Scenario is one named case. Its expectation lives in testdata/golden/<Name>.json.
type Scenario struct {
	Name string
	// Pairs are the manifest "METHOD template" pairs this scenario fully covers.
	// A scenario that probes behaviour outside the 100 pairs leaves it empty.
	Pairs []string
	// Vars are run values (tokens) that must never appear in a golden: the
	// writer replaces them with {{VAR:name}} and the comparer substitutes them back.
	Vars map[string]string
	// Upstream registers the fake Auth/PostgREST responses this scenario expects.
	Upstream func(f *Fake)
	Request  Request
	// Gen and Rules form the per-scenario allowlist of generated values.
	Gen   []Gen
	Rules map[string]GenRule
}

// client never follows redirects, keeps no cookies and does not decompress, so
// scenarios see exactly what the server sent.
var client = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport:     &http.Transport{DisableCompression: true, DisableKeepAlives: true},
	Timeout:       20 * time.Second,
}

// runScenario starts a fresh fake and target, performs the request and returns
// what was observed.
func runScenario(t *testing.T, factory TargetFactory, s Scenario) (Observed, Window) {
	t.Helper()
	fake := NewFake(t)
	if s.Upstream != nil {
		s.Upstream(fake)
	}
	target := factory(t, fake)

	req, err := http.NewRequest(s.Request.Method, target.BaseURL()+s.Request.Path, strings.NewReader(s.Request.Body))
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range s.Request.Header {
		req.Header.Set(name, value)
	}
	window := Window{Start: time.Now()}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	window.End = time.Now()
	return Observed{Status: resp.StatusCode, Header: resp.Header, Body: body, Upstream: fake.Ops()}, window
}

func TestScenarios(t *testing.T) {
	for _, factory := range targetFactories() {
		for _, s := range scenarios() {
			s := s
			name := s.Name
			t.Run(name, func(t *testing.T) {
				want, err := loadGolden(s.Name)
				if err != nil {
					t.Fatal(err)
				}
				got, window := runScenario(t, factory, s)
				for _, diff := range Compare(want, Ctx{Vars: s.Vars, Rules: s.Rules, Window: window}, got) {
					t.Errorf("%s", diff)
				}
			})
		}
	}
}

// ---- synthetic fixtures ----

const (
	testUserJSON = `{"id":"00000000-0000-4000-8000-000000000001","email":"swimmer@example.test"}`
	// far-future expiry, so the JWT-shaped cookie below is deterministic.
	farFutureExp = 4102444800 // 2100-01-01T00:00:00Z
)

// syntheticJWT builds a JWT-shaped placeholder whose only meaningful claim is
// exp. It carries no signature material and exists only at run time.
func syntheticJWT(exp int64) string {
	enc := base64.RawURLEncoding.EncodeToString
	return enc([]byte(`{"alg":"none"}`)) + "." + enc([]byte(fmt.Sprintf(`{"exp":%d}`, exp))) + "." + enc([]byte("contract-placeholder"))
}

func sessionVars() map[string]string {
	return map[string]string{
		"ACCESS":  syntheticJWT(farFutureExp),
		"REFRESH": "refresh-placeholder",
	}
}

func cookieHeader(vars map[string]string) map[string]string {
	return map[string]string{"Cookie": "decksupervisor_access_token=" + vars["ACCESS"] + "; decksupervisor_refresh_token=" + vars["REFRESH"]}
}

var refreshExpiry = Gen{Name: "refresh_expires", Find: regexp.MustCompile(`decksupervisor_refresh_token=[^;]*; Path=/; Expires=([^;]+)`)}

var sessionRules = map[string]GenRule{
	// SetSessionCookies stores the refresh cookie for 30 days from "now".
	"refresh_expires": ExpiresBetween(30*24*time.Hour, 30*24*time.Hour),
}

func providerUserOK(f *Fake) { f.JSON("GET", "/auth/v1/user", 200, testUserJSON) }

func providerRefuses(f *Fake) {
	f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`)
	f.JSON("POST", "/auth/v1/token", 400, `{"error":"invalid_grant","error_description":"Invalid Refresh Token"}`)
}

func providerOutage(f *Fake) {
	f.JSON("GET", "/auth/v1/user", 503, `{"msg":"upstream unavailable"}`)
	f.JSON("POST", "/auth/v1/token", 503, `{"msg":"upstream unavailable"}`)
}

func scenarios() []Scenario {
	var all []Scenario
	all = append(all, healthScenarios()...)
	all = append(all, sessionScenarios()...)
	all = append(all, signOutScenarios()...)
	return all
}

func healthScenarios() []Scenario {
	get := func(name, method, path string, header map[string]string, pairs ...string) Scenario {
		return Scenario{Name: name, Pairs: pairs, Request: Request{Method: method, Path: path, Header: header}}
	}
	return []Scenario{
		get("health_get", "GET", "/api/health", nil, "GET /api/health"),
		get("health_trailing_slash", "GET", "/api/health/", nil),
		get("health_head", "HEAD", "/api/health", nil),
		get("health_post", "POST", "/api/health", nil),
		get("health_double_slash", "GET", "//api/health", nil),
		get("health_unknown_api_path", "GET", "/api/does-not-exist", nil),
		get("health_cors_preflight_allowed", "OPTIONS", "/api/health", map[string]string{
			"Origin":                         "http://localhost:3000",
			"Access-Control-Request-Method":  "GET",
			"Access-Control-Request-Headers": "content-type",
		}),
		get("health_cors_preflight_rejected", "OPTIONS", "/api/health", map[string]string{
			"Origin":                        "https://other.example.test",
			"Access-Control-Request-Method": "GET",
		}),
		get("health_cors_simple_allowed_origin", "GET", "/api/health", map[string]string{"Origin": "http://localhost:3000"}),
		// The retired CSV routes must stay unregistered under the full stack too.
		get("retired_process_csv", "POST", "/api/process-csv", nil),
		get("retired_extract_classes", "POST", "/api/extract-classes", nil),
	}
}

func sessionScenarios() []Scenario {
	vars := sessionVars()
	signedIn := Request{Method: "GET", Path: "/api/auth/session", Header: cookieHeader(vars)}
	return []Scenario{
		{
			Name: "session_success", Pairs: []string{"GET /api/auth/session"}, Vars: vars,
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
			Name: "sign_out_success", Pairs: []string{"POST /api/auth/sign-out"}, Vars: vars,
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
