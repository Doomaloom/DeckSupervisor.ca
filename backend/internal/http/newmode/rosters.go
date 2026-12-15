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

func (s *server) registerRosters(r *mux.Router) {
	r.HandleFunc("/api/sessions/match", s.matchSessions).Methods("GET")
	r.HandleFunc("/api/classes/{classId}/enrolments", s.registerEnrolments).Methods("POST")

	r.HandleFunc("/api/roster-edits", s.rosterEdits).Methods("GET")
	r.HandleFunc("/api/roster-edits/level", s.setClassLevel).Methods("POST")
	r.HandleFunc("/api/roster-edits/student", s.setStudentLevel).Methods("POST")
	r.HandleFunc("/api/roster-edits/class", s.clearClassLevel).Methods("DELETE")
	r.HandleFunc("/api/roster-edits/student", s.clearStudentLevel).Methods("DELETE")

	r.HandleFunc("/api/sessions/{sessionId}/print-updates", s.printUpdates).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/print-updates/resolve", s.resolvePrintUpdates).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/roster-hashes", s.syncRosterHashes).Methods("POST")

	r.HandleFunc("/api/sessions/{sessionId}/custom-rosters", s.customRosters).Methods("GET")
	r.HandleFunc("/api/custom-rosters", s.saveCustomRoster).Methods("POST")
	r.HandleFunc("/api/custom-rosters/{id}", s.deleteCustomRoster).Methods("DELETE")

	r.HandleFunc("/api/request-assignments", s.requestAssignments).Methods("GET")
	r.HandleFunc("/api/request-assignments", s.createRequestAssignment).Methods("POST")
	r.HandleFunc("/api/request-assignments/{id}", s.updateRequestAssignment).Methods("PATCH")
	r.HandleFunc("/api/request-assignments/{id}", s.deleteRequestAssignment).Methods("DELETE")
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

func (s *server) registerEnrolments(w http.ResponseWriter, r *http.Request) {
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
	res, err := authz.RegisterEnrolments(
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
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rev, valid := parseDeleteRevision(r)
	if !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.DeleteCustomRoster(r.Context(), c, routeparams.Param(r, "id"), rev); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) requestAssignments(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	rows, err := authz.RequestAssignments(
		r.Context(),
		c,
		queryParam(q, "programId", "program_id"),
		queryParam(q, "centreId", "centre_id"),
		q.Get("term"),
	)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"assignments": rows})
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
