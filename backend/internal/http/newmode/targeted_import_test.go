package newmode

import (
	"encoding/json"
	"net/http"
	"sync/atomic"
	"testing"
)

func TestTargetedImportReadsSelectedSessionOnce(t *testing.T) {
	const path = "/api/sessions/import-options?target="
	const blocks = `{"blocks":[{"weekday":6}]}`
	const swimming = "00000000-0000-0000-0000-000000005001"

	for _, tc := range []struct {
		name   string
		status int
	}{
		{"linked instructor", 200},
		{"outside CSV window", 200},
		{"wrong account", 403},
		{"not in options", 403},
		{"changed access", 403},
		{"changed revision", 403},
		{"invalid target", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var args struct {
					ID     string                  `json:"p_session"`
					Blocks []struct{ Weekday int } `json:"p_blocks"`
				}
				if r.URL.Path != "/rest/v1/rpc/my_targeted_import" || json.NewDecoder(r.Body).Decode(&args) != nil ||
					args.ID != rostHTTPSess || len(args.Blocks) != 1 || args.Blocks[0].Weekday != 6 {
					t.Errorf("unexpected targeted read %s %+v", r.URL.Path, args)
				}
				choice := map[string]any{
					"id": rostHTTPSess, "program_id": swimming, "revision": 2, "linked": true,
					"classes": []any{map[string]string{"id": rostHTTPCls, "code": "A"}},
				}
				row := map[string]any{"id": rostHTTPSess, "program_id": swimming, "revision": 2, "linked": true}
				options := map[string]any{"account_id": rostHTTPAcc, "centres": []any{}, "sessions": []any{choice}}
				detail := map[string]any{
					"account_id": rostHTTPAcc, "centres": []any{}, "sessions": []any{row}, "pools": []any{},
					"instructors": []any{map[string]string{"id": rostHTTPInst, "account_id": rostHTTPAcc}},
					"classes":     []any{map[string]string{"id": rostHTTPCls, "session_id": rostHTTPSess}},
				}
				response := map[string]any{"options": options, "target": detail}
				switch tc.name {
				case "outside CSV window":
					options["sessions"] = []any{}
					delete(response, "target")
				case "not in options":
					options["sessions"] = []any{}
				case "wrong account":
					detail["account_id"] = rostHTTPInst
				case "changed access":
					row["responsible"] = true
				case "changed revision":
					row["revision"] = 3
				}
				if err := json.NewEncoder(w).Encode(response); err != nil {
					t.Error(err)
				}
			})
			id := rostHTTPSess
			wantCalls := int32(1)
			if tc.name == "invalid target" {
				id, wantCalls = "invalid", 0
			}
			got := doReq(router, "POST", path+id, blocks, true)
			if got.Code != tc.status || calls.Load() != wantCalls || got.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatalf("got status %d and %d calls: %s", got.Code, calls.Load(), got.Body)
			}
			var response struct {
				Target *struct {
					Access      struct{ Mode string }
					Instructors []struct {
						AccountID string `json:"account_id"`
					}
				}
			}
			if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if tc.name == "linked instructor" {
				d := response.Target
				if d == nil || d.Access.Mode != "linked" || len(d.Instructors) != 1 || d.Instructors[0].AccountID != "" {
					t.Fatalf("expected a masked instructor schedule: %s", got.Body)
				}
			} else if response.Target != nil {
				t.Fatal("unexpected session details")
			}
		})
	}
}
