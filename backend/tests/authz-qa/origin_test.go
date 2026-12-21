package authzqa

import (
	"fmt"
	"strings"
	"testing"

	"cob-aquatics/internal/http/guard"
)

type route struct {
	name, method, path string
	body               any
}

var cookieRoutes = []route{
	{"sign-in", "POST", "/api/auth/sign-in", map[string]string{"email": "admin@example.test", "password": password}},
	{"sign-up", "POST", "/api/auth/sign-up", map[string]string{"email": "origin-x@example.test", "password": password}},
	{"sign-out", "POST", "/api/auth/sign-out", nil},
	{"recovery-request", "POST", "/api/auth/recovery/request", map[string]string{"email": "nobody@example.test"}},
	{"recovery-verify", "POST", "/api/auth/recovery/verify", map[string]string{"token_hash": "x"}},
	{"recovery-reset", "POST", "/api/auth/recovery/reset", map[string]string{"password": "x", "confirm_password": "x"}},
	{"profile", "PUT", "/api/profile", map[string]string{"first_name": "A"}},
	{"designate", "POST", "/api/appointments/supervisors", map[string]any{}},
	{"appoint", "POST", "/api/admin/appointments/programmers", map[string]any{}},
	{"scope-end", "POST", "/api/admin/management-scopes/00000000-0000-4000-8000-000000000001/end", map[string]any{}},
	{"legacy-patch", "PATCH", "/api/sessions/x", map[string]any{}},
	{"legacy-delete", "DELETE", "/api/sessions/x", nil},
}

// The rule: a cookie-bearing (or sign-in style) unsafe request needs an exactly
// allowed Origin; without Origin only Sec-Fetch-Site: same-origin, or a Referer
// of an allowed origin when Sec-Fetch-Site is absent.
func TestOriginMatrix(t *testing.T) {
	type hdr map[string]string
	cases := []struct {
		name  string
		h     hdr
		allow bool
	}{
		{"allowed origin", hdr{"Origin": allowedOrigin}, true},
		{"second allowed origin", hdr{"Origin": "http://localhost:3000"}, true},
		{"allowed origin, cross-site fetch metadata", hdr{"Origin": allowedOrigin, "Sec-Fetch-Site": "cross-site"}, true},
		{"foreign origin", hdr{"Origin": "https://evil.example.test"}, false},
		{"foreign origin, same-origin fetch metadata", hdr{"Origin": "https://evil.example.test", "Sec-Fetch-Site": "same-origin"}, false},
		{"foreign origin, allowed referer", hdr{"Origin": "https://evil.example.test", "Referer": allowedOrigin + "/x"}, false},
		{"suffix lookalike", hdr{"Origin": allowedOrigin + ".evil.test"}, false},
		{"prefix lookalike", hdr{"Origin": "https://evil" + allowedOrigin[len("https://"):]}, false},
		{"parent domain", hdr{"Origin": "https://example.test"}, false},
		{"other scheme", hdr{"Origin": "http://app.example.test"}, false},
		{"other port", hdr{"Origin": allowedOrigin + ":8443"}, false},
		{"upper case host", hdr{"Origin": "https://APP.example.test"}, false},
		{"trailing slash", hdr{"Origin": allowedOrigin + "/"}, false},
		{"null origin", hdr{"Origin": "null"}, false},
		{"wildcard origin", hdr{"Origin": "*"}, false},
		{"no origin, nothing else", hdr{}, false},
		{"no origin, same-origin fetch", hdr{"Sec-Fetch-Site": "same-origin"}, true},
		{"no origin, same-site fetch", hdr{"Sec-Fetch-Site": "same-site"}, false},
		{"no origin, cross-site fetch", hdr{"Sec-Fetch-Site": "cross-site"}, false},
		{"no origin, fetch none", hdr{"Sec-Fetch-Site": "none"}, false},
		{"no origin, cross-site fetch, allowed referer", hdr{"Sec-Fetch-Site": "cross-site", "Referer": allowedOrigin + "/page"}, false},
		{"no origin, no fetch metadata, allowed referer", hdr{"Referer": allowedOrigin + "/page?q=1"}, true},
		{"no origin, no fetch metadata, foreign referer", hdr{"Referer": "https://evil.example.test/page"}, false},
		{"no origin, referer suffix lookalike", hdr{"Referer": allowedOrigin + ".evil.test/page"}, false},
		{"no origin, referer with userinfo", hdr{"Referer": "https://app.example.test@evil.example.test/"}, false},
		{"no origin, junk referer", hdr{"Referer": "::::"}, false},
	}
	for _, st := range stacks {
		srv := startApp(t, st, serverOpts{})
		for _, withCookies := range []bool{true, false} {
			for _, rt := range cookieRoutes {
				for _, c := range cases {
					// Sign-in style routes are checked with or without cookies; a cookie
					// route without any cookie carries no ambient authority and is not checked.
					checked := withCookies || strings.HasPrefix(rt.path, "/api/auth/")
					name := fmt.Sprintf("%s/cookies=%v/%s/%s", st, withCookies, rt.name, c.name)
					t.Run(name, func(t *testing.T) {
						b := newBrowser(t, srv.URL)
						if withCookies {
							b.mustSignIn("plain")
						}
						r := b.raw(rt.method, rt.path, rt.body, c.h)
						blocked := r.Status == 403 && r.Body == guard.ForbiddenOriginBody
						if want := checked && !c.allow; blocked != want {
							t.Fatalf("blocked=%v want %v (%d %q)", blocked, want, r.Status, r.Body)
						}
						if blocked && r.Header.Get("Cache-Control") != "no-store" {
							t.Fatal("refusal is cacheable")
						}
					})
				}
			}
		}
	}
}

func TestSafeMethodsIgnoreOrigin(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	b := signedIn(t, srv.URL, "plain")
	for _, p := range []string{"/api/account", "/api/auth/session", "/api/staff/link", "/api/health"} {
		if r := b.raw("GET", p, nil, map[string]string{"Origin": "https://evil.example.test"}); r.Status == 403 && r.Body == guard.ForbiddenOriginBody {
			t.Fatalf("GET %s refused by origin rule", p)
		}
	}
}

// The two bearer-only tablet routes: exempt from the origin rule when a bearer is
// presented, and never authenticated by the session cookies.
func TestTabletRoutesBearerOnly(t *testing.T) {
	bearer := "Bearer " + strings.Repeat("a", 64)
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			b := signedIn(t, srv.URL, "admin") // a valid browser session is present
			up := `{"schemaVersion":1,"operations":[{"operationId":"o","sessionId":"s"}]}`
			// Bearer, foreign origin, cookies present: not blocked by the origin rule.
			r := b.raw("POST", "/api/device-results/upload", up, map[string]string{"Origin": "https://evil.example.test", "Authorization": bearer})
			if r.Status == 403 && r.Body == guard.ForbiddenOriginBody {
				t.Fatal("bearer tablet upload was refused by the origin rule")
			}
			// No Origin at all, as a native tablet sends it, with no cookies.
			bare := newBrowser(t, srv.URL)
			if r := bare.raw("POST", "/api/device-results/upload", up, map[string]string{"Authorization": bearer}); r.Status == 403 && r.Body == guard.ForbiddenOriginBody {
				t.Fatal("cookie-less bearer upload refused")
			}
			// Cookies without a bearer: the origin rule applies, and with an allowed origin
			// the route still answers 401, so the cookies are not its authority.
			if r := b.raw("POST", "/api/device-results/upload", up, map[string]string{"Origin": "https://evil.example.test"}); r.Status != 403 {
				t.Fatalf("cookie-only foreign origin: %d", r.Status)
			}
			// (In the new mode these legacy-table routes answer 501 until batch D1 ports them; the
			// proof that the handler never sees a cookie is the guard unit test TestTabletRouteNeverSeesCookies.)
			if r := b.raw("POST", "/api/device-results/upload", up, map[string]string{"Origin": allowedOrigin}); r.Status != 401 && r.Status != 501 {
				t.Fatalf("cookie-only upload accepted: %d %s", r.Status, r.Body)
			}
			if r := b.raw("GET", "/api/device-results", nil, map[string]string{"Origin": allowedOrigin}); r.Status != 401 && r.Status != 501 {
				t.Fatalf("cookie-only read accepted: %d %s", r.Status, r.Body)
			}
			// A malformed bearer next to valid cookies is still refused (cookies never rescue it).
			if r := b.raw("GET", "/api/device-results", nil, map[string]string{"Authorization": "Bearer short"}); r.Status != 401 && r.Status != 501 {
				t.Fatalf("short bearer with cookies: %d", r.Status)
			}
		})
	}
}

func TestSessionResponsesAreNoStoreAndSecureBehindProxy(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			for _, proxied := range []bool{false, true} {
				b := newBrowser(t, srv.URL)
				h := map[string]string{"Origin": allowedOrigin}
				if proxied {
					h["X-Forwarded-Proto"] = "https"
				}
				r := b.raw("POST", "/api/auth/sign-in", map[string]string{"email": email("plain"), "password": password}, h)
				if r.Status != 200 {
					t.Fatalf("sign-in %d", r.Status)
				}
				if r.Header.Get("Cache-Control") != "no-store" {
					t.Fatalf("sign-in Cache-Control %q", r.Header.Get("Cache-Control"))
				}
				seen := map[string]bool{}
				for _, c := range (&httpResponse{r.Header}).cookies() {
					seen[c.Name] = true
					if c.Secure != proxied || !c.HttpOnly || c.SameSite != 2 { // 2 = Lax
						t.Fatalf("cookie %s: secure=%v httponly=%v samesite=%v proxied=%v", c.Name, c.Secure, c.HttpOnly, c.SameSite, proxied)
					}
				}
				for _, n := range []string{"decksupervisor_access_token", "decksupervisor_refresh_token", "decksupervisor_session"} {
					if !seen[n] {
						t.Fatalf("missing cookie %s", n)
					}
				}
				for _, p := range []string{"/api/auth/session", "/api/account", "/api/account/bootstrap", "/api/staff/link"} {
					if cc := b.do("GET", p, nil).Header.Get("Cache-Control"); cc != "no-store" {
						t.Fatalf("%s Cache-Control %q", p, cc)
					}
				}
			}
		})
	}
}
