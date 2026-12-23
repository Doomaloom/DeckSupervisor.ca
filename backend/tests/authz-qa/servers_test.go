package authzqa

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/candidate"
	"cob-aquatics/internal/config"
)

const captureMarker = "authorization test server started"
const allowedOrigin = "https://app.example.test"

// clock is the injected clock of the Go server's session limits.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func newClock() *clock { return &clock{t: time.Date(2040, 3, 4, 9, 0, 0, 0, time.UTC)} }
func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}
func (c *clock) Advance(d time.Duration) { c.mu.Lock(); c.t = c.t.Add(d); c.mu.Unlock() }

type serverOpts struct {
	env   map[string]string
	clock *clock
	logs  io.Writer
}

// startApp builds the same guarded API through either router.
func startApp(t *testing.T, stack string, o serverOpts) *httptest.Server {
	t.Helper()
	need(t)
	if o.clock == nil {
		o.clock = newClock()
	}
	vars := map[string]string{
		"SUPABASE_URL": W.front.URL, "SUPABASE_ANON_KEY": W.anon, "SUPABASE_SERVICE_ROLE_KEY": W.service,
		"ALLOWED_ORIGINS": allowedOrigin + ",http://localhost:3000", "SESSION_ENVELOPE_KEY": b64key(),
		"AUTH_RECOVERY_KEY": b64key(), "SUPABASE_RECOVERY_REDIRECT_URL": "http://localhost:3000/reset-password",
	}
	for k, v := range o.env {
		vars[k] = v
	}
	cfg := config.FromLookup(func(k string) (string, bool) { v, ok := vars[k]; return v, ok })
	deps := app.Deps{StaticDir: t.TempDir(), Now: o.clock.Now}
	var h http.Handler
	switch stack {
	case "legacy":
		a, err := app.New(cfg, deps)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { a.Close() })
		h = a.Handler()
	case "candidate":
		var lw io.Writer = W.logs
		if o.logs != nil {
			lw = o.logs
		}
		a, closeAll, err := candidate.NewStandalone(cfg, deps, candidate.Options{LogWriter: lw})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { closeAll() })
		h = a.Handler()
	}
	srv := httptest.NewServer(h)
	log.Print(captureMarker)
	t.Cleanup(srv.Close)
	return srv
}

var stacks = []string{"legacy", "candidate"}

// browser is one cookie jar: tabs of a browser share it.
type browser struct {
	t      *testing.T
	base   string
	client *http.Client
	origin string
}

func newBrowser(t *testing.T, base string) *browser {
	jar, _ := cookiejar.New(nil)
	return &browser{t: t, base: base, origin: allowedOrigin, client: &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

type reply struct {
	Status int
	Header http.Header
	Body   string
}

func (b *browser) raw(method, path string, body any, headers map[string]string) reply {
	b.t.Helper()
	var rdr io.Reader
	if s, ok := body.(string); ok {
		rdr = strings.NewReader(s)
	} else if body != nil {
		j, _ := json.Marshal(body)
		rdr = bytes.NewReader(j)
	}
	req, _ := http.NewRequest(method, b.base+path, rdr)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		if v == "" {
			req.Header.Del(k)
		} else {
			req.Header.Set(k, v)
		}
	}
	resp, err := b.client.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer resp.Body.Close()
	for _, c := range resp.Cookies() {
		if c.Value != "" && (c.Name == "decksupervisor_access_token" || c.Name == "decksupervisor_refresh_token") {
			noteSecret(c.Value)
		}
	}
	data, _ := io.ReadAll(resp.Body)
	return reply{resp.StatusCode, resp.Header, string(data)}
}

// do sends a request as the page of the allowed origin would.
func (b *browser) do(method, path string, body any) reply {
	return b.raw(method, path, body, map[string]string{"Origin": b.origin})
}

func (b *browser) signIn(persona string) reply {
	b.t.Helper()
	return b.do("POST", "/api/auth/sign-in", map[string]string{"email": email(persona), "password": password})
}

func (b *browser) mustSignIn(persona string) {
	b.t.Helper()
	if r := b.signIn(persona); r.Status != 200 {
		b.t.Fatalf("sign-in %s: %d %s", persona, r.Status, r.Body)
	}
}

func (b *browser) cookie(name string) string {
	u, _ := url.Parse(b.base)
	for _, c := range b.client.Jar.Cookies(u) {
		if c.Name == name {
			return c.Value
		}
	}
	return ""
}

func decodeJSON(t *testing.T, s string) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		t.Fatalf("not JSON: %q", s)
	}
	return m
}

var (
	secretMu sync.Mutex
	secrets  = map[string]bool{}
)

// noteSecret records a token the tests saw, so the log scan can look for it.
func noteSecret(v string) { secretMu.Lock(); secrets[v] = true; secretMu.Unlock() }
