package httpapi_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
)

func TestSignUpRefusals(t *testing.T) {
	const rejected = `{"error":"sign_up_rejected"}`
	for _, tc := range []struct {
		name       string
		status     int
		body       string
		wantStatus int
		wantBody   string
	}{
		{"pending", 200, `{"user":{"id":"new"}}`, 400, rejected},
		{"missing user", 200, `{"access_token":"synthetic"}`, 400, rejected},
		{"duplicate", 422, `{"error_code":"user_already_exists","msg":"Address in use"}`, 400, rejected},
		{"uncoded", 400, `{"msg":"User already registered"}`, 400, rejected},
		{"other code", 400, `{"error_code":"weak_password","msg":"Password already compromised"}`, 400, rejected},
		{"outage", 503, `{"error_code":"user_already_exists"}`, 503, `{"error":"unavailable"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				w.Write([]byte(tc.body))
			}))
			defer provider.Close()
			router := httpapi.NewRouterFor(handlers.NewAPI(handlers.Deps{Config: src(map[string]string{
				"DATA_VERSION": "2", "SUPABASE_URL": provider.URL, "SUPABASE_ANON_KEY": "synthetic",
				"ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
			})}))
			r := httptest.NewRequest("POST", "/api/auth/sign-up", strings.NewReader(`{"email":"staff@example.invalid","password":"synthetic"}`))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", "https://app.example.test")
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			if w.Code != tc.wantStatus || w.Body.String() != tc.wantBody+"\n" || len(w.Result().Cookies()) != 0 {
				t.Errorf("got %d %q and %d cookies", w.Code, w.Body.String(), len(w.Result().Cookies()))
			}
		})
	}
}
