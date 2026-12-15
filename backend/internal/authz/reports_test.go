package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"testing"

	"cob-aquatics/internal/services/supabase"
)

const (
	repProgID    = "00000000-0000-4000-8000-000000005001"
	repCentreID  = "00000000-0000-4000-8000-000000000021"
	repFamilyID  = "00000000-0000-4000-8000-000000000031"
	repSessionID = "00000000-0000-4000-8000-000000000041"
	repStaffID   = "00000000-0000-4000-8000-000000000051"
	repAuthorID  = "00000000-0000-4000-8000-000000000061"
	repNoteID    = "00000000-0000-4000-8000-000000000071"
	repTplID     = "00000000-0000-4000-8000-000000000081"
	repSub1ID    = "00000000-0000-4000-8000-000000000091"
	repSub2ID    = "00000000-0000-4000-8000-000000000092"
)

func TestSessionNotesValidationAndEmailStripping(t *testing.T) {
	ctx := context.Background()

	noCall := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) {
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}

	if _, err := SessionNotes(ctx, noCall, "bad"); err != ErrInvalid {
		t.Fatalf("SessionNotes bad id = %v", err)
	}
	tooLong := strings.Repeat("é", 2001)
	badStaff := "not-a-uuid"
	for i, in := range []AddNoteInput{
		{SessionID: "bad", NoteType: "general", Body: "ok"},
		{SessionID: repSessionID, NoteType: "weekly", Body: "ok"},
		{SessionID: repSessionID, NoteType: "general", Body: "   "},
		{SessionID: repSessionID, NoteType: "general", Body: tooLong},
		{SessionID: repSessionID, NoteType: "coaching", Body: "ok", SubjectStaffID: &badStaff},
	} {
		if _, err := AddSessionNote(ctx, noCall, in); err != ErrInvalid {
			t.Fatalf("AddSessionNote case %d = %v", i, err)
		}
	}
	if _, err := UpdateSessionNote(ctx, noCall, "bad", "ok", false); err != ErrInvalid {
		t.Fatalf("UpdateSessionNote bad id = %v", err)
	}
	if _, err := UpdateSessionNote(ctx, noCall, repNoteID, "  ", false); err != ErrInvalid {
		t.Fatalf("UpdateSessionNote empty body = %v", err)
	}
	if _, err := UpdateSessionNote(ctx, noCall, repNoteID, tooLong, false); err != ErrInvalid {
		t.Fatalf("UpdateSessionNote >2000 runes = %v", err)
	}
	if _, err := PatchSessionNote(ctx, noCall, repNoteID, UpdateNoteInput{}); err != ErrInvalid {
		t.Fatalf("PatchSessionNote empty = %v", err)
	}
	if err := DeleteSessionNote(ctx, noCall, "bad"); err != ErrInvalid {
		t.Fatalf("DeleteSessionNote bad id = %v", err)
	}

	var profSelect string
	var notesOrder string
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/session_notes":
				notesOrder = q.Get("order")
				return `[{"id":"` + repNoteID + `","session_id":"` + repSessionID + `","author_account_id":"` + repAuthorID + `","note_type":"coaching","body":"Great pacing","done":false,"subject_staff_id":"` + repStaffID + `","created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:00:00Z"}]`, nil
			case "/rest/v1/profiles":
				profSelect = q.Get("select")
				return `[{"id":"` + repAuthorID + `","first_name":"Casey","last_name":"Ng","email":"casey@secret.invalid"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}
	notes, err := SessionNotes(ctx, m, repSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if notesOrder != "created_at.desc,id" {
		t.Fatalf("notes order = %q", notesOrder)
	}
	if profSelect != "id,first_name,last_name" {
		t.Fatalf("profiles select leaked/changed: %q", profSelect)
	}
	if len(notes) != 1 || notes[0].Author == nil || *notes[0].Author.FirstName != "Casey" || *notes[0].Author.LastName != "Ng" {
		t.Fatalf("notes = %+v", notes)
	}
	raw, _ := json.Marshal(notes)
	if strings.Contains(string(raw), "email") || strings.Contains(string(raw), "secret.invalid") {
		t.Fatalf("email leaked in serialized notes: %s", raw)
	}
}

func TestAddUpdateDeleteSessionNote(t *testing.T) {
	ctx := context.Background()
	exact2000 := strings.Repeat("é", 2000)
	var rpcCalls []string
	var lastArgs map[string]any
	doneState := false
	bodyState := exact2000

	m := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			rpcCalls = append(rpcCalls, name)
			lastArgs = body
			switch name {
			case "add_session_note":
				return `"` + repNoteID + `"`, nil
			case "update_session_note":
				if body["p_body"] != nil {
					bodyState = body["p_body"].(string)
				}
				if body["p_done"] != nil {
					doneState = body["p_done"].(bool)
				}
				return "", nil
			case "delete_session_note":
				return "", nil
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/session_notes":
				b, _ := json.Marshal(bodyState)
				return `[{"id":"` + repNoteID + `","session_id":"` + repSessionID + `","author_account_id":"` + repAuthorID + `","note_type":"todo","body":` + string(b) + `,"done":` + jsonBool(doneState) + `,"subject_staff_id":null,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:01:00Z"}]`, nil
			case "/rest/v1/profiles":
				return `[{"id":"` + repAuthorID + `","first_name":"Casey","last_name":"Ng"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}

	created, err := AddSessionNote(ctx, m, AddNoteInput{
		SessionID: repSessionID,
		NoteType:  "todo",
		Body:      exact2000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if created.ID != repNoteID || lastArgs["p_subject_staff"] != nil || created.Author == nil || *created.Author.FirstName != "Casey" {
		t.Fatalf("created = %+v, args = %+v", created, lastArgs)
	}

	// Partial done-only toggle leaves p_body nil.
	onlyDone := true
	updated, err := PatchSessionNote(ctx, m, repNoteID, UpdateNoteInput{Done: &onlyDone})
	if err != nil {
		t.Fatal(err)
	}
	if !updated.Done || lastArgs["p_body"] != nil || lastArgs["p_done"] != true {
		t.Fatalf("partial patch = %+v, args = %+v", updated, lastArgs)
	}

	// Full UpdateSessionNote passes both p_body and p_done.
	updated2, err := UpdateSessionNote(ctx, m, repNoteID, "Updated text", false)
	if err != nil {
		t.Fatal(err)
	}
	if updated2.Done || updated2.Body != "Updated text" || lastArgs["p_body"] != "Updated text" || lastArgs["p_done"] != false {
		t.Fatalf("full update = %+v, args = %+v", updated2, lastArgs)
	}

	if err := DeleteSessionNote(ctx, m, repNoteID); err != nil {
		t.Fatal(err)
	}
	if len(rpcCalls) != 4 {
		t.Fatalf("rpcCalls = %v", rpcCalls)
	}
}

func TestReportTemplatesScopeValidationAndAssembly(t *testing.T) {
	ctx := context.Background()
	noCall := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}

	cID := repCentreID
	fID := repFamilyID
	badID := "bad"
	for i, in := range []CreateTemplateInput{
		{ProgramID: "bad", CentreID: &cID, Title: "T"},
		{ProgramID: repProgID, CentreID: nil, FamilyID: nil, Title: "T"},
		{ProgramID: repProgID, CentreID: &cID, FamilyID: &fID, Title: "T"},
		{ProgramID: repProgID, CentreID: &badID, Title: "T"},
		{ProgramID: repProgID, FamilyID: &badID, Title: "T"},
		{ProgramID: repProgID, CentreID: &cID, Title: "   "},
		{ProgramID: repProgID, CentreID: &cID, Title: strings.Repeat("x", 201)},
	} {
		if _, err := CreateReportTemplate(ctx, noCall, in); err != ErrInvalid {
			t.Fatalf("CreateReportTemplate XOR/validation case %d = %v", i, err)
		}
	}

	// CreateReportTemplate succeeds for centre or family scope and reads back template + draft.
	var createArgs map[string]any
	createMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name != "create_report_template" {
				t.Fatalf("unexpected rpc %s", name)
			}
			createArgs = body
			return `"` + repTplID + `"`, nil
		},
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/report_templates":
				return `[{"id":"` + repTplID + `","program_id":"` + repProgID + `","centre_id":"` + repCentreID + `","family_id":null,"title":"Pool Safety","latest_version_no":0,"created_at":"2040-01-01T00:00:00Z"}]`, nil
			case "/rest/v1/report_template_drafts":
				return `[{"template_id":"` + repTplID + `","revision":1,"fields":[],"updated_at":"2040-01-01T00:00:00Z"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}
	createdTpl, err := CreateReportTemplate(ctx, createMock, CreateTemplateInput{
		ProgramID: repProgID,
		CentreID:  &cID,
		Title:     "Pool Safety",
	})
	if err != nil || createdTpl.ID != repTplID || createdTpl.Draft == nil || createdTpl.Draft.Revision != 1 || createArgs["p_family"] != nil {
		t.Fatalf("createdTpl = %+v, args = %+v, err = %v", createdTpl, createArgs, err)
	}

	if _, err := ReportTemplates(ctx, noCall, "bad"); err != ErrInvalid {
		t.Fatalf("ReportTemplates bad program = %v", err)
	}

	// The list requests just the latest version; no draft is visible to the supervisor.
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/report_templates":
				if q.Get("program_id") != "eq."+repProgID {
					t.Fatalf("program filter = %v", q)
				}
				return `[{"id":"` + repTplID + `","program_id":"` + repProgID + `","centre_id":"` + repCentreID + `","family_id":null,"title":"Pool Safety","latest_version_no":2,"created_at":"2040-01-01T00:00:00Z"}]`, nil
			case "/rest/v1/report_template_drafts":
				return `[]`, nil
			case "/rest/v1/report_template_versions":
				if q.Get("template_id") != "eq."+repTplID || q.Get("version_no") != "eq.2" {
					t.Fatalf("latest version query = %v", q)
				}
				return `[{"template_id":"` + repTplID + `","version_no":2,"title":"Pool Safety","fields":[{"id":"q2","type":"text","label":"Q2"}],"published_at":"2040-01-03T00:00:00Z"},{"template_id":"` + repTplID + `","version_no":1,"title":"Pool Safety","fields":[{"id":"q1","type":"text","label":"Q1"}],"published_at":"2040-01-02T00:00:00Z"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}
	tpls, err := ReportTemplates(ctx, m, repProgID)
	if err != nil {
		t.Fatal(err)
	}
	if len(tpls) != 1 || tpls[0].Draft != nil || len(tpls[0].Versions) != 1 || tpls[0].Versions[0].VersionNo != 2 {
		t.Fatalf("assembled templates = %+v", tpls)
	}

	// Manager sees draft when returned by RLS.
	m.getFn = func(path string, q url.Values) (string, error) {
		switch path {
		case "/rest/v1/report_templates":
			if q.Get("centre_id") != "" {
				return `[]`, nil
			}
			if q.Get("family_id") != "" && q.Get("family_id") != "eq."+repFamilyID {
				t.Fatalf("family query = %v", q)
			}
			return `[{"id":"` + repTplID + `","program_id":"` + repProgID + `","centre_id":null,"family_id":"` + repFamilyID + `","title":"North Report","latest_version_no":0,"created_at":"2040-01-01T00:00:00Z"}]`, nil
		case "/rest/v1/report_template_drafts":
			return `[{"template_id":"` + repTplID + `","revision":3,"fields":[],"updated_at":"2040-01-04T00:00:00Z"}]`, nil
		case "/rest/v1/report_template_versions":
			return `[]`, nil
		}
		return "", nil
	}
	mgrTpls, err := ReportTemplates(ctx, m, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(mgrTpls) != 1 || mgrTpls[0].Draft == nil || mgrTpls[0].Draft.Revision != 3 || len(mgrTpls[0].Versions) != 0 {
		t.Fatalf("manager templates = %+v", mgrTpls)
	}

	filtered, err := ReportTemplatesFiltered(ctx, m, ReportTemplateFilter{FamilyID: repFamilyID})
	if err != nil || len(filtered) != 1 {
		t.Fatalf("filter family = %+v, %v", filtered, err)
	}
	filteredCentre, err := ReportTemplatesFiltered(ctx, m, ReportTemplateFilter{CentreID: repCentreID})
	if err != nil || len(filteredCentre) != 0 {
		t.Fatalf("filter centre = %+v, %v", filteredCentre, err)
	}
	if _, err := ReportTemplatesFiltered(ctx, m, ReportTemplateFilter{CentreID: repCentreID, FamilyID: repFamilyID}); err != ErrInvalid {
		t.Fatalf("filter both = %v", err)
	}
}

func TestSaveDraftFieldAllowListAndStaleMapping(t *testing.T) {
	ctx := context.Background()
	noCall := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}

	badPayloads := []string{
		`null`,
		`{}`,
		`[{"id":"a","type":"blob","label":"Bad"}]`,
		`[{"id":"a","type":"text","label":"Ok","extra":1}]`,
		`[{"id":"BadID","type":"text","label":"Ok"}]`,
		`[{"id":"a","type":"text","label":"A"},{"id":"a","type":"text","label":"B"}]`,
		`[{"id":"a","type":"choice","label":"C","choices":[{"id":"x","label":"X"}]}]`,
		`[{"id":"a","type":"choice","label":"C","choices":[{"id":"x","label":"X","extra":1},{"id":"y","label":"Y"}]}]`,
		`[{"id":"a","type":"text","label":"T","max_length":501}]`,
		`[{"id":"a","type":"number","label":"N","min":10,"max":5}]`,
		`[{"id":"a","type":"table","label":"Tbl","max_rows":2,"columns":[{"id":"c1","type":"long_text","label":"Long"}]}]`,
		`[{"id":"a","type":"table","label":"Tbl","max_rows":51,"columns":[{"id":"c1","type":"text","label":"Col"}]}]`,
	}
	for i, raw := range badPayloads {
		if _, err := SaveReportTemplateDraft(ctx, noCall, repTplID, 1, json.RawMessage(raw)); err != ErrInvalid {
			t.Fatalf("badPayload[%d] = %v (%s)", i, err, raw)
		}
	}

	validFields := json.RawMessage(`[
		{"id":"summary","type":"long_text","label":"Summary","required":true,"max_length":1000},
		{"id":"count","type":"number","label":"Count","min":0,"max":50},
		{"id":"lane","type":"choice","label":"Lane","choices":[{"id":"good","label":"Good"},{"id":"tight","label":"Tight"}]},
		{"id":"staffing","type":"table","label":"Staffing","max_rows":5,"columns":[
			{"id":"role","type":"text","label":"Role"},
			{"id":"qty","type":"number","label":"Qty","min":1,"max":10}
		]}
	]`)

	staleMock := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			return "", &supabase.APIError{StatusCode: 409, Code: "40001", Message: "stale"}
		},
	}
	if _, err := SaveReportTemplateDraft(ctx, staleMock, repTplID, 1, validFields); err != ErrStale {
		t.Fatalf("SaveReportTemplateDraft stale = %v", err)
	}
	if _, err := PublishReportTemplate(ctx, staleMock, repTplID, 1); err != ErrStale {
		t.Fatalf("PublishReportTemplate stale = %v", err)
	}

	okMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name == "save_report_template_draft" {
				if body["p_expected_revision"] != 1 {
					t.Fatalf("expected rev = %v", body["p_expected_revision"])
				}
				return `2`, nil
			}
			if name == "publish_report_template" {
				return `1`, nil
			}
			return "", nil
		},
	}
	rev, err := SaveReportTemplateDraft(ctx, okMock, repTplID, 1, validFields)
	if err != nil || rev != 2 {
		t.Fatalf("SaveReportTemplateDraft = %d, %v", rev, err)
	}
	vNo, err := PublishReportTemplate(ctx, okMock, repTplID, 2)
	if err != nil || vNo != 1 {
		t.Fatalf("PublishReportTemplate = %d, %v", vNo, err)
	}
}

func TestReportSubmissionsBindExactVersionFields(t *testing.T) {
	ctx := context.Background()

	// V1 submission keeps V1 fields even after V2 is published and used by a newer submission.
	v1Fields := `[{"id":"summary","type":"text","label":"V1 Summary"}]`
	v2Fields := `[{"id":"other","type":"text","label":"V2 Question"}]`

	var subSelect, verSelect string
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/report_submissions":
				subSelect = q.Get("select")
				if q.Get("id") == "eq."+repSub1ID {
					return `[{"id":"` + repSub1ID + `","session_id":"` + repSessionID + `","template_id":"` + repTplID + `","version_no":1,"author_account_id":"` + repAuthorID + `","answers":{"summary":"edited"},"revision":2,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:05:00Z"}]`, nil
				}
				return `[
					{"id":"` + repSub2ID + `","session_id":"` + repSessionID + `","template_id":"` + repTplID + `","version_no":2,"author_account_id":"` + repAuthorID + `","answers":{"other":"fresh"},"revision":1,"created_at":"2040-01-07T12:00:00Z","updated_at":"2040-01-07T12:00:00Z"},
					{"id":"` + repSub1ID + `","session_id":"` + repSessionID + `","template_id":"` + repTplID + `","version_no":1,"author_account_id":"` + repAuthorID + `","answers":{"summary":"ok"},"revision":1,"created_at":"2040-01-06T12:00:00Z","updated_at":"2040-01-06T12:00:00Z"}
				]`, nil
			case "/rest/v1/report_template_versions":
				verSelect = q.Get("select")
				return `[
					{"template_id":"` + repTplID + `","version_no":1,"title":"Report V1","fields":` + v1Fields + `},
					{"template_id":"` + repTplID + `","version_no":2,"title":"Report V2","fields":` + v2Fields + `}
				]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name == "submit_report" {
				if body["p_session"] != repSessionID || body["p_template"] != repTplID || body["p_submission"] != repSub1ID || body["p_expected_revision"] != 1 {
					t.Fatalf("submit_report update args = %+v", body)
				}
				return `"` + repSub1ID + `"`, nil
			}
			if name == "delete_report_submission" {
				return "", &supabase.APIError{StatusCode: 409, Code: "40001", Message: "stale"}
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}

	subs, err := ReportSubmissions(ctx, m, repSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(strings.Split(subSelect, ","), "template_version_id") || slices.Contains(strings.Split(verSelect, ","), "id") {
		t.Fatalf("unexpected schema columns in select: sub=%q ver=%q", subSelect, verSelect)
	}
	if len(subs) != 2 {
		t.Fatalf("subs len = %d", len(subs))
	}
	if subs[0].VersionNo != 2 || string(subs[0].Fields) != v2Fields || subs[0].Title != "Report V2" {
		t.Fatalf("sub[0] = %+v", subs[0])
	}
	if subs[1].VersionNo != 1 || string(subs[1].Fields) != v1Fields || subs[1].Title != "Report V1" {
		t.Fatalf("sub[1] did not keep V1 fields: %+v", subs[1])
	}

	// SubmitReport passes the displayed version and reads back its bound fields.
	noCall := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}
	var submitArgs map[string]any
	submitMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name != "submit_report" {
				t.Fatalf("unexpected rpc %s", name)
			}
			submitArgs = body
			return `"` + repSub1ID + `"`, nil
		},
		getFn: m.getFn,
	}
	if _, err := SubmitReport(ctx, noCall, SubmitReportInput{SessionID: repSessionID, TemplateID: repTplID, ExpectedVersionNo: 1, Answers: json.RawMessage(`[]`)}); err != ErrInvalid {
		t.Fatalf("SubmitReport array answers = %v", err)
	}
	createdSub, err := SubmitReport(ctx, submitMock, SubmitReportInput{
		SessionID:         repSessionID,
		TemplateID:        repTplID,
		ExpectedVersionNo: 1,
		Answers:           json.RawMessage(`{"summary":"ok"}`),
	})
	if err != nil || createdSub.ID != repSub1ID || string(createdSub.Fields) != v1Fields || submitArgs["p_submission"] != nil || submitArgs["p_expected_revision"] != 1 {
		t.Fatalf("SubmitReport = %+v, args = %+v, err = %v", createdSub, submitArgs, err)
	}

	// UpdateReportSubmission looks up session_id + template_id and returns V1 bound fields.
	rev1 := 1
	updated, err := UpdateReportSubmission(ctx, m, repSub1ID, UpdateSubmissionInput{
		Answers:          json.RawMessage(`{"summary":"edited"}`),
		ExpectedRevision: &rev1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.VersionNo != 1 || string(updated.Fields) != v1Fields || updated.Revision != 2 {
		t.Fatalf("updated submission = %+v", updated)
	}

	if err := DeleteReportSubmission(ctx, m, repSub1ID, 1); err != ErrStale {
		t.Fatalf("DeleteReportSubmission stale = %v", err)
	}
}

func jsonBool(b bool) string {
	if b {
		return "true"
	}
	return "false"
}
