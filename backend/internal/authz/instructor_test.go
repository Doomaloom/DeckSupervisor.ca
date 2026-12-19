package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

type scheduleFake struct {
	Caller
	t    *testing.T
	data map[string]string
}

func (f scheduleFake) Get(_ context.Context, path string, q url.Values, out any) error {
	table := strings.TrimPrefix(path, "/rest/v1/")
	data, found := f.data[table]
	if !found {
		f.t.Fatalf("unexpected read %s", path)
	}
	switch table {
	case "session_instructors":
		if q.Get("account_id") != "eq."+id1 || q.Get("active") != "eq.true" {
			f.t.Fatalf("missing own link filter %v", q)
		}
	case "classes":
		if q.Get("active") != "eq.true" || (q.Get("session_instructor_id") != "eq."+id2 && q.Get("id") == "") {
			f.t.Fatalf("missing assignment filter %v", q)
		}
	case "session_public_fields":
		if q.Get("archived_at") != "is.null" || q.Get("id") != "eq."+id3 {
			f.t.Fatalf("missing session filter %v", q)
		}
	}
	return json.Unmarshal([]byte(data), out)
}
func scheduleFixture(t *testing.T) scheduleFake {
	return scheduleFake{t: t, data: map[string]string{
		"session_instructors":   `[{"id":"` + id2 + `","session_id":"` + id3 + `","display_name":"Teacher"}]`,
		"classes":               `[{"id":"a","session_id":"` + id3 + `","session_instructor_id":"` + id2 + `","code":"101","private":"secret"},{"id":"b","session_id":"` + id3 + `","session_instructor_id":"other","code":"secret"}]`,
		"session_public_fields": `[{"id":"` + id3 + `","weekday":7,"final_lesson_end":"2026-01-11T16:00:00Z","centre_id":"centre","season":"Winter","year":2026,"team_id":"secret"}]`,
		"centres":               `[{"id":"centre","name":"Pool"}]`,
		"meetings":              `[{"class_id":"a","lesson_date":"2026-01-11"},{"class_id":"b","lesson_date":"secret"},{"class_id":"a","lesson_date":"2026-01-04"},{"class_id":"a","lesson_date":"2026-01-04"}]`,
		"coverage_requests":     `[]`,
	}}
}
func TestInstructorSessionsLinkedOnly(t *testing.T) {
	f := scheduleFixture(t)
	rows, err := InstructorSessions(t.Context(), f, id1)
	if err != nil || len(rows) != 1 || rows[0].Day != "Sunday" || rows[0].FinalLessonEnd != "2026-01-11T16:00:00Z" || rows[0].Location == nil || *rows[0].Location != "Pool" || !slices.Equal(rows[0].Weeks, []string{"2026-01-04", "2026-01-11"}) {
		t.Fatalf("%+v %v", rows, err)
	}
	f.data["meetings"] = "[]"
	rows, err = InstructorSessions(t.Context(), f, id1)
	if err != nil || len(rows) != 1 || rows[0].Weeks == nil || len(rows[0].Weeks) != 0 {
		t.Fatalf("before materialisation: %+v %v", rows, err)
	}
	for _, table := range []string{"session_instructors", "classes", "session_public_fields"} {
		f = scheduleFixture(t)
		f.data[table] = "[]"
		rows, err = InstructorSessions(t.Context(), f, id1)
		if err != nil || rows == nil || len(rows) != 0 {
			t.Fatalf("empty %s: %+v %v", table, rows, err)
		}
	}
}
func TestInstructorClassesNeighbourDenied(t *testing.T) {
	f := scheduleFixture(t)
	rows, err := InstructorClasses(t.Context(), f, id1, id3)
	if err != nil || len(rows) != 1 || rows[0].AssignmentID != id2 || rows[0].Instructor != "Teacher" || rows[0].Code != "101" {
		t.Fatalf("%+v %v", rows, err)
	}
	for _, table := range []string{"session_instructors", "session_public_fields"} {
		f = scheduleFixture(t)
		f.data[table] = "[]"
		rows, err = InstructorClasses(t.Context(), f, id1, id3)
		if err != nil || rows == nil || len(rows) != 0 {
			t.Fatalf("empty %s: %+v %v", table, rows, err)
		}
	}
}
func TestInstructorClassesNullRow400(t *testing.T) {
	f := scheduleFixture(t)
	f.data["classes"] = "[null]"
	if _, err := InstructorClasses(t.Context(), f, id1, id3); err != ErrInvalid {
		t.Fatalf("null row: %v", err)
	}
	if _, err := InstructorClasses(t.Context(), nil, id1, "bad"); err != ErrInvalid {
		t.Fatalf("bad id: %v", err)
	}
}

func TestInstructorSessionsAndClassesCoverage(t *testing.T) {
	past := time.Now().UTC().Add(-15 * time.Minute).Format(time.RFC3339)
	future := time.Now().UTC().Add(2 * time.Hour).Format(time.RFC3339)
	f := scheduleFake{t: t, data: map[string]string{
		"session_instructors":   `[]`,
		"coverage_requests":     `[{"id":"req-inst","duty_id":"duty-inst","access_start":"` + past + `","access_end":"` + future + `"},{"id":"req-supv","duty_id":"duty-supv","access_start":"` + past + `","access_end":"` + future + `"}]`,
		"duties":                `[{"id":"duty-inst"}]`,
		"coverage_meetings":     `[{"request_id":"req-inst","meeting_id":"m1"}]`,
		"meetings":              `[{"id":"m1","class_id":"cls1","lesson_date":"2040-04-07"}]`,
		"classes":               `[{"id":"cls1","session_id":"` + id3 + `","session_instructor_id":"inst-other","code":"101","level":"Swimmer 1","start_time":"09:00","end_time":"09:30"}]`,
		"session_public_fields": `[{"id":"` + id3 + `","weekday":6,"centre_id":"centre","season":"Spring","year":2040}]`,
		"centres":               `[{"id":"centre","name":"Cedar"}]`,
	}}
	sessions, err := InstructorSessions(t.Context(), f, id1)
	if err != nil || len(sessions) != 1 || sessions[0].ID != id3 || sessions[0].WindowEnd == nil || *sessions[0].WindowEnd != future {
		t.Fatalf("covered sessions = %+v, err=%v", sessions, err)
	}
	if !slices.Equal(sessions[0].Weeks, []string{"2040-04-07"}) {
		t.Fatalf("weeks = %v", sessions[0].Weeks)
	}
	classes, err := InstructorClasses(t.Context(), f, id1, id3)
	if err != nil || len(classes) != 1 || classes[0].ID != "cls1" || classes[0].Code != "101" {
		t.Fatalf("covered classes = %+v, err=%v", classes, err)
	}

	// Out-of-window coverage opens nothing.
	expiredEnd := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	f.data["coverage_requests"] = `[{"id":"req-inst","duty_id":"duty-inst","access_start":"` + past + `","access_end":"` + expiredEnd + `"}]`
	sessions, err = InstructorSessions(t.Context(), f, id1)
	if err != nil || len(sessions) != 0 {
		t.Fatalf("expired coverage should return empty, got %+v %v", sessions, err)
	}
}

func TestInstructorSessionMixedAssignmentsExpiresAtEarliestCoverage(t *testing.T) {
	now := time.Now().UTC()
	start := now.Add(-time.Minute).Format(time.RFC3339)
	first := now.Add(time.Hour).Format(time.RFC3339)
	second := now.Add(2 * time.Hour).Format(time.RFC3339)
	f := scheduleFixture(t)
	f.data["coverage_requests"] = `[{"id":"first","duty_id":"first-duty","access_start":"` + start + `","access_end":"` + first + `"},{"id":"second","duty_id":"second-duty","access_start":"` + start + `","access_end":"` + second + `"}]`
	f.data["duties"] = `[{"id":"first-duty"},{"id":"second-duty"}]`
	f.data["coverage_meetings"] = `[{"request_id":"first","meeting_id":"m1"},{"request_id":"second","meeting_id":"m2"}]`
	f.data["meetings"] = `[{"id":"m1","class_id":"b","lesson_date":"2026-01-04"},{"id":"m2","class_id":"b","lesson_date":"2026-01-11"},{"class_id":"a","lesson_date":"2026-01-18"}]`
	rows, err := InstructorSessions(t.Context(), f, id1)
	if err != nil || len(rows) != 1 || rows[0].WindowEnd == nil || *rows[0].WindowEnd != first {
		t.Fatalf("expected the first expiration for a mixed session: %+v (%v)", rows, err)
	}
}
