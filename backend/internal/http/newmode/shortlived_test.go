package newmode

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

const (
	slHTTPAcc     = "00000000-0000-4000-8000-000000000401"
	slHTTPRecip   = "00000000-0000-4000-8000-000000000402"
	slHTTPSess    = "00000000-0000-4000-8000-000000000411"
	slHTTPCls     = "00000000-0000-4000-8000-000000000421"
	slHTTPKeyRef  = "00000000-0000-4000-8000-000000000431"
	slHTTPHandoff = "00000000-0000-4000-8000-000000000441"
)

func mountShortLivedServer(t *testing.T, now time.Time, handler http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+slHTTPAcc+`","email":"user@example.invalid"}`)
			return
		}
		handler(w, r)
	}))
	t.Cleanup(upstream.Close)

	api := handlers.NewAPI(handlers.Deps{
		Config: config.FromLookup(func(k string) (string, bool) {
			v, ok := map[string]string{
				"SUPABASE_URL":      upstream.URL,
				"SUPABASE_ANON_KEY": "anon-key",
			}[k]
			return v, ok
		}),
		Now: func() time.Time { return now },
	})
	s := &server{api: api}
	r := mux.NewRouter()
	s.registerShortLived(r)
	return r
}

func doShortLivedReq(r *mux.Router, method, path, body string, signedIn bool) *httptest.ResponseRecorder {
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if signedIn {
		req.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "tok"})
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestShortLivedAuthAndStrictDecode(t *testing.T) {
	now := time.Date(2026, 12, 15, 13, 0, 0, 0, time.UTC)
	r := mountShortLivedServer(t, now, func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("bad request should not reach upstream: %s %s", r.Method, r.URL.Path)
	})

	for _, tc := range []struct{ method, path string }{
		{"POST", "/api/workspace-keys"},
		{"POST", "/api/workspace-keys/rosters"},
		{"POST", "/api/workspace-keys/" + slHTTPSess + "/release"},
		{"POST", "/api/workspace-keys/revoke"},
		{"POST", "/api/handoffs"},
		{"PUT", "/api/handoffs/" + slHTTPHandoff + "/content"},
		{"POST", "/api/handoffs/claim"},
		{"GET", "/api/handoffs/" + slHTTPHandoff + "/content"},
		{"POST", "/api/handoffs/" + slHTTPHandoff + "/cancel"},
		{"GET", "/api/handoffs/" + slHTTPHandoff},
	} {
		w := doShortLivedReq(r, tc.method, tc.path, "", false)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s unauth = %d (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}

	ref := strings.Repeat("c", 64)
	tooLargeB64 := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{9}, 1048577))
	badRequests := []struct{ method, path, body string }{
		{"POST", "/api/workspace-keys", "null"},
		{"POST", "/api/workspace-keys/rosters", "null"},
		{"POST", "/api/workspace-keys/rosters", `{"account_id":"` + slHTTPAcc + `","work_ids":["` + slHTTPCls + `","` + slHTTPCls + `"]}`},
		{"POST", "/api/workspace-keys/rosters", `{"account_id":"` + slHTTPAcc + `","work_ids":["` + slHTTPCls + `"],"kind":"pending_edits"}`},
		{"POST", "/api/workspace-keys", `{"kind":"roster","session_id":"` + slHTTPSess + `","extra":1}`},
		{"POST", "/api/workspace-keys", `{"kind":"other","session_id":"` + slHTTPSess + `"}`},
		{"POST", "/api/workspace-keys/" + slHTTPSess + "/release", "null"},
		{"POST", "/api/workspace-keys/" + slHTTPSess + "/release", `{"kind":"roster","extra":true}`},
		{"POST", "/api/workspace-keys/bad/release", `{"kind":"roster"}`},
		{"POST", "/api/workspace-keys/revoke", "null"},
		{"POST", "/api/workspace-keys/revoke", `{"reason":"nope"}`},
		{"POST", "/api/handoffs", "null"},
		{"POST", "/api/handoffs", `{"session_id":"` + slHTTPSess + `","class_ids":["` + slHTTPCls + `"],"recipient_account_id":"` + slHTTPRecip + `","field_scope":"all"}`},
		{"POST", "/api/handoffs", `{"session_id":"` + slHTTPSess + `","class_ids":["` + slHTTPCls + `"],"recipient_account_id":"` + slHTTPRecip + `","names":["x"]}`},
		{"PUT", "/api/handoffs/" + slHTTPHandoff + "/content", "null"},
		{"PUT", "/api/handoffs/" + slHTTPHandoff + "/content", `{"ciphertext":""}`},
		{"PUT", "/api/handoffs/" + slHTTPHandoff + "/content", `{"ciphertext":"` + tooLargeB64 + `"}`},
		{"POST", "/api/handoffs/claim", "null"},
		{"POST", "/api/handoffs/claim", `{"ref":"not-hex"}`},
		{"POST", "/api/handoffs/claim", `{"ref":"` + ref + `","extra":1}`},
		{"POST", "/api/handoffs/" + slHTTPHandoff + "/cancel", "null"},
		{"POST", "/api/handoffs/" + slHTTPHandoff + "/cancel", `{"extra":1}`},
		{"GET", "/api/handoffs/bad", ""},
	}
	for i, tc := range badRequests {
		w := doShortLivedReq(r, tc.method, tc.path, tc.body, true)
		if w.Code != http.StatusBadRequest {
			t.Errorf("bad[%d] %s %s = %d (%s)", i, tc.method, tc.path, w.Code, w.Body.String())
		}
	}
}

func TestShortLivedFlowsAndNoStoreHeaders(t *testing.T) {
	now := time.Date(2026, 12, 15, 13, 10, 0, 0, time.UTC)
	rawKey := bytes.Repeat([]byte{0x11}, 32)
	keyHexJSON := `\\x` + hex.EncodeToString(rawKey)
	keyB64 := base64.StdEncoding.EncodeToString(rawKey)
	ctRaw := []byte("encrypted-payload")
	ctHex := `\x` + hex.EncodeToString(ctRaw)
	ctHexJSON := `\\x` + hex.EncodeToString(ctRaw)
	ctB64 := base64.StdEncoding.EncodeToString(ctRaw)
	ref := strings.Repeat("d", 64)
	foundHandoff := true

	r := mountShortLivedServer(t, now, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/rpc/issue_workspace_key", "/rest/v1/rpc/release_workspace_key":
			_, _ = io.WriteString(w, `[{"key_ref":"`+slHTTPKeyRef+`","material":"`+keyHexJSON+`","expires_at":"2026-12-15T20:00:00Z"}]`)
		case "/rest/v1/rpc/revoke_workspace_keys":
			_, _ = io.WriteString(w, `1`)
		case "/rest/v1/rpc/prepare_handoff":
			_, _ = io.WriteString(w, `[{"handoff_id":"`+slHTTPHandoff+`","ref":"`+ref+`","expires_at":"2026-12-15T13:15:00Z"}]`)
		case "/rest/v1/rpc/issue_handoff_key":
			_, _ = io.WriteString(w, `"`+keyHexJSON+`"`)
		case "/rest/v1/rpc/store_handoff_content":
			var args map[string]any
			_ = json.NewDecoder(r.Body).Decode(&args)
			if args["p_ciphertext"] != ctHex {
				t.Fatalf("p_ciphertext = %v, want %q", args["p_ciphertext"], ctHex)
			}
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/rpc/claim_handoff":
			_, _ = io.WriteString(w, `[{"handoff_id":"`+slHTTPHandoff+`","content_key":"`+keyHexJSON+`","expires_at":"2026-12-15T13:15:00Z"}]`)
		case "/rest/v1/rpc/read_handoff_content":
			_, _ = io.WriteString(w, `"`+ctHexJSON+`"`)
		case "/rest/v1/rpc/cancel_handoff":
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/handoffs":
			if !foundHandoff {
				_, _ = io.WriteString(w, `[]`)
				return
			}
			_, _ = io.WriteString(w, `[{"id":"`+slHTTPHandoff+`","session_id":"`+slHTTPSess+`","created_at":"2026-12-15T13:00:00Z","expires_at":"2026-12-15T13:15:00Z","content_stored_at":"2026-12-15T13:01:00Z","claimed_at":"2026-12-15T13:05:00Z","revoked_at":null}]`)
		case "/rest/v1/handoff_classes":
			_, _ = io.WriteString(w, `[{"class_id":"`+slHTTPCls+`"}]`)
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	})

	for _, tc := range []struct {
		method, path, body string
		wantStatus         int
		wantSubstr         string
		noStore            bool
	}{
		{"POST", "/api/workspace-keys", `{"kind":"roster","session_id":"` + slHTTPSess + `"}`, 200, keyB64, true},
		{"POST", "/api/workspace-keys/" + slHTTPSess + "/release", `{"kind":"roster"}`, 200, keyB64, true},
		{"POST", "/api/workspace-keys/revoke", `{"reason":"sign_out"}`, 200, `"revoked":1`, false},
		{"POST", "/api/handoffs", `{"session_id":"` + slHTTPSess + `","class_ids":["` + slHTTPCls + `"],"recipient_account_id":"` + slHTTPRecip + `","field_scope":"roster_names"}`, 201, keyB64, true},
		{"PUT", "/api/handoffs/" + slHTTPHandoff + "/content", `{"ciphertext":"` + ctB64 + `"}`, 204, "", false},
		{"POST", "/api/handoffs/claim", `{"ref":"` + ref + `"}`, 200, keyB64, true},
		{"GET", "/api/handoffs/" + slHTTPHandoff + "/content", "", 200, ctB64, true},
		{"POST", "/api/handoffs/" + slHTTPHandoff + "/cancel", `{}`, 204, "", false},
		{"POST", "/api/handoffs/" + slHTTPHandoff + "/cancel", "", 204, "", false},
		{"GET", "/api/handoffs/" + slHTTPHandoff, "", 200, `"status":"claimed"`, true},
	} {
		w := doShortLivedReq(r, tc.method, tc.path, tc.body, true)
		if w.Code != tc.wantStatus {
			t.Fatalf("%s %s = %d (want %d): %s", tc.method, tc.path, w.Code, tc.wantStatus, w.Body.String())
		}
		if tc.wantSubstr != "" && !strings.Contains(w.Body.String(), tc.wantSubstr) {
			t.Fatalf("%s %s body %q missing %q", tc.method, tc.path, w.Body.String(), tc.wantSubstr)
		}
		if tc.noStore && w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s Cache-Control = %q, want no-store", tc.method, tc.path, w.Header().Get("Cache-Control"))
		}
	}

	foundHandoff = false
	if w := doShortLivedReq(r, "GET", "/api/handoffs/"+slHTTPHandoff, "", true); w.Code != http.StatusNotFound {
		t.Fatalf("missing handoff = %d, want 404", w.Code)
	}
}
