package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

const assignmentBatchURL = "/api/request-assignments/batch"
const assignmentInput = `{"program_id":"` + rostHTTPProg + `","centre_id":"` + rostHTTPCentre + `","term":"Winter","event_id":"QA101","instructor_label":"Blue"}`

var savedAssignment = `{"id":"` + rostHTTPReq + `","created_by_account_id":"` + rostHTTPAcc + `",` + assignmentInput[1:]

func TestRequestAssignmentBatchStrictInput(t *testing.T) {
	r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("bad input reached upstream %s", r.URL.Path)
	})
	if w := doRostersReq(r, "POST", assignmentBatchURL, "{}", false); w.Code != 401 {
		t.Fatalf("signed out: %d", w.Code)
	}
	for _, rows := range []string{
		"null", "[]", "[null]", "[" + savedAssignment + "]",
		"[" + strings.Repeat(assignmentInput+",", 100) + assignmentInput + "]",
		"[" + strings.Replace(assignmentInput, "Blue", strings.Repeat("a", 201), 1) + "]",
	} {
		w := doRostersReq(r, "POST", assignmentBatchURL, `{"assignments":`+rows+`}`, true)
		if w.Code != 400 {
			t.Errorf("expected invalid request, got %d", w.Code)
		}
	}
}

func TestRequestAssignmentBatchPreservesPartialOutcomes(t *testing.T) {
	var calls atomic.Int32
	r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var args struct {
			Rows []map[string]string `json:"p_assignments"`
		}
		if r.URL.Path != "/rest/v1/rpc/create_request_assignments" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer tok" ||
			json.NewDecoder(r.Body).Decode(&args) != nil || len(args.Rows) != 3 || args.Rows[0] != nil || args.Rows[1]["event_id"] != "QA101" ||
			args.Rows[2]["event_id"] != "QA101" || len(args.Rows[1]) != 5 {
			t.Error("unexpected batch RPC")
		}
		_, _ = io.WriteString(w, `{"assignments":[null,`+savedAssignment+`,null]}`)
	})
	body := `{"assignments":[{},` + assignmentInput + `,` + assignmentInput + `]}`
	w := doRostersReq(r, "POST", assignmentBatchURL, body, true)
	if calls.Load() != 1 || w.Code != 200 || w.Header().Get("Cache-Control") != "private, no-store" ||
		!strings.Contains(w.Body.String(), `[null,{"id":"`+rostHTTPReq) || !strings.Contains(w.Body.String(), `},null]`) {
		t.Errorf("got %d calls, %d %s", calls.Load(), w.Code, w.Body.String())
	}
}

func TestRequestAssignmentBatchRejectsMismatchedResponsesWithoutRetry(t *testing.T) {
	for _, tc := range []struct {
		reply  string
		status int
	}{
		{"[]", 502},
		{"[" + strings.Replace(savedAssignment, "QA101", "QA102", 1) + "]", 502},
		{"[" + strings.Replace(savedAssignment, rostHTTPAcc, rostHTTPInst, 1) + "]", 403},
		{"", 403},
	} {
		var calls atomic.Int32
		r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if tc.reply == "" {
				w.WriteHeader(http.StatusForbidden)
				_, _ = io.WriteString(w, `{"code":"42501"}`)
				return
			}
			_, _ = io.WriteString(w, `{"assignments":`+tc.reply+`}`)
		})
		w := doRostersReq(r, "POST", assignmentBatchURL, `{"assignments":[`+assignmentInput+`]}`, true)
		if w.Code != tc.status || calls.Load() != 1 || strings.Contains(w.Body.String(), "QA10") {
			t.Errorf("got %d calls, %d %s", calls.Load(), w.Code, w.Body.String())
		}
	}
}
