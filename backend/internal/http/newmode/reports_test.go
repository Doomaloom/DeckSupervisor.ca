package newmode

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

const (
	httpProgID    = "00000000-0000-4000-8000-000000005001"
	httpCentreID  = "00000000-0000-4000-8000-000000000021"
	httpFamilyID  = "00000000-0000-4000-8000-000000000031"
	httpSessionID = "00000000-0000-4000-8000-000000000041"
	httpAuthorID  = "00000000-0000-4000-8000-000000000061"
	httpNoteID    = "00000000-0000-4000-8000-000000000071"
	httpTplID     = "00000000-0000-4000-8000-000000000081"
	httpSub1ID    = "00000000-0000-4000-8000-000000000091"
	httpSub2ID    = "00000000-0000-4000-8000-000000000092"
)

func mountReportsServer(t *testing.T, handler http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+httpAuthorID+`","email":"user@example.invalid"}`)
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
	})
	s := &server{api: api}
	r := mux.NewRouter()
	r.HandleFunc("/api/session-notes", s.sessionNoteCollection).Methods("GET", "POST")
	r.HandleFunc("/api/session-notes/{id}", s.sessionNoteByID).Methods("PATCH", "DELETE")
	s.registerReports(r)
	return r
}

func doReq(r *mux.Router, method, path, body string, signedIn bool) *httptest.ResponseRecorder {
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

func TestReportsAndNotesAuthAndStrictDecode(t *testing.T) {
	r := mountReportsServer(t, func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("bad request should not reach upstream: %s %s", r.Method, r.URL.Path)
	})

	// Missing cookie -> 401 on all report and note endpoints.
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/session-notes?sessionId=" + httpSessionID},
		{"POST", "/api/session-notes"},
		{"PATCH", "/api/session-notes/" + httpNoteID},
		{"DELETE", "/api/session-notes/" + httpNoteID},
		{"GET", "/api/report-templates"},
		{"POST", "/api/report-templates"},
		{"GET", "/api/report-templates/" + httpTplID + "/draft"},
		{"GET", "/api/report-templates/" + httpTplID + "/versions/1"},
		{"PUT", "/api/report-templates/" + httpTplID + "/draft"},
		{"POST", "/api/report-templates/" + httpTplID + "/publish"},
		{"GET", "/api/report-submissions?sessionId=" + httpSessionID},
		{"POST", "/api/report-submissions"},
		{"PATCH", "/api/report-submissions/" + httpSub1ID},
		{"DELETE", "/api/report-submissions/" + httpSub1ID + "?expected_revision=1"},
	} {
		w := doReq(r, tc.method, tc.path, "", false)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s unauth = %d (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}

	// Empty, null JSON, and unknown fields (including employee_name) -> 400.
	badRequests := []struct {
		method, path, body string
	}{
		{"POST", "/api/session-notes", ""},
		{"POST", "/api/session-notes", "null"},
		{"POST", "/api/session-notes", `{"session_id":"` + httpSessionID + `","note_type":"general","body":"ok","employee_name":"Free Text"}`},
		{"POST", "/api/session-notes", `{"session_id":"` + httpSessionID + `","note_type":"general","body":"` + strings.Repeat("x", 2001) + `"}`},
		{"PATCH", "/api/session-notes/" + httpNoteID, ""},
		{"PATCH", "/api/session-notes/" + httpNoteID, "null"},
		{"PATCH", "/api/session-notes/" + httpNoteID, `{"note_type":"todo"}`},
		{"PATCH", "/api/session-notes/" + httpNoteID, `{}`},
		{"POST", "/api/report-templates", "null"},
		{"POST", "/api/report-templates", `{"program_id":"` + httpProgID + `","centre_id":"` + httpCentreID + `","family_id":"` + httpFamilyID + `","title":"Both"}`},
		{"POST", "/api/report-templates", `{"program_id":"` + httpProgID + `","centre_id":"` + httpCentreID + `","title":"Ok","extra":true}`},
		{"GET", "/api/report-templates/" + httpTplID + "/versions/0", ""},
		{"GET", "/api/report-templates/" + httpTplID + "/versions/a", ""},
		{"PUT", "/api/report-templates/" + httpTplID + "/draft", "null"},
		{"PUT", "/api/report-templates/" + httpTplID + "/draft", `{"fields":[]}`},
		{"PUT", "/api/report-templates/" + httpTplID + "/draft", `{"expected_revision":1,"fields":[{"id":"a","type":"blob","label":"Bad"}]}`},
		{"POST", "/api/report-templates/" + httpTplID + "/publish", "null"},
		{"POST", "/api/report-templates/" + httpTplID + "/publish", `{}`},
		{"POST", "/api/report-submissions", "null"},
		{"POST", "/api/report-submissions", `{"session_id":"` + httpSessionID + `","template_id":"` + httpTplID + `","answers":{}}`},
		{"POST", "/api/report-submissions", `{"session_id":"` + httpSessionID + `","template_id":"` + httpTplID + `","answers":{},"version_no":9}`},
		{"PATCH", "/api/report-submissions/" + httpSub1ID, "null"},
		{"PATCH", "/api/report-submissions/" + httpSub1ID, `{"answers":{}}`},
		{"PATCH", "/api/report-submissions/" + httpSub1ID, `{"answers":{},"expected_revision":1,"template_id":"` + httpTplID + `"}`},
		{"DELETE", "/api/report-submissions/" + httpSub1ID, ""},
		{"DELETE", "/api/report-submissions/" + httpSub1ID, "null"},
		{"DELETE", "/api/report-submissions/" + httpSub1ID + "?expected_revision=abc", ""},
	}
	for i, tc := range badRequests {
		w := doReq(r, tc.method, tc.path, tc.body, true)
		if w.Code != http.StatusBadRequest {
			t.Errorf("bad[%d] %s %s = %d (%s)", i, tc.method, tc.path, w.Code, w.Body.String())
		}
	}
}

func TestSessionNotesHTTPFlow(t *testing.T) {
	doneVal := false
	bodyVal := "Check lane ropes"
	r := mountReportsServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/rpc/add_session_note":
			_, _ = io.WriteString(w, `"`+httpNoteID+`"`)
		case "/rest/v1/rpc/update_session_note":
			var args map[string]any
			_ = json.NewDecoder(r.Body).Decode(&args)
			if args["p_done"] != nil {
				doneVal = args["p_done"].(bool)
			}
			if args["p_body"] != nil {
				bodyVal = args["p_body"].(string)
			}
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/rpc/delete_session_note":
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/session_notes":
			b, _ := json.Marshal(bodyVal)
			doneStr := "false"
			if doneVal {
				doneStr = "true"
			}
			_, _ = io.WriteString(w, `[{"id":"`+httpNoteID+`","session_id":"`+httpSessionID+`","author_account_id":"`+httpAuthorID+`","note_type":"todo","body":`+string(b)+`,"done":`+doneStr+`,"subject_staff_id":null,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:00:00Z"}]`)
		case "/rest/v1/profiles":
			if strings.Contains(r.URL.Query().Get("select"), "email") {
				t.Fatalf("profiles query must never select email: %s", r.URL.RawQuery)
			}
			_, _ = io.WriteString(w, `[{"id":"`+httpAuthorID+`","first_name":"Casey","last_name":"Ng"}]`)
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	})

	w := doReq(r, "POST", "/api/session-notes", `{"session_id":"`+httpSessionID+`","note_type":"todo","body":"Check lane ropes"}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"first_name":"Casey"`) || strings.Contains(w.Body.String(), "email") {
		t.Fatalf("POST note = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "GET", "/api/session-notes?sessionId="+httpSessionID, "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"notes":[`) || strings.Contains(w.Body.String(), "email") {
		t.Fatalf("GET notes = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "PATCH", "/api/session-notes/"+httpNoteID, `{"done":true}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"done":true`) {
		t.Fatalf("PATCH note = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "DELETE", "/api/session-notes/"+httpNoteID, "", true)
	if w.Code != http.StatusNoContent {
		t.Fatalf("DELETE note = %d %s", w.Code, w.Body.String())
	}
}

func TestReportTemplateDraftAndVersionReads(t *testing.T) {
	canReadDraft := true
	r := mountReportsServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("template_id") != "eq."+httpTplID {
			t.Errorf("template id selection = %v", r.URL.Query())
		}
		switch r.URL.Path {
		case "/rest/v1/report_template_drafts":
			if canReadDraft {
				_, _ = io.WriteString(w, `[{"template_id":"`+httpTplID+`","revision":2,"fields":[]}]`)
				return
			}
		case "/rest/v1/report_template_versions":
			if r.URL.Query().Get("version_no") == "eq.1" {
				_, _ = io.WriteString(w, `[{"template_id":"`+httpTplID+`","version_no":1,"title":"Original fields","fields":[]}]`)
				return
			}
		default:
			t.Errorf("unexpected upstream %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, "[]")
	})
	path := "/api/report-templates/" + httpTplID
	draft := doReq(r, "GET", path+"/draft", "", true)
	if draft.Code != http.StatusOK || !strings.Contains(draft.Body.String(), `"revision":2`) {
		t.Fatalf("GET template draft = %d %s", draft.Code, draft.Body.String())
	}
	canReadDraft = false
	for _, inaccessible := range []string{"/draft", "/versions/2"} {
		w := doReq(r, "GET", path+inaccessible, "", true)
		if w.Code != http.StatusNotFound {
			t.Errorf("GET %s out of scope = %d %s", inaccessible, w.Code, w.Body.String())
		}
	}
	version := doReq(r, "GET", path+"/versions/1", "", true)
	if version.Code != http.StatusOK || !strings.Contains(version.Body.String(), `"title":"Original fields"`) {
		t.Fatalf("GET exact published version = %d %s", version.Code, version.Body.String())
	}
}

func TestReportTemplatesForSessionOnlyRequestsMatchingPublishedTemplates(t *testing.T) {
	r := mountReportsServer(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch r.URL.Path {
		case "/rest/v1/sessions":
			if q.Get("id") != "eq."+httpSessionID {
				t.Errorf("session lookup filter = %v", q)
			}
			_, _ = io.WriteString(w, `[{"program_id":"`+httpProgID+`","centre_id":"`+httpCentreID+`"}]`)
		case "/rest/v1/family_centres":
			if q.Get("centre_id") != "eq."+httpCentreID || q.Get("effective_from") != "lte.now" || q.Get("or") != "(effective_to.is.null,effective_to.gt.now)" {
				t.Errorf("current centre-family lookup filter = %v", q)
			}
			_, _ = io.WriteString(w, `[{"family_id":"`+httpFamilyID+`"}]`)
		case "/rest/v1/report_templates":
			if q.Get("program_id") != "eq."+httpProgID || q.Get("latest_version_no") != "gt.0" ||
				q.Get("or") != "(centre_id.eq."+httpCentreID+",family_id.in.("+httpFamilyID+"))" {
				t.Errorf("session template scope = %v", q)
			}
			_, _ = io.WriteString(w, `[{"id":"`+httpTplID+`","program_id":"`+httpProgID+`","latest_version_no":2}]`)
		case "/rest/v1/report_template_versions":
			if q.Get("template_id") != "eq."+httpTplID || q.Get("version_no") != "eq.2" {
				t.Errorf("latest version filters = %v", q)
			}
			_, _ = io.WriteString(w, `[{"template_id":"`+httpTplID+`","version_no":2,"title":"Latest","fields":[]}]`)
		default:
			t.Errorf("unexpected upstream %s", r.URL.Path)
			w.WriteHeader(http.StatusInternalServerError)
		}
	})
	w := doReq(r, "GET", "/api/report-templates?sessionId="+httpSessionID, "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"versions":[`) || strings.Contains(w.Body.String(), `"draft"`) {
		t.Fatalf("GET scoped templates = %d %s", w.Code, w.Body.String())
	}
}

func TestReportTemplatesAndSubmissionsHTTPFlow(t *testing.T) {
	staleOnDraft := false
	staleOnPublish := false
	staleOnPatchSub := false
	staleOnDeleteSub := false

	v1Fields := `[{"id":"summary","type":"text","label":"V1 Summary"}]`
	v2Fields := `[{"id":"other","type":"text","label":"V2 Summary"}]`

	r := mountReportsServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/rpc/create_report_template":
			_, _ = io.WriteString(w, `"`+httpTplID+`"`)
		case "/rest/v1/rpc/save_report_template_draft":
			if staleOnDraft {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"draft is stale"}`)
				return
			}
			_, _ = io.WriteString(w, `2`)
		case "/rest/v1/rpc/publish_report_template":
			if staleOnPublish {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"draft is stale"}`)
				return
			}
			_, _ = io.WriteString(w, `1`)
		case "/rest/v1/report_templates":
			_, _ = io.WriteString(w, `[{"id":"`+httpTplID+`","program_id":"`+httpProgID+`","centre_id":"`+httpCentreID+`","family_id":null,"title":"Session Report","latest_version_no":1,"created_at":"2040-01-01T00:00:00Z"}]`)
		case "/rest/v1/report_template_drafts":
			_, _ = io.WriteString(w, `[{"template_id":"`+httpTplID+`","revision":1,"fields":[],"updated_at":"2040-01-01T00:00:00Z"}]`)
		case "/rest/v1/report_template_versions":
			_, _ = io.WriteString(w, `[{"template_id":"`+httpTplID+`","version_no":1,"title":"Report V1","fields":`+v1Fields+`,"published_at":"2040-01-02T00:00:00Z"},{"template_id":"`+httpTplID+`","version_no":2,"title":"Report V2","fields":`+v2Fields+`,"published_at":"2040-01-03T00:00:00Z"}]`)
		case "/rest/v1/rpc/submit_report":
			var args map[string]any
			if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
				t.Errorf("decode submit args: %v", err)
			}
			if args["p_submission"] == nil && args["p_expected_revision"] != float64(1) {
				t.Errorf("missing expected template version in RPC: %v", args)
			}
			if staleOnPatchSub {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"submission stale"}`)
				return
			}
			_, _ = io.WriteString(w, `"`+httpSub1ID+`"`)
		case "/rest/v1/rpc/delete_report_submission":
			if staleOnDeleteSub {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"submission stale"}`)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/report_submissions":
			if r.URL.Query().Get("id") == "eq."+httpSub1ID {
				_, _ = io.WriteString(w, `[{"id":"`+httpSub1ID+`","session_id":"`+httpSessionID+`","template_id":"`+httpTplID+`","version_no":1,"author_account_id":"`+httpAuthorID+`","answers":{"summary":"ok"},"revision":1,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:00:00Z"}]`)
				return
			}
			_, _ = io.WriteString(w, `[{"id":"`+httpSub2ID+`","session_id":"`+httpSessionID+`","template_id":"`+httpTplID+`","version_no":2,"author_account_id":"`+httpAuthorID+`","answers":{"other":"new"},"revision":1,"created_at":"2040-01-07T12:00:00Z","updated_at":"2040-01-07T12:00:00Z"},{"id":"`+httpSub1ID+`","session_id":"`+httpSessionID+`","template_id":"`+httpTplID+`","version_no":1,"author_account_id":"`+httpAuthorID+`","answers":{"summary":"ok"},"revision":1,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:00:00Z"}]`)
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	})

	// Create template, save draft, publish.
	w := doReq(r, "POST", "/api/report-templates", `{"program_id":"`+httpProgID+`","centre_id":"`+httpCentreID+`","title":"Session Report"}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"template":{`) {
		t.Fatalf("POST template = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "GET", "/api/report-templates?programId="+httpProgID+"&centreId="+httpCentreID, "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"templates":[`) {
		t.Fatalf("GET templates = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "PUT", "/api/report-templates/"+httpTplID+"/draft", `{"expected_revision":1,"fields":[{"id":"summary","type":"text","label":"V1 Summary"}]}`, true)
	if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"draft_revision":2}` {
		t.Fatalf("PUT draft = %d %s", w.Code, w.Body.String())
	}

	staleOnDraft = true
	w = doReq(r, "PUT", "/api/report-templates/"+httpTplID+"/draft", `{"expected_revision":1,"fields":[]}`, true)
	if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"stale"}` {
		t.Fatalf("PUT draft stale = %d %s", w.Code, w.Body.String())
	}
	staleOnDraft = false

	w = doReq(r, "POST", "/api/report-templates/"+httpTplID+"/publish", `{"expected_revision":2}`, true)
	if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"version_no":1}` {
		t.Fatalf("POST publish = %d %s", w.Code, w.Body.String())
	}

	staleOnPublish = true
	w = doReq(r, "POST", "/api/report-templates/"+httpTplID+"/publish", `{"expected_revision":1}`, true)
	if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"stale"}` {
		t.Fatalf("POST publish stale = %d %s", w.Code, w.Body.String())
	}
	staleOnPublish = false

	// Submissions: V1 bound fields preserved alongside V2 submission.
	w = doReq(r, "GET", "/api/report-submissions?sessionId="+httpSessionID, "", true)
	if w.Code != http.StatusOK {
		t.Fatalf("GET submissions = %d %s", w.Code, w.Body.String())
	}
	var listResp struct {
		Submissions []struct {
			ID        string          `json:"id"`
			VersionNo int             `json:"version_no"`
			Title     string          `json:"title"`
			Fields    json.RawMessage `json:"fields"`
		} `json:"submissions"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &listResp); err != nil || len(listResp.Submissions) != 2 {
		t.Fatalf("decode submissions = %v (%s)", err, w.Body.String())
	}
	if listResp.Submissions[1].VersionNo != 1 || string(listResp.Submissions[1].Fields) != v1Fields || listResp.Submissions[1].Title != "Report V1" {
		t.Fatalf("V1 submission lost V1 fields: %+v", listResp.Submissions[1])
	}

	w = doReq(r, "GET", "/api/report-submissions?sessionId="+httpSessionID+"&id="+httpSub1ID, "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), v1Fields) || strings.Contains(w.Body.String(), httpSub2ID) {
		t.Fatalf("GET selected submission = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "POST", "/api/report-submissions", `{"session_id":"`+httpSessionID+`","template_id":"`+httpTplID+`","expected_version_no":1,"answers":{"summary":"ok"}}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"submission":{`) {
		t.Fatalf("POST submission = %d %s", w.Code, w.Body.String())
	}

	staleOnPatchSub = true
	w = doReq(r, "POST", "/api/report-submissions", `{"session_id":"`+httpSessionID+`","template_id":"`+httpTplID+`","expected_version_no":1,"answers":{"summary":"ok"}}`, true)
	if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"stale"}` {
		t.Fatalf("POST submission stale version = %d %s", w.Code, w.Body.String())
	}
	staleOnPatchSub = false

	w = doReq(r, "PATCH", "/api/report-submissions/"+httpSub1ID, `{"answers":{"summary":"edited"},"expected_revision":1}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), v1Fields) {
		t.Fatalf("PATCH submission = %d %s", w.Code, w.Body.String())
	}

	staleOnPatchSub = true
	w = doReq(r, "PATCH", "/api/report-submissions/"+httpSub1ID, `{"answers":{"summary":"edited"},"expected_revision":1}`, true)
	if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"stale"}` {
		t.Fatalf("PATCH submission stale = %d %s", w.Code, w.Body.String())
	}
	staleOnPatchSub = false

	w = doReq(r, "DELETE", "/api/report-submissions/"+httpSub1ID+"?expected_revision=1", "", true)
	if w.Code != http.StatusNoContent {
		t.Fatalf("DELETE submission query = %d %s", w.Code, w.Body.String())
	}

	w = doReq(r, "DELETE", "/api/report-submissions/"+httpSub1ID, `{"expected_revision":1}`, true)
	if w.Code != http.StatusNoContent {
		t.Fatalf("DELETE submission body = %d %s", w.Code, w.Body.String())
	}

	staleOnDeleteSub = true
	w = doReq(r, "DELETE", "/api/report-submissions/"+httpSub1ID+"?expected_revision=1", "", true)
	if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"stale"}` {
		t.Fatalf("DELETE submission stale = %d %s", w.Code, w.Body.String())
	}
}
