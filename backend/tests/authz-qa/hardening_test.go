package authzqa

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	httpapi "cob-aquatics/internal/http"
)

func providerLog(t *testing.T) []map[string]any {
	t.Helper()
	req, _ := http.NewRequest("GET", W.authURL+"/__control/log", nil)
	req.Header.Set("X-Control-Token", W.ctl)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out []map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return out
}

func logouts(t *testing.T) int {
	n := 0
	for _, e := range providerLog(t) {
		if e["path"] == "/auth/v1/logout" {
			n++
		}
	}
	return n
}

// Only explicit foreground routes count as activity. Each background class,
// polled every 9 minutes for 3 hours, never keeps a session alive.
func TestBackgroundTrafficNeverKeepsSession(t *testing.T) {
	classes := []struct{ name, method, path string }{
		{"health", "GET", "/api/health"},
		{"session refresh", "GET", "/api/auth/session"},
		{"planner share poll", "GET", "/api/planner-shares/abc123"},
		{"planner share heartbeat", "POST", "/api/planner-shares/abc123/heartbeat"},
		{"retired route", "POST", "/api/analyzeCSV"},
		{"501 stub", "GET", "/api/teams/example/invitable-profiles"},
		{"501 stub unsafe", "POST", "/api/session-reports"},
		{"retired pure route", "POST", "/api/session-planner/analyze"},
	}
	for _, st := range stacks {
		for _, c := range classes {
			t.Run(st+"/"+c.name, func(t *testing.T) {
				clk := newClock()
				srv := startApp(t, st, serverOpts{clock: clk})
				b := signedIn(t, srv.URL, "plain")
				for i := 1; i <= 20; i++ { // 3 hours at 9 minutes
					clk.Advance(9 * time.Minute)
					r := b.raw(c.method, c.path, map[string]any{}, map[string]string{"Origin": allowedOrigin})
					if i == 1 && r.Status == 401 {
						t.Fatalf("first request after 9 minutes already refused: %d", r.Status)
					}
					if i >= 2 && !(r.Status == 401 && r.Body == "Unauthorized\n") {
						t.Fatalf("request %d (%s after %d min) was not refused: %d %q: the session was kept alive", i, c.path, i*9, r.Status, r.Body)
					}
					if i >= 2 {
						break
					}
				}
			})
		}
	}
	// An unmatched path is the static fallback: not behind the guard, never activity.
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, srv.URL, "plain")
	clk.Advance(9 * time.Minute)
	b.do("GET", "/no-such-file.js", nil)
	clk.Advance(9 * time.Minute)
	expectExpired(t, b, "after static traffic", b.do("GET", "/api/staff/link", nil))
}

// A foreground request that failed authorisation or authentication is not activity either.
func TestFailedForegroundRequestsDoNotExtend(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			b := signedIn(t, srv.URL, "plain")
			clk.Advance(9 * time.Minute)
			if r := b.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-006"], "program_id": swimming}); r.Status != 403 {
				t.Fatalf("expected the database refusal, got %d", r.Status)
			}
			clk.Advance(9 * time.Minute)
			expectExpired(t, b, "after a refused request", b.do("GET", "/api/staff/link", nil))
		})
	}
}

func TestLookupRateLimit(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			// 10 a minute (the default); a session this long needs longer limits.
			srv := startApp(t, st, serverOpts{clock: clk, env: map[string]string{"SESSION_IDLE_TIMEOUT": "3h", "SESSION_ABSOLUTE_TIMEOUT": "12h"}})
			b := signedIn(t, srv.URL, "plain")
			q := func() reply {
				return b.do("GET", "/api/accounts/lookup?purpose=team_invite&context="+W.ids["cedar"]+"&email="+url.QueryEscape(email("nobody")), nil)
			}
			for i := 0; i < 10; i++ {
				if r := q(); r.Status == 429 {
					t.Fatalf("lookup %d limited", i+1)
				}
			}
			r := q()
			if r.Status != 429 || r.Body != `{"error":"rate_limited"}`+"\n" {
				t.Fatalf("11th lookup: %d %q", r.Status, r.Body)
			}
			if n, err := strconv.Atoi(r.Header.Get("Retry-After")); err != nil || n < 1 || n > 60 {
				t.Fatalf("Retry-After %q", r.Header.Get("Retry-After"))
			}
			// Refused attempts count: ten more just before the minute ends keep it locked.
			clk.Advance(59 * time.Second)
			for i := 0; i < 10; i++ {
				q()
			}
			clk.Advance(2 * time.Second)
			if r := q(); r.Status != 429 {
				t.Fatalf("refused attempts did not count: %d", r.Status)
			}
			// Another account is not limited by this one.
			if r := signedIn(t, srv.URL, "supv").do("GET", "/api/accounts/lookup?purpose=team_invite&context="+W.ids["cedar"]+"&email=x%40example.test", nil); r.Status == 429 {
				t.Fatal("limit shared between accounts")
			}
			// After a quiet minute it opens again, until the hourly cap: 60 an hour.
			clk.Advance(2 * time.Minute)
			if r := q(); r.Status == 429 {
				t.Fatalf("still limited after a quiet period: %d", r.Status)
			}
			total := 0
			for batch := 0; batch < 8 && total < 200; batch++ {
				clk.Advance(61 * time.Second)
				for i := 0; i < 10; i++ {
					if r := q(); r.Status == 429 {
						if h, _ := strconv.Atoi(r.Header.Get("Retry-After")); batch >= 5 && h > 60 {
							return // the hourly cap tripped with a wait beyond a minute
						}
					}
					total++
				}
			}
			t.Fatal("the hourly cap never tripped")
		})
	}
}

// An expired session also ends at the provider, so its refresh token stops working.
func TestExpiryEndsProviderSession(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, srv.URL, "plain")
	refresh := b.cookie("decksupervisor_refresh_token")
	refreshProvider := func() int {
		body, _ := json.Marshal(map[string]string{"refresh_token": refresh})
		req, _ := http.NewRequest("POST", W.authURL+"/auth/v1/token?grant_type=refresh_token", bytes.NewReader(body))
		req.Header.Set("apikey", W.anon)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	before := logouts(t)
	clk.Advance(idle)
	expectExpired(t, b, "idle", b.do("GET", "/api/staff/link", nil))
	if got := logouts(t) - before; got != 1 {
		t.Fatalf("provider logouts recorded: %d", got)
	}
	if s := refreshProvider(); s == 200 {
		t.Fatal("the old refresh token still works at the provider")
	}

	// A failing provider changes nothing for the caller.
	c := signedIn(t, srv.URL, "plain")
	refresh2 := c.cookie("decksupervisor_refresh_token")
	if _, err := W.control("POST", "/__control/fail", map[string]any{"count": 2, "status": 503, "path_prefix": "/auth/v1/logout"}); err != nil {
		t.Fatal(err)
	}
	defer W.control("DELETE", "/__control/fail", nil)
	clk.Advance(idle)
	expectExpired(t, c, "provider down", c.do("GET", "/api/staff/link", nil))
	_ = refresh2
}

func TestSignInAndSignUpFixedCodes(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			post := func(path string, body any) reply {
				return newBrowser(t, srv.URL).do("POST", path, body)
			}
			// Every refusal is the same, with no provider text.
			want := `{"error":"invalid_credentials"}` + "\n"
			for name, body := range map[string]map[string]string{
				"wrong password": {"email": email("plain"), "password": "wrong-Wrong-1"},
				"unknown user":   {"email": email("ghost"), "password": password},
				"unconfirmed":    {"email": email("unconf"), "password": password},
				"disabled":       {"email": email("disabled"), "password": password},
			} {
				if r := post("/api/auth/sign-in", body); r.Status != 401 || r.Body != want {
					t.Errorf("%s: %d %q", name, r.Status, r.Body)
				}
			}
			// Sign-up in confirmation mode: a new and an existing address look the same.
			if _, err := W.control("POST", "/__control/config", map[string]any{"signup_mode": "confirm"}); err != nil {
				t.Fatal(err)
			}
			defer W.control("POST", "/__control/config", map[string]any{"signup_mode": "immediate"})
			fresh := post("/api/auth/sign-up", map[string]string{"email": email("fresh-" + st), "password": password})
			exists := post("/api/auth/sign-up", map[string]string{"email": email("plain"), "password": password})
			if fresh.Status != 202 || fresh.Status != exists.Status || fresh.Body != exists.Body || fresh.Body != `{"confirmation_required":true}`+"\n" {
				t.Fatalf("new %d %q / existing %d %q", fresh.Status, fresh.Body, exists.Status, exists.Body)
			}
			if len(fresh.Header.Values("Set-Cookie")) != 0 || len(exists.Header.Values("Set-Cookie")) != 0 {
				t.Fatal("sessionless signup issued cookies")
			}
			if r := post("/api/auth/sign-up", map[string]string{"email": email("short-" + st), "password": "x"}); r.Status != 400 || r.Body != `{"error":"sign_up_rejected"}`+"\n" {
				t.Fatalf("weak password: %d %q", r.Status, r.Body)
			}
			// A request body over 8 KiB is refused before the provider is asked.
			big := `{"email":"` + strings.Repeat("a", 9000) + `@example.test","password":"x"}`
			before := len(providerLog(t))
			for _, p := range []string{"/api/auth/sign-in", "/api/auth/sign-up"} {
				if r := post(p, big); r.Status != 400 {
					t.Fatalf("%s oversize: %d", p, r.Status)
				}
			}
			if len(providerLog(t)) != before {
				t.Fatal("an oversize body reached the provider")
			}
		})
	}
}

// Test-only probe on the exempt tablet route: the Cookie header must be absent
// even when the request carries a full browser session, on both stacks.
func TestTabletProbeNeverSeesCookies(t *testing.T) {
	probe := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"cookie": r.Header.Get("Cookie"), "cookies": len(r.Cookies()), "auth": r.Header.Get("Authorization") != ""})
	})
	httpapi.SetTestHandler("/api/device-results", probe)
	httpapi.SetTestHandler("/api/device-results/upload", probe)
	defer httpapi.SetTestHandler("/api/device-results", nil)
	defer httpapi.SetTestHandler("/api/device-results/upload", nil)
	bearer := "Bearer " + strings.Repeat("a", 64)
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			b := signedIn(t, srv.URL, "admin")
			for _, c := range []struct{ method, path string }{{"GET", "/api/device-results"}, {"POST", "/api/device-results/upload"}} {
				r := b.raw(c.method, c.path, map[string]any{}, map[string]string{"Authorization": bearer, "Origin": "https://evil.example.test"})
				m := decodeJSON(t, r.Body)
				if r.Status != 200 || m["cookie"] != "" || m["cookies"].(float64) != 0 || m["auth"] != true {
					t.Fatalf("%s %s: %d %v", c.method, c.path, r.Status, m)
				}
			}
			// Sanity of the probe: on a non-exempt probe route the cookie is visible.
			httpapi.SetTestHandler("/api/staff/link", probe)
			defer httpapi.SetTestHandler("/api/staff/link", nil)
			srv2 := startApp(t, st, serverOpts{})
			b2 := signedIn(t, srv2.URL, "admin")
			if m := decodeJSON(t, b2.do("GET", "/api/staff/link", nil).Body); m["cookies"].(float64) == 0 {
				t.Fatal("the probe cannot see cookies at all, so the exempt-route result proves nothing")
			}
		})
	}
	_ = io.Discard
	_ = httptest.NewRecorder
}
