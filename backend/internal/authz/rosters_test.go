package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"testing"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/services/supabase"
)

type restMock struct {
	sessMock
	postFn   func(path string, q url.Values, body any, prefer string) (string, error)
	patchFn  func(path string, q url.Values, body any, prefer string) (string, error)
	deleteFn func(path string, q url.Values, prefer string) (string, error)
}

func (m *restMock) Post(_ context.Context, path string, q url.Values, body any, prefer string, out any) error {
	raw, err := m.postFn(path, q, body, prefer)
	if err != nil {
		return err
	}
	if out == nil || raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), out)
}

func (m *restMock) Patch(_ context.Context, path string, q url.Values, body any, prefer string, out any) error {
	raw, err := m.patchFn(path, q, body, prefer)
	if err != nil {
		return err
	}
	if out == nil || raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), out)
}

func (m *restMock) Delete(_ context.Context, path string, q url.Values, prefer string, out any) error {
	raw, err := m.deleteFn(path, q, prefer)
	if err != nil {
		return err
	}
	if out == nil || raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), out)
}

const (
	rostAcc     = "00000000-0000-4000-8000-000000000101"
	rostAcc2    = "00000000-0000-4000-8000-000000000102"
	rostStaff   = "00000000-0000-4000-8000-000000000103"
	rostProg    = "00000000-0000-4000-8000-000000005001"
	rostCentre1 = "00000000-0000-4000-8000-000000000111"
	rostCentre2 = "00000000-0000-4000-8000-000000000112"
	rostCentre3 = "00000000-0000-4000-8000-000000000113"
	rostFamily  = "00000000-0000-4000-8000-000000000121"
	rostDes1    = "00000000-0000-4000-8000-000000000131"
	rostDesExp  = "00000000-0000-4000-8000-000000000132"
	rostSess1   = "00000000-0000-4000-8000-000000000141"
	rostSess2   = "00000000-0000-4000-8000-000000000142"
	rostSess3   = "00000000-0000-4000-8000-000000000143"
	rostSess4   = "00000000-0000-4000-8000-000000000144"
	rostCls1    = "00000000-0000-4000-8000-000000000151"
	rostCls2    = "00000000-0000-4000-8000-000000000152"
	rostInst1   = "00000000-0000-4000-8000-000000000161"
	rostInst2   = "00000000-0000-4000-8000-000000000162"
	rostEnr1    = "00000000-0000-4000-8000-000000000171"
	rostEnr2    = "00000000-0000-4000-8000-000000000172"
	rostGrp1    = "00000000-0000-4000-8000-000000000181"
	rostGrp2    = "00000000-0000-4000-8000-000000000182"
	rostReq1    = "00000000-0000-4000-8000-000000000191"
	rostRev1    = "00000000-0000-4000-8000-0000000001a1"
	rostTeam1   = "00000000-0000-4000-8000-0000000001b1"
)

func TestMatchSessionsPermittedOnly(t *testing.T) {
	ctx := context.Background()

	// Invalid query params refuse before calling DB.
	noCall := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) { t.Fatalf("unexpected get %s", path); return "", nil },
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}
	if _, err := MatchSessions(ctx, noCall, "bad", "", "", nil); err != ErrInvalid {
		t.Fatalf("bad programID = %v", err)
	}
	if _, err := MatchSessions(ctx, noCall, "", "bad", "", nil); err != ErrInvalid {
		t.Fatalf("bad centreID = %v", err)
	}
	badYear := 1800
	if _, err := MatchSessions(ctx, noCall, "", "", "", &badYear); err != ErrInvalid {
		t.Fatalf("bad year = %v", err)
	}

	var instSelect string
	m := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			switch name {
			case "my_capabilities":
				// Programmer over family (centre1) + supervisor designation for swimming.
				return `{"accountId":"` + rostAcc + `","roles":[{"role":"programmer","programId":"` + rostProg + `","scopes":[{"familyId":"` + rostFamily + `"}]}],"designations":[{"programId":"` + rostProg + `"}]}`, nil
			case "my_staff_record":
				return `[{"id":"` + rostStaff + `"}]`, nil
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/staff_roles":
				return `[
					{"id":"` + rostDes1 + `","program_id":"` + rostProg + `","effective_from":"2020-01-01T00:00:00Z","effective_to":null},
					{"id":"` + rostDesExp + `","program_id":"` + rostProg + `","effective_from":"2020-01-01T00:00:00Z","effective_to":"2021-01-01T00:00:00Z"}
				]`, nil
			case "/rest/v1/family_centres":
				return `[{"family_id":"` + rostFamily + `","centre_id":"` + rostCentre1 + `"}]`, nil
			case "/rest/v1/sessions":
				// sess1: overseen programmer (centre1), active
				// sess2: responsible supervisor (rostDes1) at centre2
				// sess3: linked instructor or covering substitute only (centre3, no matching designation) -> MUST be filtered out!
				// sess4: expired supervisor designation -> MUST be filtered out!
				return `[
					{"id":"` + rostSess1 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre1 + `","team_id":"` + rostTeam1 + `","season":"spring","year":2026,"start_date":"2026-04-01","end_date":"2026-06-01","weekday":6,"start_time":"09:00:00","end_time":"12:00:00","revision":42},
					{"id":"` + rostSess2 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre2 + `","team_id":null,"season":"FALL","year":2026,"start_date":"2026-09-01","end_date":"2026-11-01","weekday":7,"start_time":"10:00:00","end_time":"11:00:00","supervisor_designation_id":"` + rostDes1 + `","revision":1},
					{"id":"` + rostSess3 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre3 + `","season":"spring","year":2026,"start_date":"2026-04-01","end_date":"2026-06-01","weekday":1,"start_time":"17:00:00","end_time":"19:00:00","revision":1},
					{"id":"` + rostSess4 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre3 + `","season":"spring","year":2026,"start_date":"2026-04-01","end_date":"2026-06-01","weekday":2,"start_time":"17:00:00","end_time":"19:00:00","supervisor_designation_id":"` + rostDesExp + `","revision":1}
				]`, nil
			case "/rest/v1/centres":
				return `[{"id":"` + rostCentre1 + `","name":"Cedar"},{"id":"` + rostCentre2 + `","name":"Maple"}]`, nil
			case "/rest/v1/classes":
				// cls1 has active inst1; cls2 references inactive/missing inst2 -> session_instructor_id nil.
				return `[
					{"id":"` + rostCls1 + `","session_id":"` + rostSess1 + `","code":"101","level":"Swimmer 1","session_instructor_id":"` + rostInst1 + `","start_time":"09:00:00","end_time":"09:30:00","active":true},
					{"id":"` + rostCls2 + `","session_id":"` + rostSess2 + `","code":"102","level":"Swimmer 2","session_instructor_id":"` + rostInst2 + `","start_time":"10:00:00","end_time":"10:30:00","active":true}
				]`, nil
			case "/rest/v1/session_instructors":
				instSelect = q.Get("select")
				return `[{"id":"` + rostInst1 + `","session_id":"` + rostSess1 + `","display_name":"Coach A","active":true}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}

	yr := 2026
	got, err := MatchSessions(ctx, m, rostProg, "", "spring", &yr)
	if err != nil {
		t.Fatalf("MatchSessions = %v", err)
	}
	if strings.Contains(instSelect, "email") || strings.Contains(instSelect, "account_id") {
		t.Fatalf("session_instructors selected sensitive fields: %q", instSelect)
	}
	if len(got) != 2 || got[0].ID != rostSess1 || got[1].ID != rostSess2 {
		t.Fatalf("unexpected matched sessions: %+v", got)
	}
	if got[0].Revision != 42 || got[0].ProgramID != rostProg || got[0].CentreID != rostCentre1 || got[0].CentreName != "Cedar" ||
		got[0].TeamID == nil || *got[0].TeamID != rostTeam1 ||
		got[0].StartDate == nil || *got[0].StartDate != "2026-04-01" ||
		got[0].EndDate == nil || *got[0].EndDate != "2026-06-01" {
		t.Fatalf("sess1 metadata mismatch: %+v", got[0])
	}
	if got[1].CentreName != "Maple" || got[1].TeamID != nil || len(got[1].Instructors) != 0 {
		t.Fatalf("sess2 metadata mismatch: %+v", got[1])
	}
	if len(got[0].Instructors) != 1 || got[0].Instructors[0].ID != rostInst1 || got[0].Instructors[0].DisplayName != "Coach A" {
		t.Fatalf("sess1 instructors = %+v", got[0].Instructors)
	}
	if got[0].TermLabel != "Spring 2026" || got[1].TermLabel != "Fall 2026" {
		t.Fatalf("term labels = %q, %q", got[0].TermLabel, got[1].TermLabel)
	}
	if len(got[0].Classes) != 1 || got[0].Classes[0].SessionInstructorID == nil || *got[0].Classes[0].SessionInstructorID != rostInst1 {
		t.Fatalf("sess1 classes = %+v", got[0].Classes)
	}
	if len(got[1].Classes) != 1 || got[1].Classes[0].SessionInstructorID != nil {
		t.Fatalf("sess2 classes expected nil session_instructor_id, got %+v", got[1].Classes)
	}
}

func TestDeriveAndComputeEnrolmentAlias(t *testing.T) {
	if _, err := DeriveEnrolmentAliasKey(config.Config{}); err != ErrUnavailable {
		t.Fatalf("empty config = %v, want ErrUnavailable", err)
	}
	pepperKey, err := DeriveEnrolmentAliasKey(config.Config{CustomRosterPepper: "pepper-secret"})
	if err != nil {
		t.Fatalf("pepper derive = %v", err)
	}
	sessCfg := config.Load(func(k string) (string, bool) {
		v, ok := map[string]string{
			"DATA_VERSION":         "2",
			"ALLOWED_ORIGINS":      "https://app.example.test",
			"SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
		}[k]
		return v, ok
	})
	sessKey, err := DeriveEnrolmentAliasKey(sessCfg)
	if err != nil {
		t.Fatalf("session key derive = %v", err)
	}
	a1 := ComputeEnrolmentAlias(pepperKey, rostSess1, rostCls1, "alice")
	a2 := ComputeEnrolmentAlias(sessKey, rostSess1, rostCls1, "alice")
	a3 := ComputeEnrolmentAlias(pepperKey, rostSess2, rostCls1, "alice")
	a4 := ComputeEnrolmentAlias(pepperKey, rostSess1, rostCls2, "alice")
	if !sha256HexRe.MatchString(a1) || a1 == a2 || a1 == a3 || a1 == a4 {
		t.Fatalf("HMAC isolation failed: %q %q %q %q", a1, a2, a3, a4)
	}
}

func TestRegisterEnrolmentsServiceRoleAndMapping(t *testing.T) {
	ctx := context.Background()
	cfg := config.Config{CustomRosterPepper: "pepper-secret"}

	// Bad inputs rejected early.
	noCall := &sessMock{}
	if _, err := RegisterEnrolments(ctx, noCall, nil, rostAcc, "bad", []string{"k"}, cfg); err != ErrInvalid {
		t.Fatalf("bad classID = %v", err)
	}
	if _, err := RegisterEnrolments(ctx, noCall, nil, rostAcc, rostCls1, []string{}, cfg); err != ErrInvalid {
		t.Fatalf("empty keys = %v", err)
	}
	tooMany := make([]string, 201)
	for i := range tooMany {
		tooMany[i] = "k"
	}
	if _, err := RegisterEnrolments(ctx, noCall, nil, rostAcc, rostCls1, tooMany, cfg); err != ErrInvalid {
		t.Fatalf(">200 keys = %v", err)
	}
	if _, err := RegisterEnrolments(ctx, noCall, nil, rostAcc, rostCls1, []string{strings.Repeat("a", 257)}, cfg); err != ErrInvalid {
		t.Fatalf(">256 char key = %v", err)
	}

	// Unreadable class under caller RLS -> 403 ErrNotAllowed without calling serviceFn.
	unreadableCaller := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) { return `[]`, nil },
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("caller must never invoke RPC %s", name)
			return "", nil
		},
	}
	_, err := RegisterEnrolments(ctx, unreadableCaller, func() (Caller, error) {
		t.Fatal("serviceFn must not be called when class is unreadable")
		return nil, nil
	}, rostAcc, rostCls1, []string{"alice"}, cfg)
	if err != ErrNotAllowed {
		t.Fatalf("unreadable class = %v, want ErrNotAllowed", err)
	}

	// Readable class -> caller reads classes only; svc calls register_enrolments with hashed keys.
	secret, _ := DeriveEnrolmentAliasKey(cfg)
	hAlice := ComputeEnrolmentAlias(secret, rostSess1, rostCls1, "alice")
	hBob := ComputeEnrolmentAlias(secret, rostSess1, rostCls1, "bob")

	var svcCalled bool
	var capturedActor, capturedClass string
	var capturedKeys []string

	caller := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			if path != "/rest/v1/classes" || q.Get("id") != "eq."+rostCls1 {
				t.Fatalf("unexpected caller get %s %v", path, q)
			}
			return `[{"id":"` + rostCls1 + `","session_id":"` + rostSess1 + `"}]`, nil
		},
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("caller must never call RPC %s", name)
			return "", nil
		},
	}
	svc := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			svcCalled = true
			if name != "register_enrolments" {
				t.Fatalf("unexpected svc rpc %s", name)
			}
			capturedActor, _ = args["p_actor"].(string)
			capturedClass, _ = args["p_class"].(string)
			capturedKeys, _ = args["p_match_keys"].([]string)
			return `[
				{"match_key":"` + hAlice + `","enrolment_id":null},
				{"match_key":"` + hBob + `","enrolment_id":"` + rostEnr1 + `"},
				{"match_key":"` + hAlice + `","enrolment_id":null}
			]`, nil
		},
	}

	res, err := RegisterEnrolments(ctx, caller, func() (Caller, error) { return svc, nil }, rostAcc, rostCls1, []string{"alice", "bob", "alice"}, cfg)
	if err != nil {
		t.Fatalf("RegisterEnrolments = %v", err)
	}
	if !svcCalled || capturedActor != rostAcc || capturedClass != rostCls1 {
		t.Fatalf("svc call mismatch: called=%v actor=%s class=%s", svcCalled, capturedActor, capturedClass)
	}
	if !slices.Equal(capturedKeys, []string{hAlice, hBob, hAlice}) {
		t.Fatalf("hashed keys = %v", capturedKeys)
	}
	if len(res.Enrolments) != 1 || res.Enrolments[0].MatchKey != "bob" || res.Enrolments[0].EnrolmentID != rostEnr1 {
		t.Fatalf("enrolments = %+v", res.Enrolments)
	}
	if len(res.Review) != 2 || res.Review[0].MatchKey != "alice" || res.Review[0].Reason != "duplicate_key" || res.Review[1].MatchKey != "alice" {
		t.Fatalf("review = %+v", res.Review)
	}
}

func TestRosterLevelEditsAndClear(t *testing.T) {
	ctx := context.Background()
	var calls []string
	m := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/roster_class_level_edits":
				return `[{"class_id":"` + rostCls1 + `","level":"Swimmer 3"}]`, nil
			case "/rest/v1/roster_enrolment_level_edits":
				return `[{"class_id":"` + rostCls1 + `","enrolment_id":"` + rostEnr1 + `","level":"Swimmer 4"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, args map[string]any) (string, error) {
			calls = append(calls, name)
			if args["p_class"] != rostCls1 {
				t.Fatalf("unexpected p_class %v", args["p_class"])
			}
			return "", nil
		},
	}
	edits, err := RosterEdits(ctx, m, rostSess1)
	if err != nil || len(edits.Classes) != 1 || len(edits.Enrolments) != 1 {
		t.Fatalf("RosterEdits = %+v, %v", edits, err)
	}
	m.getFn = func(string, url.Values) (string, error) {
		t.Fatal("class edits must not fetch individual overrides")
		return "", nil
	}
	if err := SetClassLevel(ctx, m, rostCls1, "Swimmer 3"); err != nil {
		t.Fatalf("SetClassLevel = %v", err)
	}
	if err := SetEnrolmentLevel(ctx, m, rostCls1, rostEnr1, "Swimmer 4"); err != nil {
		t.Fatalf("SetEnrolmentLevel = %v", err)
	}
	if err := ClearClassLevel(ctx, m, rostCls1); err != nil {
		t.Fatalf("ClearClassLevel = %v", err)
	}
	if !slices.Equal(calls, []string{"set_class_level", "set_enrolment_level", "set_class_level"}) {
		t.Fatalf("rpc calls = %v", calls)
	}

	// Unreadable class on ClearClassLevel -> ErrNotAllowed before querying enrolments.
	deny := &sessMock{
		rpcFn: func(string, map[string]any) (string, error) {
			return "", &supabase.APIError{Code: "42501", Message: "not allowed"}
		},
		getFn: func(string, url.Values) (string, error) {
			t.Fatal("should not query enrolment edits when set_class_level refused")
			return "", nil
		},
	}
	if err := ClearClassLevel(ctx, deny, rostCls1); err != ErrNotAllowed {
		t.Fatalf("ClearClassLevel denied = %v", err)
	}
}

func TestPrintUpdatesAndSyncHashes(t *testing.T) {
	ctx := context.Background()
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/classes":
				return `[{"id":"` + rostCls1 + `","code":"101"}]`, nil
			case "/rest/v1/print_updates":
				if strings.Contains(q.Get("select"), "roster_hash") {
					t.Fatalf("print_updates must not select roster_hash: %s", q.Get("select"))
				}
				return `[{"class_id":"` + rostCls1 + `","revision":"` + rostRev1 + `","changed_at":"2026-04-01T12:00:00Z"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, args map[string]any) (string, error) {
			if name != "sync_print_baselines" && name != "resolve_print_updates" {
				t.Fatalf("unexpected rpc %s", name)
			}
			return "", nil
		},
	}
	updates, err := PrintUpdates(ctx, m, rostSess1)
	if err != nil || len(updates) != 1 || updates[0].Code != "101" {
		t.Fatalf("PrintUpdates = %+v, %v", updates, err)
	}

	hash := strings.Repeat("a", 64)
	hv := 1
	badDetails := StrictOpt[ClassDetailsInput]{Set: true, Val: &ClassDetailsInput{Code: Opt[string]{Set: true, Val: nil}}}
	if err := SyncRosterHashes(ctx, m, rostSess1, SyncRosterHashesInput{
		Classes: []RosterHashClassInput{{ClassID: rostCls1, HashVersion: &hv, RosterHash: hash, ClassDetails: badDetails}},
	}); err != ErrInvalid {
		t.Fatalf("null code in class_details = %v, want ErrInvalid", err)
	}

	code := "101"
	start := "09:00"
	goodDetails := StrictOpt[ClassDetailsInput]{Set: true, Val: &ClassDetailsInput{
		Code:      Opt[string]{Set: true, Val: &code},
		StartTime: Opt[string]{Set: true, Val: &start},
	}}
	if err := SyncRosterHashes(ctx, m, rostSess1, SyncRosterHashesInput{
		Classes:   []RosterHashClassInput{{ClassID: rostCls1, HashVersion: &hv, RosterHash: hash, ClassDetails: goodDetails}},
		EmptyHash: &hash,
	}); err != nil {
		t.Fatalf("SyncRosterHashes = %v", err)
	}
	m.getFn = func(path string, q url.Values) (string, error) {
		return `[{"class_id":"` + rostCls1 + `","revision":"` + rostRev1 + `","roster_hash":"` + hash + `"}]`, nil
	}
	for _, uploaded := range []string{hash, strings.Repeat("b", 64)} {
		revisions, err := MatchingPrintRevisions(ctx, m, []RosterHashClassInput{{ClassID: rostCls1, RosterHash: uploaded}})
		if err != nil || (revisions[rostCls1] == rostRev1) != (uploaded == hash) {
			t.Fatalf("unexpected revision binding %v, %v", revisions, err)
		}
	}
	if err := ResolvePrintUpdates(ctx, m, rostSess1, []PrintUpdateResolveItem{{ClassID: rostCls1, Revision: rostRev1}}); err != nil {
		t.Fatalf("ResolvePrintUpdates = %v", err)
	}
}

func TestCustomRostersOwnerFilteringAndLifecycle(t *testing.T) {
	ctx := context.Background()
	m := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/custom_roster_groups":
				// Include another owner's row to ensure Go filters strictly to owner_account_id == rostAcc.
				return `[
					{"id":"` + rostGrp1 + `","session_id":"` + rostSess1 + `","owner_account_id":"` + rostAcc + `","label":"Lane 1","weekday":6,"revision":2},
					{"id":"` + rostGrp2 + `","session_id":"` + rostSess1 + `","owner_account_id":"` + rostAcc2 + `","label":"Other","weekday":6,"revision":1}
				]`, nil
			case "/rest/v1/custom_roster_group_classes":
				return `[{"group_id":"` + rostGrp1 + `","class_id":"` + rostCls1 + `"},{"group_id":"` + rostGrp2 + `","class_id":"` + rostCls2 + `"}]`, nil
			case "/rest/v1/custom_roster_members":
				return `[{"group_id":"` + rostGrp1 + `","enrolment_id":"` + rostEnr1 + `"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, _ map[string]any) (string, error) {
			if name == "save_custom_roster_group" {
				return `"` + rostGrp1 + `"`, nil
			}
			if name == "delete_custom_roster_group" {
				return "", nil
			}
			return "", nil
		},
	}

	groups, err := CustomRosters(ctx, m, rostAcc, rostSess1)
	if err != nil || len(groups) != 1 || groups[0].ID != rostGrp1 || !slices.Equal(groups[0].ClassIDs, []string{rostCls1}) || !slices.Equal(groups[0].EnrolmentIDs, []string{rostEnr1}) {
		t.Fatalf("CustomRosters = %+v, %v", groups, err)
	}

	rev := 1
	saved, err := SaveCustomRoster(ctx, m, rostAcc, SaveCustomRosterInput{
		ID:               rostGrp1,
		SessionID:        rostSess1,
		Label:            "Lane 1",
		ClassIDs:         []string{rostCls1},
		EnrolmentIDs:     []string{rostEnr1},
		ExpectedRevision: &rev,
	})
	if err != nil || saved.ID != rostGrp1 || saved.Revision != 2 {
		t.Fatalf("SaveCustomRoster = %+v, %v", saved, err)
	}
	if err := DeleteCustomRoster(ctx, m, rostGrp1, 2); err != nil {
		t.Fatalf("DeleteCustomRoster = %v", err)
	}
}

func TestRequestAssignmentsUniformRefusal(t *testing.T) {
	ctx := context.Background()
	const version = "2026-01-01T00:00:00.123456+00:00"
	checkVersion := func(q url.Values) {
		t.Helper()
		if q.Get("id") != "eq."+rostReq1 || q.Get("updated_at") != "eq."+version {
			t.Fatalf("mutation missing loaded assignment version: %v", q)
		}
	}
	rm := &restMock{
		sessMock: sessMock{
			getFn: func(path string, _ url.Values) (string, error) {
				return `[{"id":"` + rostReq1 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre1 + `","event_id":"101","term":"Spring 2026","instructor_label":"Alex","created_by_account_id":"` + rostAcc + `","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`, nil
			},
		},
		postFn: func(path string, _ url.Values, body any, prefer string) (string, error) {
			if prefer != "return=representation" {
				t.Fatalf("prefer = %q", prefer)
			}
			m := body.(map[string]any)
			if m["created_by_account_id"] != rostAcc {
				t.Fatalf("created_by_account_id = %v", m["created_by_account_id"])
			}
			return `[{"id":"` + rostReq1 + `","program_id":"` + rostProg + `","centre_id":"` + rostCentre1 + `","event_id":"101","term":"Spring 2026","instructor_label":"Alex","created_by_account_id":"` + rostAcc + `","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`, nil
		},
		patchFn: func(_ string, q url.Values, _ any, _ string) (string, error) {
			checkVersion(q)
			return `[]`, nil
		},
		deleteFn: func(_ string, q url.Values, _ string) (string, error) {
			checkVersion(q)
			return `[]`, nil
		},
	}

	created, err := CreateRequestAssignment(ctx, rm, rostAcc, CreateRequestAssignmentInput{
		ProgramID: rostProg, CentreID: rostCentre1, EventID: "101", Term: "Spring 2026", InstructorLabel: "Alex",
	})
	if err != nil || created.ID != rostReq1 {
		t.Fatalf("CreateRequestAssignment = %+v, %v", created, err)
	}
	lbl := "Sam"
	if _, err := UpdateRequestAssignment(ctx, rm, rostReq1, UpdateRequestAssignmentInput{
		ExpectedUpdatedAt: version, InstructorLabel: Opt[string]{Set: true, Val: &lbl},
	}); err != ErrNotAllowed {
		t.Fatalf("empty PATCH slice = %v, want ErrNotAllowed", err)
	}
	if err := DeleteRequestAssignment(ctx, rm, rostReq1, version); err != ErrNotAllowed {
		t.Fatalf("empty DELETE slice = %v, want ErrNotAllowed", err)
	}
	if _, err := UpdateRequestAssignment(ctx, rm, rostReq1, UpdateRequestAssignmentInput{}); err != ErrInvalid {
		t.Fatalf("empty UpdateRequestAssignment input = %v, want ErrInvalid", err)
	}
}
