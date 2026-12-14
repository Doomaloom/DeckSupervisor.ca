package guard

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

var testKey = []byte("0123456789abcdef0123456789abcdef")

func newGuard(now *time.Time) *Guard {
	return New(Options{AllowedOrigins: []string{"https://app.example.test"}, Key: testKey, Idle: 10 * time.Minute, Absolute: 12 * time.Hour, Now: func() time.Time { return *now }})
}

func TestOriginAllowedTable(t *testing.T) {
	allowed := map[string]bool{"https://app.example.test": true}
	cases := []struct {
		h    http.Header
		want bool
	}{
		{http.Header{"Origin": {"https://app.example.test"}}, true},
		{http.Header{"Origin": {"https://app.example.test", "https://app.example.test"}}, false}, // two headers
		{http.Header{"Origin": {""}}, false},
		{http.Header{"Origin": {"null"}}, false},
		{http.Header{"Sec-Fetch-Site": {"same-origin"}}, true},
		{http.Header{"Sec-Fetch-Site": {"Same-Origin"}}, false},
		{http.Header{"Referer": {"https://app.example.test/a"}}, true},
		{http.Header{"Referer": {"HTTPS://APP.EXAMPLE.TEST/a"}}, true}, // Referer is parsed, then compared exactly
		{http.Header{"Referer": {"https://app.example.test.evil.test/a"}}, false},
		{http.Header{"Referer": {"ftp://app.example.test/a"}}, false},
		{http.Header{}, false},
	}
	for i, c := range cases {
		r := &http.Request{Header: c.h}
		if got := originAllowed(r, allowed); got != c.want {
			t.Errorf("case %d %v: got %v want %v", i, c.h, got, c.want)
		}
	}
}

// The tablet routes never see a cookie, even when the request carries a full browser session.
func TestTabletRouteNeverSeesCookies(t *testing.T) {
	now := time.Unix(2_000_000_000, 0)
	g := newGuard(&now)
	var sawCookie string
	h := g.Wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { sawCookie = r.Header.Get("Cookie"); w.WriteHeader(204) }))
	for _, rt := range []struct{ m, p string }{{"GET", "/api/device-results"}, {"POST", "/api/device-results/upload"}} {
		r := httptest.NewRequest(rt.m, rt.p, nil)
		r.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 64))
		r.Header.Set("Cookie", AccessCookie+"=a; "+RefreshCookie+"=b; "+SessionCookie+"=c")
		r.Header.Set("Origin", "https://evil.example.test")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 204 || sawCookie != "" {
			t.Fatalf("%s %s: %d cookie=%q", rt.m, rt.p, w.Code, sawCookie)
		}
	}
	// Without a bearer the cookies make the request subject to the origin rule.
	r := httptest.NewRequest("POST", "/api/device-results/upload", nil)
	r.Header.Set("Cookie", AccessCookie+"=a")
	r.Header.Set("Origin", "https://evil.example.test")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 403 || w.Body.String() != ForbiddenOriginBody {
		t.Fatalf("cookie without bearer: %d", w.Code)
	}
}

func TestEnvelopeSealOpenAndLimits(t *testing.T) {
	now := time.Unix(2_000_000_000, 0)
	g := newGuard(&now)
	e := envelope{V: 1, SID: newSID(), IAT: ms(now), ACT: ms(now)}
	v := g.seal(e)
	got, err := g.open(v)
	if err != nil || got != e {
		t.Fatalf("round trip: %v %+v", err, got)
	}
	other := New(Options{Key: []byte("fedcba9876543210fedcba9876543210"), Idle: time.Minute, Absolute: time.Hour})
	if _, err := other.open(v); err == nil {
		t.Fatal("opened with another key")
	}
	for _, c := range []struct {
		name string
		now  time.Time
		ok   bool
	}{
		{"fresh", now, true},
		{"1ms before idle", now.Add(10*time.Minute - time.Millisecond), true},
		{"at idle", now.Add(10 * time.Minute), false},
		{"clock a little behind", now.Add(-30 * time.Second), true},
		{"clock far behind", now.Add(-2 * time.Minute), false},
	} {
		if err := g.check(e, c.now); (err == nil) != c.ok {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	e.ACT = ms(now.Add(11*time.Hour + 55*time.Minute))
	if err := g.check(e, now.Add(12*time.Hour)); err == nil {
		t.Error("absolute limit ignored while idle is fine")
	}
}

func TestResponsesAreNoStoreAndCookielessRequestsPass(t *testing.T) {
	now := time.Unix(2_000_000_000, 0)
	g := newGuard(&now)
	h := g.Wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("x")) }))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/account", nil))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%d %v", w.Code, w.Header())
	}
}
