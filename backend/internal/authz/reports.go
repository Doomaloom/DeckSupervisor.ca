package authz

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	sessionNoteColumns    = "id,session_id,author_account_id,note_type,body,done,subject_staff_id,created_at,updated_at"
	reportTemplateColumns = "id,program_id,centre_id,family_id,title,latest_version_no,created_at"
	reportDraftColumns    = "template_id,revision,fields,updated_at"
	reportVersionColumns  = "template_id,version_no,title,fields,published_by_account_id,published_at"
	reportSubmissionCols  = "id,session_id,template_id,version_no,author_account_id,answers,revision,created_at,updated_at"
	maxNoteBodyRunes      = 2000
	maxTemplateTitleRunes = 200
	maxReportFieldsCount  = 100
	maxReportFieldsBytes  = 262144
	maxReportAnswersBytes = 65536
	maxFieldLabelRunes    = 200
	maxFieldHelpRunes     = 500
	maxChoicesCount       = 30
	minChoicesCount       = 2
	maxTableColumns       = 10
	maxTableRows          = 50
	maxNumberBound        = 1_000_000_000.0
)

var (
	validNoteTypes = map[string]bool{
		"general":     true,
		"recognition": true,
		"feedback":    true,
		"coaching":    true,
		"todo":        true,
	}
	reportFieldIDRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	positiveIntRe   = regexp.MustCompile(`^[0-9]{1,4}$`)
	maxRowsIntRe    = regexp.MustCompile(`^[0-9]{1,2}$`)
)

// NoteAuthor holds non-PII display names resolved from profiles (never email).
type NoteAuthor struct {
	FirstName *string `json:"first_name"`
	LastName  *string `json:"last_name"`
}

// SessionNote is a staff note scoped to a session, with optional subject staff and author name.
type SessionNote struct {
	ID              string      `json:"id"`
	SessionID       string      `json:"session_id"`
	AuthorAccountID string      `json:"author_account_id"`
	NoteType        string      `json:"note_type"`
	Body            string      `json:"body"`
	Done            bool        `json:"done"`
	SubjectStaffID  *string     `json:"subject_staff_id"`
	CreatedAt       string      `json:"created_at"`
	UpdatedAt       string      `json:"updated_at"`
	Author          *NoteAuthor `json:"author,omitempty"`
}

// AddNoteInput is the allow-listed payload for creating a session note.
type AddNoteInput struct {
	SessionID      string  `json:"session_id"`
	NoteType       string  `json:"note_type"`
	Body           string  `json:"body"`
	SubjectStaffID *string `json:"subject_staff_id"`
}

// UpdateNoteInput is the allow-listed payload for updating a session note's body and/or done flag.
type UpdateNoteInput struct {
	Body *string `json:"body"`
	Done *bool   `json:"done"`
}

// ReportTemplateDraft is the mutable draft for a report template (visible to managers only via RLS).
type ReportTemplateDraft struct {
	TemplateID string          `json:"template_id"`
	Revision   int             `json:"revision"`
	Fields     json.RawMessage `json:"fields"`
	UpdatedAt  string          `json:"updated_at"`
}

// ReportTemplateVersion is an immutable published snapshot of a report template.
type ReportTemplateVersion struct {
	TemplateID           string          `json:"template_id"`
	VersionNo            int             `json:"version_no"`
	Title                string          `json:"title"`
	Fields               json.RawMessage `json:"fields"`
	PublishedByAccountID *string         `json:"published_by_account_id,omitempty"`
	PublishedAt          string          `json:"published_at"`
}

// ReportTemplate bundles a template with its manager-visible draft and published versions.
type ReportTemplate struct {
	ID              string                  `json:"id"`
	ProgramID       string                  `json:"program_id"`
	CentreID        *string                 `json:"centre_id"`
	FamilyID        *string                 `json:"family_id"`
	Title           string                  `json:"title"`
	LatestVersionNo int                     `json:"latest_version_no"`
	CreatedAt       string                  `json:"created_at"`
	Draft           *ReportTemplateDraft    `json:"draft,omitempty"`
	Versions        []ReportTemplateVersion `json:"versions"`
}

// CreateTemplateInput is the allow-listed payload for creating a scoped report template.
type CreateTemplateInput struct {
	ProgramID string  `json:"program_id"`
	CentreID  *string `json:"centre_id"`
	FamilyID  *string `json:"family_id"`
	Title     string  `json:"title"`
}

// ReportSubmission is a submitted session report joined with its exact bound version's title and fields.
type ReportSubmission struct {
	ID              string          `json:"id"`
	SessionID       string          `json:"session_id"`
	TemplateID      string          `json:"template_id"`
	VersionNo       int             `json:"version_no"`
	AuthorAccountID string          `json:"author_account_id"`
	Title           string          `json:"title,omitempty"`
	Fields          json.RawMessage `json:"fields,omitempty"`
	Answers         json.RawMessage `json:"answers"`
	Revision        int             `json:"revision"`
	CreatedAt       string          `json:"created_at"`
	UpdatedAt       string          `json:"updated_at"`
}

// SubmitReportInput is the allow-listed payload for submitting a new session report.
type SubmitReportInput struct {
	SessionID         string          `json:"session_id"`
	TemplateID        string          `json:"template_id"`
	ExpectedVersionNo int             `json:"expected_version_no"`
	Answers           json.RawMessage `json:"answers"`
}

// UpdateSubmissionInput is the allow-listed payload for updating an existing report submission.
type UpdateSubmissionInput struct {
	SessionID        string          `json:"session_id,omitempty"`
	TemplateID       string          `json:"template_id,omitempty"`
	Answers          json.RawMessage `json:"answers"`
	ExpectedRevision *int            `json:"expected_revision"`
}

// SessionNotes lists visible notes for a session and resolves author names without reading email.
func SessionNotes(ctx context.Context, c Caller, sessionID string) ([]SessionNote, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	notes := []SessionNote{}
	if err := c.Get(ctx, "/rest/v1/session_notes", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {sessionNoteColumns},
		"order":      {"created_at.desc,id"},
	}, &notes); err != nil {
		return nil, Map(err)
	}
	if err := enrichNoteAuthors(ctx, c, notes); err != nil {
		return nil, err
	}
	return notes, nil
}

// AddSessionNote validates note fields and calls add_session_note, then reads back the created note.
func AddSessionNote(ctx context.Context, c Caller, in AddNoteInput) (*SessionNote, error) {
	if !validID(in.SessionID) || !validNoteTypes[in.NoteType] || !validNoteBody(in.Body) {
		return nil, ErrInvalid
	}
	var subjectStaff any
	if in.SubjectStaffID != nil && *in.SubjectStaffID != "" {
		if !validID(*in.SubjectStaffID) {
			return nil, ErrInvalid
		}
		subjectStaff = *in.SubjectStaffID
	}
	id, err := idResult(ctx, c, "add_session_note", map[string]any{
		"p_session":       in.SessionID,
		"p_type":          in.NoteType,
		"p_body":          in.Body,
		"p_subject_staff": subjectStaff,
	})
	if err != nil {
		return nil, err
	}
	return readSessionNote(ctx, c, id)
}

// UpdateSessionNote updates both body and done status on a note and reads back the updated note.
func UpdateSessionNote(ctx context.Context, c Caller, noteID string, body string, done bool) (*SessionNote, error) {
	if !validID(noteID) || !validNoteBody(body) {
		return nil, ErrInvalid
	}
	return PatchSessionNote(ctx, c, noteID, UpdateNoteInput{Body: &body, Done: &done})
}

// PatchSessionNote updates body and/or done status on a note and reads back the updated note.
func PatchSessionNote(ctx context.Context, c Caller, noteID string, in UpdateNoteInput) (*SessionNote, error) {
	if !validID(noteID) || (in.Body == nil && in.Done == nil) {
		return nil, ErrInvalid
	}
	var pBody any
	if in.Body != nil {
		if !validNoteBody(*in.Body) {
			return nil, ErrInvalid
		}
		pBody = *in.Body
	}
	var pDone any
	if in.Done != nil {
		pDone = *in.Done
	}
	if err := voidResult(ctx, c, "update_session_note", map[string]any{
		"p_note": noteID,
		"p_body": pBody,
		"p_done": pDone,
	}); err != nil {
		return nil, err
	}
	return readSessionNote(ctx, c, noteID)
}

// DeleteSessionNote deletes a note via delete_session_note (author or session manager per 0221).
func DeleteSessionNote(ctx context.Context, c Caller, noteID string) error {
	if !validID(noteID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "delete_session_note", map[string]any{"p_note": noteID})
}

func validNoteBody(body string) bool {
	return strings.TrimSpace(body) != "" && utf8.RuneCountInString(body) <= maxNoteBodyRunes
}

func readSessionNote(ctx context.Context, c Caller, noteID string) (*SessionNote, error) {
	var rows []SessionNote
	if err := c.Get(ctx, "/rest/v1/session_notes", url.Values{
		"id":     {"eq." + noteID},
		"select": {sessionNoteColumns},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	if err := enrichNoteAuthors(ctx, c, rows); err != nil {
		return nil, err
	}
	return &rows[0], nil
}

func enrichNoteAuthors(ctx context.Context, c Caller, notes []SessionNote) error {
	if len(notes) == 0 {
		return nil
	}
	seen := map[string]bool{}
	for _, n := range notes {
		if validID(n.AuthorAccountID) {
			seen[n.AuthorAccountID] = true
		}
	}
	if len(seen) == 0 {
		return nil
	}
	type profileNameRow struct {
		ID        string  `json:"id"`
		FirstName *string `json:"first_name"`
		LastName  *string `json:"last_name"`
	}
	// Select strictly first_name and last_name; email must never be queried or exposed.
	profiles, err := scheduleRows[profileNameRow](ctx, c, "profiles", "id", slices.Sorted(uniqueKeys(seen)), url.Values{
		"select": {"id,first_name,last_name"},
		"order":  {"id"},
	})
	if err != nil {
		return Map(err)
	}
	byID := make(map[string]*NoteAuthor, len(profiles))
	for _, p := range profiles {
		fn, ln := p.FirstName, p.LastName
		byID[p.ID] = &NoteAuthor{FirstName: fn, LastName: ln}
	}
	for i := range notes {
		if a, ok := byID[notes[i].AuthorAccountID]; ok {
			notes[i].Author = a
		}
	}
	return nil
}

type ReportTemplateFilter struct {
	ProgramID  string
	CentreID   string
	FamilyID   string
	SessionID  string
	TemplateID string
	VersionNo  int
}

// ReportTemplates lists visible templates with their drafts and latest published snapshots.
func ReportTemplates(ctx context.Context, c Caller, programID string) ([]ReportTemplate, error) {
	return ReportTemplatesFiltered(ctx, c, ReportTemplateFilter{ProgramID: programID})
}

func ReportTemplatesFiltered(ctx context.Context, c Caller, filter ReportTemplateFilter) ([]ReportTemplate, error) {
	for _, id := range []string{filter.ProgramID, filter.CentreID, filter.FamilyID, filter.SessionID, filter.TemplateID} {
		if id != "" && !validID(id) {
			return nil, ErrInvalid
		}
	}
	if filter.CentreID != "" && filter.FamilyID != "" ||
		filter.SessionID != "" && (filter.CentreID != "" || filter.FamilyID != "" || filter.VersionNo != 0) ||
		filter.VersionNo < 0 || filter.VersionNo > 200 || filter.VersionNo != 0 && filter.TemplateID == "" {
		return nil, ErrInvalid
	}

	q := url.Values{
		"select": {reportTemplateColumns},
		"order":  {"created_at.desc,id"},
	}
	for column, id := range map[string]string{
		"program_id": filter.ProgramID,
		"centre_id":  filter.CentreID,
		"family_id":  filter.FamilyID,
		"id":         filter.TemplateID,
	} {
		if id != "" {
			q.Set(column, "eq."+id)
		}
	}
	templates := []ReportTemplate{}
	if filter.SessionID != "" {
		allowed, err := reportTemplateSessionScope(ctx, c, q, filter)
		if err != nil || !allowed {
			return templates, err
		}
	}
	if err := c.Get(ctx, "/rest/v1/report_templates", q, &templates); err != nil {
		return nil, Map(err)
	}
	if len(templates) == 0 {
		return templates, nil
	}
	ids := make([]string, len(templates))
	keys := make([]reportVersionKey, 0, len(templates))
	for i := range templates {
		t := &templates[i]
		ids[i] = t.ID
		t.Versions = []ReportTemplateVersion{}
		versionNo := t.LatestVersionNo
		if filter.VersionNo > 0 {
			versionNo = filter.VersionNo
		}
		if versionNo > 0 {
			keys = append(keys, reportVersionKey{t.ID, versionNo})
		}
	}

	if filter.SessionID == "" && filter.VersionNo == 0 {
		drafts, err := scheduleRows[ReportTemplateDraft](ctx, c, "report_template_drafts", "template_id", ids, url.Values{
			"select": {reportDraftColumns},
			"order":  {"template_id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		draftByTpl := make(map[string]*ReportTemplateDraft, len(drafts))
		for i := range drafts {
			draftByTpl[drafts[i].TemplateID] = &drafts[i]
		}
		for i := range templates {
			templates[i].Draft = draftByTpl[templates[i].ID]
		}
	}
	versions, err := readReportVersions(ctx, c, keys)
	if err != nil {
		return nil, err
	}
	for i := range templates {
		t := &templates[i]
		versionNo := t.LatestVersionNo
		if filter.VersionNo > 0 {
			versionNo = filter.VersionNo
		}
		if version, found := versions[reportVersionKey{t.ID, versionNo}]; found {
			t.Versions = append(t.Versions, version)
		}
	}
	return templates, nil
}

// Narrow the caller's visible templates to the selected session's program and current place.
func reportTemplateSessionScope(ctx context.Context, c Caller, q url.Values, filter ReportTemplateFilter) (bool, error) {
	var sessions []struct {
		ProgramID string `json:"program_id"`
		CentreID  string `json:"centre_id"`
	}
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id": {"eq." + filter.SessionID}, "select": {"program_id,centre_id"}, "limit": {"1"},
	}, &sessions); err != nil {
		return false, Map(err)
	}
	if len(sessions) == 0 {
		return false, nil
	}
	session := sessions[0]
	if !validID(session.CentreID) || !validID(session.ProgramID) || filter.ProgramID != "" && filter.ProgramID != session.ProgramID {
		return false, nil
	}
	var families []struct {
		FamilyID string `json:"family_id"`
	}
	if err := c.Get(ctx, "/rest/v1/family_centres", url.Values{
		"centre_id": {"eq." + session.CentreID}, "select": {"family_id"},
		"effective_from": {"lte.now"}, "or": {"(effective_to.is.null,effective_to.gt.now)"},
	}, &families); err != nil {
		return false, Map(err)
	}
	q.Set("program_id", "eq."+session.ProgramID)
	q.Set("latest_version_no", "gt.0")
	familyIDs := make([]string, 0, len(families))
	for _, family := range families {
		if validID(family.FamilyID) {
			familyIDs = append(familyIDs, family.FamilyID)
		}
	}
	if len(familyIDs) == 0 {
		q.Set("centre_id", "eq."+session.CentreID)
	} else {
		q.Set("or", "(centre_id.eq."+session.CentreID+",family_id.in.("+strings.Join(familyIDs, ",")+"))")
	}
	return true, nil
}

// CreateReportTemplate validates program and XOR centre/family scope, creates the template, and reads it back.
func CreateReportTemplate(ctx context.Context, c Caller, in CreateTemplateInput) (*ReportTemplate, error) {
	if !validID(in.ProgramID) {
		return nil, ErrInvalid
	}
	centre := ""
	if in.CentreID != nil {
		centre = *in.CentreID
	}
	family := ""
	if in.FamilyID != nil {
		family = *in.FamilyID
	}
	if (centre == "") == (family == "") {
		return nil, ErrInvalid
	}
	if (centre != "" && !validID(centre)) || (family != "" && !validID(family)) {
		return nil, ErrInvalid
	}
	if strings.TrimSpace(in.Title) == "" || utf8.RuneCountInString(in.Title) > maxTemplateTitleRunes {
		return nil, ErrInvalid
	}
	id, err := idResult(ctx, c, "create_report_template", map[string]any{
		"p_program": in.ProgramID,
		"p_centre":  nilIfEmpty(centre),
		"p_family":  nilIfEmpty(family),
		"p_title":   in.Title,
	})
	if err != nil {
		return nil, err
	}
	return readReportTemplate(ctx, c, id)
}

func readReportTemplate(ctx context.Context, c Caller, templateID string) (*ReportTemplate, error) {
	var rows []ReportTemplate
	if err := c.Get(ctx, "/rest/v1/report_templates", url.Values{
		"id":     {"eq." + templateID},
		"select": {reportTemplateColumns},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	tpl := rows[0]
	tpl.Versions = []ReportTemplateVersion{}
	draft, err := ReadReportTemplateDraft(ctx, c, templateID)
	if err != nil && err != ErrNotFound {
		return nil, err
	}
	tpl.Draft = draft
	return &tpl, nil
}

// ReadReportTemplateDraft reads a draft through the caller's template-manager policy.
func ReadReportTemplateDraft(ctx context.Context, c Caller, templateID string) (*ReportTemplateDraft, error) {
	if !validID(templateID) {
		return nil, ErrInvalid
	}
	var drafts []ReportTemplateDraft
	if err := c.Get(ctx, "/rest/v1/report_template_drafts", url.Values{
		"template_id": {"eq." + templateID},
		"select":      {reportDraftColumns},
		"limit":       {"1"},
	}, &drafts); err != nil {
		return nil, Map(err)
	}
	if len(drafts) == 0 {
		return nil, ErrNotFound
	}
	return &drafts[0], nil
}

// ReadReportTemplateVersion reads a specific immutable snapshot through the caller's template policy.
func ReadReportTemplateVersion(ctx context.Context, c Caller, templateID string, versionNo int) (*ReportTemplateVersion, error) {
	if !validID(templateID) || versionNo < 1 || versionNo > 200 {
		return nil, ErrInvalid
	}
	key := reportVersionKey{templateID, versionNo}
	versions, err := readReportVersions(ctx, c, []reportVersionKey{key})
	if err != nil {
		return nil, err
	}
	version, found := versions[key]
	if !found {
		return nil, ErrNotFound
	}
	return &version, nil
}

// SaveReportTemplateDraft validates structured field definitions against the allow-list and saves the draft.
func SaveReportTemplateDraft(ctx context.Context, c Caller, templateID string, expectedRevision int, fields any) (int, error) {
	if !validID(templateID) {
		return 0, ErrInvalid
	}
	validatedFields, err := validateReportFields(fields)
	if err != nil {
		return 0, err
	}
	var newRevision int
	if err := c.RPC(ctx, "save_report_template_draft", map[string]any{
		"p_template":          templateID,
		"p_expected_revision": expectedRevision,
		"p_fields":            validatedFields,
	}, &newRevision); err != nil {
		return 0, Map(err)
	}
	return newRevision, nil
}

// PublishReportTemplate publishes the current draft atomically and returns the new version_no.
func PublishReportTemplate(ctx context.Context, c Caller, templateID string, expectedRevision int) (int, error) {
	if !validID(templateID) {
		return 0, ErrInvalid
	}
	var versionNo int
	if err := c.RPC(ctx, "publish_report_template", map[string]any{
		"p_template":          templateID,
		"p_expected_revision": expectedRevision,
	}, &versionNo); err != nil {
		return 0, Map(err)
	}
	return versionNo, nil
}

// ReportSubmissions lists visible submissions for a session and joins each with its exact bound version.
func ReportSubmissions(ctx context.Context, c Caller, sessionID string) ([]ReportSubmission, error) {
	return ReportSubmissionsFiltered(ctx, c, sessionID, "")
}

func ReportSubmissionsFiltered(ctx context.Context, c Caller, sessionID, submissionID string) ([]ReportSubmission, error) {
	if !validID(sessionID) || submissionID != "" && !validID(submissionID) {
		return nil, ErrInvalid
	}
	subs := []ReportSubmission{}
	q := url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {reportSubmissionCols},
		"order":      {"updated_at.desc,id"},
	}
	if submissionID != "" {
		q.Set("id", "eq."+submissionID)
		q.Set("limit", "1")
	}
	if err := c.Get(ctx, "/rest/v1/report_submissions", q, &subs); err != nil {
		return nil, Map(err)
	}
	if err := enrichSubmissionVersions(ctx, c, subs); err != nil {
		return nil, err
	}
	return subs, nil
}

// SubmitReport creates a new report submission bound to the template's latest published version.
func SubmitReport(ctx context.Context, c Caller, in SubmitReportInput) (*ReportSubmission, error) {
	if !validID(in.SessionID) || !validID(in.TemplateID) || in.ExpectedVersionNo < 1 || in.ExpectedVersionNo > 200 {
		return nil, ErrInvalid
	}
	answers, err := validateAnswersJSON(in.Answers)
	if err != nil {
		return nil, err
	}
	id, err := idResult(ctx, c, "submit_report", map[string]any{
		"p_session":           in.SessionID,
		"p_template":          in.TemplateID,
		"p_answers":           answers,
		"p_submission":        nil,
		"p_expected_revision": in.ExpectedVersionNo,
	})
	if err != nil {
		return nil, err
	}
	return readReportSubmission(ctx, c, id)
}

// UpdateReportSubmission updates an existing report submission while preserving its bound template version.
func UpdateReportSubmission(ctx context.Context, c Caller, submissionID string, in UpdateSubmissionInput) (*ReportSubmission, error) {
	if !validID(submissionID) || in.ExpectedRevision == nil {
		return nil, ErrInvalid
	}
	answers, err := validateAnswersJSON(in.Answers)
	if err != nil {
		return nil, err
	}
	sessionID := in.SessionID
	templateID := in.TemplateID
	if sessionID == "" || templateID == "" {
		var existing []struct {
			ID         string `json:"id"`
			SessionID  string `json:"session_id"`
			TemplateID string `json:"template_id"`
		}
		if err := c.Get(ctx, "/rest/v1/report_submissions", url.Values{
			"id":     {"eq." + submissionID},
			"select": {"id,session_id,template_id"},
			"limit":  {"1"},
		}, &existing); err != nil {
			return nil, Map(err)
		}
		if len(existing) == 0 {
			return nil, ErrNotAllowed
		}
		sessionID = existing[0].SessionID
		templateID = existing[0].TemplateID
	} else if !validID(sessionID) || !validID(templateID) {
		return nil, ErrInvalid
	}

	if _, err := idResult(ctx, c, "submit_report", map[string]any{
		"p_session":           sessionID,
		"p_template":          templateID,
		"p_answers":           answers,
		"p_submission":        submissionID,
		"p_expected_revision": *in.ExpectedRevision,
	}); err != nil {
		return nil, err
	}
	return readReportSubmission(ctx, c, submissionID)
}

// DeleteReportSubmission hard-deletes a report submission with optimistic concurrency check.
func DeleteReportSubmission(ctx context.Context, c Caller, submissionID string, expectedRevision int) error {
	if !validID(submissionID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "delete_report_submission", map[string]any{
		"p_report":   submissionID,
		"p_revision": expectedRevision,
	})
}

func readReportSubmission(ctx context.Context, c Caller, submissionID string) (*ReportSubmission, error) {
	var rows []ReportSubmission
	if err := c.Get(ctx, "/rest/v1/report_submissions", url.Values{
		"id":     {"eq." + submissionID},
		"select": {reportSubmissionCols},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	if err := enrichSubmissionVersions(ctx, c, rows); err != nil {
		return nil, err
	}
	return &rows[0], nil
}

type reportVersionKey struct {
	templateID string
	versionNo  int
}

// Fetch only the immutable version snapshots referenced by the response.
func readReportVersions(ctx context.Context, c Caller, keys []reportVersionKey) (map[reportVersionKey]ReportTemplateVersion, error) {
	versions := make(map[reportVersionKey]ReportTemplateVersion, len(keys))
	for batch := range slices.Chunk(keys, 32) {
		q := url.Values{"select": {reportVersionColumns}}
		if len(batch) == 1 {
			q.Set("template_id", "eq."+batch[0].templateID)
			q.Set("version_no", "eq."+strconv.Itoa(batch[0].versionNo))
		} else {
			clauses := make([]string, 0, len(batch))
			for _, key := range batch {
				clauses = append(clauses, "and(template_id.eq."+key.templateID+",version_no.eq."+strconv.Itoa(key.versionNo)+")")
			}
			q.Set("or", "("+strings.Join(clauses, ",")+")")
		}
		var rows []ReportTemplateVersion
		if err := c.Get(ctx, "/rest/v1/report_template_versions", q, &rows); err != nil {
			return nil, Map(err)
		}
		for _, row := range rows {
			versions[reportVersionKey{row.TemplateID, row.VersionNo}] = row
		}
	}
	return versions, nil
}

func enrichSubmissionVersions(ctx context.Context, c Caller, subs []ReportSubmission) error {
	keys := make([]reportVersionKey, 0, len(subs))
	seen := make(map[reportVersionKey]bool, len(subs))
	for _, sub := range subs {
		key := reportVersionKey{sub.TemplateID, sub.VersionNo}
		if !seen[key] && validID(key.templateID) {
			seen[key] = true
			keys = append(keys, key)
		}
	}
	versions, err := readReportVersions(ctx, c, keys)
	if err != nil {
		return err
	}
	for i := range subs {
		sub := &subs[i]
		if version, found := versions[reportVersionKey{sub.TemplateID, sub.VersionNo}]; found {
			sub.Title = version.Title
			sub.Fields = version.Fields
		}
	}
	return nil
}

func validateAnswersJSON(raw json.RawMessage) (json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || len(trimmed) > maxReportAnswersBytes || trimmed[0] != '{' {
		return nil, ErrInvalid
	}
	var obj map[string]any
	d := json.NewDecoder(bytes.NewReader(trimmed))
	d.UseNumber()
	if err := d.Decode(&obj); err != nil || obj == nil || d.Decode(&struct{}{}) != io.EOF {
		return nil, ErrInvalid
	}
	return json.RawMessage(trimmed), nil
}

func validateReportFields(fields any) (json.RawMessage, error) {
	if fields == nil {
		return nil, ErrInvalid
	}
	var raw []byte
	switch v := fields.(type) {
	case json.RawMessage:
		raw = v
	case []byte:
		raw = v
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return nil, ErrInvalid
		}
		raw = b
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || len(trimmed) > maxReportFieldsBytes || trimmed[0] != '[' {
		return nil, ErrInvalid
	}
	var list []any
	d := json.NewDecoder(bytes.NewReader(trimmed))
	d.UseNumber()
	if err := d.Decode(&list); err != nil || list == nil || d.Decode(&struct{}{}) != io.EOF {
		return nil, ErrInvalid
	}
	if len(list) > maxReportFieldsCount {
		return nil, ErrInvalid
	}
	seenIDs := make(map[string]bool, len(list))
	for _, item := range list {
		if !validReportField(item, false, seenIDs) {
			return nil, ErrInvalid
		}
	}
	return json.RawMessage(trimmed), nil
}

func allowedFieldKeys(fieldType string) map[string]bool {
	keys := map[string]bool{"id": true, "type": true, "label": true, "help": true, "required": true}
	switch fieldType {
	case "text", "long_text":
		keys["max_length"] = true
	case "number":
		keys["min"] = true
		keys["max"] = true
	case "choice", "multi_choice":
		keys["choices"] = true
	case "table":
		keys["columns"] = true
		keys["max_rows"] = true
	}
	return keys
}

func validReportField(raw any, inTable bool, seenIDs map[string]bool) bool {
	f, ok := raw.(map[string]any)
	if !ok || f == nil {
		return false
	}
	fieldType, ok := f["type"].(string)
	if !ok {
		return false
	}
	if inTable {
		if fieldType != "text" && fieldType != "number" && fieldType != "choice" {
			return false
		}
	} else {
		switch fieldType {
		case "text", "long_text", "number", "choice", "multi_choice", "yes_no", "date", "table":
		default:
			return false
		}
	}
	allowed := allowedFieldKeys(fieldType)
	for k := range f {
		if !allowed[k] {
			return false
		}
	}
	id, ok := f["id"].(string)
	if !ok || !reportFieldIDRe.MatchString(id) || seenIDs[id] {
		return false
	}
	seenIDs[id] = true

	label, ok := f["label"].(string)
	if !ok || utf8.RuneCountInString(label) < 1 || utf8.RuneCountInString(label) > maxFieldLabelRunes {
		return false
	}
	if helpVal, hasHelp := f["help"]; hasHelp {
		help, ok := helpVal.(string)
		if !ok || utf8.RuneCountInString(help) > maxFieldHelpRunes {
			return false
		}
	}
	if reqVal, hasReq := f["required"]; hasReq {
		if _, ok := reqVal.(bool); !ok {
			return false
		}
	}
	switch fieldType {
	case "text", "long_text":
		if maxLenVal, hasMaxLen := f["max_length"]; hasMaxLen {
			num, ok := maxLenVal.(json.Number)
			if !ok || !positiveIntRe.MatchString(num.String()) {
				return false
			}
			n, err := strconv.Atoi(num.String())
			maxAllowed := 500
			if fieldType == "long_text" {
				maxAllowed = 2000
			}
			if err != nil || n < 1 || n > maxAllowed {
				return false
			}
		}
	case "number":
		var minVal, maxVal float64
		var hasMin, hasMax bool
		if rawMin, ok := f["min"]; ok {
			v, valid := validBoundNumber(rawMin)
			if !valid {
				return false
			}
			minVal, hasMin = v, true
		}
		if rawMax, ok := f["max"]; ok {
			v, valid := validBoundNumber(rawMax)
			if !valid {
				return false
			}
			maxVal, hasMax = v, true
		}
		if hasMin && hasMax && minVal > maxVal {
			return false
		}
	case "choice", "multi_choice":
		if !validReportChoices(f["choices"]) {
			return false
		}
	case "table":
		maxRowsNum, ok := f["max_rows"].(json.Number)
		if !ok || !maxRowsIntRe.MatchString(maxRowsNum.String()) {
			return false
		}
		maxRows, err := strconv.Atoi(maxRowsNum.String())
		if err != nil || maxRows < 1 || maxRows > maxTableRows {
			return false
		}
		cols, ok := f["columns"].([]any)
		if !ok || len(cols) < 1 || len(cols) > maxTableColumns {
			return false
		}
		colIDs := make(map[string]bool, len(cols))
		for _, col := range cols {
			if !validReportField(col, true, colIDs) {
				return false
			}
		}
	}
	return true
}

func validBoundNumber(raw any) (float64, bool) {
	num, ok := raw.(json.Number)
	if !ok || len(num.String()) > 20 {
		return 0, false
	}
	v, err := num.Float64()
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > maxNumberBound {
		return 0, false
	}
	return v, true
}

func validReportChoices(raw any) bool {
	items, ok := raw.([]any)
	if !ok || len(items) < minChoicesCount || len(items) > maxChoicesCount {
		return false
	}
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		obj, ok := item.(map[string]any)
		if !ok || obj == nil || len(obj) != 2 {
			return false
		}
		id, okID := obj["id"].(string)
		label, okLabel := obj["label"].(string)
		if !okID || !okLabel || !reportFieldIDRe.MatchString(id) || seen[id] {
			return false
		}
		if utf8.RuneCountInString(label) < 1 || utf8.RuneCountInString(label) > maxFieldLabelRunes {
			return false
		}
		seen[id] = true
	}
	return true
}
