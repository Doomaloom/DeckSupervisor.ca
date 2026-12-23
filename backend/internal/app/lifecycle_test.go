package app_test

import (
	"encoding/base64"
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
	a, err := app.New(testConfig(upstreamEnv(up)), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing-dist")})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	get := func(path string, cookies ...*http.Cookie) int {
		req, _ := http.NewRequest("GET", srv.URL+path, nil)
		for _, cookie := range cookies {
			req.AddCookie(cookie)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	cookies := signIn(t, a, "u1")
	if get("/api/health") != 200 || get(teamPath("u1"), cookies...) != 200 {
		t.Fatal("serve")
	}
	createPlannerRoom(t, a, cookies)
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

func TestNewValidatesTheSessionGuardAtStartup(t *testing.T) {
	setGuardEnvironment(t)
	for name, env := range map[string]map[string]string{
		"missing origins":      {config.EnvAllowedOrigins: ""},
		"missing session key":  {config.EnvSessionKey: ""},
		"invalid session key":  {config.EnvSessionKey: "short"},
		"retired schema":       {config.EnvDataVersion: "1"},
		"invalid idle timeout": {config.EnvSessionIdle: "unexpected"},
	} {
		t.Run(name, func(t *testing.T) {
			a, err := app.New(testConfig(env), app.Deps{AllowedOrigins: []string{testOrigin}})
			if a != nil || err == nil {
				t.Fatalf("invalid guard settings returned an app or no error")
			}
		})
	}
	// Provider settings and static assets can be supplied after construction.
	for name, tc := range map[string]struct {
		cfg  config.Source
		deps app.Deps
	}{
		"guard only":               {testConfig(nil), app.Deps{StaticDir: filepath.Join(t.TempDir(), "missing")}},
		"nil config":               {nil, app.Deps{}},
		"empty CORS override":      {testConfig(nil), app.Deps{AllowedOrigins: []string{}}},
		"unparseable port value":   {testConfig(map[string]string{"PORT": "not-a-port"}), app.Deps{}},
		"unparseable upstream url": {testConfig(map[string]string{"SUPABASE_URL": "::not a url::"}), app.Deps{}},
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

func TestCloseLeavesTheHandlerAndPlannerAvailable(t *testing.T) {
	// Close releases idle outbound connections. The caller owns the HTTP server.
	up := newFakeUpstream(t)
	a := newApp(t, upstreamEnv(up))
	cookies := signIn(t, a, "u1")
	room := createPlannerRoom(t, a, cookies)
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 {
		t.Fatalf("health after Close: %d", w.Code)
	}
	if w := do(a, "GET", room, "", "", cookies...); w.Code != 200 {
		t.Fatalf("reading room after Close: %d", w.Code)
	}
	createPlannerRoom(t, a, cookies)
}

func TestRequestInFlightWhenCloseIsCalledCompletes(t *testing.T) {
	// Current behaviour: Close does not wait for, cancel or disturb a request
	// that is already running. It finishes with its normal response.
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	up := &fakeUpstream{t: t, calls: map[string]int{}}
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/auth/v1/user") {
			once.Do(func() { close(entered) })
			<-release
		}
		up.serve(w, r)
	}))
	defer slow.Close()
	a := newApp(t, map[string]string{"SUPABASE_URL": slow.URL, "SUPABASE_ANON_KEY": anonKey})
	cookies := signIn(t, a, "u1")
	srv := httptest.NewServer(a.Handler())
	defer srv.Close()
	var released sync.Once
	unblock := func() { released.Do(func() { close(release) }) }
	defer unblock()

	type result struct {
		code int
		err  error
	}
	done := make(chan result, 1)
	go func() {
		req, _ := http.NewRequest("GET", srv.URL+teamPath("u1"), nil)
		for _, cookie := range cookies {
			req.AddCookie(cookie)
		}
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
	unblock()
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

// The provider, enrolment and recovery fixtures use these optional settings.
func validEnv(up *fakeUpstream) map[string]string {
	return map[string]string{
		"SUPABASE_URL":                   up.server.URL,
		"SUPABASE_ANON_KEY":              anonKey,
		"SUPABASE_SERVICE_ROLE_KEY":      serviceKey,
		"CUSTOM_ROSTER_PEPPER":           "pepper",
		"AUTH_RECOVERY_KEY":              base64.StdEncoding.EncodeToString(make([]byte, 32)),
		"SUPABASE_RECOVERY_REDIRECT_URL": "https://example.invalid/reset-password",
	}
}

// Optional provider settings are read by each feature on demand. The
// enrolment alias key can use the session key when its own pepper is absent.
func TestConfigurationFailureTimingPerVariable(t *testing.T) {
	up := newFakeUpstream(t)
	session := func(a *app.App) int { return do(a, "GET", "/api/auth/session", "", "").Code }
	cookies := signIn(t, newApp(t, upstreamEnv(up)), "u1")
	roster := func(a *app.App) int {
		return do(a, "POST", "/api/classes/"+classID("u1")+"/enrolments/match", enrolmentRequest, "", cookies...).Code
	}
	recovery := func(a *app.App) int {
		return do(a, "POST", "/api/auth/recovery/request", `{"email":"a@example.invalid"}`, "192.0.2.20:1").Code
	}
	rows := []struct {
		name                        string
		drop                        string
		probe                       func(*app.App) int
		withSetting, withoutSetting int
	}{
		{"SUPABASE_URL (auth)", "SUPABASE_URL", session, 401, 500},
		{"SUPABASE_ANON_KEY (auth)", "SUPABASE_ANON_KEY", session, 401, 500},
		{"SUPABASE_URL (matching)", "SUPABASE_URL", roster, 200, 401},
		{"SUPABASE_SERVICE_ROLE_KEY (matching)", "SUPABASE_SERVICE_ROLE_KEY", roster, 200, 503},
		{"CUSTOM_ROSTER_PEPPER (session key fallback)", "CUSTOM_ROSTER_PEPPER", roster, 200, 200},
		{"AUTH_RECOVERY_KEY (recovery request)", "AUTH_RECOVERY_KEY", recovery, 200, 503},
		{"SUPABASE_RECOVERY_REDIRECT_URL (recovery request)", "SUPABASE_RECOVERY_REDIRECT_URL", recovery, 200, 503},
		{"SUPABASE_URL (recovery request)", "SUPABASE_URL", recovery, 200, 503},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			full := newApp(t, validEnv(up))
			if got := row.probe(full); got != row.withSetting {
				t.Fatalf("with the variable: %d, want %d", got, row.withSetting)
			}
			env := validEnv(up)
			delete(env, row.drop)
			a, err := app.New(testConfig(env), app.Deps{})
			if err != nil {
				t.Fatalf("construction must not fail without %v: %v", row.drop, err)
			}
			defer a.Close()
			if w := do(a, "GET", "/api/health", "", ""); w.Code != 200 {
				t.Fatalf("health without the variable: %d", w.Code)
			}
			if got := row.probe(a); got != row.withoutSetting {
				t.Fatalf("first use without the variable: %d, want %d", got, row.withoutSetting)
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
		if got := roster(newApp(t, env)); got != 200 {
			t.Fatalf("SUPABASE_SERVICE_KEY alias: %d", got)
		}
		env = validEnv(up)
		env["SUPABASE_SERVICE_ROLE_KEY"] = "anon-test" // a publishable key is not a service key
		if got := roster(newApp(t, env)); got != 503 {
			t.Fatalf("non-service key accepted: %d", got)
		}
	})
	t.Run("variables read per request, not at construction", func(t *testing.T) {
		env := map[string]string{config.EnvAllowedOrigins: testOrigin, config.EnvSessionKey: testEnvelopeKey}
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

// The static fallback uses http.FileServer, including directory listings.
func TestCurrentBehaviourStaticDirectoryIsListed(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := writeFile(filepath.Join(dir, "assets", "app-abc123.js"), "console.log(1)"); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(testConfig(nil), app.Deps{StaticDir: dir})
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
