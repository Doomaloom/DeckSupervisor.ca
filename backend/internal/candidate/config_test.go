package candidate

import (
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cob-aquatics/internal/config"
)

const (
	routeCount  = 180
	testOrigin  = "http://localhost:3000"
	lookupPath  = "/api/accounts/lookup"
	lookupQuery = "?purpose=team_invite&context=00000000-0000-4000-8000-000000000003&email=lookup%40example.invalid"
	searchPath  = "/api/staff/search"
)

// All test instances have isolated settings. Never consult a developer's
// environment or point a test client at a hosted provider.
func testSettings(t *testing.T, overrides map[string]string) map[string]string {
	t.Helper()
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		t.Fatal(err)
	}
	settings := map[string]string{
		config.EnvPort:           "0",
		config.EnvAllowedOrigins: testOrigin,
		config.EnvSessionKey:     base64.StdEncoding.EncodeToString(key),
	}
	for name, value := range overrides {
		settings[name] = value
	}
	return settings
}

func testConfig(t *testing.T, overrides map[string]string) config.Source {
	t.Helper()
	settings := testSettings(t, overrides)
	return config.FromLookup(func(name string) (string, bool) {
		value, ok := settings[name]
		return value, ok
	})
}

func processEnv(t *testing.T, overrides map[string]string) []string {
	t.Helper()
	var env []string
	for name, value := range testSettings(t, overrides) {
		env = append(env, name+"="+value)
	}
	return env
}

// Both lookup routes share an account limit. One successful lookup consumes
// the single slot, so a second route can verify whether it sees that state.
func lookupProvider(t *testing.T) map[string]string {
	t.Helper()
	const user = `{"id":"00000000-0000-4000-8000-000000000001"}`
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/token" {
			w.Write([]byte(`{"access_token":"synthetic","refresh_token":"refresh","expires_in":3600,"user":` + user + `}`))
			return
		}
		if r.Header.Get("Authorization") != "Bearer synthetic" {
			t.Error("expected a signed-in caller")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/auth/v1/user":
			w.Write([]byte(user))
		case "/rest/v1/rpc/lookup_account":
			w.Write([]byte(`[{"account_id":"00000000-0000-4000-8000-000000000002","display_name":"Synthetic teammate"}]`))
		default:
			t.Errorf("unexpected upstream request to %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(provider.Close)
	return map[string]string{
		config.EnvSupabaseURL:     provider.URL,
		config.EnvSupabaseAnonKey: "synthetic-anon",
		config.EnvLookupPerMinute: "1",
	}
}

func signIn(t *testing.T, base string) http.Header {
	t.Helper()
	login := do(t, base, request{Method: "POST", Path: "/api/auth/sign-in",
		Header: http.Header{"Origin": {testOrigin}, "Content-Type": {"application/json"}},
		Body:   []byte(`{"email":"tester@example.invalid","password":"synthetic"}`),
	})
	if login.Status != http.StatusOK || len(login.Cookies) == 0 {
		t.Fatalf("sign-in returned %d with %d cookies", login.Status, len(login.Cookies))
	}
	var cookies []string
	for _, c := range login.Cookies {
		pair, _, _ := strings.Cut(c, ";")
		cookies = append(cookies, pair)
	}
	return http.Header{"Cookie": {strings.Join(cookies, "; ")}}
}

func checkLookup(t *testing.T, base string, headers http.Header) {
	t.Helper()
	reply := do(t, base, request{Method: "GET", Path: lookupPath + lookupQuery, Header: headers})
	if reply.Status != http.StatusOK || !strings.Contains(string(reply.Body), "Synthetic teammate") {
		t.Fatalf("expected lookup result, got status %d", reply.Status)
	}
}

func checkSearchLimit(t *testing.T, base string, headers http.Header) {
	t.Helper()
	reply := do(t, base, request{Method: "GET", Path: searchPath, Header: headers})
	if reply.Status != http.StatusTooManyRequests || reply.Header.Get("Retry-After") == "" {
		t.Fatalf("expected shared rate limit, got status %d", reply.Status)
	}
}
