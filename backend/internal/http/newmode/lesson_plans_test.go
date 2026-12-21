package newmode

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
	"github.com/gorilla/mux"
)

const planBatchURL = "/api/instructor/sessions/" + httpSessionID + "/plans/read"
const planBody = `{"classes":[{"class_id":"` + rostHTTPCls + `","weeks":["2040-01-07","2040-01-14"]}],"include_rosters":true}`

func mountPlanReads(t *testing.T, handle http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+httpAuthorID+`"}`)
			return
		}
		if r.Header.Get("Authorization") != "Bearer tok" || r.Method != "POST" {
			t.Errorf("expected caller-scoped RPC, got %s %s", r.Method, r.URL.Path)
		}
		handle(w, r)
	}))
	t.Cleanup(upstream.Close)
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon-key"}[k]
		return v, ok
	})})
	s := &server{api: api}
	router := mux.NewRouter()
	router.HandleFunc("/api/instructor/sessions", s.instructorSessions)
	router.HandleFunc("/api/instructor/sessions/{sessionId}/classes", s.instructorClasses)
	s.registerLessonPlans(router)
	return router
}

func TestInstructorScheduleHTTPReadsEachNeedOneRPC(t *testing.T) {
	for _, tc := range []struct {
		url      string
		session  any
		list     bool
		response string
	}{
		{"/api/instructor/sessions", nil, true, `{"sessions":[]}`},
		{"/api/instructor/sessions?classesFor=" + httpSessionID, httpSessionID, true, `{"sessions":[],"classes":[]}`},
		{"/api/instructor/sessions/" + httpSessionID + "/classes", httpSessionID, false, `{"classes":[]}`},
	} {
		var calls atomic.Int32
		router := mountPlanReads(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			var args map[string]any
			if json.NewDecoder(r.Body).Decode(&args) != nil || r.URL.Path != "/rest/v1/rpc/my_instructor_schedule" || args["p_session"] != tc.session || args["p_include_sessions"] != tc.list {
				t.Errorf("unexpected RPC: %s %+v", r.URL.Path, args)
			}
			_, _ = io.WriteString(w, `{"sessions":[],"classes":[]}`)
		})
		w := doReq(router, "GET", tc.url, "", true)
		if w.Code != 200 || calls.Load() != 1 || strings.TrimSpace(w.Body.String()) != tc.response || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Errorf("%s: %d calls, response %d %s", tc.url, calls.Load(), w.Code, w.Body.String())
		}
	}
}

func TestLessonPlanBatchValidatesBeforeRPC(t *testing.T) {
	router := mountPlanReads(t, func(w http.ResponseWriter, r *http.Request) { t.Errorf("unexpected upstream call %s", r.URL.Path) })
	if w := doReq(router, "POST", planBatchURL, planBody, false); w.Code != 401 {
		t.Errorf("guest: %d", w.Code)
	}
	if w := doReq(router, "GET", planBatchURL, "", true); w.Code != 405 {
		t.Errorf("wrong verb: %d", w.Code)
	}
	for _, body := range []string{
		`{}`, `{"classes":[]}`, `{"classes":[null]}`, `{"classes":[{"class_id":"` + rostHTTPCls + `","weeks":[]}]}`,
		strings.Replace(planBody, "2040-01-07", "2040-02-31", 1),
		strings.Replace(planBody, "2040-01-07", "2040-01-14", 1),
		strings.Replace(planBody, rostHTTPCls, "invalid", 1),
		strings.Replace(planBody, "\"include_rosters\"", `"instructor_id":"`+rostHTTPInst+`","include_rosters"`, 1),
		strings.Replace(planBody, "\"include_rosters\"", `"unknown":1,"include_rosters"`, 1),
		strings.Repeat(" ", 16<<10) + planBody,
	} {
		if w := doReq(router, "POST", planBatchURL, body, true); w.Code != 400 {
			t.Errorf("bad selection: %d %s", w.Code, w.Body.String())
		}
	}
}

func TestLessonPlanBatchFreshSingleRPCAndFailureHandling(t *testing.T) {
	for _, tc := range []struct {
		upstream int
		response string
		status   int
	}{
		{200, `{"plans":[],"rosters":[]}`, 200},
		{200, `{"split":true}`, 200},
		{200, `{"plans":[]}`, 502},
		{403, `{"code":"42501","message":"private details"}`, 403},
		{500, `{"code":"XX000","message":"private details"}`, 502},
	} {
		var calls atomic.Int32
		router := mountPlanReads(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			var args map[string]any
			if json.NewDecoder(r.Body).Decode(&args) != nil || r.URL.Path != "/rest/v1/rpc/read_lesson_plans" ||
				args["p_session"] != httpSessionID || args["p_include_rosters"] != true || args["p_instructor"] != nil || args["p_classes"] == nil {
				t.Errorf("unexpected RPC: %s %+v", r.URL.Path, args)
			}
			w.WriteHeader(tc.upstream)
			_, _ = io.WriteString(w, tc.response)
		})
		w := doReq(router, "POST", planBatchURL, planBody, true)
		if w.Code != tc.status || calls.Load() != 1 || strings.Contains(w.Body.String(), "private details") ||
			w.Header().Get("Cache-Control") != "private, no-store" || tc.status == 200 && strings.TrimSpace(w.Body.String()) != tc.response {
			t.Fatalf("got %d calls, %d %s", calls.Load(), w.Code, w.Body.String())
		}
	}
}
