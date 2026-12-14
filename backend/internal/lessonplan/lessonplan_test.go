package lessonplan

import (
	"strings"
	"testing"
)

func okSet() WorkoutSet {
	return WorkoutSet{Repetitions: 4, Distance: 25, Activity: "Kick", Notes: ""}
}

func okWorkout() *Workout {
	return &Workout{Version: 1, Title: "T", Sections: WorkoutSections{
		WarmUp: []WorkoutSet{okSet()}, MainSet: []WorkoutSet{okSet()}, CoolDown: []WorkoutSet{okSet()},
	}}
}

func okRow() Row {
	return Row{Skill: "s", Activity: "a", Location: "Lane", Duration: 30}
}

func TestValidWorkout(t *testing.T) {
	mut := func(f func(w *Workout)) *Workout { w := okWorkout(); f(w); return w }
	timing := func(kind string, sec int) *Workout {
		return mut(func(w *Workout) { w.Sections.MainSet[0].Timing = &WorkoutTiming{Kind: kind, Seconds: sec} })
	}
	for _, c := range []struct {
		name string
		w    *Workout
		want bool
	}{
		{"nil workout is valid", nil, true},
		{"ok", okWorkout(), true},
		{"version 2", mut(func(w *Workout) { w.Version = 2 }), false},
		{"blank title", mut(func(w *Workout) { w.Title = "  " }), false},
		{"title 200 runes", mut(func(w *Workout) { w.Title = strings.Repeat("é", 200) }), true},
		{"title 201 runes", mut(func(w *Workout) { w.Title = strings.Repeat("é", 201) }), false},
		{"empty warm up", mut(func(w *Workout) { w.Sections.WarmUp = nil }), false},
		{"empty cool down", mut(func(w *Workout) { w.Sections.CoolDown = nil }), false},
		{"reps 0", mut(func(w *Workout) { w.Sections.MainSet[0].Repetitions = 0 }), false},
		{"reps 1000", mut(func(w *Workout) { w.Sections.MainSet[0].Repetitions = 1000 }), true},
		{"reps 1001", mut(func(w *Workout) { w.Sections.MainSet[0].Repetitions = 1001 }), false},
		{"distance 0", mut(func(w *Workout) { w.Sections.MainSet[0].Distance = 0 }), false},
		{"distance 10000", mut(func(w *Workout) { w.Sections.MainSet[0].Distance = 10000 }), true},
		{"distance 10001", mut(func(w *Workout) { w.Sections.MainSet[0].Distance = 10001 }), false},
		{"blank activity", mut(func(w *Workout) { w.Sections.MainSet[0].Activity = " " }), false},
		{"activity 201 runes", mut(func(w *Workout) { w.Sections.MainSet[0].Activity = strings.Repeat("x", 201) }), false},
		{"notes 1000 runes", mut(func(w *Workout) { w.Sections.MainSet[0].Notes = strings.Repeat("é", 1000) }), true},
		{"notes 1001 runes", mut(func(w *Workout) { w.Sections.MainSet[0].Notes = strings.Repeat("x", 1001) }), false},
		{"timing rest 1", timing("rest", 1), true},
		{"timing interval 3600", timing("interval", 3600), true},
		{"timing 3601", timing("interval", 3601), false},
		{"timing 0", timing("rest", 0), false},
		{"timing unknown kind", timing("Rest", 10), false},
		{"100 sets total", mut(func(w *Workout) {
			w.Sections.MainSet = make([]WorkoutSet, 98)
			for i := range w.Sections.MainSet {
				w.Sections.MainSet[i] = okSet()
			}
		}), true},
		{"101 sets total", mut(func(w *Workout) {
			w.Sections.MainSet = make([]WorkoutSet, 99)
			for i := range w.Sections.MainSet {
				w.Sections.MainSet[i] = okSet()
			}
		}), false},
	} {
		if got := ValidWorkout(c.w); got != c.want {
			t.Errorf("%s: got %v want %v", c.name, got, c.want)
		}
	}
}

func TestValidEquipment(t *testing.T) {
	many := func(n int) []string {
		out := make([]string, n)
		for i := range out {
			out[i] = strings.Repeat("e", 3) + string(rune('A'+i/26)) + string(rune('a'+i%26))
		}
		return out
	}
	for _, c := range []struct {
		name  string
		items []string
		want  bool
	}{
		{"nil", nil, true},
		{"two", []string{"Kickboard", "Fins"}, true},
		{"50 items", many(50), true},
		{"51 items", many(51), false},
		{"blank", []string{" "}, false},
		{"duplicate ignoring case and space", []string{"Fins", " fins "}, false},
		{"100 runes", []string{strings.Repeat("é", 100)}, true},
		{"101 runes", []string{strings.Repeat("é", 101)}, false},
	} {
		if got := ValidEquipment(c.items); got != c.want {
			t.Errorf("%s: got %v want %v", c.name, got, c.want)
		}
	}
}

func TestRowError(t *testing.T) {
	const bad, equip = "Invalid activity row", "Invalid equipment"
	mut := func(f func(r *Row)) Row { r := okRow(); f(&r); return r }
	for _, c := range []struct {
		name string
		row  Row
		want string
	}{
		{"ok", okRow(), ""},
		{"equipment checked first", mut(func(r *Row) { r.Equipment = []string{""}; r.Duration = 0 }), equip},
		{"skill 2000 bytes", mut(func(r *Row) { r.Skill = strings.Repeat("a", 2000) }), ""},
		{"skill 2001 bytes", mut(func(r *Row) { r.Skill = strings.Repeat("a", 2001) }), bad},
		{"skill limit is bytes not runes", mut(func(r *Row) { r.Skill = strings.Repeat("é", 1001) }), bad},
		{"activity 10000 bytes", mut(func(r *Row) { r.Activity = strings.Repeat("a", 10000) }), ""},
		{"activity 10001 bytes", mut(func(r *Row) { r.Activity = strings.Repeat("a", 10001) }), bad},
		{"duration 0", mut(func(r *Row) { r.Duration = 0 }), bad},
		{"duration 1", mut(func(r *Row) { r.Duration = 1 }), ""},
		{"duration 240", mut(func(r *Row) { r.Duration = 240 }), ""},
		{"duration 241", mut(func(r *Row) { r.Duration = 241 }), bad},
		{"location lane 1", mut(func(r *Row) { r.Location = "Lane 1" }), ""},
		{"location lane 99", mut(func(r *Row) { r.Location = "Lane 99" }), ""},
		{"location lane 0", mut(func(r *Row) { r.Location = "Lane 0" }), bad},
		{"location lane 100", mut(func(r *Row) { r.Location = "Lane 100" }), bad},
		{"location lane 01", mut(func(r *Row) { r.Location = "Lane 01" }), bad},
		{"location shallow end", mut(func(r *Row) { r.Location = "Shallow end" }), ""},
		{"location deep end", mut(func(r *Row) { r.Location = "Deep end" }), ""},
		{"location lowercase", mut(func(r *Row) { r.Location = "lane" }), bad},
		{"location empty", mut(func(r *Row) { r.Location = "" }), bad},
		{"location trailing newline", mut(func(r *Row) { r.Location = "Lane\n" }), bad},
		{"invalid workout", mut(func(r *Row) { r.Workout = &Workout{} }), bad},
		{"workout with activities", mut(func(r *Row) {
			r.Workout = okWorkout()
			r.Activities = []Activity{{Kind: "custom", Text: "x"}}
			r.Activity = "x"
		}), bad},
		{"workout alone", mut(func(r *Row) { r.Workout = okWorkout() }), ""},
		{"101 activities", mut(func(r *Row) { r.Activities = make([]Activity, 101) }), bad},
		{"activity kind unknown", mut(func(r *Row) { r.Activities = []Activity{{Kind: "x", Text: "t"}}; r.Activity = "t" }), bad},
		{"activity text blank", mut(func(r *Row) { r.Activities = []Activity{{Kind: "custom", Text: " "}} }), bad},
		{"activity text 10001", mut(func(r *Row) { r.Activities = []Activity{{Kind: "library", Text: strings.Repeat("a", 10001)}} }), bad},
		{"joined activities must equal row activity", mut(func(r *Row) {
			r.Activities = []Activity{{Kind: "library", Text: "a"}, {Kind: "custom", Text: "b"}}
			r.Activity = "a\n\nb"
		}), ""},
		{"joined activities mismatch", mut(func(r *Row) {
			r.Activities = []Activity{{Kind: "library", Text: "a"}, {Kind: "custom", Text: "b"}}
			r.Activity = "a b"
		}), bad},
	} {
		if got := RowError(c.row); got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}
