package candidate

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

// requestEcho writes everything about the request a legacy handler can see.
var requestEcho = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	var names []string
	for k := range r.Header {
		names = append(names, k)
	}
	sort.Strings(names)
	var hs []string
	for _, k := range names {
		if k == "Host" {
			continue
		}
		hs = append(hs, fmt.Sprintf("%s=%q", k, r.Header[k]))
	}
	fmt.Fprintf(w, "method=%s host=%q remote=%s tls=%v uri=%q len=%d err=%v\nheaders: %s\nbody=%q", r.Method, r.Host, host, r.TLS != nil, r.RequestURI, r.ContentLength, err, strings.Join(hs, " "), body)
})

func echoPair(t *testing.T) *pair {
	t.Helper()
	return miniPair(t, "",
		Entry{Method: "GET", Template: "/echo", Handler: requestEcho},
		Entry{Method: "POST", Template: "/echo", Handler: requestEcho},
		Entry{Method: "PUT", Template: "/echo", Handler: requestEcho},
		Entry{Method: "DELETE", Template: "/echo", Handler: requestEcho},
	)
}

// TestProbeMiddlewareStateless: the candidate adds no session, cookie or CSRF
// behaviour, and none of the global defaults changes what a handler or client
// sees. Handler-visible request and client-visible response must be identical.
func TestProbeMiddlewareStateless(t *testing.T) {
	p := echoPair(t)
	json := http.Header{"Content-Type": {"application/json"}}
	form := http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}
	cases := map[string]request{
		"plain get":        {Method: "GET", Path: "/echo"},
		"forwarded":        {Method: "GET", Path: "/echo", Header: http.Header{"X-Forwarded-Proto": {"https"}, "X-Forwarded-For": {"203.0.113.9, 10.0.0.1"}, "X-Forwarded-Host": {"evil.example"}, "X-Forwarded-Port": {"443"}, "Forwarded": {"for=203.0.113.9;proto=https"}}},
		"forwarded-http":   {Method: "GET", Path: "/echo", Header: http.Header{"X-Forwarded-Proto": {"http"}}},
		"host other":       {Method: "GET", Path: "/echo", Host: "api.example.org"},
		"host port":        {Method: "GET", Path: "/echo", Host: "localhost:3000"},
		"host upper":       {Method: "GET", Path: "/echo", Host: "API.Example.ORG"},
		"host userinfo":    {Method: "GET", Path: "/echo", Host: "example.com:@evil.com"},
		"host space":       {Method: "GET", Path: "/echo", Host: "a b"},
		"host empty":       {Method: "GET", Path: "/echo", Host: " "},
		"method override":  {Method: "POST", Path: "/echo", Header: form, Body: []byte("_method=DELETE&a=1")},
		"override header":  {Method: "POST", Path: "/echo", Header: http.Header{"X-Http-Method-Override": {"DELETE"}}},
		"override json":    {Method: "POST", Path: "/echo", Header: json, Body: []byte(`{"_method":"PUT"}`)},
		"trim json":        {Method: "POST", Path: "/echo", Header: json, Body: []byte(`{"name":"  padded  ","e":"","n":null}`)},
		"trim form":        {Method: "POST", Path: "/echo", Header: form, Body: []byte("name=++padded++&e=")},
		"empty body json":  {Method: "POST", Path: "/echo", Header: json},
		"bad json":         {Method: "POST", Path: "/echo", Header: json, Body: []byte(`{`)},
		"cookie":           {Method: "GET", Path: "/echo", Header: http.Header{"Cookie": {"laravel_session=abc; XSRF-TOKEN=x; decksupervisor_access_token=t"}}},
		"csrf post":        {Method: "POST", Path: "/echo", Header: http.Header{"Cookie": {"a=b"}, "Origin": {"http://evil.example"}}, Body: []byte("x=1")},
		"csrf put":         {Method: "PUT", Path: "/echo", Header: http.Header{"Content-Type": {"text/plain"}}, Body: []byte("raw")},
		"authorization":    {Method: "GET", Path: "/echo", Header: http.Header{"Authorization": {"Bearer synthetic"}}},
		"request id in":    {Method: "GET", Path: "/echo", Header: http.Header{"X-Request-Id": {"abc-123"}}},
		"accept json":      {Method: "GET", Path: "/echo", Header: http.Header{"Accept": {"application/json"}}},
		"inertia":          {Method: "GET", Path: "/echo", Header: http.Header{"X-Inertia": {"true"}}},
		"xhr":              {Method: "GET", Path: "/echo", Header: http.Header{"X-Requested-With": {"XMLHttpRequest"}}},
		"origin allowed":   {Method: "GET", Path: "/echo", Header: http.Header{"Origin": {"http://localhost:3000"}}},
		"origin denied":    {Method: "POST", Path: "/echo", Header: http.Header{"Origin": {"http://localhost:3001"}}},
		"expect continue":  {Method: "POST", Path: "/echo", Header: http.Header{"Expect": {"100-continue"}}, Body: []byte("x")},
		"multi cookie hdr": {Method: "GET", Path: "/echo", Header: http.Header{"Cookie": {"a=1", "b=2"}}},
	}
	var names []string
	for n := range cases {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		if d := p.compare(t, cases[n]); d != "" {
			t.Errorf("%s: %s", n, d)
		}
	}
	// The response carries nothing the legacy one lacks: no cookie, no
	// request id, no security header.
	o := do(t, p.cand.URL, cases["plain get"])
	for _, h := range []string{"X-Request-Id", "X-Frame-Options", "Set-Cookie", "Cache-Control"} {
		if _, ok := o.Header[h]; ok {
			t.Errorf("unexpected header %s: %v", h, o.Header[h])
		}
	}
	if len(o.Cookies) != 0 {
		t.Errorf("cookies: %q", o.Cookies)
	}
}

// TestProbeMiddlewareDefaultsOn records what the framework's default stack
// does to the same requests when it is NOT disabled, which is the reason it is
// disabled. Each expectation is a wire change versus legacy.
func TestProbeMiddlewareDefaultsOn(t *testing.T) {
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "missing")))
	fw, err := laravel.New(laravel.Options{
		Config: config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false", "APP_URL": "https://api.example.test"})),
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			no := web.Limits{Body: web.NoLimit, Uploads: web.NoLimit}
			route.Handle("/echo", requestEcho).Limits(no).Timeout(0)
			route.Handle("/{rest...}", static).Limits(no).Timeout(0)
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := miniPair(t, "", Entry{Method: "GET", Template: "/echo", Handler: requestEcho}, Entry{Method: "POST", Template: "/echo", Handler: requestEcho})
	defaults := pairOf(t, p.legacyHandler(), fw, nil)

	got := func(name string, rq request) observed {
		if rq.Host == "" {
			rq.Host = "api.example.test"
		}
		o := do(t, defaults.cand.URL, rq)
		l := do(t, defaults.legacy.URL, rq)
		t.Logf("%-22s default-stack status %d (legacy %d) %s", name, o.Status, l.Status, shortDiff(l, o))
		return o
	}
	if o := got("security headers", request{Method: "GET", Path: "/echo"}); o.Header.Get("X-Frame-Options") != "SAMEORIGIN" || o.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("expected X-Frame-Options and nosniff, got %v", o.Header)
	}
	if o := got("untrusted host", request{Method: "GET", Path: "/echo", Host: "api.example.org"}); o.Status != 400 {
		t.Errorf("TrustHosts should reject: %d", o.Status)
	}
	if o := got("cors default open", request{Method: "GET", Path: "/echo", Header: http.Header{"Origin": {"http://localhost:3001"}}}); o.Header.Get("Access-Control-Allow-Origin") == "" {
		t.Logf("note: default CORS did not open /echo (only api/*)")
	}
	o := got("forwarded stripped", request{Method: "GET", Path: "/echo", Header: http.Header{"X-Forwarded-Proto": {"https"}}})
	if strings.Contains(string(o.Body), "X-Forwarded-Proto") {
		t.Errorf("expected X-Forwarded-Proto removed from the handler's request")
	}
	if o := got("method override", request{Method: "POST", Path: "/echo", Header: http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}, Body: []byte("_method=DELETE")}); !strings.Contains(string(o.Body), "method=DELETE") {
		t.Errorf("expected spoofed method DELETE: %q", clipBytes(o.Body))
	}
	if o := got("trim json", request{Method: "POST", Path: "/echo", Header: http.Header{"Content-Type": {"application/json"}}, Body: []byte(`{"n":"  p  ","e":""}`)}); strings.Contains(string(o.Body), `"  p  "`) {
		t.Logf("note: body bytes reach a standard handler untrimmed even with defaults on")
	}
}

func (p *pair) legacyHandler() http.Handler { return p.legacy.Config.Handler }

func shortDiff(l, c observed) string {
	l.Body, c.Body = clipBytes(l.Body), clipBytes(c.Body)
	d := diff(l, c)
	if len(d) > 160 {
		d = d[:160] + "..."
	}
	return d
}

func clipBytes(b []byte) []byte {
	if len(b) > 100 {
		return b[:100]
	}
	return b
}

// TestProbeMiddlewareCORS: the candidate answers CORS with the same rs/cors
// handler, options and position as legacy, so every header set is byte-identical
// (this includes the Access-Control-Allow-Headers casing that rs/cors v1.11.1
// would have changed, see the module pin).
func TestProbeMiddlewareCORS(t *testing.T) {
	t.Setenv("SUPABASE_URL", "")
	p := newPair(t, "", nil, Options{})
	origins := []string{"http://localhost:3000", "http://localhost:3001", "https://app.example.test", "null", "HTTP://LOCALHOST:3000", ""}
	paths := []string{"/api/health", "/api/auth/sign-in", "/api/teams/abc/details", "/nope", "/", "/api/health/"}
	n := 0
	for _, o := range origins {
		for _, path := range paths {
			for _, m := range []string{"GET", "POST", "DELETE", "HEAD", "OPTIONS"} {
				hdr := http.Header{}
				if o != "" {
					hdr.Set("Origin", o)
				}
				rqs := []request{{Method: m, Path: path, Header: hdr}}
				if m == "OPTIONS" {
					for _, acrm := range []string{"POST", "PATCH", "TRACE", "put"} {
						for _, acrh := range []string{"", "Content-Type", "content-type, X-Anything", "Authorization,X-CSRF-Token"} {
							h := hdr.Clone()
							h.Set("Access-Control-Request-Method", acrm)
							if acrh != "" {
								h.Set("Access-Control-Request-Headers", acrh)
							}
							rqs = append(rqs, request{Method: m, Path: path, Header: h})
						}
					}
				}
				for _, rq := range rqs {
					n++
					if d := p.compare(t, rq); d != "" {
						t.Errorf("%s %s %v: %s", rq.Method, rq.Path, rq.Header, d)
					}
				}
			}
		}
	}
	t.Logf("%d CORS requests identical", n)
	o := do(t, p.cand.URL, request{Method: "OPTIONS", Path: "/api/auth/sign-in", Header: http.Header{"Origin": {"http://localhost:3000"}, "Access-Control-Request-Method": {"POST"}, "Access-Control-Request-Headers": {"Content-Type, X-Anything"}}})
	if o.Status != 204 || o.Header.Get("Access-Control-Allow-Headers") != "Content-Type, X-Anything" || o.Header.Get("Access-Control-Allow-Credentials") != "true" {
		t.Errorf("preflight: %d %v", o.Status, o.Header)
	}
}
