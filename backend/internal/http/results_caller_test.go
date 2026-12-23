package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const testUser = "00000000-0000-0000-0000-000000000002"

func resultsServer(t *testing.T, upstream http.HandlerFunc) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer user-access-token" {
			t.Errorf("request did not forward caller token: %s", r.URL.Path)
		}
		if r.Header.Get("apikey") != "anon-key" {
			t.Error("request did not use the anon API key")
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			io.WriteString(w, `{"id":"`+testUser+`","email":"qa@example.invalid"}`)
			return
		}
		upstream(w, r)
	}))
	t.Cleanup(server.Close)
	t.Setenv("SUPABASE_URL", server.URL)
	t.Setenv("SUPABASE_ANON_KEY", "anon-key")
	t.Setenv("SUPABASE_SERVICE_ROLE_KEY", "must-not-be-used")
}

func resultsRequest(method, path, body string, signedIn bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if signedIn {
		r.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "user-access-token"})
	}
	w := httptest.NewRecorder()
	sharedRouter.ServeHTTP(w, r)
	return w
}
