package httpapi

import (
	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/routeparams"
	"encoding/json"
	"net/http"
	"strconv"
)

func (s *server) currentResults(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var req authz.CurrentResultsRequest
	if !decodeLimit(w, r, &req, false, 4<<10) {
		return
	}
	page, err := authz.ReadCurrentResults(r.Context(), c, routeparams.Param(r, "sessionId"), req)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, page)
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

func (s *server) resultsRegistry(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		s.api.UpdateResultsRegistry(w, r)
		return
	}
	c, good := s.caller(w, r)
	if !good {
		return
	}
	// Materialize identities from the caller's current class roster before reading.
	args := map[string]any{"p_session": routeparams.Param(r, "sessionId")}
	var ignored json.RawMessage
	if err := c.RPC(r.Context(), "prepare_result_registry", args, &ignored); err != nil {
		fail(w, authz.Map(err))
		return
	}
	handlers.SendResultRegistry(w, r, c, args)
}

type resultRosterInput struct {
	ExpectedRevision *int                       `json:"expectedRevision"`
	EnrolmentIDs     []string                   `json:"enrolmentIds"`
	FamilyMember     *authz.PrivateLessonChange `json:"familyMember"`
}

func (s *server) resultRoster(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	class := routeparams.Param(r, "classId")
	if r.Method == http.MethodGet {
		var out json.RawMessage
		if err := c.RPC(r.Context(), "read_result_roster", map[string]any{"p_class": class}, &out); err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, 200, out)
		return
	}
	var in resultRosterInput
	if !decodeLimit(w, r, &in, false, 64<<10) {
		return
	}
	// A family change must never double as a full roster replacement.
	if in.ExpectedRevision == nil || *in.ExpectedRevision < 0 || len(in.EnrolmentIDs) > 500 ||
		(in.EnrolmentIDs == nil) == (in.FamilyMember == nil) {
		fail(w, authz.ErrInvalid)
		return
	}
	if in.FamilyMember != nil {
		receipt, err := authz.ChangePrivateLessonMember(r.Context(), c, class, *in.ExpectedRevision, *in.FamilyMember)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, receipt)
		return
	}
	var rev int
	if err := c.RPC(r.Context(), "replace_result_roster", map[string]any{"p_class": class, "p_expected_revision": *in.ExpectedRevision, "p_enrolment_ids": in.EnrolmentIDs}, &rev); err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, 200, map[string]any{"revision": rev})
}
func (s *server) reportCardTotals(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	session := q.Get("sessionId")
	program := q.Get("programId")
	centre := q.Get("centreId")
	season := q.Get("season")
	year := q.Get("year")
	args := map[string]any{}
	if session != "" && program == "" && centre == "" && season == "" && year == "" {
		args["p_session"] = session
	} else if session == "" && program != "" && centre != "" && season != "" && year != "" {
		n, err := strconv.Atoi(year)
		if err != nil {
			fail(w, authz.ErrInvalid)
			return
		}
		args = map[string]any{"p_program": program, "p_centre": centre, "p_season": season, "p_year": n}
	} else {
		fail(w, authz.ErrInvalid)
		return
	}
	var out json.RawMessage
	if err := c.RPC(r.Context(), "report_card_totals", args, &out); err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, 200, out)
}
func (s *server) reportCardForms(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var out json.RawMessage
	if err := c.RPC(r.Context(), "read_report_card_forms", map[string]any{"p_program": routeparams.Param(r, "programId")}, &out); err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, 200, out)
}
