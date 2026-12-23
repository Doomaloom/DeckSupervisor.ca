package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRegistryReadVerifiesTheCallerOnce(t *testing.T) {
	verifications := resultsServer(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "{}")
	})
	response := resultsRequest(http.MethodGet, "/api/sessions/session-a/result-identities", "", true)
	if response.Code != http.StatusOK || verifications.Load() != 1 {
		t.Fatalf("status %d after %d authentication requests", response.Code, verifications.Load())
	}
}

func TestResultsWebsiteUsesCallerAndIndependentOperationRPCs(t *testing.T) {
	calls := 0
	resultsServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/result_apply" {
			t.Fatalf("unexpected RPC %s", r.URL.Path)
		}
		var b struct {
			Session string         `json:"p_session"`
			Op      map[string]any `json:"op"`
			Token   string         `json:"p_token"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		if b.Session != "session-a" || b.Token != "" {
			t.Fatalf("incorrect caller scope: %#v", b)
		}
		calls++
		if calls == 2 {
			w.WriteHeader(403)
			io.WriteString(w, `{"message":"DO-NOT-RETURN-DB-TEXT"}`)
			return
		}
		io.WriteString(w, `{"operationId":"one","status":"accepted","revision":1}`)
	})
	w := resultsRequest("POST", "/api/sessions/session-a/results", `{"schemaVersion":1,"operations":[{"operationId":"one","sessionId":"session-a"},{"operationId":"two","sessionId":"other"}]}`, true)
	if w.Code != 200 || calls != 2 || !strings.Contains(w.Body.String(), `"status":"rejected"`) || strings.Contains(w.Body.String(), "DO-NOT") {
		t.Fatalf("%d %s calls=%d", w.Code, w.Body, calls)
	}
}
func TestResultsAuthenticationAndBodyValidation(t *testing.T) {
	for _, path := range []string{"/api/sessions/s/result-identities", "/api/sessions/s/result-classes", "/api/sessions/s/results", "/api/sessions/s/result-grants", "/api/device-results"} {
		if w := resultsRequest("GET", path, "", false); w.Code != 401 {
			t.Fatalf("guest %s: %d", path, w.Code)
		}
	}
	for _, body := range []string{`{"schemaVersion":1,"operations":[]}`, `{"schemaVersion":1,"operations":[{}],"name":"no"}`, `{"schemaVersion":1,"operations":[{}]} {}`} {
		if w := resultsRequest("POST", "/api/sessions/s/results", body, false); w.Code != 400 {
			t.Fatalf("invalid body: %d", w.Code)
		}
	}
}
func TestResultsDeviceUsesOnlyServiceClientAndSeparateToken(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("apikey") != "sb_secret_results_test" {
			t.Fatal("device request did not use service client")
		}
		if r.URL.Path != "/rest/v1/rpc/result_snapshot" {
			t.Fatalf("unexpected request %s", r.URL.Path)
		}
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		if b["p_token"] != strings.Repeat("a", 64) {
			t.Fatal("missing raw credential for server hash check")
		}
		io.WriteString(w, `{"schemaVersion":1,"records":[],"conflicts":[],"history":[]}`)
	}))
	defer upstream.Close()
	t.Setenv("SUPABASE_URL", upstream.URL)
	t.Setenv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_results_test")
	r := httptest.NewRequest("GET", "/api/device-results", nil)
	r.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 64))
	w := httptest.NewRecorder()
	sharedRouter.ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store, private" {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

func TestResultsUploadOutageIsReportedAsUnavailableNotUnauthorized(t *testing.T) {
	resultsServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(503)
		io.WriteString(w, `{"message":"DO-NOT-RETURN-DB-TEXT"}`)
	})
	w := resultsRequest("POST", "/api/sessions/session-a/results", `{"schemaVersion":1,"operations":[{"operationId":"one","sessionId":"session-a"}]}`, true)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"reason":"temporarily_unavailable"`) || strings.Contains(w.Body.String(), "DO-NOT") {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

// A rejected device grant must never produce an accepted upload receipt, even
// though the tablet protocol returns per-operation failures in an HTTP 200.
func TestDeviceResultsRejectedGrantIsNotAcknowledged(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"message":"private database detail"}`)
	}))
	defer upstream.Close()
	t.Setenv("SUPABASE_URL", upstream.URL)
	t.Setenv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_results_test")
	for _, tc := range []struct {
		method, path, body string
		status             int
	}{
		{"GET", "/api/device-results", "", http.StatusForbidden},
		{"POST", "/api/device-results/upload", `{"schemaVersion":1,"operations":[{"sessionId":"20000000-0000-0000-0000-000000000001","operationId":"synthetic"}]}`, http.StatusOK},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		r.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 64))
		w := httptest.NewRecorder()
		sharedRouter.ServeHTTP(w, r)
		if w.Code != tc.status || strings.Contains(w.Body.String(), "private database detail") {
			t.Fatalf("%s: %d %s", tc.path, w.Code, w.Body)
		}
		if tc.method == "POST" && (!strings.Contains(w.Body.String(), `"status":"rejected"`) || strings.Contains(w.Body.String(), `"status":"accepted"`)) {
			t.Fatalf("grant refusal acknowledged: %s", w.Body)
		}
	}
}
