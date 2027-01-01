package authz

import (
	"encoding/json"
	"slices"
	"testing"

	"cob-aquatics/internal/services/supabase"
)

func TestCreateScheduledSessionSnapshot(t *testing.T) {
	facility := " New  Pool "
	input := CreateSessionInput{
		CSV: true, CSVFacility: &facility, ProgramID: swimmingProgram,
		StartDate: "2040-01-01", EndDate: "2040-01-28", Weekday: 6, StartTime: "15:00", EndTime: "17:00",
		InitialSchedule: StrictOpt[InitialScheduleInput]{Set: true, Val: &InitialScheduleInput{
			CentreName: facility, NewSlots: 2, Classes: []ClassInput{
				{Code: "B", Level: "2", StartTime: "15:00", EndTime: "15:30", SessionInstructorID: "new-1"},
				{Code: "A", Level: "1", StartTime: "15:00", EndTime: "15:30", InstructorID: "new-0"},
			},
		}},
	}
	newSnapshot := func() scheduledSessionResult {
		return scheduledSessionResult{
			SessionID: id1, SlotIDs: []string{sessTestInst1, id2},
			Detail: sessionSnapshot{
				AccountID: sessTestAcc, Centres: []TeamCentre{}, Pools: []CentrePool{},
				Sessions: []snapshotRow{{Responsible: true, Session: Session{
					ID: id1, ProgramID: swimmingProgram, Revision: 3, CentreID: sessTestCentre1, CentreName: "New Pool",
				}}},
				Instructors: []SessionInstructor{{ID: sessTestInst1, Active: true}, {ID: id2, Active: true, Position: 1}},
				Classes: []SessionClass{
					{ID: sessTestCls1, SessionID: id1, Code: "A", SessionInstructorID: sessTestInst1, Active: true},
					{ID: id3, SessionID: id1, Code: "B", SessionInstructorID: id2, Active: true},
				},
			},
		}
	}
	for _, tc := range []struct {
		name   string
		change func(*scheduledSessionResult)
		want   error
	}{
		{"created", nil, nil},
		{"locked extra slot", func(r *scheduledSessionResult) {
			r.Detail.Instructors = append(r.Detail.Instructors, SessionInstructor{ID: sessTestCentre1, DisplayName: "Sam", Active: true, Position: 2})
			r.Detail.Classes[0].SessionInstructorID = sessTestCentre1
			r.Detail.Classes[0].RequestedInstructorLabel = "Sam"
		}, nil},
		{"unrequested named slot", func(r *scheduledSessionResult) { r.Detail.Instructors[0].DisplayName = "Sam" }, ErrUpstream},
		{"different account", func(r *scheduledSessionResult) { r.Detail.AccountID = id3 }, ErrNotAllowed},
		{"different session", func(r *scheduledSessionResult) { r.SessionID = id2 }, ErrNotFound},
		{"oversight only", func(r *scheduledSessionResult) {
			r.Detail.Sessions[0].Responsible, r.Detail.Sessions[0].Oversees = false, true
		}, ErrNotAllowed},
		{"missing centre", func(r *scheduledSessionResult) { r.Detail.Sessions[0].CentreName = "" }, ErrNotAllowed},
		{"wrong program", func(r *scheduledSessionResult) { r.Detail.Sessions[0].ProgramID = id3 }, ErrUpstream},
		{"different class scope", func(r *scheduledSessionResult) { r.Detail.Classes[0].SessionID = id3 }, ErrUpstream},
		{"incomplete classes", func(r *scheduledSessionResult) { r.Detail.Classes = r.Detail.Classes[:1] }, ErrUpstream},
		{"unknown instructor", func(r *scheduledSessionResult) { r.Detail.Classes[0].SessionInstructorID = id3 }, ErrUpstream},
		{"wrong slot order", func(r *scheduledSessionResult) { slices.Reverse(r.SlotIDs) }, ErrUpstream},
		{"missing slot", func(r *scheduledSessionResult) { r.SlotIDs = r.SlotIDs[:1] }, ErrUpstream},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response := newSnapshot()
			if tc.change != nil {
				tc.change(&response)
			}
			calls := 0
			mock := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
				calls++
				if name != "create_scheduled_session" || args["p_fields"].(map[string]any)["csv_facility"] != "New Pool" {
					t.Fatalf("unexpected RPC: %s %v", name, args)
				}
				raw, err := json.Marshal(response)
				return string(raw), err
			}}
			detail, err := CreateSession(t.Context(), mock, sessTestAcc, input)
			if calls != 1 || err != tc.want || (detail != nil) != (err == nil) {
				t.Fatalf("got %d calls, error %v, detail %+v", calls, err, detail)
			}
			if detail != nil && (!slices.Equal(detail.InitialSlots, []string{sessTestInst1, id2}) || detail.Session.Revision != 3) {
				t.Fatalf("lost slot mapping or revision: %+v", detail)
			}
		})
	}

	// An RPC refusal must never trigger a standalone session creation.
	for code, want := range map[string]error{"40001": ErrStale, "42501": ErrNotAllowed, "PGRST202": ErrUpstream} {
		calls := 0
		mock := &sessMock{rpcFn: func(name string, _ map[string]any) (string, error) {
			calls++
			if name != "create_scheduled_session" {
				t.Fatalf("unexpected fallback RPC: %s", name)
			}
			return "", &supabase.APIError{Code: code}
		}}
		if detail, err := CreateSession(t.Context(), mock, sessTestAcc, input); calls != 1 || err != want || detail != nil {
			t.Fatalf("%s: got %d calls, error %v, detail %+v", code, calls, err, detail)
		}
	}
}
