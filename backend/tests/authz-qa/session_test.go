package authzqa

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

const (
	idle     = 15 * time.Minute
	absolute = 12 * time.Hour
)

func expectExpired(t *testing.T, b *browser, label string, r reply) {
	t.Helper()
	if r.Status != 401 || r.Body != "Unauthorized\n" {
		t.Fatalf("%s: expected the documented 401, got %d %q", label, r.Status, r.Body)
	}
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "text/plain") || r.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("%s: headers %v", label, r.Header)
	}
	cleared := map[string]bool{}
	for _, c := range (&httpResponse{r.Header}).cookies() {
		if c.MaxAge < 0 && c.Value == "" {
			cleared[c.Name] = true
		}
	}
	for _, n := range []string{"decksupervisor_access_token", "decksupervisor_refresh_token", "decksupervisor_session"} {
		if !cleared[n] || b.cookie(n) != "" {
			t.Fatalf("%s: cookie %s not cleared", label, n)
		}
	}
}

func TestIdleExpiryAtExactLimit(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			// One millisecond before the limit the session is alive ...
			b := signedIn(t, srv.URL, "plain")
			clk.Advance(idle - time.Millisecond)
			if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
				t.Fatalf("just before the limit: %d %s", r.Status, r.Body)
			}
			// ... at exactly the limit it is over.
			b2 := signedIn(t, srv.URL, "plain")
			clk.Advance(idle)
			expectExpired(t, b2, "at the limit", b2.do("GET", "/api/staff/link", nil))
			// Nothing left to use afterwards: the next call is the handler's own 401.
			if r := b2.do("GET", "/api/staff/link", nil); r.Status != 401 {
				t.Fatalf("after expiry: %d", r.Status)
			}
			// Mutating routes end the same way.
			b3 := signedIn(t, srv.URL, "plain")
			clk.Advance(idle)
			expectExpired(t, b3, "unsafe method", b3.do("PUT", "/api/profile", map[string]string{"first_name": "A"}))
		})
	}
}

func TestBrowserSessionTiming(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			b := newBrowser(t, srv.URL)
			headers := map[string]string{"Origin": b.origin, "X-Session-Timing": "1"}
			const session, bootstrap = "/api/auth/session", "/api/account/bootstrap"
			check := func(r reply, status int, remaining string) {
				t.Helper()
				if got := r.Header.Get("X-Session-Remaining-Ms"); r.Status != status || got != remaining {
					t.Fatalf("expected status %d, remaining %q, got %d, %q", status, remaining, r.Status, got)
				}
			}
			check(b.raw("GET", bootstrap, nil, headers), 401, "")
			credentials := map[string]string{"email": email("plain"), "password": password}
			check(b.raw("POST", "/api/auth/sign-in", credentials, headers), 200, "900000")
			check(b.do("GET", session, nil), 200, "")
			check(b.raw("GET", "/api/staff/link", nil, headers), 200, "")
			clk.Advance(10 * time.Minute)
			check(b.raw("GET", session, nil, headers), 200, "300000")
			check(b.raw("GET", bootstrap+"?include=home", nil, headers), 200, "900000")
			clk.Advance(idle)
			check(b.raw("GET", bootstrap, nil, headers), 401, "0")
			check(b.raw("GET", session, nil, headers), 401, "")
		})
	}
}

func TestForegroundActivityExtendsIdle(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, srv.URL, "plain")
	for i := 0; i < 6; i++ {
		clk.Advance(10 * time.Minute)
		if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
			t.Fatalf("activity %d: %d", i, r.Status)
		}
	}
	clk.Advance(idle)
	expectExpired(t, b, "after the last activity", b.do("GET", "/api/staff/link", nil))
}

func TestAccountBootstrapIsForegroundActivity(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			const path = "/api/account/bootstrap"
			if r := newBrowser(t, srv.URL).do("GET", path, nil); r.Status != 401 {
				t.Fatalf("unauthenticated bootstrap: %d", r.Status)
			}
			b := signedIn(t, srv.URL, "plain")
			clk.Advance(14 * time.Minute)
			r := b.do("GET", path, nil)
			if r.Status != 200 || !strings.Contains(r.Body, `"account":`) || strings.Contains(r.Body, `"home":`) {
				t.Fatalf("deep link bootstrap: %d", r.Status)
			}
			clk.Advance(2 * time.Minute)
			if r := b.do("GET", "/api/auth/session", nil); r.Status != 200 {
				t.Fatalf("foreground account read did not refresh activity: %d", r.Status)
			}
			clk.Advance(13 * time.Minute)
			expectExpired(t, b, "bootstrap at the idle limit", b.do("GET", path+"?include=home", nil))
		})
	}
}

func TestBackgroundRefreshIsNotActivity(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			b := signedIn(t, srv.URL, "plain")
			clk.Advance(6 * time.Minute)
			if r := b.do("GET", "/api/auth/session", nil); r.Status != 200 {
				t.Fatalf("background refresh: %d %s", r.Status, r.Body)
			}
			clk.Advance(9 * time.Minute) // 15 minutes after sign-in, 9 after the refresh
			expectExpired(t, b, "foreground after background", b.do("GET", "/api/staff/link", nil))

			// The refresh endpoint itself reports an ended session.
			c := signedIn(t, srv.URL, "plain")
			clk.Advance(idle)
			expectExpired(t, c, "refresh at the limit", c.do("GET", "/api/auth/session", nil))
		})
	}
}

func TestAbsoluteLimitEndsSessionDespiteActivity(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, st, serverOpts{clock: clk})
			b := signedIn(t, srv.URL, "plain")
			for i := 0; i < 79; i++ { // 11 h 51 min of activity every 9 minutes
				clk.Advance(9 * time.Minute)
				if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
					t.Fatalf("step %d: %d", i, r.Status)
				}
			}
			clk.Advance(9*time.Minute - 1*time.Millisecond) // 1 ms short of 12 h
			if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
				t.Fatalf("one millisecond before the absolute limit: %d", r.Status)
			}
			// A background refresh near the end must not move the start either.
			headers := map[string]string{"Origin": b.origin, "X-Session-Timing": "1"}
			if r := b.raw("GET", "/api/auth/session", nil, headers); r.Status != 200 || r.Header.Get("X-Session-Remaining-Ms") != "1" {
				t.Fatalf("refresh before the limit: %d, remaining %q", r.Status, r.Header.Get("X-Session-Remaining-Ms"))
			}
			clk.Advance(time.Millisecond) // exactly 12 h, with activity a moment ago
			expectExpired(t, b, "absolute", b.do("GET", "/api/staff/link", nil))
		})
	}
}

func TestTwoTabsBothEnd(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	tab1 := signedIn(t, srv.URL, "plain")
	tab2 := &browser{t: t, base: srv.URL, client: tab1.client, origin: allowedOrigin} // same cookie jar
	// Both tabs left alone: each polls the background refresh every minute.
	for i := 0; i < 14; i++ {
		clk.Advance(time.Minute)
		if tab1.do("GET", "/api/auth/session", nil).Status != 200 || tab2.do("GET", "/api/auth/session", nil).Status != 200 {
			t.Fatalf("poll %d", i)
		}
	}
	clk.Advance(time.Minute)
	expectExpired(t, tab1, "tab 1", tab1.do("GET", "/api/auth/session", nil))
	if r := tab2.do("GET", "/api/staff/link", nil); r.Status != 401 {
		t.Fatalf("tab 2 still signed in: %d %s", r.Status, r.Body)
	}
	if tab2.cookie("decksupervisor_refresh_token") != "" {
		t.Fatal("refresh token cookie survived")
	}
}

func parts(env string) (body, sig string) { b, s, _ := strings.Cut(env, "."); return b, s }

func TestTamperedOrForeignEnvelopeRejected(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, srv.URL, "plain")
	access, refresh, env := b.cookie("decksupervisor_access_token"), b.cookie("decksupervisor_refresh_token"), b.cookie("decksupervisor_session")
	clk.Advance(5 * time.Minute)
	body, sig := parts(env)
	raw, _ := base64.RawURLEncoding.DecodeString(body)
	var e map[string]any
	_ = json.Unmarshal(raw, &e)
	edit := func(f func(map[string]any)) string {
		c := map[string]any{}
		for k, v := range e {
			c[k] = v
		}
		f(c)
		j, _ := json.Marshal(c)
		return base64.RawURLEncoding.EncodeToString(j) + "." + sig
	}
	flip := sig[:len(sig)-2] + map[bool]string{true: "AA", false: "BB"}[!strings.HasSuffix(sig, "AA")]
	other := startApp(t, "legacy", serverOpts{clock: clk, env: map[string]string{"SESSION_ENVELOPE_KEY": base64.StdEncoding.EncodeToString([]byte("Vb8&Kc2Hd4Fg6Jsq7Zr1!mPx9Lw3#Tn5"))}})
	otherEnv := signedIn(t, other.URL, "plain").cookie("decksupervisor_session")

	c := newBrowser(t, srv.URL)
	if r := c.raw("GET", "/api/auth/session", nil, map[string]string{"Cookie": "decksupervisor_access_token=" + access + "; decksupervisor_refresh_token=" + refresh + "; decksupervisor_session=" + env}); r.Status != 200 {
		t.Fatalf("genuine envelope: %d", r.Status)
	}
	cases := map[string]string{
		"activity moved to now":   edit(func(m map[string]any) { m["act"] = clk.Now().UnixMilli() }),
		"start moved to now":      edit(func(m map[string]any) { m["iat"] = clk.Now().UnixMilli(); m["act"] = clk.Now().UnixMilli() }),
		"activity in the future":  edit(func(m map[string]any) { m["act"] = clk.Now().Add(24 * time.Hour).UnixMilli() }),
		"signature flipped":       body + "." + flip,
		"signature removed":       body + ".",
		"no separator":            body,
		"empty":                   "x",
		"envelope of another key": otherEnv,
		"garbage":                 strings.Repeat("A", 600),
	}
	for name, value := range cases {
		c := newBrowser(t, srv.URL)
		r := c.raw("GET", "/api/staff/link", nil, map[string]string{"Cookie": "decksupervisor_access_token=" + access + "; decksupervisor_refresh_token=" + refresh + "; decksupervisor_session=" + value})
		if r.Status != 401 || r.Body != "Unauthorized\n" {
			t.Errorf("%s: %d %q", name, r.Status, r.Body)
		}
	}
	// Without any envelope the tokens alone are refused. (Each refusal also ends the
	// provider session, so the genuine-envelope check above comes first.)
	if r := newBrowser(t, srv.URL).raw("GET", "/api/staff/link", nil, map[string]string{"Cookie": "decksupervisor_access_token=" + access + "; decksupervisor_refresh_token=" + refresh}); r.Status != 401 || r.Body != "Unauthorized\n" {
		t.Fatalf("tokens without envelope: %d %q", r.Status, r.Body)
	}
}

func TestOldEnvelopeCannotExtendSession(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, srv.URL, "plain")
	access, refresh, old := b.cookie("decksupervisor_access_token"), b.cookie("decksupervisor_refresh_token"), b.cookie("decksupervisor_session")
	clk.Advance(14 * time.Minute)
	b.do("GET", "/api/staff/link", nil) // activity: a newer envelope is issued
	fresh := b.cookie("decksupervisor_session")
	if fresh == old {
		t.Fatal("activity did not renew the envelope")
	}
	clk.Advance(2 * time.Minute) // 16 minutes since sign-in, 2 since activity
	use := func(env string) reply {
		return newBrowser(t, srv.URL).raw("GET", "/api/staff/link", nil, map[string]string{"Cookie": "decksupervisor_access_token=" + access + "; decksupervisor_refresh_token=" + refresh + "; decksupervisor_session=" + env})
	}
	if r := use(fresh); r.Status != 200 {
		t.Fatalf("current envelope: %d", r.Status)
	}
	if r := use(old); r.Status != 401 {
		t.Fatalf("replayed envelope: %d", r.Status)
	}
}

func TestEnvelopeBoundToItsProviderSession(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	a, b := signedIn(t, srv.URL, "plain"), signedIn(t, srv.URL, "supv")
	// B's tokens with A's (valid, unexpired) envelope: a stolen token cannot borrow another session's time.
	r := newBrowser(t, srv.URL).raw("GET", "/api/staff/link", nil, map[string]string{"Cookie": "decksupervisor_access_token=" + b.cookie("decksupervisor_access_token") +
		"; decksupervisor_refresh_token=" + b.cookie("decksupervisor_refresh_token") + "; decksupervisor_session=" + a.cookie("decksupervisor_session")})
	if r.Status != 401 {
		t.Fatalf("envelope of another session accepted: %d %s", r.Status, r.Body)
	}
	// Same with only a refresh token (the access cookie expired): the refresh answer is refused.
	r = newBrowser(t, srv.URL).raw("GET", "/api/auth/session", nil, map[string]string{"Cookie": "decksupervisor_refresh_token=" + b.cookie("decksupervisor_refresh_token") +
		"; decksupervisor_session=" + a.cookie("decksupervisor_session")})
	if r.Status != 401 || strings.Contains(r.Header.Get("Set-Cookie"), "access_token=ey") {
		t.Fatalf("refresh with a foreign envelope: %d %s %v", r.Status, r.Body, r.Header["Set-Cookie"])
	}
}

func TestRestartDoesNotGrantFreshTime(t *testing.T) {
	clk := newClock()
	one := startApp(t, "legacy", serverOpts{clock: clk})
	b := signedIn(t, one.URL, "plain")
	clk.Advance(9 * time.Minute)
	if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
		t.Fatal(r.Status)
	}
	// A restart: a new process (same configured key, same clock) is given the same cookies.
	two := startApp(t, "candidate", serverOpts{clock: clk})
	b.base = two.URL
	clk.Advance(2 * time.Minute)
	if r := b.do("GET", "/api/staff/link", nil); r.Status != 200 {
		t.Fatalf("session did not survive a restart: %d", r.Status)
	}
	clk.Advance(idle)
	expectExpired(t, b, "after restart, at the limit", b.do("GET", "/api/staff/link", nil))

	// Time that passed while the server was down still counts.
	c := signedIn(t, one.URL, "plain")
	clk.Advance(30 * time.Minute)
	c.base = two.URL
	expectExpired(t, c, "after a long outage", c.do("GET", "/api/staff/link", nil))
}

func TestSignOutEndsSessionAndReplayFails(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	b := signedIn(t, srv.URL, "plain")
	cookie := "decksupervisor_access_token=" + b.cookie("decksupervisor_access_token") + "; decksupervisor_refresh_token=" + b.cookie("decksupervisor_refresh_token") + "; decksupervisor_session=" + b.cookie("decksupervisor_session")
	if r := b.do("POST", "/api/auth/sign-out", nil); r.Status != 204 {
		t.Fatalf("sign-out %d", r.Status)
	}
	if b.cookie("decksupervisor_session") != "" || b.cookie("decksupervisor_access_token") != "" {
		t.Fatal("cookies kept after sign-out")
	}
	if r := newBrowser(t, srv.URL).raw("GET", "/api/staff/link", nil, map[string]string{"Cookie": cookie}); r.Status != 401 {
		t.Fatalf("replay after sign-out: %d", r.Status)
	}
}

func TestEnvelopeCookieAttributesAndConfig(t *testing.T) {
	clk := newClock()
	srv := startApp(t, "legacy", serverOpts{clock: clk, env: map[string]string{"SESSION_IDLE_TIMEOUT": "90s", "SESSION_ABSOLUTE_TIMEOUT": "30m"}})
	b := newBrowser(t, srv.URL)
	r := b.signIn("plain")
	var env *struct{ MaxAge int }
	for _, c := range (&httpResponse{r.Header}).cookies() {
		if c.Name == "decksupervisor_session" {
			if !c.HttpOnly || c.Path != "/" || c.SameSite != 2 {
				t.Fatalf("attributes: %+v", c)
			}
			env = &struct{ MaxAge int }{c.MaxAge}
		}
	}
	if env == nil || env.MaxAge != 1800 {
		t.Fatalf("envelope lifetime: %+v", env)
	}
	clk.Advance(90 * time.Second) // the configured idle limit, not the default
	expectExpired(t, b, "configured idle", b.do("GET", "/api/staff/link", nil))
}
