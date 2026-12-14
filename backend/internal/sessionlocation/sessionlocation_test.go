package sessionlocation

import (
	"reflect"
	"testing"
)

func sp(s string) *string { return &s }

func TestNormalizeAndKey(t *testing.T) {
	for _, c := range []struct{ in, norm, key string }{
		{"  Pool A ", "Pool A", "pool a"},
		{"\t\n", "", ""},
		{"", "", ""},
		{"ÉCOLE", "ÉCOLE", "école"},
		{"a  b", "a  b", "a  b"}, // inner whitespace is not collapsed
	} {
		if got := Normalize(c.in); got != c.norm {
			t.Errorf("Normalize(%q)=%q want %q", c.in, got, c.norm)
		}
		if got := NormalizeKey(c.in); got != c.key {
			t.Errorf("NormalizeKey(%q)=%q want %q", c.in, got, c.key)
		}
	}
}

func TestNormalizeAll(t *testing.T) {
	for _, c := range []struct {
		name string
		in   []string
		want []string
	}{
		{"nil", nil, []string{}},
		{"empty", []string{}, []string{}},
		{"all blank is empty non-nil", []string{" ", ""}, []string{}},
		{"trim", []string{" A ", "B"}, []string{"A", "B"}},
		{"case-insensitive dedupe keeps first spelling", []string{"Pool", "pool ", "POOL", "Other"}, []string{"Pool", "Other"}},
		{"order kept, blanks skipped", []string{"b", "", "a", "B"}, []string{"b", "a"}},
	} {
		got := NormalizeAll(c.in)
		if got == nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %#v want %#v", c.name, got, c.want)
		}
	}
}

func TestPayloadSourceLocations(t *testing.T) {
	for _, c := range []struct {
		name    string
		payload map[string]any
		want    []string
	}{
		{"missing", map[string]any{}, nil},
		{"null", map[string]any{"source_locations": nil}, nil},
		{"string slice", map[string]any{"source_locations": []string{"a"}}, []string{"a"}},
		{"any slice drops non-strings", map[string]any{"source_locations": []any{"a", 1, nil, "b"}}, []string{"a", "b"}},
		{"empty any slice is empty non-nil", map[string]any{"source_locations": []any{}}, []string{}},
		{"wrong type", map[string]any{"source_locations": "a"}, nil},
	} {
		if got := PayloadSourceLocations(c.payload); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %#v want %#v", c.name, got, c.want)
		}
	}
}

func TestNormalizePayload(t *testing.T) {
	for _, c := range []struct {
		name         string
		in           map[string]any
		wantLocation any
		wantSources  []string
	}{
		{"nothing", map[string]any{}, nil, []string{}},
		{"trimmed location falls back to sources", map[string]any{"location": " Pool "}, "Pool", []string{"Pool"}},
		{"blank location becomes null", map[string]any{"location": "  "}, nil, []string{}},
		{"wrong-typed location becomes null", map[string]any{"location": 5}, nil, []string{}},
		{"sources deduped case-insensitively", map[string]any{"location": "A", "source_locations": []any{"B", "b ", "C"}}, "A", []string{"B", "C"}},
		{"location is not added to existing sources", map[string]any{"location": "A", "source_locations": []string{"B"}}, "A", []string{"B"}},
		{"blank sources fall back to location", map[string]any{"location": "A", "source_locations": []any{" ", ""}}, "A", []string{"A"}},
		{"wrong-typed sources are ignored", map[string]any{"location": "A", "source_locations": "B"}, "A", []string{"A"}},
		{"sources without location kept", map[string]any{"source_locations": []any{"X"}}, nil, []string{"X"}},
	} {
		NormalizePayload(c.in)
		if c.in["location"] != c.wantLocation {
			t.Errorf("%s: location %#v want %#v", c.name, c.in["location"], c.wantLocation)
		}
		if got, ok := c.in["source_locations"].([]string); !ok || !reflect.DeepEqual(got, c.wantSources) {
			t.Errorf("%s: sources %#v want %#v", c.name, c.in["source_locations"], c.wantSources)
		}
	}
}

func TestEffectiveSourceLocations(t *testing.T) {
	for _, c := range []struct {
		name string
		loc  *string
		src  []string
		want []string
	}{
		{"normalised sources win", sp("X"), []string{" A ", "a"}, []string{"A"}},
		{"nil location, no sources", nil, nil, []string{}},
		{"blank location, no sources", sp("  "), nil, []string{}},
		{"location fallback trimmed", sp(" X "), []string{" "}, []string{"X"}},
	} {
		got := EffectiveSourceLocations(c.loc, c.src)
		if got == nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %#v want %#v", c.name, got, c.want)
		}
	}
}
