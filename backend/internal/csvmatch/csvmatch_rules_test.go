package csvmatch

import (
	"reflect"
	"testing"

	"cob-aquatics/tasks"
)

func TestFilterClassesByTerm(t *testing.T) {
	result := &tasks.ExtractedCSVResult{
		Sessions: []tasks.ExtractedSession{
			{SessionKey: "a", SessionSeason: " Winter ", SessionYear: 2026},
			{SessionKey: "b", SessionSeason: "winter", SessionYear: 2025},
			{SessionKey: "c", SessionSeason: "Summer", SessionYear: 2026},
			{SessionKey: "d", SessionSeason: "WINTER", SessionYear: 2026},
		},
		ClassesBySession: map[string][]tasks.ExtractedClass{
			"a": {{}}, "b": {{}}, "d": {},
		},
	}
	got := FilterClassesByTerm(result, " winter ", 2026)
	keys := []string{}
	for _, s := range got.Sessions {
		keys = append(keys, s.SessionKey)
	}
	if !reflect.DeepEqual(keys, []string{"a", "d"}) {
		t.Fatalf("sessions %v", keys)
	}
	// Empty class lists are dropped; sessions without classes stay.
	if len(got.ClassesBySession) != 1 || len(got.ClassesBySession["a"]) != 1 {
		t.Fatalf("classes %v", got.ClassesBySession)
	}
	for _, c := range []struct {
		season string
		year   int
	}{{"", 2026}, {"  ", 2026}, {"winter", 0}, {"winter", -1}} {
		if FilterClassesByTerm(result, c.season, c.year) != result {
			t.Errorf("(%q,%d) should return the input unchanged", c.season, c.year)
		}
	}
	if none := FilterClassesByTerm(result, "fall", 2026); none.Sessions == nil || len(none.Sessions) != 0 || none.ClassesBySession == nil {
		t.Fatalf("no match should give empty non-nil collections: %#v", none)
	}
}

func TestAppendUniqueStrings(t *testing.T) {
	same := []string{" a ", "a"}
	if got := appendUniqueStrings(same); !reflect.DeepEqual(got, same) {
		t.Fatalf("no additions returns input untouched, got %v", got)
	}
	got := appendUniqueStrings([]string{" a ", "", "a", "b"}, "b ", " ", "c", "A")
	if !reflect.DeepEqual(got, []string{"a", "b", "c", "A"}) {
		t.Fatalf("got %v", got) // trimmed, case-sensitive, order kept
	}
}

func TestPickEarlierAndLater(t *testing.T) {
	for _, c := range []struct{ cur, next, early, late string }{
		{"", "", "", ""},
		{"", " 10:00 ", "10:00", "10:00"},
		{"09:00", "", "09:00", "09:00"},
		{"09:00", "10:00", "09:00", "10:00"},
		{"10:00", "09:00", "09:00", "10:00"},
		{"9:00", "10:00", "10:00", "9:00"}, // plain string comparison
	} {
		if got := pickEarlierValue(c.cur, c.next); got != c.early {
			t.Errorf("earlier(%q,%q)=%q want %q", c.cur, c.next, got, c.early)
		}
		if got := pickLaterValue(c.cur, c.next); got != c.late {
			t.Errorf("later(%q,%q)=%q want %q", c.cur, c.next, got, c.late)
		}
	}
}

func TestSessionYearValue(t *testing.T) {
	for _, c := range []struct {
		name string
		row  SessionRow
		want int
	}{
		{"explicit year", SessionRow{SessionYear: intPtr(2026), StartDate: strPtr("2020-01-01")}, 2026},
		{"zero year falls back to start date", SessionRow{SessionYear: intPtr(0), StartDate: strPtr("2025-09-01")}, 2025},
		{"negative year falls back", SessionRow{SessionYear: intPtr(-1), StartDate: strPtr("2025-09-01")}, 2025},
		{"no dates", SessionRow{}, 0},
		{"blank start date", SessionRow{StartDate: strPtr("  ")}, 0},
		{"short start date", SessionRow{StartDate: strPtr("202")}, 0},
		{"non numeric prefix", SessionRow{StartDate: strPtr("abcd-01-01")}, 0},
		{"leading space is not trimmed", SessionRow{StartDate: strPtr(" 2025-01-01")}, 0},
	} {
		if got := SessionYearValue(c.row); got != c.want {
			t.Errorf("%s: got %d want %d", c.name, got, c.want)
		}
	}
}

func TestFormatSessionTimeRange(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"", ""},
		{" 00:05 ", "12:05 AM"},
		{"09:30", "9:30 AM"},
		{"12:00", "12:00 PM"},
		{"13:5", "1:05 PM"},
		{"23:59", "11:59 PM"},
		{"24:00", "12:00 PM"},
		{"9", "9"},
		{"ab:cd", "ab:cd"},
		{"1:2:3", "1:2:3"},
		{"10:xx", "10:xx"},
	} {
		if got := formatTime24(c.in); got != c.want {
			t.Errorf("formatTime24(%q)=%q want %q", c.in, got, c.want)
		}
	}
	if got := FormatSessionTimeRange("09:00", "10:30"); got != "9:00 AM-10:30 AM" {
		t.Errorf("range %q", got)
	}
	if got := FormatSessionTimeRange("09:00", ""); got != "" {
		t.Errorf("missing end should give empty, got %q", got)
	}
}

func TestSessionLabel(t *testing.T) {
	for _, c := range []struct {
		name string
		row  SessionRow
		want string
	}{
		{"empty", SessionRow{}, "Session"},
		{"full", SessionRow{SessionDay: " Mo ", SessionSeason: strPtr(" Winter "), SessionYear: intPtr(2026), Location: strPtr(" Pool "), SessionStartTime24: strPtr("09:00"), SessionEndTime24: strPtr("10:00")}, "Mo Winter 2026 Pool | 9:00 AM-10:00 AM"},
		{"time only", SessionRow{SessionStartTime24: strPtr("09:00"), SessionEndTime24: strPtr("10:00")}, "9:00 AM-10:00 AM"},
		{"one time ignored", SessionRow{SessionDay: "Tu", SessionStartTime24: strPtr("09:00")}, "Tu"},
		{"year from start date", SessionRow{SessionDay: "We", StartDate: strPtr("2024-02-01")}, "We 2024"},
	} {
		if got := csvSessionLabel(c.row); got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}

func TestDaySortKey(t *testing.T) {
	want := map[string]int{"Mo": 1, "Tu": 2, "We": 3, "Th": 4, "Fr": 5, "Sa": 6, "Su": 7, "Mo,Tu,We,Th,Fr": 8, " Mini Session 1 ": 9, "Mini Session 2": 10, "Mini Session 3": 11, "Mini Session 4": 12, "mo": 99, "": 99, "Mini Session 5": 99}
	for day, key := range want {
		if got := csvCandidateDaySortKey(day); got != key {
			t.Errorf("%q: got %d want %d", day, got, key)
		}
	}
}

func TestMatchRowRules(t *testing.T) {
	bucket := &csvCandidateBucket{sessionKey: "k", dayOfWeek: "Mo", sessionSeason: " WINTER ", sessionYear: 2026, location: " Pool A ", startTime24: "09:00", endTime24: "10:00"}
	base := func(id string) SessionRow {
		return SessionRow{ID: id, SessionDay: " Mo ", SessionSeason: strPtr("winter"), SessionYear: intPtr(2026), Location: strPtr("pool a"), SessionStartTime24: strPtr("09:00"), SessionEndTime24: strPtr("10:00")}
	}
	if got := matchCSVSessionCandidateRow(bucket, []SessionRow{base("x")}); got == nil || got.ID != "x" {
		t.Fatalf("case, trim and location-key differences must still match: %v", got)
	}
	other := base("y")
	other.Location = nil
	other.SourceLocations = []string{"Elsewhere", "POOL A"}
	if got := matchCSVSessionCandidateRow(bucket, []SessionRow{other}); got == nil || got.ID != "y" {
		t.Fatalf("source location should match case-insensitively: %v", got)
	}
	for name, mutate := range map[string]func(r *SessionRow){
		"day":      func(r *SessionRow) { r.SessionDay = "Tu" },
		"season":   func(r *SessionRow) { r.SessionSeason = strPtr("fall") },
		"year":     func(r *SessionRow) { r.SessionYear = intPtr(2025) },
		"location": func(r *SessionRow) { r.Location = strPtr("Pool B") },
		"time":     func(r *SessionRow) { r.SessionEndTime24 = strPtr("11:00") },
	} {
		r := base("z")
		mutate(&r)
		if got := matchCSVSessionCandidateRow(bucket, []SessionRow{r}); got != nil {
			t.Errorf("%s mismatch must not match, got %v", name, got.ID)
		}
	}
	legacy := base("legacy")
	legacy.SessionStartTime24, legacy.SessionEndTime24 = nil, nil
	if got := matchCSVSessionCandidateRow(bucket, []SessionRow{legacy}); got == nil || got.ID != "legacy" {
		t.Fatalf("windowless session is a fallback: %v", got)
	}
	if got := matchCSVSessionCandidateRow(bucket, []SessionRow{legacy, base("exact")}); got == nil || got.ID != "exact" {
		t.Fatalf("exact window beats legacy: %v", got)
	}
}
