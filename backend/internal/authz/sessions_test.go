package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"

	"cob-aquatics/internal/services/supabase"
)

type sessMock struct {
	getFn func(path string, q url.Values) (string, error)
	rpcFn func(name string, body map[string]any) (string, error)
}

func (m *sessMock) Get(_ context.Context, path string, q url.Values, out any) error {
	raw, err := m.getFn(path, q)
	if err != nil {
		return err
	}
	return json.Unmarshal([]byte(raw), out)
}

func (m *sessMock) RPC(_ context.Context, name string, body any, out any) error {
	args, _ := body.(map[string]any)
	raw, err := m.rpcFn(name, args)
	if err != nil {
		return err
	}
	if out == nil || raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), out)
}

const (
	sessTestAcc     = "00000000-0000-4000-8000-000000000010"
	sessTestStaff   = "00000000-0000-4000-8000-000000000015"
	sessTestCentre1 = "00000000-0000-4000-8000-000000000021"
	sessTestCentre2 = "00000000-0000-4000-8000-000000000022"
	sessTestFamily  = "00000000-0000-4000-8000-000000000031"
	sessTestDes     = "00000000-0000-4000-8000-000000000041"
	sessTestDes2    = "00000000-0000-4000-8000-000000000042"
	sessTestInst1   = "00000000-0000-4000-8000-000000000051"
	sessTestPool1   = "00000000-0000-4000-8000-000000000061"
	sessTestMt1     = "00000000-0000-4000-8000-000000000081"
	sessTestCls1    = "00000000-0000-4000-8000-000000000091"
	sessTestReq1    = "00000000-0000-4000-8000-000000000071"
)

func snapshotMock(t *testing.T, data sessionSnapshot) *sessMock {
	t.Helper()
	return &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
		if name != "my_session_snapshot" {
			t.Fatalf("unexpected rpc %q", name)
		}
		response := data
		response.AccountID = sessTestAcc
		if response.Centres == nil {
			response.Centres = []TeamCentre{}
		}
		if session := args["p_session"].(*string); session != nil {
			response.Sessions = []snapshotRow{}
			for _, row := range data.Sessions {
				if row.ID == *session {
					response.Sessions = append(response.Sessions, row)
				}
			}
		}
		b, err := json.Marshal(response)
		return string(b), err
	}}
}

func TestSessionsMineAccessAndCentres(t *testing.T) {
	ctx := t.Context()
	future := time.Now().UTC().Add(time.Hour).Format(time.RFC3339)
	progMock := snapshotMock(t, sessionSnapshot{
		Centres: []TeamCentre{{ID: sessTestCentre1, Name: "Cedar"}},
		Sessions: []snapshotRow{
			{Session: Session{ID: id2, CentreName: "Maple"}, SessionAccessSources: SessionAccessSources{Linked: true}},
			{Session: Session{ID: id1, CentreName: "Cedar"}, Oversees: true, FinalLessonEnd: "2026-02-14T16:00:00Z"},
		},
	})
	res, err := SessionsMine(ctx, progMock, sessTestAcc)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Centres) != 1 || res.Centres[0].ID != sessTestCentre1 {
		t.Fatalf("centres = %+v", res.Centres)
	}
	if len(res.Sessions) != 2 || res.Sessions[0].ID != id2 || res.Sessions[0].Access != "linked" || res.Sessions[0].CentreName != "Maple" || res.Sessions[1].ID != id1 || res.Sessions[1].Access != "oversight" || res.Sessions[1].CentreName != "Cedar" || res.Sessions[1].FinalLessonEnd != "2026-02-14T16:00:00Z" {
		t.Fatalf("sessions = %+v", res.Sessions)
	}

	// Instructor with active coverage sees covering, centre_name populated, and empty Centres.
	covMock := snapshotMock(t, sessionSnapshot{Sessions: []snapshotRow{
		{Session: Session{ID: id3, CentreName: "Cedar"}, SessionAccessSources: SessionAccessSources{InstructorWindowEnd: &future}},
	}})
	covRes, err := SessionsMine(ctx, covMock, sessTestAcc)
	if err != nil {
		t.Fatal(err)
	}
	if len(covRes.Centres) != 0 || len(covRes.Sessions) != 1 || covRes.Sessions[0].Access != "covering" || covRes.Sessions[0].CentreName != "Cedar" || covRes.Sessions[0].WindowEnd == nil || *covRes.Sessions[0].WindowEnd != future || covRes.Sessions[0].SupervisorWindowEnd != nil {
		t.Fatalf("cov = %+v", covRes)
	}
}

func TestCurrentSessionValidationAndMasking(t *testing.T) {
	ctx := t.Context()
	if _, err := CurrentSession(ctx, &sessMock{}, sessTestAcc, "bad"); err != ErrInvalid {
		t.Fatalf("bad id: %v", err)
	}
	empty := snapshotMock(t, sessionSnapshot{})
	if _, err := CurrentSession(ctx, empty, sessTestAcc, id1); err != ErrNotFound {
		t.Fatalf("no access: %v", err)
	}
	if _, err := CurrentSession(ctx, empty, id3, id1); err != ErrNotAllowed {
		t.Fatalf("wrong account: %v", err)
	}
}

func TestSupervisorResponsibleAndCoveringCrossSessionIsolation(t *testing.T) {
	ctx := t.Context()
	future := time.Now().UTC().Add(time.Hour).Format(time.RFC3339)
	designation1, designation2, teacher := sessTestDes, sessTestDes2, id3
	data := sessionSnapshot{
		Sessions: []snapshotRow{
			{Session: Session{ID: id2, SupervisorDesignationID: &designation2}, SessionAccessSources: SessionAccessSources{Linked: true, SupervisorWindowEnd: &future}},
			{Session: Session{ID: id1, SupervisorDesignationID: &designation1}, Responsible: true},
		},
		Instructors: []SessionInstructor{{ID: sessTestInst1, AccountID: &teacher}},
	}
	aliceMock := snapshotMock(t, data)
	mine, err := SessionsMine(ctx, aliceMock, sessTestAcc)
	if err != nil {
		t.Fatal(err)
	}
	if len(mine.Sessions) != 2 || mine.Sessions[0].ID != id2 || mine.Sessions[0].Access != "covering" || !mine.Sessions[0].Linked || mine.Sessions[0].WindowEnd == nil || *mine.Sessions[0].WindowEnd != future || mine.Sessions[1].ID != id1 || mine.Sessions[1].Access != "responsible" {
		t.Fatalf("cross-session mine = %+v", mine.Sessions)
	}

	d1, err := CurrentSession(ctx, aliceMock, sessTestAcc, id1)
	if err != nil {
		t.Fatal(err)
	}
	if d1.Access.Mode != "responsible" || d1.Access.WindowEnd != nil || d1.Session.SupervisorDesignationID == nil || d1.Instructors[0].AccountID == nil {
		t.Fatalf("S1 should remain responsible: %+v", d1)
	}

	d2, err := CurrentSession(ctx, aliceMock, sessTestAcc, id2)
	if err != nil {
		t.Fatal(err)
	}
	if d2.Access.Mode != "covering" || d2.Access.WindowEnd == nil || *d2.Access.WindowEnd != future || d2.Session.SupervisorDesignationID != nil || d2.Instructors[0].AccountID != nil {
		t.Fatalf("S2 should be covering with windowEnd and masked supervisor: %+v", d2)
	}

	// An expired supervisor grant falls back to the separate instructor link.
	data.Sessions[0].SupervisorWindowEnd = nil
	aliceMockExpired := snapshotMock(t, data)
	d2Expired, err := CurrentSession(ctx, aliceMockExpired, sessTestAcc, id2)
	if err != nil {
		t.Fatal(err)
	}
	if d2Expired.Access.Mode != "linked" || d2Expired.Access.WindowEnd != nil || d2Expired.Session.SupervisorDesignationID != nil || d2Expired.Instructors[0].AccountID != nil {
		t.Fatalf("expired coverage did not fall back to linked access: %+v", d2Expired)
	}
}

func TestSessionMutationsAndErrorMapping(t *testing.T) {
	ctx := context.Background()

	// Validation refuses bad input before calling DB.
	badMock := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected RPC %s", name)
			return "", nil
		},
	}
	if _, err := CreateSession(ctx, badMock, sessTestAcc, CreateSessionInput{ProgramID: "bad"}); err != ErrInvalid {
		t.Fatalf("bad create: %v", err)
	}
	if _, err := UpdateSession(ctx, badMock, id1, UpdateSessionInput{}); err != ErrInvalid {
		t.Fatalf("missing expected_revision: %v", err)
	}
	if err := ArchiveSession(ctx, badMock, "bad"); err != ErrInvalid {
		t.Fatalf("bad archive: %v", err)
	}
	if _, _, err := ReplaceSessionInstructors(ctx, badMock, id1, nil, 1); err != ErrInvalid {
		t.Fatalf("nil roster: %v", err)
	}
	if _, _, err := ReplaceSessionClasses(ctx, badMock, id1, nil, 1); err != ErrInvalid {
		t.Fatalf("nil classes: %v", err)
	}

	// Partial PATCH sends only present keys and maps 40001 -> ErrStale.
	var capturedFields map[string]any
	staleMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			capturedFields = body["p_fields"].(map[string]any)
			return "", &supabase.APIError{StatusCode: 409, Code: "40001", Message: "stale"}
		},
	}
	var upIn UpdateSessionInput
	if err := json.Unmarshal([]byte(`{"season":"Summer","team_id":null,"expected_revision":1}`), &upIn); err != nil {
		t.Fatal(err)
	}
	if _, err := UpdateSession(ctx, staleMock, id1, upIn); err != ErrStale {
		t.Fatalf("stale: %v", err)
	}
	if len(capturedFields) != 2 || capturedFields["season"] != "Summer" || capturedFields["team_id"] != nil {
		t.Fatalf("partial fields = %+v", capturedFields)
	}

	// ReplaceSessionClasses maps instructor_id -> session_instructor_id and strips inactive rows.
	var capturedClasses []map[string]any
	classMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name != "replace_classes" || body["p_expected_revision"] != 4 {
				t.Fatalf("rpc %s", name)
			}
			capturedClasses = body["p_classes"].([]map[string]any)
			return `[{"id":"` + id2 + `","session_id":"` + id1 + `","code":"A","level":"L1","session_instructor_id":"` + sessTestInst1 + `","start_time":"09:00:00","end_time":"09:30:00","active":true},{"id":"` + id3 + `","session_id":"` + id1 + `","code":"B","level":"L2","session_instructor_id":"` + sessTestInst1 + `","start_time":"09:30:00","end_time":"10:00:00","active":false}]`, nil
		},
	}
	classes, revision, err := ReplaceSessionClasses(ctx, classMock, id1, []ClassInput{{
		Code: "A", Level: "L1", InstructorID: sessTestInst1, StartTime: "09:00", EndTime: "09:30",
	}}, 4)
	if err != nil || revision != 5 {
		t.Fatalf("class revision = %d, error = %v", revision, err)
	}
	if len(capturedClasses) != 1 || capturedClasses[0]["session_instructor_id"] != sessTestInst1 {
		t.Fatalf("captured classes = %+v", capturedClasses)
	}
	if len(classes) != 1 || classes[0].Code != "A" {
		t.Fatalf("returned classes = %+v", classes)
	}

	// Neither writer may claim a revision from a later commit.
	rosterMock := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			t.Fatal("unexpected read after roster write")
			return "", nil
		},
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name != "replace_session_instructors" || body["p_expected_revision"] != 5 {
				t.Fatalf("rpc %s %v", name, body)
			}
			return "[]", nil
		},
	}
	if _, rev, err := ReplaceSessionInstructors(ctx, rosterMock, id1, []RosterInstructorInput{}, revision); err != nil || rev != 6 {
		t.Fatalf("roster revision = %d, error = %v", rev, err)
	}

	// TeamSessions uses allow-listed select and passes filters.
	var teamQuery url.Values
	teamMock := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			teamQuery = q
			return `[]`, nil
		},
	}
	yr := 2040
	if _, err := TeamSessions(ctx, teamMock, id1, "Spring", &yr); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(teamQuery.Get("select"), "created_by") || teamQuery.Get("team_id") != "eq."+id1 || teamQuery.Get("season") != "eq.Spring" || teamQuery.Get("year") != "eq.2040" {
		t.Fatalf("team query = %v", teamQuery)
	}
}

func TestCSVSessionRPCs(t *testing.T) {
	ctx := t.Context()
	in := CreateSessionInput{
		ProgramID: swimmingProgram, CentreID: sessTestCentre1,
		StartDate: "2040-01-01", EndDate: "2040-01-28", Weekday: 6,
		StartTime: "15:00", EndTime: "17:00",
	}
	mock := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			switch name {
			case "my_session_snapshot":
				return `{"account_id":"` + sessTestAcc + `","centres":[],"sessions":[{"id":"` + id1 + `","revision":2,"responsible":true,"centre_name":"Pool"}]}`, nil
			case "create_session", "create_csv_session":
				fields := args["p_fields"].(map[string]any)
				if (name == "create_csv_session") != in.CSV || fields["csv"] != nil {
					t.Fatalf("wrong creation path %s %v", name, fields)
				}
				if in.CSVFacility == nil {
					if fields["centre_id"] != sessTestCentre1 || fields["csv_facility"] != nil {
						t.Fatalf("unexpected centre fields %v", fields)
					}
				} else if fields["csv_facility"] != strings.Repeat("é", 99)+" "+strings.Repeat("é", 100) || fields["centre_id"] != nil {
					t.Fatalf("unexpected CSV facility fields %v", fields)
				}
				return `"` + id1 + `"`, nil
			case "csv_lessons":
				if args["p_session"] != id1 || args["p_expected_revision"] != 2 {
					t.Fatalf("unexpected args %v", args)
				}
				return "0", nil
			default:
				t.Fatalf("unexpected rpc %s", name)
				return "", nil
			}
		},
	}
	if _, err := CreateSession(ctx, mock, sessTestAcc, in); err != ErrNotAllowed {
		t.Fatalf("manual Swimming creation: got %v, want ErrNotAllowed", err)
	}
	for _, tc := range []struct {
		program string
		csv     bool
	}{{id1, false}, {swimmingProgram, true}} {
		in.ProgramID, in.CSV = tc.program, tc.csv
		session, err := CreateSession(ctx, mock, sessTestAcc, in)
		if err != nil || session.Session.Revision != 2 {
			t.Fatalf("session=%v err=%v", session, err)
		}
	}
	facility := "  " + strings.Repeat("é", 99) + " \t  " + strings.Repeat("é", 100) + "  "
	in.CentreID, in.CSVFacility = "", &facility
	if _, err := CreateSession(ctx, mock, sessTestAcc, in); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		csv              bool
		centre, facility string
	}{
		{false, "", "Pool"},
		{true, sessTestCentre1, "Pool"},
		{true, "", "  "},
		{true, "", strings.Repeat("é", 201)},
	} {
		in.CSV, in.CentreID, in.CSVFacility = tc.csv, tc.centre, &tc.facility
		if _, err := CreateSession(ctx, mock, sessTestAcc, in); err != ErrInvalid {
			t.Fatalf("expected invalid facility for %+v, got %v", tc, err)
		}
	}
	if err := CSVLessons(ctx, mock, id1, 0); err != ErrInvalid {
		t.Fatalf("missing revision: %v", err)
	}
	if err := CSVLessons(ctx, mock, id1, 2); err != nil {
		t.Fatal(err)
	}
}

func TestCSVSessionOwnerAccess(t *testing.T) {
	ctx := context.Background()
	confirmed := true
	account := sessTestAcc
	mock := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			switch name {
			case "my_capabilities":
				b, err := json.Marshal(Capabilities{AccountID: account, EmailConfirmed: confirmed})
				return string(b), err
			case "my_session_snapshot":
				rows := []snapshotRow{}
				if account == sessTestAcc && confirmed {
					rows = append(rows, snapshotRow{Session: Session{ID: id1, CentreName: "Cedar"}, Responsible: true})
					if args["p_session"].(*string) == nil {
						archived := "2020-02-01"
						rows = append(rows, snapshotRow{Session: Session{ID: id2, CentreName: "Cedar", ArchivedAt: &archived}, Responsible: true})
					}
				}
				b, err := json.Marshal(sessionSnapshot{AccountID: account, Sessions: rows, Centres: []TeamCentre{}})
				return string(b), err
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/sessions":
				if !strings.Contains(q.Get("select"), "csv_owner_account_id") {
					t.Fatal("missing private owner column")
				}
				const fields = `"program_id":"` + swimmingProgram + `","centre_id":"` + sessTestCentre1 + `","csv_owner_account_id":"` + sessTestAcc + `"`
				return `[{"id":"` + id1 + `","start_date":"2020-01-01",` + fields + `},{"id":"` + id2 + `","archived_at":"2020-02-01",` + fields + `}]`, nil
			case "/rest/v1/centres":
				if !strings.Contains(q.Get("id"), sessTestCentre1) {
					t.Fatal("expected scoped centre lookup")
				}
				return `[{"id":"` + sessTestCentre1 + `","name":"Cedar"}]`, nil
			case "/rest/v1/session_instructors":
				return `[{"id":"` + sessTestInst1 + `","account_id":"` + sessTestStaff + `","active":true}]`, nil
			case "/rest/v1/session_public_fields", "/rest/v1/classes", "/rest/v1/centre_pools":
				return "[]", nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}
	mine, err := SessionsMine(ctx, mock, account)
	if err != nil || len(mine.Centres) != 0 || len(mine.Sessions) != 2 {
		t.Fatalf("mine = %+v, %v", mine, err)
	}
	for _, row := range mine.Sessions {
		if row.Access != "responsible" || row.CentreName != "Cedar" {
			t.Fatalf("session = %+v", row)
		}
	}
	detail, err := CurrentSession(ctx, mock, account, id1)
	if err != nil || detail.Access.Mode != "responsible" {
		t.Fatalf("detail = %+v, %v", detail, err)
	}
	for _, response := range []any{mine, detail} {
		b, err := json.Marshal(response)
		if err != nil || strings.Contains(string(b), sessTestAcc) || strings.Contains(string(b), "csv_owner") {
			t.Fatalf("owner leaked in %s, %v", b, err)
		}
	}
	matches, err := MatchSessions(ctx, mock, "", "", "", nil)
	if err != nil || len(matches) != 1 || matches[0].ID != id1 {
		t.Fatalf("matches = %+v, %v", matches, err)
	}
	for _, tc := range []struct {
		id                 string
		confirmed, manager bool
	}{{sessTestAcc, true, true}, {sessTestAcc, false, false}, {id3, true, false}} {
		account, confirmed = tc.id, tc.confirmed
		instructors, err := SessionInstructors(ctx, mock, id1)
		if err != nil || len(instructors) != 1 || (instructors[0].AccountID != nil) != tc.manager {
			t.Fatalf("case %+v instructors = %+v, %v", tc, instructors, err)
		}
		if !tc.manager {
			if _, err := CurrentSession(ctx, mock, account, id1); err != ErrNotFound {
				t.Fatalf("case %+v session visible, err = %v", tc, err)
			}
		}
	}
}
