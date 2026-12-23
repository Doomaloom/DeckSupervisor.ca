package app_test

import (
	"bytes"
	"encoding/base64"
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
	"cob-aquatics/internal/http/guard"
)

const testOrigin = "http://localhost:3000"

var testEnvelopeKey = base64.StdEncoding.EncodeToString([]byte("app-test-envelope-key-0123456789"))

// Keep the production guard active in every fixture. Explicit empty overrides
// exercise startup validation without consulting the developer's environment.
func testConfig(values map[string]string) config.Source {
	return config.FromLookup(func(key string) (string, bool) {
		if value, ok := values[key]; ok {
			return value, true
		}
		switch key {
		case config.EnvAllowedOrigins:
			return testOrigin, true
		case config.EnvSessionKey:
			return testEnvelopeKey, true
		}
		return "", false
	})
}

func setGuardEnvironment(t *testing.T) {
	t.Helper()
	for _, k := range []string{config.EnvDataVersion, config.EnvSessionIdle, config.EnvSessionAbsolute, config.EnvLookupPerMinute, config.EnvLookupPerHour} {
		t.Setenv(k, "")
	}
	t.Setenv(config.EnvAllowedOrigins, testOrigin)
	t.Setenv(config.EnvSessionKey, testEnvelopeKey)
}

// Each synthetic user u1 through u4 owns one team. Use distinct valid UUIDs so
// the production validators and the caller-specific queries both run.
func accountID(user string) string {
	return "00000000-0000-4000-8000-00000000000" + strings.TrimPrefix(user, "u")
}
func teamID(user string) string {
	return "00000000-0000-4000-8000-00000000001" + strings.TrimPrefix(user, "u")
}
func teamPath(user string) string { return "/api/teams/" + teamID(user) + "/details" }

var testUsers = []string{"u1", "u2", "u3", "u4"}

type fakeUpstream struct {
	server *httptest.Server
	mu     sync.Mutex
	t      *testing.T
	calls  map[string]int
}

func newFakeUpstream(t *testing.T) *fakeUpstream {
	t.Helper()
	f := &fakeUpstream{t: t, calls: map[string]int{}}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeUpstream) record(path, user string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls[path+" "+user]++
}

func (f *fakeUpstream) count(path, user string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[path+" "+user]
}

func (f *fakeUpstream) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Header.Get("Cookie") != "" {
		f.t.Errorf("browser cookies reached %s", r.URL.Path)
	}
	switch r.URL.Path {
	case "/auth/v1/token":
		var req struct{ Email string }
		if json.NewDecoder(r.Body).Decode(&req) != nil || !strings.HasSuffix(req.Email, "@example.invalid") {
			http.Error(w, "bad sign-in", http.StatusBadRequest)
			return
		}
		user := strings.TrimSuffix(req.Email, "@example.invalid")
		f.record(r.URL.Path, user)
		fmt.Fprintf(w, `{"access_token":%q,"refresh_token":"refresh","expires_in":3600,"user":{"id":%q,"email":%q}}`, "tok-"+user, accountID(user), req.Email)
		return
	case "/auth/v1/recover", "/auth/v1/logout":
		fmt.Fprint(w, `{}`)
		return
	case "/rest/v1/rpc/match_enrolments", "/rest/v1/rpc/register_enrolments":
		f.enrolmentRPC(w, r)
		return
	}
	user, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer tok-")
	if !ok {
		f.t.Errorf("missing caller credentials for %s", r.URL.Path)
		http.Error(w, "bad token", http.StatusUnauthorized)
		return
	}
	f.record(r.URL.Path, user)
	q := r.URL.Query()
	switch r.URL.Path {
	case "/auth/v1/user":
		fmt.Fprintf(w, `{"id":%q,"email":%q}`, accountID(user), user+"@example.invalid")
	case "/rest/v1/teams":
		if q.Get("id") != "eq."+teamID(user) {
			f.t.Errorf("team query for another caller on %s", r.URL.Path)
		}
		fmt.Fprintf(w, `[{"id":%q,"name":%q}]`, teamID(user), user)
	case "/rest/v1/team_invites":
		if q.Get("team_id") != "eq."+teamID(user) || q.Get("invited_by_account_id") != "eq."+accountID(user) {
			f.t.Errorf("invite query for another caller on %s", r.URL.Path)
		}
		fmt.Fprint(w, `[]`)
	case "/rest/v1/rpc/my_capabilities":
		fmt.Fprintf(w, `{"accountId":%q,"emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`, accountID(user))
	case "/rest/v1/classes":
		f.classLookup(w, r, user)
	default:
		f.t.Errorf("unexpected upstream request %s %s", r.Method, r.URL.Path)
		http.NotFound(w, r)
	}
}

func upstreamEnv(f *fakeUpstream) map[string]string {
	return map[string]string{
		"SUPABASE_URL":      f.server.URL,
		"SUPABASE_ANON_KEY": anonKey,
	}
}

func newApp(t *testing.T, env map[string]string) *app.App {
	t.Helper()
	a, err := app.New(testConfig(env), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func do(a *app.App, method, path, body, remote string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Origin", testOrigin)
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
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

// Use sign-in to issue real, matching provider and session cookies.
func signIn(t *testing.T, a *app.App, user string) []*http.Cookie {
	t.Helper()
	body := fmt.Sprintf(`{"email":%q,"password":"synthetic"}`, user+"@example.invalid")
	w := do(a, "POST", "/api/auth/sign-in", body, "")
	if w.Code != http.StatusOK {
		t.Fatalf("sign-in for %s returned %d", user, w.Code)
	}
	cookies := w.Result().Cookies()
	found := map[string]bool{}
	for _, c := range cookies {
		found[c.Name] = c.Value != "" && c.MaxAge >= 0
	}
	if !found[guard.AccessCookie] || !found[guard.SessionCookie] {
		t.Fatal("sign-in omitted access or session cookie")
	}
	return cookies
}

func createPlannerRoom(t *testing.T, a *app.App, cookies []*http.Cookie) string {
	t.Helper()
	body := `{"displayName":"Host","dataset":{"classes":[{"classKey":"c1","serviceName":"Splash"}]}}`
	w := do(a, "POST", "/api/planner-shares", body, "192.0.2.1:1", cookies...)
	var created struct {
		Code          string
		ParticipantID string
	}
	if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &created) != nil || created.Code == "" || created.ParticipantID == "" {
		t.Fatalf("create planner room returned %d", w.Code)
	}
	return "/api/planner-shares/" + created.Code + "?participantId=" + created.ParticipantID
}

func TestPlannerRoomsAreScopedToAppAndAccount(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	b := newApp(t, upstreamEnv(up))
	alice := signIn(t, a, "u1")
	bob := signIn(t, a, "u2")
	roomA := createPlannerRoom(t, a, alice)
	if w := do(a, "GET", roomA, "", "", alice...); w.Code != 200 {
		t.Fatalf("room owner in A got %d", w.Code)
	}
	if w := do(a, "GET", roomA, "", "", bob...); w.Code != 403 {
		t.Fatalf("different user in A got %d", w.Code)
	}
	if w := do(b, "GET", roomA, "", "", alice...); w.Code != 404 {
		t.Fatalf("room in A visible in B, got %d", w.Code)
	}
	roomB := createPlannerRoom(t, b, alice)
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if w := do(b, "GET", roomB, "", "", alice...); w.Code != 200 {
		t.Fatalf("closing A disturbed B, status %d", w.Code)
	}
}

func TestSessionGuardUsesEachAppsOwnKey(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	env := upstreamEnv(up)
	env[config.EnvSessionKey] = base64.StdEncoding.EncodeToString([]byte("app-test-envelope-key-9876543210"))
	b := newApp(t, env)
	cookies := signIn(t, a, "u1")
	if w := do(b, "GET", teamPath("u1"), "", "", cookies...); w.Code != 401 {
		t.Fatalf("session signed with A's key got %d in B", w.Code)
	}
	if up.count("/rest/v1/teams", "u1") != 0 {
		t.Fatal("unverified session reached team data")
	}
	for _, server := range []*app.App{a, b} {
		if w := do(server, "GET", teamPath("u1"), "", "", signIn(t, server, "u1")...); w.Code != 200 {
			t.Fatalf("valid local session got %d", w.Code)
		}
	}
}

func TestCORSOverrideCannotWidenTheSignInGuard(t *testing.T) {
	const extraOrigin = "http://localhost:3001"
	up := newFakeUpstream(t)
	a, err := app.New(testConfig(upstreamEnv(up)), app.Deps{AllowedOrigins: []string{testOrigin, extraOrigin}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	body := `{"email":"u1@example.invalid","password":"synthetic"}`
	for _, origin := range []string{"", extraOrigin} {
		req := httptest.NewRequest("POST", "/api/auth/sign-in", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, req)
		if w.Code != http.StatusForbidden || len(w.Result().Cookies()) != 0 {
			t.Errorf("sign-in from %q returned %d", origin, w.Code)
		}
		if origin != "" && w.Header().Get("Access-Control-Allow-Origin") != extraOrigin {
			t.Fatal("CORS override was not applied")
		}
	}
	if up.count("/auth/v1/token", "u1") != 0 {
		t.Fatal("blocked origin reached the sign-in provider")
	}
	signIn(t, a, "u1")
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
	if w := do(a, "POST", "/api/auth/recovery/verify", `{}`, "192.0.2.4:1"); w.Code != 429 {
		t.Fatalf("Close reset the recovery budget: %d", w.Code)
	}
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
	cookies := signIn(t, configured, "u1")
	if w := do(configured, "GET", teamPath("u1"), "", "", cookies...); w.Code != 200 {
		t.Fatalf("configured app: %d %s", w.Code, w.Body)
	}
	if w := do(bare, "GET", teamPath("u1"), "", "", cookies...); w.Code != 401 {
		t.Fatalf("unconfigured app: %d %s", w.Code, w.Body)
	}
	if w := do(bare, "GET", "/api/health", "", ""); w.Code != 200 {
		t.Fatalf("health needs no upstream: %d", w.Code)
	}
}

func TestEnvironmentSourceIsReadPerRequest(t *testing.T) {
	up := newFakeUpstream(t)
	setGuardEnvironment(t)
	cookies := signIn(t, newApp(t, upstreamEnv(up)), "u1")
	t.Setenv("SUPABASE_URL", "")
	t.Setenv("SUPABASE_ANON_KEY", "")
	t.Setenv("VITE_SUPABASE_ANON_KEY", "")
	a, err := app.New(config.FromOS(), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if w := do(a, "GET", teamPath("u1"), "", "", cookies...); w.Code != 401 {
		t.Fatalf("without configuration: %d", w.Code)
	}
	// Environment set after New is honoured, including the VITE alias.
	t.Setenv("SUPABASE_URL", up.server.URL)
	t.Setenv("VITE_SUPABASE_ANON_KEY", "alias-anon")
	if w := do(a, "GET", teamPath("u1"), "", "", cookies...); w.Code != 200 {
		t.Fatalf("after configuring: %d %s", w.Code, w.Body)
	}
}

func TestConcurrentUnrelatedUsersOnlyEverSendTheirOwnBearer(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	const workers = 6
	const rounds = 25
	var wg sync.WaitGroup
	for _, user := range testUsers {
		cookies := signIn(t, a, user)
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func(user string) {
				defer wg.Done()
				for i := 0; i < rounds; i++ {
					rec := do(a, "GET", teamPath(user), "", "", cookies...)
					if rec.Code != 200 {
						t.Errorf("%s: status %d %s", user, rec.Code, rec.Body)
						return
					}
					var body struct {
						Team struct {
							ID   string
							Name string
						}
					}
					if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Team.ID != teamID(user) || body.Team.Name != user {
						t.Errorf("%s saw another user's data: %s", user, rec.Body)
						return
					}
				}
			}(user)
		}
	}
	wg.Wait()
	for _, user := range testUsers {
		for _, path := range []string{"/auth/v1/user", "/rest/v1/teams", "/rest/v1/team_invites"} {
			if got := up.count(path, user); got != workers*rounds {
				t.Errorf("%s %s: got %d calls, want %d", user, path, got, workers*rounds)
			}
		}
	}
}

func TestCloseReleasesGoroutinesAndIsIdempotent(t *testing.T) {
	up := newFakeUpstream(t)
	// Warm package-level lazy goroutines (proxy env, etc.) before the baseline.
	warm := newApp(t, upstreamEnv(up))
	cookies := signIn(t, warm, "u1")
	do(warm, "GET", teamPath("u1"), "", "", cookies...)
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

	a, err := app.New(testConfig(upstreamEnv(up)), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		if w := do(a, "GET", teamPath("u1"), "", "", cookies...); w.Code != 200 {
			t.Fatalf("request %d: %d", i, w.Code)
		}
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
	a, err := app.New(testConfig(nil), app.Deps{StaticDir: dir})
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
