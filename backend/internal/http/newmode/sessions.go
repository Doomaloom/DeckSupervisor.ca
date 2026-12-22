package newmode

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

func (s *server) registerSessions(r *mux.Router) {
	r.HandleFunc("/api/sessions/import-options", s.importOptions).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/csv-schedule", s.saveCSVSchedule).Methods("PUT")
	r.HandleFunc("/api/sessions/{sessionId}/csv-lessons", s.csvLessons).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/instructors", s.replaceInstructors).Methods("PUT")
	r.HandleFunc("/api/sessions/{sessionId}/instructors/{instructorId}/link", s.linkInstructor).Methods("PUT")
	r.HandleFunc("/api/sessions/{sessionId}/classes", s.replaceClasses).Methods("PUT")
}

func (s *server) retiredRoute(w http.ResponseWriter, _ *http.Request) {
	fail(w, authz.ErrNotFound)
}

func (s *server) importOptions(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Blocks []authz.ImportBlock `json:"blocks"`
	}
	if !decodeLimit(w, r, &body, false, 32<<10) {
		return
	}
	result, err := authz.ImportSessions(r.Context(), c, c.User.ID, body.Blocks)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	// Advertise atomic CSV creation only on the import chooser response.
	ok(w, http.StatusOK, struct {
		*authz.MineSessionsResult
		InitialSchedule bool `json:"initial_schedule"`
	}{result, true})
}

func (s *server) sessionsMine(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if r.URL.Query().Get("include") == "instructor" {
		home, err := authz.ReadSwimmingHome(r.Context(), c, c.User.ID)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, home)
		return
	}
	res, err := authz.SessionsMine(r.Context(), c, c.User.ID)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, res)
}

func (s *server) currentSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	res, err := authz.LoadSessionPage(r.Context(), c, c.User.ID, routeparams.Param(r, "id"), r.URL.Query().Get("include"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, res)
}

func (s *server) createSession(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.CreateSessionInput
	if !decodeLimit(w, r, &body, false, 256<<10) {
		return
	}
	sess, err := authz.CreateSession(r.Context(), c, c.User.ID, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	if body.CSV {
		ok(w, http.StatusOK, sess)
		return
	}
	ok(w, http.StatusOK, map[string]any{"session": sess.Session})
}

func (s *server) sessionByID(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodDelete {
		s.archiveSession(w, r)
		return
	}
	s.updateSession(w, r)
}

func (s *server) updateSession(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.UpdateSessionInput
	if !decode(w, r, &body, false) {
		return
	}
	sess, err := authz.UpdateSession(r.Context(), c, routeparams.Param(r, "id"), body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"session": sess})
}

func (s *server) archiveSession(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if err := authz.ArchiveSession(r.Context(), c, routeparams.Param(r, "id")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) teamSessions(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	season := q.Get("season")
	var year *int
	if raw := strings.TrimSpace(q.Get("year")); raw != "" {
		y, err := strconv.Atoi(raw)
		if err != nil {
			fail(w, authz.ErrInvalid)
			return
		}
		year = &y
	}
	rows, err := authz.TeamSessions(r.Context(), c, routeparams.Param(r, "id"), season, year)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"sessions": rows})
}

func (s *server) sessionInstructors(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.SessionInstructors(r.Context(), c, routeparams.Param(r, "sessionId"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"instructors": rows})
}

func (s *server) replaceInstructors(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Roster           []authz.RosterInstructorInput `json:"roster"`
		ExpectedRevision *int                          `json:"expected_revision"`
	}
	if !decodeLimit(w, r, &body, false, 128<<10) {
		return
	}
	if body.Roster == nil || body.ExpectedRevision == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	session := routeparams.Param(r, "sessionId")
	if step := r.URL.Query().Get("setup"); step != "" {
		saved, err := authz.SaveSetupInstructors(r.Context(), c, session, body.Roster, *body.ExpectedRevision, step)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, saved)
		return
	}
	rows, rev, err := authz.ReplaceSessionInstructors(r.Context(), c, session, body.Roster, *body.ExpectedRevision)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"instructors": rows, "revision": rev})
}

func (s *server) linkInstructor(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		AccountID authz.Opt[string] `json:"account_id"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if !body.AccountID.Set {
		fail(w, authz.ErrInvalid)
		return
	}
	inst, err := authz.LinkSessionInstructor(r.Context(), c, routeparams.Param(r, "sessionId"), routeparams.Param(r, "instructorId"), body.AccountID.Val)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"instructor": inst})
}

func (s *server) replaceClasses(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Classes          []authz.ClassInput `json:"classes"`
		ExpectedRevision *int               `json:"expected_revision"`
	}
	if !decodeLimit(w, r, &body, false, 256<<10) {
		return
	}
	if body.Classes == nil || body.ExpectedRevision == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	rows, rev, err := authz.ReplaceSessionClasses(r.Context(), c, routeparams.Param(r, "sessionId"), body.Classes, *body.ExpectedRevision)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"classes": rows, "revision": rev})
}

func (s *server) saveCSVSchedule(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Classes          []authz.ClassInput `json:"classes"`
		NewSlots         int                `json:"new_slots"`
		ExpectedRevision int                `json:"expected_revision"`
	}
	if !decodeLimit(w, r, &body, false, 256<<10) {
		return
	}
	result, err := authz.SaveCSVSchedule(r.Context(), c, routeparams.Param(r, "sessionId"), body.Classes, body.NewSlots, body.ExpectedRevision)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, result)
}

func (s *server) csvLessons(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ExpectedRevision int `json:"expected_revision"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if err := authz.CSVLessons(r.Context(), c, routeparams.Param(r, "sessionId"), body.ExpectedRevision); err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]bool{"ok": true})
}
