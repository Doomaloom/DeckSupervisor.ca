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

const resultsReadURL = "/api/sessions/" + httpSessionID + "/results/read"
const resultsDataset = "decksupervisor:" + httpSessionID
const resultsReadBody = `{"datasetId":"` + resultsDataset + `","classIds":["` + rostHTTPCls + `"],"after":"0abc"}`

func mountResultsServer(t *testing.T, rpc http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+httpAuthorID+`"}`)
			return
		}
		if r.Header.Get("Authorization") != "Bearer tok" || r.Method != "POST" || r.URL.Path != "/rest/v1/rpc/read_current_results" {
			t.Errorf("expected caller-scoped result RPC, got %s %s", r.Method, r.URL.Path)
		}
		rpc(w, r)
	}))
	t.Cleanup(upstream.Close)
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon-key"}[k]
		return v, ok
	})})
	s := &server{api: api}
	router := mux.NewRouter()
	s.registerResults(router)
	return router
}

func TestCurrentResultsRejectsInvalidSelectionBeforeRPC(t *testing.T) {
	r := mountResultsServer(t, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected RPC") })
	if w := doReq(r, "POST", resultsReadURL, resultsReadBody, false); w.Code != 401 {
		t.Errorf("guest: %d", w.Code)
	}
	if w := doReq(r, "GET", resultsReadURL, "", true); w.Code != 405 {
		t.Errorf("wrong verb: %d", w.Code)
	}
	for _, body := range []string{
		`{}`, strings.Replace(resultsReadBody, resultsDataset, "bad", 1),
		strings.Replace(resultsReadBody, rostHTTPCls, "bad", 1),
		strings.Replace(resultsReadBody, rostHTTPCls, rostHTTPCls+`","`+rostHTTPCls, 1),
		strings.Replace(resultsReadBody, "0abc", "bad", 1),
		strings.Replace(resultsReadBody, "after", "token", 1),
		strings.Repeat(" ", 4<<10) + resultsReadBody,
	} {
		if w := doReq(r, "POST", resultsReadURL, body, true); w.Code != 400 {
			t.Errorf("bad input: %d %s", w.Code, w.Body.String())
		}
	}
}

func TestCurrentResultsReadsOneBoundedPageAsCaller(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		want   int
	}{
		{200, `{"schemaVersion":1,"records":[],"conflicts":[],"history":[]}`, 200},
		{200, `{"schemaVersion":1,"records":[{"recordId":"def"}],"conflicts":[],"history":[],"next":"0def"}`, 200},
		{200, `{"schemaVersion":1,"records":[{}],"conflicts":[],"history":[],"next":"0abc"}`, 502},
		{200, `{"schemaVersion":1,"records":[],"conflicts":[],"history":[{"recordId":"private"}]}`, 502},
		{200, `{"schemaVersion":1,"records":[]}`, 502},
		{403, `{"code":"42501","message":"private"}`, 403},
		{500, `{"code":"XX000","message":"private"}`, 502},
	} {
		var calls atomic.Int32
		r := mountResultsServer(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			var args map[string]any
			if json.NewDecoder(r.Body).Decode(&args) != nil || args["p_session"] != httpSessionID ||
				args["p_dataset"] != resultsDataset || args["p_classes"] == nil || args["p_after"] != "0abc" {
				t.Errorf("unexpected RPC arguments: %+v", args)
			}
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		})
		w := doReq(r, "POST", resultsReadURL, resultsReadBody, true)
		if w.Code != tc.want || calls.Load() != 1 || strings.Contains(w.Body.String(), "private") ||
			w.Header().Get("Cache-Control") != "private, no-store" || tc.want == 200 && strings.TrimSpace(w.Body.String()) != tc.body {
			t.Errorf("response %d %s, calls %d", w.Code, w.Body.String(), calls.Load())
		}
	}
}
