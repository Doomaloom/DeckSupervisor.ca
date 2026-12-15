package newmode

import (
	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
	"encoding/json"
	"github.com/gorilla/mux"
	"net/http"
)

func (s *server) registerResults(r *mux.Router) {
	r.HandleFunc("/api/sessions/{sessionId}/report-card-counts", s.reportCardCounts).Methods("GET", "PUT")
}
func (s *server) reportCardCounts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	session := routeparams.Param(r, "sessionId")
	if r.Method == http.MethodGet {
		v, err := authz.ReadReportCardCounts(r.Context(), c, session)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, 200, v)
		return
	}
	var in authz.ReportCardCountsInput
	if !decode(w, r, &in, false) {
		return
	}
	rev, err := authz.ReplaceReportCardCounts(r.Context(), c, session, in)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, 200, map[string]any{"revision": rev})
}

// Prepare from the authorized class roster immediately before the legacy registry read.
func (s *server) resultsRegistry(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		var ignored json.RawMessage
		if err := c.RPC(r.Context(), "prepare_result_registry", map[string]any{"p_session": routeparams.Param(r, "sessionId")}, &ignored); err != nil {
			fail(w, authz.Map(err))
			return
		}
	}
	s.api.ResultsRegistry(w, r)
}
