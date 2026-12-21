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
	rostHTTPAcc     = "00000000-0000-4000-8000-000000000301"
	rostHTTPProg    = "00000000-0000-4000-8000-000000005001"
	rostHTTPCentre  = "00000000-0000-4000-8000-000000000311"
	rostHTTPSess    = "00000000-0000-4000-8000-000000000321"
	rostHTTPCls     = "00000000-0000-4000-8000-000000000331"
	rostHTTPInst    = "00000000-0000-4000-8000-000000000341"
	rostHTTPEnr     = "00000000-0000-4000-8000-000000000351"
	rostHTTPGrp     = "00000000-0000-4000-8000-000000000361"
	rostHTTPReq     = "00000000-0000-4000-8000-000000000371"
	rostHTTPRev     = "00000000-0000-4000-8000-000000000381"
	rostHTTPService = "sb_secret_rosters_test"
)

func mountRostersServer(t *testing.T, extraEnv map[string]string, handler http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+rostHTTPAcc+`","email":"user@example.invalid"}`)
			return
		}
		handler(w, r)
	}))
	t.Cleanup(upstream.Close)

	env := map[string]string{
		"SUPABASE_URL":              upstream.URL,
		"SUPABASE_ANON_KEY":         "anon-key",
		"SUPABASE_SERVICE_ROLE_KEY": rostHTTPService,
		"DATA_VERSION":              "2",
		"ALLOWED_ORIGINS":           "https://app.example.test",
		"SESSION_ENVELOPE_KEY":      "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
	}
	for k, v := range extraEnv {
		env[k] = v
	}
	api := handlers.NewAPI(handlers.Deps{
		Config: config.FromLookup(func(k string) (string, bool) {
			v, ok := env[k]
			return v, ok
		}),
	})
	s := &server{api: api}
	r := mux.NewRouter()
	s.registerRosters(r)
	return r
}

func doRostersReq(r *mux.Router, method, path, body string, signedIn bool) *httptest.ResponseRecorder {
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

func TestRostersAuthAndStrictDecode(t *testing.T) {
	r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("bad request should not reach upstream: %s %s", r.Method, r.URL.Path)
	})

	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/sessions/match"},
		{"POST", "/api/sessions/" + rostHTTPSess + "/enrolments"},
		{"POST", "/api/sessions/" + rostHTTPSess + "/enrolments/match"},
		{"PUT", "/api/sessions/" + rostHTTPSess + "/result-rosters"},
		{"POST", "/api/classes/" + rostHTTPCls + "/enrolments"},
		{"GET", "/api/roster-edits?sessionId=" + rostHTTPSess},
		{"POST", "/api/roster-edits/level"},
		{"POST", "/api/roster-edits/student"},
		{"DELETE", "/api/roster-edits/class"},
		{"DELETE", "/api/roster-edits/student"},
		{"GET", "/api/sessions/" + rostHTTPSess + "/print-updates"},
		{"POST", "/api/sessions/" + rostHTTPSess + "/roster-hashes"},
		{"POST", "/api/sessions/" + rostHTTPSess + "/print-updates/resolve"},
		{"GET", "/api/sessions/" + rostHTTPSess + "/custom-rosters"},
		{"POST", "/api/custom-rosters"},
		{"DELETE", "/api/custom-rosters/" + rostHTTPGrp + "?expected_revision=1"},
		{"GET", "/api/request-assignments"},
		{"POST", "/api/request-assignments"},
		{"PATCH", "/api/request-assignments/" + rostHTTPReq},
		{"DELETE", "/api/request-assignments/" + rostHTTPReq},
	} {
		w := doRostersReq(r, tc.method, tc.path, "", false)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s unauth = %d (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}

	hash := strings.Repeat("a", 64)
	badRequests := []struct{ method, path, body string }{
		{"GET", "/api/sessions/match?programId=bad", ""},
		{"GET", "/api/sessions/match?year=abc", ""},
		{"POST", "/api/classes/bad/enrolments", `{"match_keys":["a"]}`},
		{"POST", "/api/classes/" + rostHTTPCls + "/enrolments", "null"},
		{"POST", "/api/classes/" + rostHTTPCls + "/enrolments", `{"match_keys":[]}`},
		{"POST", "/api/classes/" + rostHTTPCls + "/enrolments", `{"match_keys":["a"],"extra":1}`},
		{"POST", "/api/classes/" + rostHTTPCls + "/enrolments", `{"match_keys":[null]}`},
		{"GET", "/api/roster-edits?sessionId=bad", ""},
		{"POST", "/api/roster-edits/level", "null"},
		{"POST", "/api/roster-edits/level", `{"class_id":"` + rostHTTPCls + `","level":"Swimmer 1","student_name_hash":"abc"}`},
		{"POST", "/api/roster-edits/level", `{"class_id":"` + rostHTTPCls + `","level":null}`},
		{"POST", "/api/roster-edits/student", `{"class_id":"` + rostHTTPCls + `","enrolment_id":"` + rostHTTPEnr + `","level":"Swimmer 1","studentName":"Alex"}`},
		{"DELETE", "/api/roster-edits/class", "null"},
		{"DELETE", "/api/roster-edits/class", `{"class_id":"` + rostHTTPCls + `","student_name_hash":"x"}`},
		{"DELETE", "/api/roster-edits/class", ""},
		{"DELETE", "/api/roster-edits/student", "null"},
		{"DELETE", "/api/roster-edits/student", `{"class_id":"` + rostHTTPCls + `","enrolment_id":"` + rostHTTPEnr + `","studentName":"x"}`},
		{"DELETE", "/api/roster-edits/student?classId=" + rostHTTPCls, ""},
		{"POST", "/api/sessions/" + rostHTTPSess + "/roster-hashes", "null"},
		{"POST", "/api/sessions/" + rostHTTPSess + "/roster-hashes", `{"classes":[{"class_id":"` + rostHTTPCls + `","hash_version":1,"roster_hash":"` + hash + `","class_details":{"student_name":"Alex"}}]}`},
		{"POST", "/api/sessions/" + rostHTTPSess + "/print-updates/resolve", `{"updates":[{"class_id":"bad","revision":"` + rostHTTPRev + `"}]}`},
		{"POST", "/api/custom-rosters", "null"},
		{"POST", "/api/custom-rosters", `{"id":"` + rostHTTPGrp + `","session_id":"` + rostHTTPSess + `","label":"G1","class_ids":["` + rostHTTPCls + `"],"enrolment_ids":[],"expected_revision":0,"names":["Alex"]}`},
		{"DELETE", "/api/custom-rosters/" + rostHTTPGrp, ""},
		{"DELETE", "/api/custom-rosters/" + rostHTTPGrp + "?expected_revision=nope", ""},
		{"POST", "/api/request-assignments", "null"},
		{"POST", "/api/request-assignments", `{"program_id":"` + rostHTTPProg + `","centre_id":"` + rostHTTPCentre + `","event_id":"1","term":"Spring 2026","instructor_label":"Alex","extra":true}`},
		{"PATCH", "/api/request-assignments/" + rostHTTPReq, `{}`},
		{"PATCH", "/api/request-assignments/" + rostHTTPReq, `{"instructor_label":null}`},
	}
	for i, tc := range badRequests {
		w := doRostersReq(r, tc.method, tc.path, tc.body, true)
		if w.Code != http.StatusBadRequest {
			t.Errorf("bad[%d] %s %s = %d (%s)", i, tc.method, tc.path, w.Code, w.Body.String())
		}
	}
}

func TestRosterCommitRejectsInvalidInputBeforeWrites(t *testing.T) {
	r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("invalid request reached %s", r.URL.Path)
		w.WriteHeader(http.StatusInternalServerError)
	})
	path := "/api/sessions/" + rostHTTPSess + "/enrolments"
	a, b := strings.Repeat("a", 64), strings.Repeat("b", 64)
	body := `{"classes":[{"class_id":"` + rostHTTPCls + `","match_keys":["` + a + `","` + b + `"]}],
		"expected_revision":3,"commit":{"booked_indices":[[0,1]],"repair_lessons":true,
		"baselines":[{"class_id":"` + rostHTTPCls + `","hash_version":1,"roster_hash":"` + a + `",
		"class_details":{"code":"101","registered":2,"waitlist":0}}],"empty_hash":"` + b + `"}}`
	for _, tc := range []struct{ from, to string }{
		{`"expected_revision":3,`, ``},
		{`"expected_revision":3`, `"expected_revision":0`},
		{`"repair_lessons":true,`, ``},
		{`"repair_lessons":true`, `"repair_lessons":null`},
		{`"repair_lessons":true`, `"repair_lessons":true,"students":[]`},
		{`[[0,1]]`, `[]`}, {`[[0,1]]`, `[null]`}, {`[[0,1]]`, `[[null,1]]`},
		{`[[0,1]]`, `[[0.5,1]]`}, {`[[0,1]]`, `[[0,0]]`}, {`[[0,1]]`, `[[1,0]]`},
		{`[[0,1]]`, `[[-1,1]]`}, {`[[0,1]]`, `[[0,2]]`}, {`[[0,1]]`, `[[0,1],[]]`},
		{b, a}, // An ambiguous booked match key.
		{`"hash_version":1`, `"hash_version":null`},
		{`"roster_hash":"` + a + `"`, `"roster_hash":"bad"`},
		{`"empty_hash":"` + b + `"`, `"empty_hash":""`},
		{`"code":"101"`, `"name":"unexpected"`},
		{`"code":"101"`, `"code":"1234567"`},
		{`"registered":2`, `"registered":1`}, {`"waitlist":0`, `"waitlist":1`},
		{rostHTTPCls, rostHTTPInst}, // Valid IDs, mismatched baseline.
	} {
		bad := strings.Replace(body, tc.from, tc.to, 1)
		if bad == body || !json.Valid([]byte(bad)) {
			t.Fatalf("invalid test fixture %s", bad)
		}
		if w := doRostersReq(r, "POST", path, bad, true); w.Code != http.StatusBadRequest {
			t.Errorf("replacing %s with %s = %d (%s)", tc.from, tc.to, w.Code, w.Body.String())
		}
	}
	if w := doRostersReq(r, "POST", path+"/match", body, true); w.Code != http.StatusBadRequest {
		t.Errorf("match accepted a commit: %d", w.Code)
	}
	prefix, _, _ := strings.Cut(body, `"commit":`)
	if w := doRostersReq(r, "POST", path, prefix+`"commit":null}`, true); w.Code != http.StatusBadRequest {
		t.Errorf("explicit null commit became a registration: %d", w.Code)
	}
}

func TestEnrolmentsServiceRoleAndUnreadableClass403(t *testing.T) {
	classVisible := false
	svcCalled := false
	r := mountRostersServer(t, map[string]string{"CUSTOM_ROSTER_PEPPER": "custom-pepper"}, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/classes":
			if r.Header.Get("apikey") == rostHTTPService {
				t.Fatal("classes lookup must use caller token, not service role")
			}
			if !classVisible {
				_, _ = io.WriteString(w, `[]`)
				return
			}
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPCls+`","session_id":"`+rostHTTPSess+`"}]`)
		case "/rest/v1/rpc/register_enrolments":
			svcCalled = true
			if r.Header.Get("apikey") != rostHTTPService {
				t.Fatalf("register_enrolments must use service role key, got %q", r.Header.Get("apikey"))
			}
			var args struct {
				Actor     string   `json:"p_actor"`
				Class     string   `json:"p_class"`
				MatchKeys []string `json:"p_match_keys"`
			}
			_ = json.NewDecoder(r.Body).Decode(&args)
			if args.Actor != rostHTTPAcc || args.Class != rostHTTPCls || len(args.MatchKeys) != 2 {
				t.Fatalf("unexpected rpc args: %+v", args)
			}
			// Never send raw client keys to DB.
			if args.MatchKeys[0] == "swimmer-1" || args.MatchKeys[1] == "swimmer-2" {
				t.Fatal("raw match_key leaked to register_enrolments RPC")
			}
			_, _ = io.WriteString(w, `[{"match_key":"`+args.MatchKeys[0]+`","enrolment_id":"`+rostHTTPEnr+`"},{"match_key":"`+args.MatchKeys[1]+`","enrolment_id":null}]`)
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	})

	w := doRostersReq(r, "POST", "/api/classes/"+rostHTTPCls+"/enrolments", `{"match_keys":["swimmer-1","swimmer-2"]}`, true)
	if w.Code != http.StatusForbidden || svcCalled {
		t.Fatalf("unreadable class = %d (svcCalled=%v) %s", w.Code, svcCalled, w.Body.String())
	}

	classVisible = true
	w = doRostersReq(r, "POST", "/api/classes/"+rostHTTPCls+"/enrolments", `{"match_keys":["swimmer-1","swimmer-2"]}`, true)
	if w.Code != http.StatusOK || !svcCalled {
		t.Fatalf("readable class = %d (svcCalled=%v) %s", w.Code, svcCalled, w.Body.String())
	}
	var out struct {
		Enrolments []struct {
			MatchKey    string `json:"match_key"`
			EnrolmentID string `json:"enrolment_id"`
		} `json:"enrolments"`
		Review []struct {
			MatchKey string `json:"match_key"`
			Reason   string `json:"reason"`
		} `json:"review"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode response = %v", err)
	}
	if len(out.Enrolments) != 1 || out.Enrolments[0].MatchKey != "swimmer-1" || out.Enrolments[0].EnrolmentID != rostHTTPEnr {
		t.Fatalf("enrolments = %+v", out.Enrolments)
	}
	if len(out.Review) != 1 || out.Review[0].MatchKey != "swimmer-2" || out.Review[0].Reason != "duplicate_key" {
		t.Fatalf("review = %+v", out.Review)
	}
}

func TestRostersEndToEndHTTPHandlers(t *testing.T) {
	stale := false
	reqEmpty := false
	r := mountRostersServer(t, nil, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/rpc/my_capabilities":
			_, _ = io.WriteString(w, `{"accountId":"`+rostHTTPAcc+`","roles":[{"role":"programmer","programId":"`+rostHTTPProg+`","scopes":[{"centreId":"`+rostHTTPCentre+`"}]}],"designations":[]}`)
		case "/rest/v1/sessions":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPSess+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","team_id":null,"season":"spring","year":2026,"start_date":"2026-04-01","end_date":"2026-06-01","weekday":6,"start_time":"09:00:00","end_time":"12:00:00","revision":1}]`)
		case "/rest/v1/centres":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPCentre+`","name":"Cedar"}]`)
		case "/rest/v1/classes":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPCls+`","session_id":"`+rostHTTPSess+`","code":"101","level":"Swimmer 1","session_instructor_id":"`+rostHTTPInst+`","start_time":"09:00:00","end_time":"09:30:00","active":true}]`)
		case "/rest/v1/session_instructors":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPInst+`","session_id":"`+rostHTTPSess+`","display_name":"Coach A","active":true}]`)
		case "/rest/v1/roster_class_level_edits":
			_, _ = io.WriteString(w, `[{"class_id":"`+rostHTTPCls+`","level":"Swimmer 2"}]`)
		case "/rest/v1/roster_enrolment_level_edits":
			_, _ = io.WriteString(w, `[{"class_id":"`+rostHTTPCls+`","enrolment_id":"`+rostHTTPEnr+`","level":"Swimmer 3"}]`)
		case "/rest/v1/rpc/set_class_level", "/rest/v1/rpc/set_enrolment_level", "/rest/v1/rpc/sync_print_baselines", "/rest/v1/rpc/resolve_print_updates", "/rest/v1/rpc/delete_custom_roster_group":
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/print_updates":
			_, _ = io.WriteString(w, `[{"class_id":"`+rostHTTPCls+`","revision":"`+rostHTTPRev+`","changed_at":"2026-04-01T12:00:00Z"}]`)
		case "/rest/v1/rpc/save_custom_roster_group":
			if stale {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"stale"}`)
				return
			}
			_, _ = io.WriteString(w, `"`+rostHTTPGrp+`"`)
		case "/rest/v1/custom_roster_groups":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPGrp+`","session_id":"`+rostHTTPSess+`","owner_account_id":"`+rostHTTPAcc+`","label":"Lane 1","weekday":6,"revision":1}]`)
		case "/rest/v1/custom_roster_group_classes":
			_, _ = io.WriteString(w, `[{"group_id":"`+rostHTTPGrp+`","class_id":"`+rostHTTPCls+`"}]`)
		case "/rest/v1/custom_roster_members":
			_, _ = io.WriteString(w, `[{"group_id":"`+rostHTTPGrp+`","enrolment_id":"`+rostHTTPEnr+`"}]`)
		case "/rest/v1/request_assignments":
			switch r.Method {
			case http.MethodGet:
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Alex","created_by_account_id":"`+rostHTTPAcc+`","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`)
			case http.MethodPost:
				w.WriteHeader(http.StatusCreated)
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Alex","created_by_account_id":"`+rostHTTPAcc+`","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`)
			case http.MethodPatch:
				if reqEmpty {
					_, _ = io.WriteString(w, `[]`)
					return
				}
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Sam","created_by_account_id":"`+rostHTTPAcc+`","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`)
			case http.MethodDelete:
				if reqEmpty {
					_, _ = io.WriteString(w, `[]`)
					return
				}
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`"}]`)
			}
		default:
			t.Fatalf("unexpected upstream %s %s", r.Method, r.URL.Path)
		}
	})

	if w := doRostersReq(r, "GET", "/api/sessions/match?programId="+rostHTTPProg, "", true); w.Code != 200 ||
		!strings.Contains(w.Body.String(), `"term_label":"Spring 2026"`) ||
		!strings.Contains(w.Body.String(), `"centre_name":"Cedar"`) ||
		!strings.Contains(w.Body.String(), `"session_instructor_id":"`+rostHTTPInst+`"`) ||
		!strings.Contains(w.Body.String(), `"display_name":"Coach A"`) {
		t.Fatalf("sessions/match = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "GET", "/api/roster-edits?sessionId="+rostHTTPSess, "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"enrolments":[`) {
		t.Fatalf("GET roster-edits = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "POST", "/api/roster-edits/level", `{"class_id":"`+rostHTTPCls+`","level":"Swimmer 2"}`, true); w.Code != 204 {
		t.Fatalf("POST roster-edits/level = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "POST", "/api/roster-edits/student", `{"class_id":"`+rostHTTPCls+`","enrolment_id":"`+rostHTTPEnr+`","level":"Swimmer 3"}`, true); w.Code != 204 {
		t.Fatalf("POST roster-edits/student = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/roster-edits/class?classId="+rostHTTPCls, "", true); w.Code != 204 {
		t.Fatalf("DELETE roster-edits/class query = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/roster-edits/class", `{"class_id":"`+rostHTTPCls+`"}`, true); w.Code != 204 {
		t.Fatalf("DELETE roster-edits/class body = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/roster-edits/student?classId="+rostHTTPCls+"&enrolmentId="+rostHTTPEnr, "", true); w.Code != 204 {
		t.Fatalf("DELETE roster-edits/student query = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/roster-edits/student", `{"class_id":"`+rostHTTPCls+`","enrolment_id":"`+rostHTTPEnr+`"}`, true); w.Code != 204 {
		t.Fatalf("DELETE roster-edits/student body = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "GET", "/api/sessions/"+rostHTTPSess+"/print-updates", "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"code":"101"`) {
		t.Fatalf("GET print-updates = %d %s", w.Code, w.Body.String())
	}
	hash := strings.Repeat("a", 64)
	if w := doRostersReq(r, "POST", "/api/sessions/"+rostHTTPSess+"/roster-hashes", `{"classes":[{"class_id":"`+rostHTTPCls+`","hash_version":1,"roster_hash":"`+hash+`","class_details":{"code":"101"}}]}`, true); w.Code != 204 {
		t.Fatalf("POST roster-hashes = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "POST", "/api/sessions/"+rostHTTPSess+"/print-updates/resolve", `{"updates":[{"class_id":"`+rostHTTPCls+`","revision":"`+rostHTTPRev+`"}]}`, true); w.Code != 204 {
		t.Fatalf("POST print-updates/resolve = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "GET", "/api/sessions/"+rostHTTPSess+"/custom-rosters", "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"groups":[`) {
		t.Fatalf("GET custom-rosters = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "POST", "/api/custom-rosters", `{"id":"`+rostHTTPGrp+`","session_id":"`+rostHTTPSess+`","label":"Lane 1","class_ids":["`+rostHTTPCls+`"],"enrolment_ids":["`+rostHTTPEnr+`"],"expected_revision":0}`, true); w.Code != 200 || !strings.Contains(w.Body.String(), `"group":{`) {
		t.Fatalf("POST custom-rosters = %d %s", w.Code, w.Body.String())
	}
	stale = true
	if w := doRostersReq(r, "POST", "/api/custom-rosters", `{"id":"`+rostHTTPGrp+`","session_id":"`+rostHTTPSess+`","label":"Lane 1","class_ids":["`+rostHTTPCls+`"],"enrolment_ids":[],"expected_revision":0}`, true); w.Code != 409 {
		t.Fatalf("stale custom-rosters = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/custom-rosters/"+rostHTTPGrp+"?expected_revision=1", "", true); w.Code != 204 {
		t.Fatalf("DELETE custom-rosters query = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/custom-rosters/"+rostHTTPGrp, `{"expected_revision":1}`, true); w.Code != 204 {
		t.Fatalf("DELETE custom-rosters body = %d %s", w.Code, w.Body.String())
	}

	if w := doRostersReq(r, "GET", "/api/request-assignments?programId="+rostHTTPProg, "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"assignments":[`) {
		t.Fatalf("GET request-assignments = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "POST", "/api/request-assignments", `{"program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Alex"}`, true); w.Code != 201 {
		t.Fatalf("POST request-assignments = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "PATCH", "/api/request-assignments/"+rostHTTPReq, `{"instructor_label":"Sam"}`, true); w.Code != 200 {
		t.Fatalf("PATCH request-assignments = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/request-assignments/"+rostHTTPReq, "", true); w.Code != 204 {
		t.Fatalf("DELETE request-assignments = %d %s", w.Code, w.Body.String())
	}
	reqEmpty = true
	if w := doRostersReq(r, "PATCH", "/api/request-assignments/"+rostHTTPReq, `{"instructor_label":"Sam"}`, true); w.Code != 403 {
		t.Fatalf("empty PATCH request-assignments = %d %s", w.Code, w.Body.String())
	}
	if w := doRostersReq(r, "DELETE", "/api/request-assignments/"+rostHTTPReq, "", true); w.Code != 403 {
		t.Fatalf("empty DELETE request-assignments = %d %s", w.Code, w.Body.String())
	}
}

func TestRegisterRostersReplacesLegacyRoutesAndRetiresEndpoints(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/auth/v1/user":
			_, _ = io.WriteString(w, `{"id":"`+rostHTTPAcc+`","email":"user@example.invalid"}`)
		case "/rest/v1/request_assignments":
			switch r.Method {
			case http.MethodGet:
				_, _ = io.WriteString(w, `[]`)
			case http.MethodPost:
				w.WriteHeader(http.StatusCreated)
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Alex","created_by_account_id":"`+rostHTTPAcc+`","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`)
			case http.MethodPatch:
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`","program_id":"`+rostHTTPProg+`","centre_id":"`+rostHTTPCentre+`","event_id":"101","term":"Spring 2026","instructor_label":"Sam","created_by_account_id":"`+rostHTTPAcc+`","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`)
			case http.MethodDelete:
				_, _ = io.WriteString(w, `[{"id":"`+rostHTTPReq+`"}]`)
			}
		case "/rest/v1/custom_roster_groups":
			_, _ = io.WriteString(w, `[{"id":"`+rostHTTPGrp+`","session_id":"`+rostHTTPSess+`","owner_account_id":"`+rostHTTPAcc+`","label":"Lane 1","weekday":6,"revision":1}]`)
		case "/rest/v1/roster_class_level_edits", "/rest/v1/roster_enrolment_level_edits", "/rest/v1/classes":
			_, _ = io.WriteString(w, `[]`)
		case "/rest/v1/rpc/set_class_level", "/rest/v1/rpc/set_enrolment_level", "/rest/v1/rpc/sync_print_baselines", "/rest/v1/rpc/resolve_print_updates", "/rest/v1/rpc/delete_custom_roster_group":
			w.WriteHeader(http.StatusNoContent)
		case "/rest/v1/rpc/save_custom_roster_group":
			_, _ = io.WriteString(w, `"`+rostHTTPGrp+`"`)
		case "/rest/v1/custom_roster_group_classes", "/rest/v1/custom_roster_members":
			_, _ = io.WriteString(w, `[]`)
		default:
			t.Fatalf("unexpected upstream %s %s", r.Method, r.URL.Path)
		}
	}))
	t.Cleanup(upstream.Close)

	env := map[string]string{
		"SUPABASE_URL":      upstream.URL,
		"SUPABASE_ANON_KEY": "anon-key",
	}
	api := handlers.NewAPI(handlers.Deps{
		Config: config.FromLookup(func(k string) (string, bool) {
			v, ok := env[k]
			return v, ok
		}),
	})
	s := &server{api: api}
	r := mux.NewRouter()

	legacyDummy := func(w http.ResponseWriter, req *http.Request) {
		t.Fatalf("legacy route shadowed newmode handler: %s %s", req.Method, req.URL.Path)
	}
	// Pre-register the exact legacy router.go routes before registerRosters(r).
	r.HandleFunc("/api/request-assignments", legacyDummy).Methods("GET")
	r.HandleFunc("/api/request-assignments", legacyDummy).Methods("POST")
	r.HandleFunc("/api/request-assignments/{id}", legacyDummy).Methods("PATCH")
	r.HandleFunc("/api/request-assignments/{id}", legacyDummy).Methods("DELETE")
	r.HandleFunc("/api/sessions/{sessionId}/roster-hashes", legacyDummy).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/print-updates", legacyDummy).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/print-updates/resolve", legacyDummy).Methods("POST")
	r.HandleFunc("/api/roster-edits", legacyDummy).Methods("GET")
	r.HandleFunc("/api/roster-edits/level", legacyDummy).Methods("POST")
	r.HandleFunc("/api/roster-edits/student", legacyDummy).Methods("POST")
	r.HandleFunc("/api/roster-edits/student", legacyDummy).Methods("DELETE")
	r.HandleFunc("/api/roster-edits/class", legacyDummy).Methods("POST")
	r.HandleFunc("/api/custom-rosters", legacyDummy).Methods("POST")
	r.HandleFunc("/api/custom-rosters/resolve", legacyDummy).Methods("POST")
	r.HandleFunc("/api/custom-rosters/{id}", legacyDummy).Methods("DELETE")

	s.registerRosters(r)

	// Retired endpoints must answer 404 (not legacyDummy, not 200/501).
	for _, tc := range []struct{ method, path string }{
		{"POST", "/api/roster-edits/class"},
		{"POST", "/api/custom-rosters/resolve"},
		{"DELETE", "/api/custom-rosters/resolve"},
	} {
		w := doRostersReq(r, tc.method, tc.path, "", true)
		if w.Code != http.StatusNotFound {
			t.Fatalf("%s %s = %d, want 404 (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}

	// All replaced legacy routes must hit the newmode handlers instead of legacyDummy.
	for _, tc := range []struct {
		method, path, body string
		wantStatus         int
	}{
		{"GET", "/api/request-assignments", "", 200},
		{"POST", "/api/request-assignments", `{"program_id":"` + rostHTTPProg + `","centre_id":"` + rostHTTPCentre + `","event_id":"101","term":"Spring 2026","instructor_label":"Alex"}`, 201},
		{"PATCH", "/api/request-assignments/" + rostHTTPReq, `{"instructor_label":"Sam"}`, 200},
		{"DELETE", "/api/request-assignments/" + rostHTTPReq, "", 204},
		{"GET", "/api/roster-edits?sessionId=" + rostHTTPSess, "", 200},
		{"POST", "/api/roster-edits/level", `{"class_id":"` + rostHTTPCls + `","level":"Swimmer 1"}`, 204},
		{"POST", "/api/roster-edits/student", `{"class_id":"` + rostHTTPCls + `","enrolment_id":"` + rostHTTPEnr + `","level":"Swimmer 1"}`, 204},
		{"DELETE", "/api/roster-edits/student?classId=" + rostHTTPCls + "&enrolmentId=" + rostHTTPEnr, "", 204},
		{"DELETE", "/api/roster-edits/class?classId=" + rostHTTPCls, "", 204},
		{"GET", "/api/sessions/" + rostHTTPSess + "/print-updates", "", 200},
		{"POST", "/api/sessions/" + rostHTTPSess + "/roster-hashes", `{"classes":[]}`, 204},
		{"POST", "/api/sessions/" + rostHTTPSess + "/print-updates/resolve", `{"updates":[]}`, 204},
		{"POST", "/api/custom-rosters", `{"id":"` + rostHTTPGrp + `","session_id":"` + rostHTTPSess + `","label":"Lane 1","class_ids":["` + rostHTTPCls + `"],"enrolment_ids":[],"expected_revision":0}`, 200},
		{"DELETE", "/api/custom-rosters/" + rostHTTPGrp + "?expected_revision=1", "", 204},
	} {
		w := doRostersReq(r, tc.method, tc.path, tc.body, true)
		if w.Code != tc.wantStatus {
			t.Fatalf("%s %s = %d, want %d (%s)", tc.method, tc.path, w.Code, tc.wantStatus, w.Body.String())
		}
	}
}

func TestEnrolmentMatchUsesReadOnlyRPC(t *testing.T) {
	r := mountRostersServer(t, map[string]string{"CUSTOM_ROSTER_PEPPER": "pepper"}, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/classes":
			if r.Header.Get("apikey") == rostHTTPService {
				t.Error("class visibility bypassed")
			}
			io.WriteString(w, `[{"id":"`+rostHTTPCls+`","session_id":"`+rostHTTPSess+`"}]`)
		case "/rest/v1/rpc/match_enrolments":
			var args struct {
				Actor string   `json:"p_actor"`
				Class string   `json:"p_class"`
				Keys  []string `json:"p_match_keys"`
			}
			if r.Header.Get("apikey") != rostHTTPService || json.NewDecoder(r.Body).Decode(&args) != nil || args.Actor != rostHTTPAcc || args.Class != rostHTTPCls || len(args.Keys) != 2 || len(args.Keys[0]) != 64 || len(args.Keys[1]) != 64 {
				t.Error("invalid match RPC")
				return
			}
			io.WriteString(w, `[{"match_key":"`+args.Keys[0]+`","enrolment_id":"`+rostHTTPEnr+`"},{"match_key":"`+args.Keys[1]+`","enrolment_id":null}]`)
		default:
			t.Errorf("unexpected upstream %s", r.URL.Path)
		}
	})
	path := "/api/classes/" + rostHTTPCls + "/enrolments/match"
	if w := doRostersReq(r, "POST", path, "", false); w.Code != 401 {
		t.Errorf("anonymous=%d", w.Code)
	}
	w := doRostersReq(r, "POST", path, `{"match_keys":["known","unknown"]}`, true)
	if w.Code != 200 || !strings.Contains(w.Body.String(), rostHTTPEnr) || !strings.Contains(w.Body.String(), `"reason":"unmatched"`) || w.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("match=%d %s", w.Code, w.Body.String())
	}
}
