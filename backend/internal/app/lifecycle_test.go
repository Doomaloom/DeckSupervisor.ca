package app_test

// Lifecycle facts of the current App, pinned as they are today. Where a fact is
// an operational gap rather than a design choice it is marked
// "current behaviour, operational change pending owner decision"; see
// docs/swimming-rebuild/backend/b2-operational-changes.md.

import (
	"encoding/base64"
	"encoding/json"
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

// moduleGoroutines lists the stacks of goroutines (other than the caller and
// test runners) that have a frame in a non-test package of this module.
func moduleGoroutines() []string {
	buf := make([]byte, 1<<22)
	buf = buf[:runtime.Stack(buf, true)]
	var out []string
	for i, stack := range strings.Split(string(buf), "\n\n") {
		if i == 0 || strings.Contains(stack, "testing.tRunner") || strings.Contains(stack, "testing.(*T)") {
			continue
		}
		for _, line := range strings.Split(stack, "\n") {
			if strings.HasPrefix(line, "cob-aquatics/") && !strings.Contains(strings.SplitN(line, "(", 2)[0], "_test.") {
				out = append(out, stack)
				break
			}
		}
	}
	return out
}

func settledModuleGoroutines(t *testing.T) []string {
	t.Helper()
	var g []string
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if g = moduleGoroutines(); len(g) == 0 {
			return nil
		}
	}
	return g
}

func TestConstructServeCloseLeavesNoModuleGoroutines(t *testing.T) {
	if g := settledModuleGoroutines(t); len(g) != 0 {
		t.Fatalf("goroutines of this module before the test: %v", g)
	}
	up := newFakeUpstream(t)
	a, err := app.New(config.FromLookup(lookupFor(upstreamEnv(up))), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	get := func(path, cookie string) int {
		req, _ := http.NewRequest("GET", srv.URL+path, nil)
		if cookie != "" {
			req.AddCookie(signedIn(cookie))
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if get("/api/health", "") != 200 || get("/api/teams/team-u1/details", "u1") != 200 {
		t.Fatal("serve")
	}
	// Populate every process-scoped store so Close has something to release.
	do(a, "POST", "/api/planner-shares", plannerBody, "192.0.2.10:1")
	do(a, "POST", "/api/device-shares", devicePayload, "192.0.2.10:1", signedIn("u1"))
	srv.Close()
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if g := settledModuleGoroutines(t); len(g) != 0 {
		t.Fatalf("goroutines of this module after Close:\n%s", strings.Join(g, "\n\n"))
	}
}

func TestNewNeverFails(t *testing.T) {
	// Nothing is validated at construction: no variable, no directory, no
	// origin list. (Construction cannot fail half-way, so there is no
	// partially built App to close.)
	for name, tc := range map[string]struct {
		cfg  config.Source
		deps app.Deps
	}{
		"empty environment":        {config.FromLookup(lookupFor(nil)), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing")}},
		"nil config":               {nil, app.Deps{}},
		"empty origin list":        {config.FromLookup(lookupFor(nil)), app.Deps{AllowedOrigins: []string{}}},
		"unparseable port value":   {config.FromLookup(lookupFor(map[string]string{"PORT": "not-a-port"})), app.Deps{}},
		"unparseable upstream url": {config.FromLookup(lookupFor(map[string]string{"SUPABASE_URL": "::not a url::"})), app.Deps{}},
	} {
		a, err := app.New(tc.cfg, tc.deps)
		if err != nil || a == nil {
			t.Fatalf("%s: %v", name, err)
		}
		if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 {
			t.Fatalf("%s: health %d", name, w.Code)
		}
		_ = a.Close()
	}
}

func TestCloseOnANilAppPanics(t *testing.T) {
	// Current behaviour: only an App returned by New can be closed. A nil App
	// is not guarded.
	defer func() {
		if recover() == nil {
			t.Fatal("Close on a nil *App is expected to panic today")
		}
	}()
	var a *app.App
	_ = a.Close()
}

func TestStillServesAfterClose(t *testing.T) {
	// Current behaviour: Close releases stores and idle connections; it does
	// not stop the handler. A request after Close is served normally.
	a := newApp(t, nil)
	_ = a.Close()
	if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 {
		t.Fatalf("health after Close: %d", w.Code)
	}
	if w := do(a, "POST", "/api/planner-shares", plannerBody, "192.0.2.11:1"); w.Code != 200 {
		t.Fatalf("a planner share can still be created after Close: %d %s", w.Code, w.Body)
	}
}

func TestStoresAreReleasedByCloseAndFreshInANewApp(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	const client = "192.0.2.12:1"

	// Planner room.
	w := do(a, "POST", "/api/planner-shares", plannerBody, client)
	if w.Code != 200 {
		t.Fatalf("planner create: %d", w.Code)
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
	room := "/api/planner-shares/" + created.Session.Code + "?participantId=" + created.ParticipantID
	if w := do(a, "GET", room, "", client); w.Code != 200 {
		t.Fatalf("planner get before Close: %d %s", w.Code, w.Body)
	}

	// Redeem budget: 20 attempts per client address, the 21st is throttled.
	for i := 1; i <= 20; i++ {
		if w := do(a, "POST", "/api/device-shares/redeem", `{"code":"nope"}`, client); w.Code != 404 {
			t.Fatalf("redeem attempt %d: %d", i, w.Code)
		}
	}
	if w := do(a, "POST", "/api/device-shares/redeem", `{"code":"nope"}`, client); w.Code != 429 {
		t.Fatalf("21st redeem attempt: %d", w.Code)
	}
	// Recovery limiter: 10 calls per address.
	for i := 1; i <= 10; i++ {
		do(a, "POST", "/api/auth/recovery/verify", `{}`, client)
	}
	if w := do(a, "POST", "/api/auth/recovery/verify", `{}`, client); w.Code != 429 {
		t.Fatalf("recovery limiter: %d", w.Code)
	}

	_ = a.Close()

	if w := do(a, "GET", room, "", client); w.Code != 404 {
		t.Fatalf("planner room must be gone after Close: %d", w.Code)
	}
	// Current behaviour: Close drops rooms but does not clear the two rate
	// limit tables; the throttled address stays throttled on the closed App.
	if w := do(a, "POST", "/api/device-shares/redeem", `{"code":"nope"}`, client); w.Code != 429 {
		t.Fatalf("redeem budget after Close: %d", w.Code)
	}
	if w := do(a, "POST", "/api/auth/recovery/verify", `{}`, client); w.Code != 429 {
		t.Fatalf("recovery limiter after Close: %d", w.Code)
	}

	// A new App starts with all of it empty.
	b := newApp(t, upstreamEnv(up))
	if w := do(b, "GET", room, "", client); w.Code != 404 {
		t.Fatalf("new App knows the old room: %d", w.Code)
	}
	if w := do(b, "POST", "/api/device-shares/redeem", `{"code":"nope"}`, client); w.Code != 404 {
		t.Fatalf("new App redeem budget: %d", w.Code)
	}
	if w := do(b, "POST", "/api/auth/recovery/verify", `{}`, client); w.Code != 400 {
		t.Fatalf("new App recovery limiter: %d", w.Code)
	}
}

func TestRequestInFlightWhenCloseIsCalledCompletes(t *testing.T) {
	// Current behaviour: Close does not wait for, cancel or disturb a request
	// that is already running. It finishes with its normal response.
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/auth/v1/user") {
			once.Do(func() { close(entered) })
			<-release
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"u1","email":"u1@example.invalid"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/rest/v1/team_members" {
			_, _ = w.Write([]byte(`[{"user_id":"u1","role":"owner"}]`))
			return
		}
		_, _ = w.Write([]byte(`[]`))
	}))
	defer slow.Close()
	a := newApp(t, map[string]string{"SUPABASE_URL": slow.URL, "SUPABASE_ANON_KEY": "anon-test"})
	srv := httptest.NewServer(a.Handler())
	defer srv.Close()

	type result struct {
		code int
		err  error
	}
	done := make(chan result, 1)
	go func() {
		req, _ := http.NewRequest("GET", srv.URL+"/api/teams/team-u1/details", nil)
		req.AddCookie(signedIn("u1"))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			done <- result{err: err}
			return
		}
		resp.Body.Close()
		done <- result{code: resp.StatusCode}
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("request never reached the upstream")
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	close(release)
	select {
	case r := <-done:
		if r.err != nil || r.code != 200 {
			t.Fatalf("in-flight request after Close: %d %v", r.code, r.err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("in-flight request did not finish")
	}
	if snap := a.Metrics(); len(snap.InFlight) != 0 {
		t.Fatalf("in-flight gauge after completion: %+v", snap.InFlight)
	}
}

// validEnv has every variable some feature reads.
func validEnv(up *fakeUpstream) map[string]string {
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"role":"service_role"}`))
	return map[string]string{
		"SUPABASE_URL":                   up.server.URL,
		"SUPABASE_ANON_KEY":              "anon-test",
		"SUPABASE_SERVICE_ROLE_KEY":      "e30." + payload + ".sig",
		"CUSTOM_ROSTER_PEPPER":           "pepper",
		"AUTH_RECOVERY_KEY":              base64.StdEncoding.EncodeToString(make([]byte, 32)),
		"SUPABASE_RECOVERY_REDIRECT_URL": "https://example.invalid/reset-password",
	}
}

// TestConfigurationFailureTimingPerVariable pins, per variable, that
// construction succeeds without it and which route fails, with which status,
// when the feature that needs it is first used. With the variable present the
// same request reaches the next stage (the status in "ok").
func TestConfigurationFailureTimingPerVariable(t *testing.T) {
	up := newFakeUpstream(t)
	session := func(a *app.App) int { return do(a, "GET", "/api/auth/session", "", "").Code }
	roster := func(a *app.App) int { return do(a, "POST", "/api/custom-rosters", `{}`, "").Code }
	recovery := func(a *app.App) int {
		return do(a, "POST", "/api/auth/recovery/request", `{"email":"a@example.invalid"}`, "192.0.2.20:1").Code
	}
	rows := []struct {
		name    string
		drop    []string
		probe   func(*app.App) int
		ok, bad int
	}{
		{"SUPABASE_URL (auth)", []string{"SUPABASE_URL"}, session, 401, 500},
		{"SUPABASE_ANON_KEY (auth)", []string{"SUPABASE_ANON_KEY"}, session, 401, 500},
		{"SUPABASE_URL (custom rosters)", []string{"SUPABASE_URL"}, roster, 401, 500},
		{"SUPABASE_SERVICE_ROLE_KEY (custom rosters)", []string{"SUPABASE_SERVICE_ROLE_KEY"}, roster, 401, 500},
		{"CUSTOM_ROSTER_PEPPER (custom rosters)", []string{"CUSTOM_ROSTER_PEPPER"}, roster, 401, 500},
		{"AUTH_RECOVERY_KEY (recovery request)", []string{"AUTH_RECOVERY_KEY"}, recovery, 200, 503},
		{"SUPABASE_RECOVERY_REDIRECT_URL (recovery request)", []string{"SUPABASE_RECOVERY_REDIRECT_URL"}, recovery, 200, 503},
		{"SUPABASE_URL (recovery request)", []string{"SUPABASE_URL"}, recovery, 200, 503},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			full := newApp(t, validEnv(up))
			if got := row.probe(full); got != row.ok {
				t.Fatalf("with the variable: %d, want %d", got, row.ok)
			}
			env := validEnv(up)
			for _, k := range row.drop {
				delete(env, k)
			}
			a, err := app.New(config.FromLookup(lookupFor(env)), app.Deps{})
			if err != nil {
				t.Fatalf("construction must not fail without %v: %v", row.drop, err)
			}
			defer a.Close()
			if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 {
				t.Fatalf("health without the variable: %d", w.Code)
			}
			if got := row.probe(a); got != row.bad {
				t.Fatalf("first use without the variable: %d, want %d", got, row.bad)
			}
		})
	}
	t.Run("aliases and rejected keys", func(t *testing.T) {
		env := validEnv(up)
		delete(env, "SUPABASE_ANON_KEY")
		env["VITE_SUPABASE_ANON_KEY"] = "anon-alias"
		if got := session(newApp(t, env)); got != 401 {
			t.Fatalf("VITE_SUPABASE_ANON_KEY alias: %d", got)
		}
		env = validEnv(up)
		env["SUPABASE_SERVICE_KEY"], env["SUPABASE_SERVICE_ROLE_KEY"] = env["SUPABASE_SERVICE_ROLE_KEY"], ""
		if got := roster(newApp(t, env)); got != 401 {
			t.Fatalf("SUPABASE_SERVICE_KEY alias: %d", got)
		}
		env = validEnv(up)
		env["SUPABASE_SERVICE_ROLE_KEY"] = "anon-test" // a publishable key is not a service key
		if got := roster(newApp(t, env)); got != 500 {
			t.Fatalf("non-service key accepted: %d", got)
		}
	})
	t.Run("variables read per request, not at construction", func(t *testing.T) {
		env := map[string]string{}
		var mu sync.Mutex
		a, err := app.New(config.FromLookup(func(k string) (string, bool) {
			mu.Lock()
			defer mu.Unlock()
			v, ok := env[k]
			return v, ok
		}), app.Deps{})
		if err != nil {
			t.Fatal(err)
		}
		defer a.Close()
		if got := session(a); got != 500 {
			t.Fatalf("before configuration: %d", got)
		}
		mu.Lock()
		for k, v := range validEnv(up) {
			env[k] = v
		}
		mu.Unlock()
		if got := session(a); got != 401 {
			t.Fatalf("after configuration appears: %d", got)
		}
	})
}

// current behaviour, operational change pending owner decision: the static
// fallback is a plain http.FileServer, so a directory is listed. No contract
// golden covers a served file (the suite has no frontend/dist), so this pins it.
func TestCurrentBehaviourStaticDirectoryIsListed(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := writeFile(filepath.Join(dir, "assets", "app-abc123.js"), "console.log(1)"); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(config.FromLookup(lookupFor(nil)), app.Deps{StaticDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	w := do(a, "GET", "/assets/", "", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "app-abc123.js") || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("directory listing: %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Body)
	}
	if w := do(a, "GET", "/assets/app-abc123.js", "", ""); w.Code != 200 || w.Header().Get("Last-Modified") == "" || w.Header().Get("Cache-Control") != "" {
		t.Fatalf("file: %d %v", w.Code, w.Header())
	}
}
