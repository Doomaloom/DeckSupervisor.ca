package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestPrivateLessonRosterMutation(t *testing.T) {
	path := "/api/classes/" + rostHTTPCls + "/result-roster"
	input := `{"expectedRevision":3,"familyMember":{"bookingId":"` + rostHTTPEnr + `","enrolmentId":"` + rostHTTPGrp + `","add":true,"level":"Splash 2"}}`
	calls := 0
	router := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		calls++
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if r.URL.Path != "/rest/v1/rpc/change_private_lesson_member" || len(payload) != 6 ||
			payload["p_class"] != rostHTTPCls || payload["p_expected_revision"] != float64(3) ||
			payload["p_booking"] != rostHTTPEnr || payload["p_member"] != rostHTTPGrp {
			t.Errorf("unexpected RPC %s %#v", r.URL.Path, payload)
		}
		if calls == 3 {
			w.WriteHeader(http.StatusConflict)
			_, _ = io.WriteString(w, `{"code":"40001","message":"stale roster"}`)
			return
		}
		if payload["p_add"] != (calls == 1) || (calls == 1 && payload["p_level"] != "Splash 2") ||
			(calls == 2 && payload["p_level"] != nil) {
			t.Errorf("unexpected mutation %#v", payload)
		}
		_, _ = fmt.Fprintf(w, `{"revision":4,"level":%s}`, map[int]string{1: `"Splash 2"`, 2: "null"}[calls])
	})
	for _, invalid := range []string{
		strings.Replace(input, `"familyMember"`, `"enrolmentIds":[],"familyMember"`, 1),
		strings.Replace(input, `"level"`, `"name":"test","level"`, 1),
		strings.Replace(input, `"add":true,`, "", 1),
		strings.Replace(input, rostHTTPEnr, rostHTTPGrp, 1),
		strings.Replace(input, rostHTTPGrp, "invalid", 1),
		strings.Replace(input, `"add":true`, `"add":false`, 1),
		strings.Replace(input, `"expectedRevision":3`, `"expectedRevision":0`, 1),
	} {
		if reply := doRostersReq(router, "PUT", path, invalid, true); reply.Code != http.StatusBadRequest {
			t.Errorf("invalid mutation returned %d", reply.Code)
		}
	}
	remove := strings.Replace(input, `true,"level":"Splash 2"`, "false", 1)
	for i, body := range []string{input, remove, input} {
		reply := doRostersReq(router, "PUT", path, body, true)
		if calls != i+1 || (i < 2 && (reply.Code != http.StatusOK || !strings.Contains(reply.Body.String(), `"revision":4`))) ||
			(i == 2 && reply.Code != http.StatusConflict) {
			t.Fatalf("mutation %d returned %d %s", i, reply.Code, reply.Body.String())
		}
	}
}
