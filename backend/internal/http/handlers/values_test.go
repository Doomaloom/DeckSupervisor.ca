package handlers

import (
	"reflect"
	"testing"
	"time"
)

func TestTorontoToday(t *testing.T) {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		t.Skip("no tzdata")
	}
	before := time.Now().In(loc).Format("2006-01-02")
	got := torontoToday()
	after := time.Now().In(loc).Format("2006-01-02")
	if got != before && got != after {
		t.Fatalf("got %s, want %s or %s", got, before, after)
	}
}

func TestSplitCSV(t *testing.T) {
	for _, c := range []struct {
		in   string
		want []string
	}{
		{"", nil},
		{"  ", nil},
		{",", []string{}},
		{"a, b ,,c", []string{"a", "b", "c"}},
		{"a;b", []string{"a;b"}},
	} {
		if got := splitCSV(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("splitCSV(%q)=%#v want %#v", c.in, got, c.want)
		}
	}
}

func TestStringValueAndNullable(t *testing.T) {
	for _, c := range []struct {
		in       any
		str      string
		nullable any
	}{
		{" x ", "x", "x"},
		{"  ", "", nil},
		{nil, "", nil},
		{5, "", nil},
		{[]string{"a"}, "", nil},
	} {
		if got := stringValue(c.in); got != c.str {
			t.Errorf("stringValue(%#v)=%q", c.in, got)
		}
		if got := nullableString(c.in); got != c.nullable {
			t.Errorf("nullableString(%#v)=%#v", c.in, got)
		}
	}
}

func TestFirstHelpers(t *testing.T) {
	if firstMap(nil) != nil || firstMap([]map[string]any{}) != nil {
		t.Fatal("empty input gives nil")
	}
	if got := firstMap([]map[string]any{{"a": 1}, {"b": 2}}); got["a"] != 1 {
		t.Fatalf("got %v", got)
	}
	if firstSchematic(nil) != nil {
		t.Fatal("empty gives nil")
	}
	rows := []schematicRow{{}, {}}
	if firstSchematic(rows) != &rows[0] {
		t.Fatal("must point at the first element")
	}
}
