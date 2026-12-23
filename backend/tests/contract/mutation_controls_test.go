package contract

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// End-to-end negative controls. Each mutant is the current handler wrapped so
// that it differs from the contract in exactly one way. The real comparison
// (scenarioDiffs: real HTTP, real fake upstream, real goldens) must report the
// difference and must name the scenarios it affects, and must leave the others
// alone. Failures are collected, never reported to the outer test. The
// identity mutant proves the wrapping itself changes nothing.

// mutantScenarios are the scenarios every mutant is run against: a sign-in
// that sets cookies, a stale session ending with one logout, a health read,
// a rejected planner request and a wrong verb.
var mutantScenarios = []string{"sign_in_cors_allowed_origin", "session_success", "health_get", "planner_create_success", "health_post"}

type mutant struct {
	name string
	// wrap changes the handler (response or request side).
	wrap func(f *Fake, next http.Handler) http.Handler
	// upstreamProxy, when set, sits between the server and the fake.
	upstreamProxy func(r *httputil.ProxyRequest)
	// detected lists the scenarios that must report a difference, each with a
	// substring one of its differences must contain. Scenarios not listed must
	// stay equal.
	detected map[string]string
}

type captured struct {
	status int
	header http.Header
	body   []byte
}

// onResponse lets f change the finished response of next.
func onResponse(next http.Handler, f func(r *http.Request, c *captured)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := httptest.NewRecorder()
		next.ServeHTTP(rec, r)
		c := &captured{status: rec.Code, header: rec.Header().Clone(), body: rec.Body.Bytes()}
		f(r, c)
		c.header.Del("Content-Length")
		for name, values := range c.header {
			w.Header()[name] = values
		}
		w.WriteHeader(c.status)
		_, _ = w.Write(c.body)
	})
}

func mutantFactory(m mutant) TargetFactory {
	return func(t *testing.T, fake *Fake) Target {
		t.Helper()
		env := fake.EnvMap()
		if m.upstreamProxy != nil {
			target, _ := url.Parse(fake.server.URL)
			proxy := httptest.NewServer(&httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
				r.SetURL(target)
				m.upstreamProxy(r)
			}})
			t.Cleanup(proxy.Close)
			env["SUPABASE_URL"] = proxy.URL
		}
		var handler http.Handler = ProductionShapedHandler(t, env, filepath.Join(t.TempDir(), "missing-dist"))
		if m.wrap != nil {
			handler = m.wrap(fake, handler)
		}
		server := httptest.NewServer(handler)
		t.Cleanup(server.Close)
		return httpTarget{name: "mutant-" + m.name, url: server.URL, tmp: os.TempDir()}
	}
}

func mutants() []mutant {
	allFail := func(substr string) map[string]string {
		out := map[string]string{}
		for _, name := range mutantScenarios {
			out[name] = substr
		}
		return out
	}
	return []mutant{
		{name: "identity", wrap: func(_ *Fake, next http.Handler) http.Handler {
			return onResponse(next, func(*http.Request, *captured) {})
		}},
		{
			name: "status_on_one_route",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(r *http.Request, c *captured) {
					if r.URL.Path == "/api/auth/sign-in" {
						c.status = 202
					}
				})
			},
			detected: map[string]string{"sign_in_cors_allowed_origin": "status: want 200, got 202"},
		},
		{
			name: "cookie_loses_httponly",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(r *http.Request, c *captured) {
					if r.URL.Path == "/api/auth/sign-in" {
						for i, v := range c.header["Set-Cookie"] {
							c.header["Set-Cookie"][i] = strings.Replace(v, "; HttpOnly", "", 1)
						}
					}
				})
			},
			detected: map[string]string{"sign_in_cors_allowed_origin": "Set-Cookie[0]"},
		},
		{
			name: "extra_header_everywhere",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(_ *http.Request, c *captured) { c.header.Set("X-Request-Id", "1") })
			},
			detected: allFail("header X-Request-Id: want 0"),
		},
		{
			name: "vary_dropped_everywhere",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(_ *http.Request, c *captured) { c.header.Del("Vary") })
			},
			detected: allFail("header Vary: want 1 value(s)"),
		},
		{
			name: "one_body_byte",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(r *http.Request, c *captured) {
					if r.URL.Path == "/api/auth/session" {
						c.body = bytes.Replace(c.body, []byte("Unauthorized"), []byte("UnauthorizeX"), 1)
					}
				})
			},
			detected: map[string]string{"session_success": "first difference at byte"},
		},
		{
			name: "extra_upstream_call",
			wrap: func(f *Fake, next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path == "/api/auth/session" {
						req, _ := http.NewRequest("GET", f.server.URL+"/auth/v1/user", nil)
						req.Header.Set("apikey", fakeAnonKey)
						req.Header.Set("Authorization", "Bearer some-user-token")
						if resp, err := http.DefaultClient.Do(req); err == nil {
							_, _ = io.Copy(io.Discard, resp.Body)
							resp.Body.Close()
						}
					}
					next.ServeHTTP(w, r)
				})
			},
			detected: map[string]string{"session_success": "unexpected upstream operation: GET /auth/v1/user"},
		},
		{
			name: "missing_upstream_call",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path == "/api/auth/session" {
						w.Header().Set("Content-Type", "application/json")
						_, _ = w.Write([]byte(`{}`))
						return
					}
					next.ServeHTTP(w, r)
				})
			},
			detected: map[string]string{"session_success": "missing upstream operation: POST /auth/v1/logout?scope=local"},
		},
		{
			name: "upstream_credential_class",
			upstreamProxy: func(r *httputil.ProxyRequest) {
				if r.Out.Header.Get("apikey") == fakeAnonKey {
					r.Out.Header.Set("apikey", fakeServiceKey)
				}
			},
			detected: map[string]string{
				"sign_in_cors_allowed_origin": "missing upstream operation: POST /auth/v1/token?grant_type=password [apikey=anon",
				"session_success":             "unexpected upstream operation: POST /auth/v1/logout?scope=local [apikey=service",
			},
		},
		{
			name: "malformed_session_cookie",
			wrap: func(_ *Fake, next http.Handler) http.Handler {
				return onResponse(next, func(r *http.Request, c *captured) {
					for i, v := range c.header["Set-Cookie"] {
						if r.URL.Path == "/api/auth/sign-in" && strings.HasPrefix(v, "decksupervisor_session=") {
							c.header["Set-Cookie"][i] = "decksupervisor_session=invalid; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax"
						}
					}
				})
			},
			detected: map[string]string{"sign_in_cors_allowed_origin": "Set-Cookie[2]"},
		},
	}
}

func TestMutantServersAreDetected(t *testing.T) {
	byName := map[string]Scenario{}
	for _, s := range scenarios() {
		byName[s.Name] = s
	}
	for _, m := range mutants() {
		m := m
		t.Run(m.name, func(t *testing.T) {
			factory := mutantFactory(m)
			var failed []string
			for _, name := range mutantScenarios {
				s, ok := byName[name]
				if !ok {
					t.Fatalf("mutant scenario %q does not exist", name)
				}
				var diffs []string
				t.Run(name, func(t *testing.T) { diffs = scenarioDiffs(t, factory, s) })
				want, expectDetected := m.detected[name]
				switch {
				case expectDetected && len(diffs) == 0:
					t.Errorf("NOT DETECTED: mutant %s passed scenario %s", m.name, name)
				case expectDetected && !containsAny(diffs, want):
					t.Errorf("mutant %s on %s was reported, but not as %q: %q", m.name, name, want, diffs)
				case !expectDetected && len(diffs) != 0:
					t.Errorf("mutant %s must not affect %s, got %q", m.name, name, diffs)
				}
				if len(diffs) > 0 {
					failed = append(failed, name)
				}
			}
			sort.Strings(failed)
			t.Logf("mutant %-28s detected by %d scenario(s): %s", m.name, len(failed), strings.Join(failed, ", "))
		})
	}
}

func containsAny(diffs []string, substr string) bool {
	for _, d := range diffs {
		if strings.Contains(d, substr) {
			return true
		}
	}
	return false
}
