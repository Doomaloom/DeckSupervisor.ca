package newmode

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

func (s *server) sessionNoteCollection(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		s.sessionNotes(w, r)
		return
	}
	s.addSessionNote(w, r)
}

func (s *server) sessionNoteByID(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPatch {
		s.updateSessionNote(w, r)
		return
	}
	s.deleteSessionNote(w, r)
}

func (s *server) registerReports(r *mux.Router) {
	r.HandleFunc("/api/report-templates", s.reportTemplates).Methods("GET")
	r.HandleFunc("/api/report-templates", s.createReportTemplate).Methods("POST")
	r.HandleFunc("/api/report-templates/{id}/draft", s.readReportTemplateDraft).Methods("GET")
	r.HandleFunc("/api/report-templates/{id}/draft", s.saveReportTemplateDraft).Methods("PUT")
	r.HandleFunc("/api/report-templates/{id}/versions/{n}", s.readReportTemplateVersion).Methods("GET")
	r.HandleFunc("/api/report-templates/{id}/publish", s.publishReportTemplate).Methods("POST")

	r.HandleFunc("/api/report-submissions", s.reportSubmissions).Methods("GET")
	r.HandleFunc("/api/report-submissions", s.submitReport).Methods("POST")
	r.HandleFunc("/api/report-submissions/{id}", s.updateReportSubmission).Methods("PATCH")
	r.HandleFunc("/api/report-submissions/{id}", s.deleteReportSubmission).Methods("DELETE")
}

func queryParam(q url.Values, camel, snake string) string {
	if v := strings.TrimSpace(q.Get(camel)); v != "" {
		return v
	}
	return strings.TrimSpace(q.Get(snake))
}

func (s *server) sessionNotes(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	notes, err := authz.SessionNotes(r.Context(), c, queryParam(r.URL.Query(), "sessionId", "session_id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"notes": notes})
}

func (s *server) addSessionNote(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.AddNoteInput
	if !decode(w, r, &body, false) {
		return
	}
	note, err := authz.AddSessionNote(r.Context(), c, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"note": note})
}

func (s *server) updateSessionNote(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.UpdateNoteInput
	if !decode(w, r, &body, false) {
		return
	}
	note, err := authz.PatchSessionNote(r.Context(), c, routeparams.Param(r, "id"), body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"note": note})
}

func (s *server) deleteSessionNote(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if err := authz.DeleteSessionNote(r.Context(), c, routeparams.Param(r, "id")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) reportTemplates(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	var versionNo int
	if raw := queryParam(q, "versionNo", "version_no"); raw != "" {
		var err error
		versionNo, err = strconv.Atoi(raw)
		if err != nil || versionNo < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
	}
	templates, err := authz.ReportTemplatesFiltered(r.Context(), c, authz.ReportTemplateFilter{
		ProgramID:  queryParam(q, "programId", "program_id"),
		CentreID:   queryParam(q, "centreId", "centre_id"),
		FamilyID:   queryParam(q, "familyId", "family_id"),
		SessionID:  queryParam(q, "sessionId", "session_id"),
		TemplateID: queryParam(q, "templateId", "template_id"),
		VersionNo:  versionNo,
	})
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"templates": templates})
}

func (s *server) createReportTemplate(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.CreateTemplateInput
	if !decode(w, r, &body, false) {
		return
	}
	tpl, err := authz.CreateReportTemplate(r.Context(), c, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"template": tpl})
}

func (s *server) readReportTemplateDraft(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	draft, err := authz.ReadReportTemplateDraft(r.Context(), c, routeparams.Param(r, "id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, draft)
}

func (s *server) readReportTemplateVersion(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	versionNo, err := strconv.Atoi(routeparams.Param(r, "n"))
	if err != nil {
		fail(w, authz.ErrInvalid)
		return
	}
	version, err := authz.ReadReportTemplateVersion(r.Context(), c, routeparams.Param(r, "id"), versionNo)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, version)
}

func (s *server) saveReportTemplateDraft(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ExpectedRevision *int            `json:"expected_revision"`
		Fields           json.RawMessage `json:"fields"`
	}
	if !decodeLimit(w, r, &body, false, 300<<10) {
		return
	}
	if body.ExpectedRevision == nil || len(bytes.TrimSpace(body.Fields)) == 0 {
		fail(w, authz.ErrInvalid)
		return
	}
	rev, err := authz.SaveReportTemplateDraft(r.Context(), c, routeparams.Param(r, "id"), *body.ExpectedRevision, body.Fields)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"draft_revision": rev})
}

func (s *server) publishReportTemplate(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		ExpectedRevision *int `json:"expected_revision"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if body.ExpectedRevision == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	versionNo, err := authz.PublishReportTemplate(r.Context(), c, routeparams.Param(r, "id"), *body.ExpectedRevision)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"version_no": versionNo})
}

func (s *server) reportSubmissions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	q := r.URL.Query()
	subs, err := authz.ReportSubmissionsFiltered(r.Context(), c, queryParam(q, "sessionId", "session_id"), q.Get("id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"submissions": subs})
}

func (s *server) submitReport(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.SubmitReportInput
	if !decodeLimit(w, r, &body, false, 128<<10) {
		return
	}
	sub, err := authz.SubmitReport(r.Context(), c, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"submission": sub})
}

func (s *server) updateReportSubmission(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Answers          json.RawMessage `json:"answers"`
		ExpectedRevision *int            `json:"expected_revision"`
	}
	if !decodeLimit(w, r, &body, false, 128<<10) {
		return
	}
	sub, err := authz.UpdateReportSubmission(r.Context(), c, routeparams.Param(r, "id"), authz.UpdateSubmissionInput{
		Answers:          body.Answers,
		ExpectedRevision: body.ExpectedRevision,
	})
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"submission": sub})
}

func (s *server) deleteReportSubmission(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	expectedRevision, valid := parseDeleteRevision(r)
	if !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.DeleteReportSubmission(r.Context(), c, routeparams.Param(r, "id"), expectedRevision); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func parseDeleteRevision(r *http.Request) (int, bool) {
	q := r.URL.Query()
	for _, key := range []string{"expected_revision", "expectedRevision", "revision"} {
		if q.Has(key) {
			rev, err := strconv.Atoi(strings.TrimSpace(q.Get(key)))
			if err != nil {
				return 0, false
			}
			return rev, true
		}
	}
	if r.Body == nil {
		return 0, false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, (8<<10)+1))
	if err != nil || int64(len(raw)) > (8<<10) {
		return 0, false
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return 0, false
	}
	var body struct {
		ExpectedRevision *int `json:"expected_revision"`
	}
	d := json.NewDecoder(bytes.NewReader(trimmed))
	d.DisallowUnknownFields()
	if err := d.Decode(&body); err != nil || d.Decode(&struct{}{}) != io.EOF || body.ExpectedRevision == nil {
		return 0, false
	}
	return *body.ExpectedRevision, true
}
