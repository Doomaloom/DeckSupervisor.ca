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

const teamPageURL = "/api/teams/current?include=management"

func mountAccountRoutes(t *testing.T, handle http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+rostHTTPAcc+`"}`)
			return
		}
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Error("expected caller-scoped request")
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
	router.HandleFunc("/api/teams/current", s.teamList("current")).Methods("GET")
	router.HandleFunc("/api/profile", s.updateProfile).Methods("PUT")
	return router
}

const memberTeamPage = `{"account_id":"` + rostHTTPAcc + `","can_manage":false,"centres":[],
 "teams":[{"id":"` + rostHTTPGrp + `","name":"Blue","owner":false}],
 "panel":{"team_id":"` + rostHTTPGrp + `","members":[],"invites":[]}}`

func TestTeamPageSingleCallerRead(t *testing.T) {
	var calls atomic.Int32
	router := mountAccountRoutes(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path == "/rest/v1/teams" && r.Method == "GET" {
			_, _ = io.WriteString(w, `[]`)
			return
		}
		var args map[string]any
		if r.URL.Path != "/rest/v1/rpc/my_swimming_teams" || r.Method != "POST" || json.NewDecoder(r.Body).Decode(&args) != nil ||
			args["p_manage"] != true || args["p_selected"] != rostHTTPReq || len(args) != 2 {
			t.Errorf("unexpected team RPC %s %+v", r.URL.Path, args)
		}
		// The requested team is no longer visible and management was revoked.
		_, _ = io.WriteString(w, memberTeamPage)
	})
	for _, tc := range []struct {
		url    string
		signed bool
		status int
		want   string
		count  int32
	}{
		{teamPageURL, false, 401, "unauthorized", 0},
		{teamPageURL + "&selected=invalid", true, 400, "invalid_request", 0},
		{teamPageURL + "&manage=1&selected=" + rostHTTPReq, true, 200, `"management":{"can_manage":false`, 1},
		{"/api/teams/current", true, 200, `{"teams":[]}`, 2},
	} {
		w := doRostersReq(router, "GET", tc.url, "", tc.signed)
		if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.want) || strings.Contains(w.Body.String(), rostHTTPAcc) || calls.Load() != tc.count {
			t.Errorf("%s: %d calls, got %d %s", tc.url, calls.Load(), w.Code, w.Body.String())
		}
		if tc.count == 1 && w.Header().Get("Cache-Control") != "private, no-store" {
			t.Error("missing private cache control")
		}
	}
}

func TestTeamPageRejectsMismatchedAccess(t *testing.T) {
	for _, tc := range []struct {
		part, replace string
		status        int
	}{
		{rostHTTPAcc, rostHTTPInst, 403},
		{`"team_id":"` + rostHTTPGrp, `"team_id":"` + rostHTTPReq, 403},
		{`"invites":[]`, `"invites":[{"id":"private"}]`, 403},
		{`"centres":[]`, `"centres":[{"id":"private"}]`, 403},
		{`"owner":false`, `"owner":true`, 403},
		{`"can_manage":false`, `"can_manage":true`, 403},
		{`"members":[]`, `"members":null`, 502},
	} {
		router := mountAccountRoutes(t, func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, strings.Replace(memberTeamPage, tc.part, tc.replace, 1))
		})
		w := doRostersReq(router, "GET", teamPageURL, "", true)
		if w.Code != tc.status || strings.Contains(w.Body.String(), "private") {
			t.Errorf("unexpected page for %s: %d %s", tc.part, w.Code, w.Body.String())
		}
	}
}
