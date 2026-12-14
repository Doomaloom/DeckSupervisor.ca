package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"testing"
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
		if q.Get("session_instructor_id") != "eq."+id2 || q.Get("active") != "eq.true" {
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
		"session_public_fields": `[{"id":"` + id3 + `","weekday":7,"centre_id":"centre","season":"Winter","year":2026,"team_id":"secret"}]`,
		"centres":               `[{"id":"centre","name":"Pool"}]`,
		"meetings":              `[{"class_id":"a","lesson_date":"2026-01-11"},{"class_id":"b","lesson_date":"secret"},{"class_id":"a","lesson_date":"2026-01-04"},{"class_id":"a","lesson_date":"2026-01-04"}]`,
	}}
}
func TestInstructorSessionsLinkedOnly(t *testing.T) {
	f := scheduleFixture(t)
	rows, err := InstructorSessions(t.Context(), f, id1)
	if err != nil || len(rows) != 1 || rows[0].Day != "Sunday" || rows[0].Location == nil || *rows[0].Location != "Pool" || !slices.Equal(rows[0].Weeks, []string{"2026-01-04", "2026-01-11"}) {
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
