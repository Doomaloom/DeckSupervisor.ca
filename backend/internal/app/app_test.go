package app_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

const accessCookie = "decksupervisor_access_token"

// fakeUpstream stands in for Supabase Auth and PostgREST. A bearer "tok-<id>"
// is the user "<id>". Every PostgREST call must carry the bearer of the user
// whose team it asks about (team "team-<id>"); anything else is a violation.
type fakeUpstream struct {
	server *httptest.Server
	mu     sync.Mutex
	bad    []string
	calls  int
}

func newFakeUpstream(t *testing.T) *fakeUpstream {
	t.Helper()
	f := &fakeUpstream{}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeUpstream) violation(format string, args ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.bad = append(f.bad, fmt.Sprintf(format, args...))
}

func (f *fakeUpstream) violations() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.bad...)
}

func (f *fakeUpstream) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.calls++
	f.mu.Unlock()
	bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	user := strings.TrimPrefix(bearer, "tok-")
	w.Header().Set("Content-Type", "application/json")
	switch {
	case r.URL.Path == "/auth/v1/user":
		if !strings.HasPrefix(bearer, "tok-") {
			http.Error(w, `{"msg":"bad token"}`, http.StatusUnauthorized)
			return
		}
		fmt.Fprintf(w, `{"id":%q,"email":%q}`, user, user+"@example.invalid")
	case strings.HasPrefix(r.URL.Path, "/rest/v1/"):
		team := r.URL.Query().Get("team_id")
		if team != "eq.team-"+user {
			f.violation("path %s team %q carried bearer %q", r.URL.Path, team, bearer)
		}
		if r.URL.Path == "/rest/v1/team_members" {
			fmt.Fprintf(w, `[{"user_id":%q,"role":"owner"}]`, user)
			return
		}
		fmt.Fprint(w, `[]`)
	default:
		http.NotFound(w, r)
	}
}

func lookupFor(values map[string]string) config.Lookup {
	return func(key string) (string, bool) {
		v, ok := values[key]
		return v, ok
	}
}

func upstreamEnv(f *fakeUpstream) map[string]string {
	return map[string]string{
		"SUPABASE_URL":      f.server.URL,
		"SUPABASE_ANON_KEY": "anon-test",
	}
}

func newApp(t *testing.T, env map[string]string) *app.App {
	t.Helper()
	a, err := app.New(config.FromLookup(lookupFor(env)), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func do(a *app.App, method, path, body, remote string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if remote != "" {
		r.RemoteAddr = remote
	}
	for _, c := range cookies {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, r)
	return w
}

func signedIn(user string) *http.Cookie {
	return &http.Cookie{Name: accessCookie, Value: "tok-" + user}
}

const plannerBody = `{"displayName":"Host","dataset":{"classes":[{"classKey":"c1","serviceName":"Splash"}]}}`
const devicePayload = `{"packages":[{"instructor":"Alex","package":{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"demo","instructor":"Alex","courses":[{"sourceId":"course-a"}]}}]}`

func TestTwoAppsInOneProcessShareNothing(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	b := newApp(t, upstreamEnv(up))

	t.Run("planner share", func(t *testing.T) {
		w := do(a, "POST", "/api/planner-shares", plannerBody, "192.0.2.1:1")
		if w.Code != 200 {
			t.Fatalf("create in A: %d %s", w.Code, w.Body)
		}
		var created struct {
			ParticipantID string `json:"participantId"`
			Session       struct {
				Code string `json:"code"`
			} `json:"session"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil || created.Session.Code == "" {
			t.Fatalf("bad create response %s: %v", w.Body, err)
		}
		path := "/api/planner-shares/" + created.Session.Code + "?participantId=" + created.ParticipantID
		if w := do(a, "GET", path, "", ""); w.Code != 200 {
			t.Fatalf("A must know its own room: %d", w.Code)
		}
		if w := do(b, "GET", path, "", ""); w.Code != 404 {
			t.Fatalf("B must not know A's room: %d %s", w.Code, w.Body)
		}
		// B has its own room; closing A must not touch it.
		wb := do(b, "POST", "/api/planner-shares", plannerBody, "192.0.2.1:1")
		var inB struct {
			ParticipantID string `json:"participantId"`
			Session       struct {
				Code string `json:"code"`
			} `json:"session"`
		}
		if wb.Code != 200 || json.Unmarshal(wb.Body.Bytes(), &inB) != nil {
			t.Fatalf("create in B: %d %s", wb.Code, wb.Body)
		}
		if err := a.Close(); err != nil {
			t.Fatal(err)
		}
		if w := do(a, "GET", path, "", ""); w.Code != 404 {
			t.Fatalf("A's rooms must be gone after Close: %d", w.Code)
		}
		if w := do(b, "GET", "/api/planner-shares/"+inB.Session.Code+"?participantId="+inB.ParticipantID, "", ""); w.Code != 200 {
			t.Fatalf("closing A must not affect B: %d %s", w.Code, w.Body)
		}
	})
}

func TestDeviceShareIsPerApp(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	b := newApp(t, upstreamEnv(up))

	w := do(a, "POST", "/api/device-shares", devicePayload, "192.0.2.2:1", signedIn("u1"))
	if w.Code != http.StatusCreated {
		t.Fatalf("create in A: %d %s", w.Code, w.Body)
	}
	var started struct {
		Codes []struct {
			Code string `json:"code"`
		} `json:"codes"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &started); err != nil || len(started.Codes) != 1 {
		t.Fatalf("bad create response %s", w.Body)
	}
	redeem := `{"code":"` + started.Codes[0].Code + `"}`
	if w := do(b, "POST", "/api/device-shares/redeem", redeem, "192.0.2.3:1"); w.Code != 404 {
		t.Fatalf("B must not know A's code: %d %s", w.Code, w.Body)
	}
	if w := do(a, "POST", "/api/device-shares/redeem", redeem, "192.0.2.3:1"); w.Code != 200 {
		t.Fatalf("A must redeem its own code: %d %s", w.Code, w.Body)
	}
	_ = a.Close()
	if w := do(a, "POST", "/api/device-shares/redeem", redeem, "192.0.2.3:1"); w.Code != 404 {
		t.Fatalf("A's shares must be gone after Close: %d", w.Code)
	}
	// B is unaffected by A's Close: it can still create and redeem.
	wb := do(b, "POST", "/api/device-shares", devicePayload, "192.0.2.2:1", signedIn("u2"))
	if wb.Code != http.StatusCreated {
		t.Fatalf("create in B after closing A: %d %s", wb.Code, wb.Body)
	}
}

func TestRecoveryLimiterIsPerApp(t *testing.T) {
	a := newApp(t, nil)
	b := newApp(t, nil)
	// An invalid body is refused with 400 only after the limiter admits the call.
	for i := 1; i <= 10; i++ {
		if w := do(a, "POST", "/api/auth/recovery/verify", `{}`, "192.0.2.4:1"); w.Code != 400 {
			t.Fatalf("call %d in A: %d", i, w.Code)
		}
	}
	if w := do(a, "POST", "/api/auth/recovery/verify", `{}`, "192.0.2.4:1"); w.Code != 429 {
		t.Fatalf("A must be throttled after 10 calls from one address: %d", w.Code)
	}
	if w := do(b, "POST", "/api/auth/recovery/verify", `{}`, "192.0.2.4:1"); w.Code != 400 {
		t.Fatalf("B must have its own budget: %d", w.Code)
	}
	_ = a.Close()
	if w := do(b, "POST", "/api/auth/recovery/verify", `{}`, "192.0.2.4:1"); w.Code != 400 {
		t.Fatalf("closing A must not affect B: %d", w.Code)
	}
}

func TestAppsReadTheirOwnInjectedConfiguration(t *testing.T) {
	// Two apps with different injected environments in one process: only the
	// configured one reaches its upstream; the unconfigured one fails that
	// feature (data routes answer 401), without any process environment.
	up := newFakeUpstream(t)
	configured := newApp(t, upstreamEnv(up))
	bare := newApp(t, nil)
	if w := do(configured, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1")); w.Code != 200 {
		t.Fatalf("configured app: %d %s", w.Code, w.Body)
	}
	if w := do(bare, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1")); w.Code != 401 {
		t.Fatalf("unconfigured app: %d %s", w.Code, w.Body)
	}
	if w := do(bare, "GET", "/api/health", "", ""); w.Code != 200 {
		t.Fatalf("health needs no configuration: %d", w.Code)
	}
}

func TestEnvironmentSourceIsReadPerRequest(t *testing.T) {
	up := newFakeUpstream(t)
	a, err := app.New(config.FromOS(), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	t.Setenv("SUPABASE_URL", "")
	t.Setenv("SUPABASE_ANON_KEY", "")
	t.Setenv("VITE_SUPABASE_ANON_KEY", "")
	if w := do(a, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1")); w.Code != 401 {
		t.Fatalf("without configuration: %d", w.Code)
	}
	// Environment set after New is honoured, including the VITE alias.
	t.Setenv("SUPABASE_URL", up.server.URL)
	t.Setenv("VITE_SUPABASE_ANON_KEY", "alias-anon")
	if w := do(a, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1")); w.Code != 200 {
		t.Fatalf("after configuring: %d %s", w.Code, w.Body)
	}
}

func TestConcurrentUnrelatedUsersOnlyEverSendTheirOwnBearer(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	users := []string{"u1", "u2", "u3", "u4"}
	const workers = 6
	const rounds = 25
	var wg sync.WaitGroup
	errs := make(chan string, len(users)*workers*rounds)
	for _, user := range users {
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func(user string) {
				defer wg.Done()
				for i := 0; i < rounds; i++ {
					rec := do(a, "GET", "/api/teams/team-"+user+"/details", "", "", signedIn(user))
					if rec.Code != 200 {
						errs <- fmt.Sprintf("%s: status %d %s", user, rec.Code, rec.Body)
						return
					}
					var body struct {
						Members []struct {
							UserID string `json:"user_id"`
						} `json:"members"`
					}
					if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || len(body.Members) != 1 || body.Members[0].UserID != user {
						errs <- fmt.Sprintf("%s saw another user's data: %s", user, rec.Body)
						return
					}
				}
			}(user)
		}
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Error(e)
	}
	if bad := up.violations(); len(bad) > 0 {
		t.Fatalf("upstream saw a request carrying another user's bearer (%d), first: %s", len(bad), bad[0])
	}
	up.mu.Lock()
	calls := up.calls
	up.mu.Unlock()
	if calls < len(users)*workers*rounds*3 {
		t.Fatalf("expected user lookup plus two data calls per request, upstream saw only %d calls", calls)
	}
}

func TestCloseReleasesGoroutinesAndIsIdempotent(t *testing.T) {
	up := newFakeUpstream(t)
	// Warm package-level lazy goroutines (proxy env, etc.) before the baseline.
	warm := newApp(t, upstreamEnv(up))
	do(warm, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1"))
	_ = warm.Close()
	settle := func(max int) int {
		deadline := time.Now().Add(5 * time.Second)
		n := runtime.NumGoroutine()
		for n > max && time.Now().Before(deadline) {
			time.Sleep(20 * time.Millisecond)
			n = runtime.NumGoroutine()
		}
		return n
	}
	// Let the warm-up app drain: wait for the count to stop changing.
	baseline := runtime.NumGoroutine()
	for stable, deadline := 0, time.Now().Add(5*time.Second); stable < 5 && time.Now().Before(deadline); {
		time.Sleep(20 * time.Millisecond)
		if n := runtime.NumGoroutine(); n == baseline {
			stable++
		} else {
			baseline, stable = n, 0
		}
	}

	a, err := app.New(config.FromLookup(lookupFor(upstreamEnv(up))), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		if w := do(a, "GET", "/api/teams/team-u1/details", "", "", signedIn("u1")); w.Code != 200 {
			t.Fatalf("request %d: %d", i, w.Code)
		}
	}
	if w := do(a, "POST", "/api/device-shares", devicePayload, "192.0.2.9:1", signedIn("u1")); w.Code != http.StatusCreated {
		t.Fatalf("device share: %d %s", w.Code, w.Body)
	}
	if runtime.NumGoroutine() <= baseline {
		t.Fatalf("expected idle upstream connections to hold goroutines before Close (baseline %d, now %d)", baseline, runtime.NumGoroutine())
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if n := settle(baseline); n > baseline {
		buf := make([]byte, 1<<16)
		buf = buf[:runtime.Stack(buf, true)]
		t.Fatalf("goroutines after Close: %d, baseline %d\n%s", n, baseline, bytes.TrimSpace(buf))
	}
}

func TestStaticFallbackAndHealth(t *testing.T) {
	dir := t.TempDir()
	if err := writeFile(filepath.Join(dir, "index.html"), "<p>spa</p>"); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(config.FromLookup(lookupFor(nil)), app.Deps{StaticDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 || w.Body.String() != `{"status":"ok"}` {
		t.Fatalf("health: %d %s", w.Code, w.Body)
	}
	if w := do(a, "GET", "/", "", ""); !strings.Contains(w.Body.String(), "spa") {
		t.Fatalf("static fallback: %d %s", w.Code, w.Body)
	}
	if w := do(a, "GET", "/no/such/file", "", ""); w.Code != 404 {
		t.Fatalf("missing static file: %d", w.Code)
	}
}

func writeFile(path, content string) error {
	return os.WriteFile(path, []byte(content), 0o644)
}
