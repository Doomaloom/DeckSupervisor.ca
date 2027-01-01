package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestManagedReviewGroups(t *testing.T) {
	const path = "/api/sessions/current/" + rostHTTPSess + "?include=review-rosters"
	const reply = `{"account_id":"` + rostHTTPAcc + `","groups":[{"session_id":"` + rostHTTPSess +
		`","id":"` + rostHTTPGrp + `","label":"Blue group","class_ids":["` + rostHTTPCls +
		`"],"enrolment_ids":["` + rostHTTPEnr + `"],"owner_account_id":"other"}]}`
	for _, tc := range []struct {
		name string
		body string
		want int
	}{
		{"authorized group", reply, 200},
		{"wrong caller", strings.Replace(reply, rostHTTPAcc, rostHTTPGrp, 1), 403},
		{"wrong session", strings.Replace(reply, rostHTTPSess, rostHTTPGrp, 1), 403},
		{"incomplete membership", strings.Replace(reply, "enrolment_ids", "missing", 1), 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
				var args map[string]string
				if r.URL.Path != "/rest/v1/rpc/my_swimming_review_groups" ||
					json.NewDecoder(r.Body).Decode(&args) != nil || len(args) != 1 || args["p_session"] != rostHTTPSess {
					t.Errorf("unexpected upstream request %s %v", r.URL.Path, args)
				}
				_, _ = io.WriteString(w, tc.body)
			})
			got := doReq(router, "GET", path, "", true)
			body := got.Body.String()
			if got.Code != tc.want || strings.Contains(body, "owner_account_id") ||
				strings.Contains(body, rostHTTPEnr) != (tc.want == 200) || !strings.Contains(got.Header().Get("Cache-Control"), "no-store") {
				t.Fatalf("response %d %s, headers %v", got.Code, body, got.Header())
			}
		})
	}
}
