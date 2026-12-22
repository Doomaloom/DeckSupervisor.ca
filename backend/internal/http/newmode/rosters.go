package newmode

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

type rosterRouteKey struct {
	path   string
	method string
}

type rosterRouteSpec struct {
	path    string
	method  string
	handler http.HandlerFunc
}

func (s *server) registerRosters(r *mux.Router) {
	// Replace pre-existing legacy router.go routes in place so gorilla/mux
	// never shadows newmode handlers behind earlier legacy registrations.
	replace := map[rosterRouteKey]http.HandlerFunc{
		{"/api/roster-edits", "GET"}:                                s.rosterEdits,
		{"/api/roster-edits/level", "POST"}:                         s.setClassLevel,
		{"/api/roster-edits/student", "POST"}:                       s.setStudentLevel,
		{"/api/roster-edits/student", "DELETE"}:                     s.clearStudentLevel,
		{"/api/roster-edits/class", "POST"}:                         s.retiredRoute,
		{"/api/sessions/{sessionId}/print-updates", "GET"}:          s.printUpdates,
		{"/api/sessions/{sessionId}/print-updates/resolve", "POST"}: s.resolvePrintUpdates,
		{"/api/sessions/{sessionId}/roster-hashes", "POST"}:         s.syncRosterHashes,
		{"/api/custom-rosters", "POST"}:                             s.saveCustomRoster,
		{"/api/custom-rosters/resolve", "POST"}:                     s.retiredRoute,
		{"/api/custom-rosters/{id}", "DELETE"}:                      s.deleteCustomRoster,
		{"/api/request-assignments", "GET"}:                         s.requestAssignments,
		{"/api/request-assignments", "POST"}:                        s.createRequestAssignment,
		{"/api/request-assignments/{id}", "PATCH"}:                  s.updateRequestAssignment,
		{"/api/request-assignments/{id}", "DELETE"}:                 s.deleteRequestAssignment,
	}
	multiDispatch := map[string]http.HandlerFunc{
		"/api/roster-edits/student":     s.rosterStudentLevel,
		"/api/request-assignments":      s.requestAssignmentCollection,
		"/api/request-assignments/{id}": s.requestAssignmentByID,
	}

	replaced := map[rosterRouteKey]bool{}
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, err := route.GetPathTemplate()
		if err != nil {
			return nil
		}
		methods, err := route.GetMethods()
		if err != nil {
			return nil
		}
		if len(methods) == 1 {
			k := rosterRouteKey{path: tpl, method: methods[0]}
			if h, ok := replace[k]; ok {
				route.HandlerFunc(h)
				replaced[k] = true
			}
		} else if len(methods) > 1 {
			if h, ok := multiDispatch[tpl]; ok {
				route.HandlerFunc(h)
				for _, m := range methods {
					replaced[rosterRouteKey{path: tpl, method: m}] = true
				}
			}
		}
		return nil
	})

	routes := []rosterRouteSpec{
		// New routes (not present in router.go).
		{"/api/sessions/match", "GET", s.matchSessions},
		{"/api/sessions/{sessionId}/enrolments", "POST", s.resolveRosterBatch(false)},
		{"/api/sessions/{sessionId}/enrolments/match", "POST", s.resolveRosterBatch(true)},
		{"/api/sessions/{sessionId}/result-rosters", "PUT", s.saveRosterBatch},
		{"/api/request-assignments/batch", "POST", s.createRequestAssignments},
		{"/api/classes/{classId}/enrolments", "POST", s.resolveEnrolments(false)},
		{"/api/classes/{classId}/enrolments/match", "POST", s.resolveEnrolments(true)},
		{"/api/roster-edits/class", "DELETE", s.clearClassLevel},
		{"/api/sessions/{sessionId}/custom-rosters", "GET", s.customRosters},
		// Fallback registrations when mounted on a fresh mux without router.go.
		{"/api/roster-edits", "GET", s.rosterEdits},
		{"/api/roster-edits/level", "POST", s.setClassLevel},
		{"/api/roster-edits/student", "POST", s.setStudentLevel},
		{"/api/roster-edits/student", "DELETE", s.clearStudentLevel},
		{"/api/sessions/{sessionId}/print-updates", "GET", s.printUpdates},
		{"/api/sessions/{sessionId}/print-updates/resolve", "POST", s.resolvePrintUpdates},
		{"/api/sessions/{sessionId}/roster-hashes", "POST", s.syncRosterHashes},
		{"/api/custom-rosters", "POST", s.saveCustomRoster},
		{"/api/custom-rosters/{id}", "DELETE", s.deleteCustomRoster},
		{"/api/request-assignments", "GET", s.requestAssignments},
		{"/api/request-assignments", "POST", s.createRequestAssignment},
		{"/api/request-assignments/{id}", "PATCH", s.updateRequestAssignment},
		{"/api/request-assignments/{id}", "DELETE", s.deleteRequestAssignment},
	}
	for _, spec := range routes {
		if !replaced[rosterRouteKey{path: spec.path, method: spec.method}] {
			r.HandleFunc(spec.path, spec.handler).Methods(spec.method)
		}
	}
}

func (s *server) rosterStudentLevel(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodDelete {
		s.clearStudentLevel(w, r)
		return
	}
	s.setStudentLevel(w, r)
}

func (s *server) requestAssignmentCollection(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		s.requestAssignments(w, r)
		return
	}
	s.createRequestAssignment(w, r)
}

func (s *server) requestAssignmentByID(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPatch {
		s.updateRequestAssignment(w, r)
		return
	}
	s.deleteRequestAssignment(w, r)
}

func (s *server) matchSessions(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	var year *int
	if raw := strings.TrimSpace(q.Get("year")); raw != "" {
		y, err := strconv.Atoi(raw)
		if err != nil {
			fail(w, authz.ErrInvalid)
			return
		}
		year = &y
	}
	sessions, err := authz.MatchSessions(
		r.Context(),
		c,
		queryParam(q, "programId", "program_id"),
		queryParam(q, "centreId", "centre_id"),
		q.Get("season"),
		year,
	)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"sessions": sessions})
}

func (s *server) resolveEnrolments(matchOnly bool) http.HandlerFunc {
	resolve := authz.RegisterEnrolments
	if matchOnly {
		resolve = authz.MatchEnrolments
	}
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		c, good := s.caller(w, r)
		if !good {
			return
		}
		var body struct {
			MatchKeys []*string `json:"match_keys"`
		}
		if !decodeLimit(w, r, &body, false, 128<<10) {
			return
		}
		if body.MatchKeys == nil || len(body.MatchKeys) == 0 || len(body.MatchKeys) > 200 {
			fail(w, authz.ErrInvalid)
			return
		}
		keys := make([]string, len(body.MatchKeys))
		for i, k := range body.MatchKeys {
			if k == nil {
				fail(w, authz.ErrInvalid)
				return
			}
			keys[i] = *k
		}
		res, err := resolve(
			r.Context(),
			c,
			func() (authz.Caller, error) { return s.api.Clients().Service() },
			c.User.ID,
			routeparams.Param(r, "classId"),
			keys,
			s.api.ConfigSource().Load(),
		)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, res)
	}
}

func (s *server) rosterEdits(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	res, err := authz.RosterEdits(r.Context(), c, queryParam(r.URL.Query(), "sessionId", "session_id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, res)
}

func (s *server) setClassLevel(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ClassID *string `json:"class_id"`
		Level   *string `json:"level"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if body.ClassID == nil || body.Level == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.SetClassLevel(r.Context(), c, *body.ClassID, *body.Level); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) setStudentLevel(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ClassID     *string `json:"class_id"`
		EnrolmentID *string `json:"enrolment_id"`
		Level       *string `json:"level"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if body.ClassID == nil || body.EnrolmentID == nil || body.Level == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.SetEnrolmentLevel(r.Context(), c, *body.ClassID, *body.EnrolmentID, *body.Level); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func decodeOptionalStrictJSON(r *http.Request, dst any) (hasBody bool, ok bool) {
	if r.Body == nil {
		return false, true
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, (8<<10)+1))
	if err != nil || int64(len(raw)) > (8<<10) {
		return false, false
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return false, true
	}
	if bytes.Equal(trimmed, []byte("null")) {
		return true, false
	}
	d := json.NewDecoder(bytes.NewReader(trimmed))
	d.DisallowUnknownFields()
	if err := d.Decode(dst); err != nil || d.Decode(&struct{}{}) != io.EOF {
		return true, false
	}
	return true, true
}

func (s *server) clearClassLevel(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ClassID *string `json:"class_id"`
	}
	hasBody, valid := decodeOptionalStrictJSON(r, &body)
	if !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	var classID string
	if hasBody {
		if body.ClassID == nil {
			fail(w, authz.ErrInvalid)
			return
		}
		classID = *body.ClassID
	} else {
		classID = queryParam(r.URL.Query(), "classId", "class_id")
	}
	if err := authz.ClearClassLevel(r.Context(), c, classID); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) clearStudentLevel(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ClassID     *string `json:"class_id"`
		EnrolmentID *string `json:"enrolment_id"`
	}
	hasBody, valid := decodeOptionalStrictJSON(r, &body)
	if !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	var classID, enrolmentID string
	if hasBody {
		if body.ClassID == nil || body.EnrolmentID == nil {
			fail(w, authz.ErrInvalid)
			return
		}
		classID = *body.ClassID
		enrolmentID = *body.EnrolmentID
	} else {
		q := r.URL.Query()
		classID = queryParam(q, "classId", "class_id")
		enrolmentID = queryParam(q, "enrolmentId", "enrolment_id")
	}
	if err := authz.ClearEnrolmentLevel(r.Context(), c, classID, enrolmentID); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) printUpdates(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	updates, err := authz.PrintUpdates(r.Context(), c, routeparams.Param(r, "sessionId"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"updates": updates})
}

func (s *server) syncRosterHashes(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.SyncRosterHashesInput
	if !decodeLimit(w, r, &body, false, 256<<10) {
		return
	}
	if err := authz.SyncRosterHashes(r.Context(), c, routeparams.Param(r, "sessionId"), body); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if body.IncludeRevisions {
		revisions, err := authz.MatchingPrintRevisions(r.Context(), c, body.Classes)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, map[string]any{"revisions": revisions})
		return
	}
	noContent(w)
}

func (s *server) resolvePrintUpdates(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Updates []authz.PrintUpdateResolveItem `json:"updates"`
	}
	if !decodeLimit(w, r, &body, false, 64<<10) {
		return
	}
	if err := authz.ResolvePrintUpdates(r.Context(), c, routeparams.Param(r, "sessionId"), body.Updates); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) customRosters(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	groups, err := authz.CustomRosters(r.Context(), c, c.User.ID, routeparams.Param(r, "sessionId"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"groups": groups})
}

func (s *server) saveCustomRoster(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.SaveCustomRosterInput
	if !decodeLimit(w, r, &body, false, 64<<10) {
		return
	}
	group, err := authz.SaveCustomRoster(r.Context(), c, c.User.ID, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"group": group})
}

func (s *server) deleteCustomRoster(w http.ResponseWriter, r *http.Request) {
	id := routeparams.Param(r, "id")
	if id == "resolve" {
		fail(w, authz.ErrNotFound)
		return
	}
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rev, valid := parseDeleteRevision(r)
	if !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.DeleteCustomRoster(r.Context(), c, id, rev); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) requestAssignments(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	program := queryParam(q, "programId", "program_id")
	centre := queryParam(q, "centreId", "centre_id")
	rows, err := authz.RequestAssignments(r.Context(), c, program, centre, q.Get("term"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	result := map[string]any{"assignments": rows}
	if q.Get("include") == "centres" && program != "" {
		places, err := authz.RequestAssignmentCentres(r.Context(), c, c.User.ID, program, centre)
		switch {
		case err == nil:
			result["centres"] = places
		case authz.Map(err) != authz.ErrUpstream:
			// Preserve the independent list on refusal. Only an unavailable
			// projection should trigger the older schedule read in the browser.
			result["centres"] = []authz.AssignmentCentre{}
		}
	}
	ok(w, http.StatusOK, result)
}

func (s *server) createRequestAssignments(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Assignments []authz.CreateRequestAssignmentInput `json:"assignments"`
	}
	if !decodeLimit(w, r, &body, false, 512<<10) {
		return
	}
	result, err := authz.CreateRequestAssignments(r.Context(), c, c.User.ID, body.Assignments)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, result)
}

func (s *server) createRequestAssignment(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.CreateRequestAssignmentInput
	if !decode(w, r, &body, false) {
		return
	}
	row, err := authz.CreateRequestAssignment(r.Context(), c, c.User.ID, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusCreated, map[string]any{"assignment": row})
}

func (s *server) updateRequestAssignment(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.UpdateRequestAssignmentInput
	if !decode(w, r, &body, false) {
		return
	}
	row, err := authz.UpdateRequestAssignment(r.Context(), c, routeparams.Param(r, "id"), body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"assignment": row})
}

func (s *server) deleteRequestAssignment(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if err := authz.DeleteRequestAssignment(r.Context(), c, routeparams.Param(r, "id")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

// Up to 200 classes with 500 SHA-256 match keys per class, plus optional
// booked positions and allow-listed print baselines for a shared CSV save.
func (s *server) resolveRosterBatch(matchOnly bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		c, good := s.caller(w, r)
		if !good {
			return
		}
		var body struct {
			Classes          []authz.RosterKeys                       `json:"classes"`
			ExpectedRevision *int                                     `json:"expected_revision"`
			Commit           authz.StrictOpt[authz.RosterCommitInput] `json:"commit"`
		}
		if !decodeLimit(w, r, &body, false, 8<<20) {
			return
		}
		session := routeparams.Param(r, "sessionId")
		service := func() (authz.Caller, error) { return s.api.Clients().Service() }
		cfg := s.api.ConfigSource().Load()
		if body.Commit.Set {
			if matchOnly || body.Commit.Val == nil {
				fail(w, authz.ErrInvalid)
				return
			}
			saved, err := authz.CommitRosterBatch(r.Context(), c, service, c.User.ID, session,
				body.Classes, body.ExpectedRevision, *body.Commit.Val, cfg)
			if err != nil {
				fail(w, authz.Map(err))
				return
			}
			// The write is complete. A missing optional page must never turn
			// a successful import into a failed or retried write.
			if r.URL.Query().Get("include") == "setup" && body.ExpectedRevision != nil {
				page, err := authz.LoadSessionSetup(r.Context(), c, c.User.ID, session)
				// The schedule can change between the commit and this read.
				// Only attach setup data for the revision the import used.
				if err == nil && page.Detail.Access.Mode == "responsible" && page.Progress != nil &&
					page.Detail.Session.Revision == *body.ExpectedRevision {
					saved.Setup = page
				}
			}
			ok(w, http.StatusOK, saved)
			return
		}
		classes, err := authz.ResolveRosterBatch(r.Context(), c, service, c.User.ID, session,
			body.Classes, matchOnly, body.ExpectedRevision, cfg)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, map[string]any{"classes": classes})
	}
}

func (s *server) saveRosterBatch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.SaveRosterBatchInput
	if !decodeLimit(w, r, &body, false, 4<<20) {
		return
	}
	revisions, err := authz.SaveRosterBatch(r.Context(), c, routeparams.Param(r, "sessionId"), body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"revisions": revisions})
}
