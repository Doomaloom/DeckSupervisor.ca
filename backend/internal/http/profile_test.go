package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestProfileSaveOptionalAccountRefresh(t *testing.T) {
	const profile = `{"id":"` + rostHTTPAcc + `","first_name":"Cedar"}`
	const snapshot = `{"profile":` + profile + `,"capabilities":{"accountId":"` + rostHTTPAcc + `","roles":[],"designations":[]},"invites":[],"memberships":[]}`
	const plain = `{"first_name":"Cedar","last_name":"Swim"}`
	const combined = `{"first_name":"Cedar","last_name":"Swim","include":"account","role":"central_admin"}`

	for _, tc := range []struct {
		name, body, saved, read string
		status                  int
		capabilities            bool
	}{
		{"ordinary update", plain, profile, "", 200, false},
		{"fresh caller account", combined, profile, snapshot, 200, true},
		{"failed account read", combined, profile, `{}`, 200, false},
		{"different capabilities", combined, profile, strings.ReplaceAll(snapshot, rostHTTPAcc, rostHTTPInst), 200, false},
		{"denied save", combined, "", "", 403, false},
		{"different profile", combined, strings.ReplaceAll(profile, rostHTTPAcc, rostHTTPInst), "", 403, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var writes, reads atomic.Int32
			router := mountAccountRoutes(t, func(w http.ResponseWriter, r *http.Request) {
				var args map[string]any
				if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&args) != nil {
					t.Errorf("unexpected RPC %s", r.URL.Path)
				}
				switch r.URL.Path {
				case "/rest/v1/rpc/update_my_profile":
					writes.Add(1)
					if len(args) != 3 || args["p_first_name"] != "Cedar" || args["p_last_name"] != "Swim" || args["p_preferred_location"] != nil {
						t.Error("expected only profile fields")
					}
					if tc.saved == "" {
						w.WriteHeader(http.StatusForbidden)
						_, _ = io.WriteString(w, `{"code":"42501"}`)
						return
					}
					_, _ = io.WriteString(w, tc.saved)
				case "/rest/v1/rpc/my_account_snapshot":
					reads.Add(1)
					if writes.Load() != 1 || len(args) != 1 || args["p_home"] != false {
						t.Error("expected a post-write account read without Home")
					}
					_, _ = io.WriteString(w, tc.read)
				default:
					t.Errorf("unexpected request %s", r.URL.Path)
				}
			})
			w := doRostersReq(router, "PUT", "/api/profile", tc.body, true)
			if w.Code != tc.status || w.Header().Get("Cache-Control") != "no-store" ||
				writes.Load() != 1 || reads.Load() > 1 || (tc.read != "") != (reads.Load() == 1) ||
				strings.Contains(w.Body.String(), `"capabilities"`) != tc.capabilities ||
				strings.Contains(w.Body.String(), rostHTTPInst) || strings.Contains(w.Body.String(), `"invites"`) ||
				(w.Code == 200 && !strings.Contains(w.Body.String(), "Cedar")) {
				t.Errorf("after %d writes and %d reads got %d %s", writes.Load(), reads.Load(), w.Code, w.Body.String())
			}
		})
	}
}
