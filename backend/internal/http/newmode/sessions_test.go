package newmode

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

func mountSessionsServer(t *testing.T, handle http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+rostHTTPAcc+`","email":"user@example.invalid"}`)
			return
		}
		if r.Header.Get("Authorization") != "Bearer tok" || r.Header.Get("apikey") != "anon-key" {
			t.Errorf("expected caller scoped request for %s", r.URL.Path)
		}
		handle(w, r)
	}))
	t.Cleanup(upstream.Close)
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon-key"}[k]
		return v, ok
	})})
	router := mux.NewRouter()
	s := &server{api: api}
	s.registerSessions(router)
	router.HandleFunc("/api/sessions", s.createSession).Methods("POST")
	router.HandleFunc("/api/sessions/mine", s.sessionsMine).Methods("GET")
	return router
}

func TestCSVScheduleSingleCallerWrite(t *testing.T) {
	const path = "/api/sessions/" + rostHTTPSess + "/csv-schedule"
	const body = `{"expected_revision":7,"new_slots":1,"classes":[{"code":"A","level":"1","session_instructor_id":"new-0","start_time":"09:00","end_time":"09:30"}]}`
	var calls atomic.Int32
	router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/rest/v1/rpc/save_csv_schedule" {
			t.Errorf("expected caller-scoped schedule RPC, got %s", r.URL.Path)
		}
		var args struct {
			ID       string           `json:"p_session"`
			Revision int              `json:"p_expected_revision"`
			Slots    int              `json:"p_new_slots"`
			Classes  []map[string]any `json:"p_classes"`
		}
		if err := json.NewDecoder(r.Body).Decode(&args); err != nil || args.ID != rostHTTPSess || args.Slots != 1 ||
			len(args.Classes) != 1 || args.Classes[0]["session_instructor_id"] != "new-0" || len(args.Classes[0]) != 6 {
			t.Errorf("unexpected arguments: %+v (%v)", args, err)
		}
		switch args.Revision {
		case 7:
			_, _ = io.WriteString(w, `{"revision":9,"slot_ids":["`+rostHTTPInst+`"],"classes":[{"id":"`+rostHTTPCls+`","session_id":"`+rostHTTPSess+`","active":true,"code":"A","session_instructor_id":"`+rostHTTPInst+`"}]}`)
		case 6:
			w.WriteHeader(http.StatusConflict)
			_, _ = io.WriteString(w, `{"code":"40001","message":"stale"}`)
		case 5:
			w.WriteHeader(http.StatusForbidden)
			_, _ = io.WriteString(w, `{"code":"42501","message":"not allowed"}`)
		default:
			t.Errorf("unexpected revision %d", args.Revision)
		}
	})
	if got := doReq(router, "PUT", path, body, false); got.Code != http.StatusUnauthorized {
		t.Fatalf("no cookie: %d", got.Code)
	}
	for _, invalid := range []string{
		strings.Replace(body, "new-0", "new-1", 1),
		strings.Replace(body, "new-0", "new-00", 1),
		strings.Replace(body, "new-0", rostHTTPInst, 1), // unused slot
		strings.Replace(body, `"new_slots":1`, `"new_slots":101`, 1),
		strings.Replace(body, `"expected_revision":7,`, "", 1),
		strings.Replace(body, `"level"`, `"students":[],"level"`, 1),
		strings.Replace(body, `"level"`, `"display_name":"Coach","level"`, 1),
		`{"expected_revision":7,"classes":[]}`,
	} {
		if got := doReq(router, "PUT", path, invalid, true); got.Code != http.StatusBadRequest {
			t.Errorf("invalid schedule: %d for %s", got.Code, invalid)
		}
	}
	if got := doReq(router, "PUT", "/api/sessions/"+rostHTTPSess+"/classes", strings.Replace(body, `"new_slots":1,`, "", 1), true); got.Code != http.StatusBadRequest {
		t.Fatalf("ordinary replacement accepted a provisional ID: %d", got.Code)
	}
	if calls.Load() != 0 {
		t.Fatalf("%d upstream calls for invalid schedules", calls.Load())
	}
	for revision, status := range map[string]int{"7": 200, "6": 409, "5": 403} {
		before := calls.Load()
		got := doReq(router, "PUT", path, strings.Replace(body, "7", revision, 1), true)
		if got.Code != status || calls.Load() != before+1 {
			t.Fatalf("revision %s: %d, %d calls, %s", revision, got.Code, calls.Load()-before, got.Body.String())
		}
		if status == 200 && (!strings.Contains(got.Body.String(), `"revision":9`) || !strings.Contains(got.Body.String(), rostHTTPCls)) {
			t.Fatalf("incomplete schedule: %s", got.Body.String())
		}
	}
}

func TestInitialScheduleAdvertisedOnlyForCSVImports(t *testing.T) {
	var calls atomic.Int32
	router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/rest/v1/rpc/my_session_snapshot" {
			t.Errorf("unexpected read: %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"account_id":"`+rostHTTPAcc+`","centres":[],"sessions":[]}`)
	})
	for _, tc := range []struct {
		method, path, body string
		advertise          bool
	}{
		{"POST", "/api/sessions/import-options", `{"blocks":[{"weekday":3}]}`, true},
		{"GET", "/api/sessions/mine", "", false},
	} {
		before := calls.Load()
		got := doReq(router, tc.method, tc.path, tc.body, true)
		var response map[string]json.RawMessage
		if got.Code != 200 || calls.Load() != before+1 || json.Unmarshal(got.Body.Bytes(), &response) != nil ||
			string(response["sessions"]) != "[]" || string(response["centres"]) != "[]" ||
			(tc.advertise && string(response["initial_schedule"]) != "true") ||
			(!tc.advertise && response["initial_schedule"] != nil) {
			t.Fatalf("%s: %d %s", tc.path, got.Code, got.Body)
		}
	}
}

func TestInitialScheduleSingleCallerWrite(t *testing.T) {
	const path = "/api/sessions"
	const program = "00000000-0000-0000-0000-000000005001"
	const class = `{"code":"A","level":"1","pool_id":null,"session_instructor_id":"new-0","start_time":"09:00","end_time":"09:30"}`
	const schedule = `{"centre_name":"  Test   Pool  ","new_slots":1,"classes":[` + class + `]}`
	const body = `{"csv":true,"program_id":"` + program + `","centre_id":"` + rostHTTPCentre + `",
		"start_date":"2040-01-01","end_date":"2040-01-28","weekday":6,"start_time":"09:00","end_time":"10:00",
		"initial_schedule":` + schedule + `}`
	var calls atomic.Int32
	router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var args struct {
			Fields  map[string]any   `json:"p_fields"`
			Classes []map[string]any `json:"p_classes"`
			Slots   int              `json:"p_new_slots"`
			Centre  string           `json:"p_centre_name"`
		}
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if r.URL.Path != "/rest/v1/rpc/create_scheduled_session" || r.Method != "POST" || decoder.Decode(&args) != nil ||
			args.Centre != "Test Pool" || args.Slots != 1 || args.Fields["centre_id"] != rostHTTPCentre || len(args.Fields) != 7 ||
			len(args.Classes) != 1 || args.Classes[0]["session_instructor_id"] != "new-0" || len(args.Classes[0]) != 6 {
			t.Errorf("unexpected RPC: %s %+v", r.URL.Path, args)
		}
		_, _ = io.WriteString(w, `{"session_id":"`+rostHTTPSess+`","slot_ids":["`+rostHTTPInst+`"],
			"detail":{"account_id":"`+rostHTTPAcc+`","centres":[],"pools":[],
			"sessions":[{"id":"`+rostHTTPSess+`","centre_id":"`+rostHTTPCentre+`","centre_name":"Test Pool",
				"program_id":"`+program+`","responsible":true,"revision":3}],
			"instructors":[{"id":"`+rostHTTPInst+`","active":true,"position":0}],
			"classes":[{"id":"`+rostHTTPCls+`","session_id":"`+rostHTTPSess+`","session_instructor_id":"`+rostHTTPInst+`","active":true,"code":"A"}]}}`)
	})

	if got := doReq(router, "POST", path, body, false); got.Code != http.StatusUnauthorized {
		t.Fatalf("no cookie: %d", got.Code)
	}
	for _, invalid := range []string{
		strings.Replace(body, `"csv":true`, `"csv":false`, 1),
		strings.Replace(body, schedule, "null", 1),
		strings.Replace(body, schedule, "{}", 1),
		strings.Replace(body, `"new_slots":1`, `"new_slots":2`, 1),
		strings.Replace(body, "Test   Pool", " ", 1),
		strings.Replace(body, "Test   Pool", strings.Repeat("é", 201), 1),
		strings.Replace(body, "new-0", "new-00", 1),
		strings.Replace(body, `"pool_id":null`, `"pool_id":"`+rostHTTPCentre+`"`, 1),
		strings.Replace(body, `"level"`, `"students":[],"level"`, 1),
		strings.Replace(body, `"new_slots"`, `"display_name":"Coach","new_slots"`, 1),
		strings.Replace(body, class, class+","+strings.Replace(class, "new-0", rostHTTPInst, 1), 1),
		strings.Replace(body, class, class+","+strings.Replace(class, "{", `{"active":false,`, 1), 1),
		body + strings.Repeat(" ", (256<<10)+1-len(body)),
	} {
		if got := doReq(router, "POST", path, invalid, true); got.Code != http.StatusBadRequest {
			t.Errorf("invalid schedule returned %d", got.Code)
		}
	}
	if calls.Load() != 0 {
		t.Fatalf("%d database calls for invalid schedules", calls.Load())
	}
	got := doReq(router, "POST", path, body+strings.Repeat(" ", (256<<10)-len(body)), true)
	if got.Code != 200 || calls.Load() != 1 || !strings.Contains(got.Body.String(), `"initial_slots":["`+rostHTTPInst+`"]`) ||
		!strings.Contains(got.Body.String(), `"mode":"responsible"`) || !strings.Contains(got.Body.String(), rostHTTPCls) ||
		strings.Contains(got.Body.String(), rostHTTPAcc) {
		t.Fatalf("scheduled create: %d, %d calls, %s", got.Code, calls.Load(), got.Body)
	}
}

func TestCreateWithoutInitialScheduleKeepsLegacyResponses(t *testing.T) {
	const body = `{"program_id":"00000000-0000-0000-0000-000000005001","centre_id":"` + rostHTTPCentre + `",
		"start_date":"2040-01-01","end_date":"2040-01-28","weekday":6,"start_time":"09:00","end_time":"10:00"}`
	for _, tc := range []struct {
		rpc, request string
		wantFields   int
	}{
		{"create_session", body, 1},
		{"create_csv_session", strings.Replace(body, "{", `{"csv":true,`, 1), 5},
	} {
		t.Run(tc.rpc, func(t *testing.T) {
			var calls atomic.Int32
			router := mountSessionsServer(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				switch r.URL.Path {
				case "/rest/v1/rpc/" + tc.rpc:
					_, _ = io.WriteString(w, `"`+rostHTTPSess+`"`)
				case "/rest/v1/rpc/my_session_snapshot":
					_, _ = io.WriteString(w, `{"account_id":"`+rostHTTPAcc+`","centres":[],"instructors":[],"classes":[],"pools":[],
						"sessions":[{"id":"`+rostHTTPSess+`","responsible":true,"centre_name":"Test Pool"}]}`)
				default:
					t.Errorf("unexpected RPC: %s", r.URL.Path)
				}
			})
			got := doReq(router, "POST", "/api/sessions", tc.request, true)
			var response map[string]json.RawMessage
			if got.Code != 200 || calls.Load() != 2 || json.Unmarshal(got.Body.Bytes(), &response) != nil ||
				len(response) != tc.wantFields || response["session"] == nil || response["initial_slots"] != nil {
				t.Fatalf("legacy create: %d, %d calls, %s", got.Code, calls.Load(), got.Body)
			}
		})
	}
}
