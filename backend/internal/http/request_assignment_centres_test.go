package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestRequestAssignmentCentreRead(t *testing.T) {
	const places = `[{"centre_id":"` + rostHTTPCentre + `","centre_name":"Cedar"}]`
	const result = `{"account_id":"` + rostHTTPAcc + `","centres":` + places + `}`
	const filtered = "?include=centres&programId=" + rostHTTPProg + "&centreId=" + rostHTTPCentre
	for _, tc := range []struct {
		name, query, reply, centreField string
		filter                          any
	}{
		{"old list", "?programId=" + rostHTTPProg, "", "", nil},
		{"one centre", filtered, result, places, rostHTTPCentre},
		{"query alias", "?include=centres&program_id=" + rostHTTPProg, result, places, nil},
		{"no matching sessions", filtered, strings.Replace(result, places, "[]", 1), "[]", rostHTTPCentre},
		{"different caller", filtered, strings.Replace(result, rostHTTPAcc, rostHTTPInst, 1), "[]", rostHTTPCentre},
		{"different centre", filtered, strings.Replace(result, rostHTTPCentre, rostHTTPInst, 1), "[]", rostHTTPCentre},
		{"denial", filtered, "denied", "[]", rostHTTPCentre},
		{"unavailable", filtered, "offline", "", rostHTTPCentre},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			router := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.Header.Get("Authorization") != "Bearer tok" {
					t.Error("expected authenticated caller")
				}
				switch r.URL.Path {
				case "/rest/v1/request_assignments":
					if r.URL.Query().Get("program_id") != "eq."+rostHTTPProg || (tc.filter != nil && r.URL.Query().Get("centre_id") != "eq."+rostHTTPCentre) {
						t.Error("lost assignment filter")
					}
					_, _ = io.WriteString(w, "[]")
				case "/rest/v1/rpc/my_request_assignment_centres":
					var args map[string]any
					if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&args) != nil || args["p_program"] != rostHTTPProg || args["p_centre"] != tc.filter {
						t.Error("lost centre filter")
					}
					switch tc.reply {
					case "denied":
						w.WriteHeader(http.StatusForbidden)
						_, _ = io.WriteString(w, `{"code":"42501"}`)
					case "offline":
						w.WriteHeader(http.StatusBadGateway)
						_, _ = io.WriteString(w, `{}`)
					default:
						_, _ = io.WriteString(w, tc.reply)
					}
				default:
					t.Errorf("unexpected read %s", r.URL.Path)
				}
			})
			w := doRostersReq(router, "GET", "/api/request-assignments"+tc.query, "", true)
			var body map[string]json.RawMessage
			wantCalls := int32(1)
			if tc.reply != "" {
				wantCalls++
			}
			if w.Code != 200 || calls.Load() != wantCalls || json.Unmarshal(w.Body.Bytes(), &body) != nil ||
				string(body["assignments"]) != "[]" || string(body["centres"]) != tc.centreField ||
				strings.Contains(w.Body.String(), "account_id") || w.Header().Get("Cache-Control") != "private, no-store" {
				t.Errorf("got %d reads, %d %s", calls.Load(), w.Code, w.Body.String())
			}
		})
	}
}
