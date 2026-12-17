package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"testing"
	"time"

	"cob-aquatics/internal/services/supabase"
)

func TestCoverageValidationRefusesEarly(t *testing.T) {
	ctx := context.Background()
	f := &fake{}
	badID := "not-a-uuid"
	badDates := make([]string, 121)
	for i := range badDates {
		badDates[i] = "2040-04-07"
	}

	calls := []func() error{
		func() error { _, e := MaterialiseShifts(ctx, f, badID, []string{"2040-04-07"}); return e },
		func() error { _, e := MaterialiseShifts(ctx, f, id1, nil); return e },
		func() error { _, e := MaterialiseShifts(ctx, f, id1, []string{"2040/04/07"}); return e },
		func() error { _, e := MaterialiseShifts(ctx, f, id1, badDates); return e },
		func() error { return CancelShift(ctx, f, badID) },
		func() error { _, e := SessionShifts(ctx, f, badID); return e },
		func() error { _, e := CoverageMine(ctx, f, badID); return e },
		func() error { _, e := OfferCoverage(ctx, f, badID, id2, nil, nil); return e },
		func() error { _, e := OfferCoverage(ctx, f, id1, badID, nil, nil); return e },
		func() error { _, e := OfferCoverage(ctx, f, id1, id2, []string{badID}, nil); return e },
		func() error { _, e := OfferCoverage(ctx, f, id1, id2, nil, &badID); return e },
		func() error { _, e := ActOnCoverage(ctx, f, badID, "accept", 1); return e },
		func() error { _, e := ActOnCoverage(ctx, f, id1, "unknown", 1); return e },
		func() error { _, e := ActOnCoverage(ctx, f, id1, "accept", -1); return e },
		func() error { _, e := CoverageHistory(ctx, f, badID, "", "", "", ""); return e },
		func() error { _, e := CoverageHistory(ctx, f, "", badID, "", "", ""); return e },
		func() error { _, e := CoverageHistory(ctx, f, "", "", "", "bad-date", ""); return e },
		func() error { _, e := CoverageHistory(ctx, f, "", "", "", "", "bad-date"); return e },
		func() error { _, e := ListVacancies(ctx, f, badID, "", ""); return e },
		func() error { _, e := ListVacancies(ctx, f, id1, "bad-date", ""); return e },
		func() error { _, e := ListVacancies(ctx, f, id1, "", "bad-date"); return e },
	}
	for i, call := range calls {
		if err := call(); err != ErrInvalid {
			t.Errorf("call %d = %v, want ErrInvalid", i, err)
		}
	}
	if f.name != "" {
		t.Fatalf("unexpected RPC call %q", f.name)
	}
}

func TestOfferAndActCoverageRPCArgsAndErrors(t *testing.T) {
	ctx := context.Background()
	f := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			switch name {
			case "offer_coverage":
				if body["p_meeting_ids"] != nil {
					t.Fatalf("expected nil p_meeting_ids when empty, got %#v", body["p_meeting_ids"])
				}
				if body["p_replaces"] != nil {
					t.Fatalf("expected nil p_replaces, got %#v", body["p_replaces"])
				}
				return `{"id":"` + sessTestReq1 + `","duty_id":"` + id1 + `","arranger_account_id":"` + id2 + `","substitute_account_id":"` + id3 + `","created_by_account_id":"` + id2 + `","status":"pending","version":1,"time_zone":"America/Toronto","shift_starts_at":"2040-04-07T13:00:00Z","shift_ends_at":"2040-04-07T16:00:00Z","offered_at":"2040-04-01T12:00:00Z","expires_at":"2040-04-07T16:00:00Z"}`, nil
			case "accept_coverage":
				if body["p_expected_version"] != 1 {
					return "", &supabase.APIError{Code: "40001"}
				}
				return `{"id":"` + sessTestReq1 + `","duty_id":"` + id1 + `","arranger_account_id":"` + id2 + `","substitute_account_id":"` + id3 + `","created_by_account_id":"` + id2 + `","status":"accepted","version":2}`, nil
			case "decline_coverage", "cancel_coverage", "revoke_coverage":
				return "", nil
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
	}

	req, err := OfferCoverage(ctx, f, id1, id3, []string{}, nil)
	if err != nil || req.ID != sessTestReq1 || req.Status != "pending" {
		t.Fatalf("offer = %+v, err=%v", req, err)
	}

	accepted, err := ActOnCoverage(ctx, f, sessTestReq1, "accept", 1)
	if err != nil || accepted.Version != 2 || accepted.Status != "accepted" {
		t.Fatalf("accept = %+v, err=%v", accepted, err)
	}
	if _, err := ActOnCoverage(ctx, f, sessTestReq1, "accept", 99); err != ErrStale {
		t.Fatalf("stale accept = %v, want ErrStale", err)
	}
	for _, action := range []string{"decline", "cancel", "revoke"} {
		if res, err := ActOnCoverage(ctx, f, sessTestReq1, action, 1); err != nil || res != nil {
			t.Fatalf("%s = %+v, %v", action, res, err)
		}
	}

	errMock := &fake{err: &supabase.APIError{Code: "23P01"}}
	if _, err := OfferCoverage(ctx, errMock, id1, id3, []string{sessTestMt1}, nil); err != ErrConflict {
		t.Fatalf("23P01 mapped to %v, want ErrConflict", err)
	}
}

func TestSessionShiftsFiltersSharedShiftDuties(t *testing.T) {
	ctx := context.Background()
	otherInst := "00000000-0000-4000-8000-000000000099"
	otherDes := "00000000-0000-4000-8000-000000000098"
	shift1 := "00000000-0000-4000-8000-000000000077"
	dutyInst := "00000000-0000-4000-8000-000000000066"
	dutyOtherInst := "00000000-0000-4000-8000-000000000065"
	dutySupv := "00000000-0000-4000-8000-000000000064"
	dutyOtherSupv := "00000000-0000-4000-8000-000000000063"

	m := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			if name == "coverage_shift_actions" && slices.Equal(args["p_shifts"].([]string), []string{shift1}) {
				return `[{"id":"` + shift1 + `","can_cancel":true,"affected_sessions":2,"affected_requests":0}]`, nil
			}
			if name != "coverage_duty_actions" || !slices.Equal(args["p_duties"].([]string), []string{dutyInst, dutySupv}) {
				t.Fatalf("unexpected RPC %s: %v", name, args)
			}
			return `[{"id":"` + dutyInst + `","can_offer":true},{"id":"` + dutySupv + `","can_offer":true,"can_manage":true}]`, nil
		},
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/classes":
				return `[{"id":"` + sessTestCls1 + `","session_instructor_id":"` + sessTestInst1 + `"}]`, nil
			case "/rest/v1/meetings":
				return `[{"id":"` + sessTestMt1 + `","class_id":"` + sessTestCls1 + `","program_id":"` + swimmingProgram + `","centre_id":"` + sessTestCentre1 + `","shift_id":"` + shift1 + `","lesson_date":"2040-04-07","starts_at":"2040-04-07T13:30:00Z","ends_at":"2040-04-07T14:00:00Z"}]`, nil
			case "/rest/v1/shifts":
				return `[{"id":"` + shift1 + `","centre_id":"` + sessTestCentre1 + `","program_id":"` + swimmingProgram + `","starts_at":"2040-04-07T13:00:00Z","ends_at":"2040-04-07T16:00:00Z"}]`, nil
			case "/rest/v1/duties":
				return `[` +
					`{"id":"` + dutyInst + `","shift_id":"` + shift1 + `","role_code":"instructor","session_instructor_id":"` + sessTestInst1 + `"},` +
					`{"id":"` + dutyOtherInst + `","shift_id":"` + shift1 + `","role_code":"instructor","session_instructor_id":"` + otherInst + `"},` +
					`{"id":"` + dutySupv + `","shift_id":"` + shift1 + `","role_code":"supervisor","designation_id":"` + sessTestDes + `"},` +
					`{"id":"` + dutyOtherSupv + `","shift_id":"` + shift1 + `","role_code":"supervisor","designation_id":"` + otherDes + `"}` +
					`]`, nil
			case "/rest/v1/sessions":
				return `[{"id":"` + id1 + `","supervisor_designation_id":"` + sessTestDes + `"}]`, nil
			case "/rest/v1/coverage_requests":
				return `[{"id":"` + sessTestReq1 + `","duty_id":"` + dutyInst + `","arranger_account_id":"` + id2 + `","substitute_account_id":"` + id3 + `","created_by_account_id":"` + id2 + `","status":"pending","version":1}]`, nil
			case "/rest/v1/coverage_meetings":
				return `[{"request_id":"` + sessTestReq1 + `","duty_id":"` + dutyInst + `","meeting_id":"` + sessTestMt1 + `","holds":false}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}

	res, err := SessionShifts(ctx, m, id1)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Shifts) != 1 || len(res.Meetings) != 1 || len(res.Duties) != 2 || len(res.CoverageRequests) != 1 || len(res.CoverageMeetings) != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if sh := res.Shifts[0]; !sh.CanCancel || sh.AffectedSessions == nil || *sh.AffectedSessions != 2 || sh.AffectedRequests == nil || *sh.AffectedRequests != 0 {
		t.Fatalf("unexpected shift action: %+v", sh)
	}
	if res.Meetings[0].SessionInstructorID == nil || *res.Meetings[0].SessionInstructorID != sessTestInst1 ||
		!res.Duties[0].CanOffer || res.Duties[0].CanManage || !res.Duties[1].CanManage {
		t.Fatalf("unexpected meeting owner or duty actions: %+v", res)
	}
	gotDuties := []string{res.Duties[0].ID, res.Duties[1].ID}
	if !slices.Equal(gotDuties, []string{dutyInst, dutySupv}) {
		t.Fatalf("duties = %v, want [%s %s]", gotDuties, dutyInst, dutySupv)
	}
}

func TestCoverageMineWindowBoundariesAndBuckets(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC()
	inStart := now.Add(-15 * time.Minute).Format(time.RFC3339)
	inEnd := now.Add(2 * time.Hour).Format(time.RFC3339)
	futureStart := now.Add(45 * time.Minute).Format(time.RFC3339)
	pastStart := now.Add(-4 * time.Hour).Format(time.RFC3339)
	pastEnd := now.Add(-time.Second).Format(time.RFC3339)

	reqPending := "00000000-0000-4000-8000-000000000101"
	reqInWin := "00000000-0000-4000-8000-000000000102"
	reqOutWin := "00000000-0000-4000-8000-000000000103"
	reqArranged := "00000000-0000-4000-8000-000000000104"
	reqOther := "00000000-0000-4000-8000-000000000105"
	reqUpcoming := "00000000-0000-4000-8000-000000000106"
	reqExpired := "00000000-0000-4000-8000-000000000107"

	m := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			if name != "coverage_work" || !slices.Equal(args["p_requests"].([]string), []string{reqPending, reqInWin, reqArranged, reqUpcoming}) {
				t.Fatalf("unexpected RPC %s: %v", name, args)
			}
			return `[{"request_id":"` + reqInWin + `","meeting_id":"` + sessTestMt1 + `","class":{"id":"` + sessTestCls1 + `","session_id":"` + id3 + `","code":"101","level":"Swimmer 1","start_time":"09:00","end_time":"09:30"},"session":{"id":"` + id3 + `","season":"Spring","year":2040,"weekday":6,"start_date":"2040-04-01","end_date":"2040-06-30","start_time":"09:00","end_time":"12:00"}}]`, nil
		},
		getFn: func(path string, _ url.Values) (string, error) {
			switch path {
			case "/rest/v1/coverage_requests":
				rows := []map[string]any{
					{"id": reqPending, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": sessTestAcc, "created_by_account_id": id2, "status": "pending", "version": 1, "expires_at": inEnd},
					{"id": reqInWin, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": sessTestAcc, "created_by_account_id": id2, "status": "accepted", "version": 2, "access_start": inStart, "access_end": inEnd},
					{"id": reqOutWin, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": sessTestAcc, "created_by_account_id": id2, "status": "accepted", "version": 2, "access_start": pastStart, "access_end": pastEnd},
					{"id": reqUpcoming, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": sessTestAcc, "status": "accepted", "version": 2, "access_start": futureStart, "access_end": inEnd},
					{"id": reqExpired, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": sessTestAcc, "status": "pending", "version": 1, "expires_at": pastEnd},
					{"id": reqArranged, "duty_id": id1, "arranger_account_id": sessTestAcc, "substitute_account_id": id3, "created_by_account_id": sessTestAcc, "status": "declined", "version": 2},
					{"id": reqOther, "duty_id": id1, "arranger_account_id": id2, "substitute_account_id": id3, "created_by_account_id": id2, "status": "pending", "version": 1},
				}
				b, _ := json.Marshal(rows)
				return string(b), nil
			case "/rest/v1/duties":
				return `[{"id":"` + id1 + `","shift_id":"` + id2 + `","role_code":"instructor"}]`, nil
			case "/rest/v1/shifts":
				return `[{"id":"` + id2 + `","centre_id":"` + sessTestCentre1 + `","program_id":"` + swimmingProgram + `","starts_at":"` + inStart + `","ends_at":"` + inEnd + `"}]`, nil
			case "/rest/v1/centres":
				return `[{"id":"` + sessTestCentre1 + `","name":"Cedar"}]`, nil
			case "/rest/v1/programs":
				return `[{"id":"` + swimmingProgram + `","name":"Swimming"}]`, nil
			}
			t.Fatalf("unexpected get %s (must not query roster/profiles)", path)
			return "", nil
		},
	}

	res, err := CoverageMine(ctx, m, sessTestAcc)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Offers) != 1 || res.Offers[0].ID != reqPending || res.Offers[0].CentreName != "Cedar" || res.Offers[0].ProgramName != "Swimming" {
		t.Fatalf("offers = %+v", res.Offers)
	}
	if len(res.Active) != 2 {
		t.Fatalf("active = %+v", res.Active)
	}
	if !res.Active[0].InWindow || res.Active[0].ID != reqInWin || len(res.Active[0].Classes) != 1 || len(res.Active[0].Sessions) != 1 {
		t.Fatalf("in-window active item = %+v", res.Active[0])
	}
	if res.Active[1].InWindow || res.Active[1].ID != reqUpcoming {
		t.Fatalf("out-of-window active item = %+v", res.Active[1])
	}
	if len(res.Arranged) != 1 || res.Arranged[0].ID != reqArranged {
		t.Fatalf("arranged = %+v", res.Arranged)
	}
}

func TestCoverageHistoryAndVacanciesQueries(t *testing.T) {
	ctx := context.Background()
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/coverage_history":
				if q.Get("program_id") != "eq."+swimmingProgram || q.Get("centre_id") != "eq."+sessTestCentre1 {
					t.Fatalf("history filters = %v", q)
				}
				vals := q["event_at"]
				if len(vals) != 2 || vals[0] != "gte.2040-04-01T04:00:00Z" || vals[1] != "lt.2040-04-08T04:00:00Z" {
					t.Fatalf("event_at filters = %v", vals)
				}
				return `[{"request_id":"` + sessTestReq1 + `","duty_id":"` + id1 + `","shift_id":"` + id2 + `","role_code":"instructor","centre_id":"` + sessTestCentre1 + `","program_id":"` + swimmingProgram + `","event_id":1,"event_version":1,"event_action":"offered","actor_capacity":"arranger","event_at":"2040-04-02T10:00:00Z"}]`, nil
			case "/rest/v1/duties":
				return `[{"id":"` + id1 + `","shift_id":"` + id2 + `","role_code":"supervisor","designation_id":"` + sessTestDes + `"}]`, nil
			case "/rest/v1/shifts":
				return `[{"id":"` + id2 + `","centre_id":"` + sessTestCentre1 + `","program_id":"` + swimmingProgram + `","starts_at":"2040-04-07T13:00:00Z","ends_at":"2040-04-07T16:00:00Z"}]`, nil
			case "/rest/v1/centres":
				return `[{"id":"` + sessTestCentre1 + `","name":"Cedar"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
		rpcFn: func(name string, body map[string]any) (string, error) {
			if name != "list_vacancies" || body["p_program"] != swimmingProgram || body["p_from"] != "2040-04-01T04:00:00Z" || body["p_to"] != "2040-05-01T04:00:00Z" {
				t.Fatalf("unexpected rpc %s %v", name, body)
			}
			return `[{"duty_id":"` + id1 + `","shift_id":"` + id2 + `","reason":"designation_revoked"}]`, nil
		},
	}

	hist, err := CoverageHistory(ctx, m, swimmingProgram, sessTestCentre1, "", "2040-04-01", "2040-04-07")
	if err != nil || len(hist) != 1 || hist[0].EventAction != "offered" {
		t.Fatalf("history = %+v, err=%v", hist, err)
	}

	vacs, err := ListVacancies(ctx, m, swimmingProgram, "2040-04-01", "2040-04-30")
	if err != nil || len(vacs) != 1 || vacs[0].Reason != "designation_revoked" || vacs[0].CentreName != "Cedar" || vacs[0].RoleCode != "supervisor" {
		t.Fatalf("vacancies = %+v, err=%v", vacs, err)
	}
}

func TestCoverageHistoryUsesCurrentFamilyCentres(t *testing.T) {
	caller := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/family_centres":
				if q.Get("family_id") != "eq."+id1 || q.Get("effective_from") != "lte.now" ||
					q.Get("or") != "(effective_to.is.null,effective_to.gt.now)" {
					t.Fatalf("wrong family membership filters: %v", q)
				}
				return `[{"centre_id":"` + sessTestCentre1 + `"}]`, nil
			case "/rest/v1/coverage_history":
				if q.Get("centre_id") != "in.("+sessTestCentre1+")" {
					t.Fatalf("history is not restricted to the family centres: %v", q)
				}
				return `[{"event_id":1}]`, nil
			}
			t.Fatalf("unexpected GET %s", path)
			return "", nil
		},
	}
	rows, err := CoverageHistory(context.Background(), caller, swimmingProgram, "", id1, "", "")
	if err != nil || len(rows) != 1 {
		t.Fatalf("family history: %+v %v", rows, err)
	}
	rows, err = CoverageHistory(context.Background(), caller, swimmingProgram, id2, id1, "", "")
	if err != nil || len(rows) != 0 {
		t.Fatalf("centre outside family: %+v %v", rows, err)
	}
}

func TestCoverageFilterTimeUsesTorontoDayOnDSTTransition(t *testing.T) {
	for _, tc := range []struct {
		input string
		upper bool
		want  string
	}{
		{"2026-03-08", false, "2026-03-08T05:00:00Z"},
		{"2026-03-08", true, "2026-03-09T04:00:00Z"},
		{"2026-03-08T20:00:00-04:00", true, "2026-03-09T00:00:00Z"},
	} {
		if got, ok := parseFilterTime(tc.input, tc.upper); !ok || got != tc.want {
			t.Errorf("parseFilterTime(%q, %t) = %q, %t, want %q", tc.input, tc.upper, got, ok, tc.want)
		}
	}
}
