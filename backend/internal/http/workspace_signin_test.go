package httpapi_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
)

func TestWorkspaceSignInKeepsCookiesOnAccountMismatch(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"access_token":"synthetic","refresh_token":"refresh","expires_in":3600,"user":{"id":"actual"}}`))
	}))
	defer provider.Close()
	for _, version := range []string{"", "2"} {
		router := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(map[string]string{
			"DATA_VERSION": version, "SUPABASE_URL": provider.URL, "SUPABASE_ANON_KEY": "synthetic",
			"ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
		})}))
		for _, account := range []string{"different", "actual"} {
			r := httptest.NewRequest("POST", "/api/auth/sign-in", strings.NewReader(`{"email":"staff@example.invalid","password":"synthetic","expected_account_id":"`+account+`"}`))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", "https://app.example.test")
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			if account == "different" {
				if w.Code != 401 || len(w.Result().Cookies()) != 0 {
					t.Errorf("DATA_VERSION=%q accepted a different account or changed cookies, status %d", version, w.Code)
				}
			} else if w.Code != 200 || len(w.Result().Cookies()) == 0 {
				t.Errorf("DATA_VERSION=%q failed to verify the account, status %d", version, w.Code)
			}
		}
	}
}

func TestWorkspaceSignInPreservesLiveEnvelopeAndRenewsExpiredSession(t *testing.T) {
	var grants, retirements atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth/v1/token":
			fmt.Fprintf(w, `{"access_token":"grant-%d","refresh_token":"refresh","expires_in":3600,"user":{"id":"actual"}}`, grants.Add(1))
		case "/auth/v1/user":
			if r.Header.Get("Authorization") != "Bearer grant-1" {
				t.Error("unexpected session checked")
			}
			w.Write([]byte(`{"id":"actual"}`))
		case "/auth/v1/logout":
			if r.URL.Query().Get("scope") != "local" || r.Header.Get("Authorization") != "Bearer grant-2" {
				t.Error("only the temporary grant should be retired")
			}
			retirements.Add(1)
			w.WriteHeader(204)
		default:
			t.Error("unexpected provider request")
			w.WriteHeader(400)
		}
	}))
	defer provider.Close()
	now := time.Now()
	router := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{
		Now: func() time.Time { return now },
		Config: src(map[string]string{
			"DATA_VERSION": "2", "SUPABASE_URL": provider.URL, "SUPABASE_ANON_KEY": "synthetic",
			"ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
		}),
	}))
	verify := func(cookies []*http.Cookie) []*http.Cookie {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/auth/sign-in", strings.NewReader(`{"email":"staff@example.invalid","password":"synthetic","expected_account_id":"actual"}`))
		r.Header.Set("Origin", "https://app.example.test")
		r.Header.Set("Content-Type", "application/json")
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("password verification failed with %d", w.Code)
		}
		return w.Result().Cookies()
	}
	initial := verify(nil)
	if len(initial) == 0 {
		t.Fatal("missing sign-in cookies")
	}
	if len(verify(initial)) != 0 || grants.Load() != 2 || retirements.Load() != 1 {
		t.Fatal("live session was replaced or password was not checked")
	}
	now = now.Add(10 * time.Minute)
	if len(verify(initial)) == 0 || grants.Load() != 3 || retirements.Load() != 1 {
		t.Fatal("expired envelope was not renewed after verification")
	}
}
