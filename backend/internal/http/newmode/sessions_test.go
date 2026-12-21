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

func TestCSVScheduleSingleCallerWrite(t *testing.T) {
	const path = "/api/sessions/" + rostHTTPSess + "/csv-schedule"
	const body = `{"expected_revision":7,"new_slots":1,"classes":[{"code":"A","level":"1","session_instructor_id":"new-0","start_time":"09:00","end_time":"09:30"}]}`
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+rostHTTPAcc+`","email":"user@example.invalid"}`)
			return
		}
		calls.Add(1)
		if r.URL.Path != "/rest/v1/rpc/save_csv_schedule" || r.Header.Get("Authorization") != "Bearer tok" || r.Header.Get("apikey") != "anon-key" {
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
	}))
	t.Cleanup(upstream.Close)
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon-key"}[k]
		return v, ok
	})})
	router := mux.NewRouter()
	(&server{api: api}).registerSessions(router)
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
