package authz

import (
	"cob-aquatics/internal/services/supabase"
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

type scheduleFake struct {
	Caller
	calls int
	name  string
	args  map[string]any
	data  string
}

func (f *scheduleFake) RPC(_ context.Context, name string, body any, out any) error {
	f.calls++
	f.name, f.args = name, body.(map[string]any)
	return json.Unmarshal([]byte(f.data), out)
}

// Assignment, coverage and expiry are tested against real roles and meetings in
// tests/schema/t09_instructor_lesson_plans.sql. Go only selects the data needed.
func TestInstructorScheduleUsesOneCallerSnapshot(t *testing.T) {
	for _, tc := range []struct {
		session string
		list    bool
		want    any
	}{{"", true, nil}, {id3, true, id3}, {id3, false, id3}} {
		f := &scheduleFake{data: `{"sessions":[],"classes":[]}`}
		rows, err := ReadInstructorSchedule(t.Context(), f, tc.session, tc.list)
		if err != nil || f.calls != 1 || f.name != "my_instructor_schedule" ||
			!reflect.DeepEqual(f.args, map[string]any{"p_session": tc.want, "p_include_sessions": tc.list}) ||
			rows.Sessions == nil || rows.Classes == nil {
			t.Fatalf("schedule: %+v %v (%+v)", rows, err, f)
		}
	}
}

func TestInstructorSchedulePreservesDatesDeadlineAndOwnClassFields(t *testing.T) {
	f := &scheduleFake{data: `{"sessions":[{"id":"` + id3 + `","session_day":"Sunday","weeks":["2040-01-01"],"finalLessonEnd":"2040-01-01T16:00:00Z","windowEnd":"2040-01-01T16:30:00Z","team_id":"private"}],
        "classes":[{"id":"c","session_id":"` + id3 + `","assignment_id":"a","instructor":"Jo","code":"123","account_id":"private"}]}`}
	rows, err := ReadInstructorSchedule(t.Context(), f, id3, true)
	if err != nil || len(rows.Sessions) != 1 || len(rows.Classes) != 1 {
		t.Fatalf("schedule: %+v %v", rows, err)
	}
	s, cl := rows.Sessions[0], rows.Classes[0]
	got, _ := json.Marshal(rows)
	if s.WindowEnd == nil || *s.WindowEnd != "2040-01-01T16:30:00Z" || s.FinalLessonEnd != "2040-01-01T16:00:00Z" ||
		s.Day != "Sunday" || !reflect.DeepEqual(s.Weeks, []string{"2040-01-01"}) || cl.Instructor != "Jo" || cl.AssignmentID != "a" || strings.Contains(string(got), "private") {
		t.Fatalf("unexpected projection %s", got)
	}
}

func TestInstructorScheduleRejectsBadScopeAndMalformedResults(t *testing.T) {
	for _, session := range []string{"", "bad"} {
		if _, err := ReadInstructorSchedule(t.Context(), nil, session, false); err != ErrInvalid {
			t.Fatalf("invalid selection %s: %v", session, err)
		}
	}
	for _, data := range []string{`null`, `{"sessions":[],"classes":[null]}`, `{"sessions":[],"classes":[{"id":"c","session_id":"other"}]}`} {
		_, err := ReadInstructorSchedule(t.Context(), &scheduleFake{data: data}, id3, true)
		if err != ErrUpstream {
			t.Fatalf("bad result %q: %v", data, err)
		}
	}
	_, err := ReadInstructorSchedule(t.Context(), &fake{err: &supabase.APIError{Code: "42501"}}, id3, true)
	if err != ErrNotAllowed {
		t.Fatalf("refusal: %v", err)
	}
}
