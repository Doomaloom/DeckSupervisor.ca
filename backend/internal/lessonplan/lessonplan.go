// Package lessonplan holds the pure validation rules for instructor lesson
// plan rows and their structured workouts.
package lessonplan

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

type WorkoutTiming struct {
	Kind    string `json:"kind"`
	Seconds int    `json:"seconds"`
}
type WorkoutSet struct {
	Repetitions int            `json:"repetitions"`
	Distance    int            `json:"distance"`
	Activity    string         `json:"activity"`
	Notes       string         `json:"notes"`
	Timing      *WorkoutTiming `json:"timing,omitempty"`
}
type WorkoutSections struct {
	WarmUp   []WorkoutSet `json:"warmUp"`
	MainSet  []WorkoutSet `json:"mainSet"`
	CoolDown []WorkoutSet `json:"coolDown"`
}
type Workout struct {
	Version  int             `json:"version"`
	Title    string          `json:"title"`
	Sections WorkoutSections `json:"sections"`
}

func ValidWorkout(workout *Workout) bool {
	if workout == nil {
		return true
	}
	if workout.Version != 1 || strings.TrimSpace(workout.Title) == "" || utf8.RuneCountInString(workout.Title) > 200 {
		return false
	}
	count := 0
	for _, section := range [][]WorkoutSet{workout.Sections.WarmUp, workout.Sections.MainSet, workout.Sections.CoolDown} {
		if len(section) == 0 {
			return false
		}
		count += len(section)
		for _, set := range section {
			if set.Repetitions < 1 || set.Repetitions > 1000 || set.Distance < 1 || set.Distance > 10000 || strings.TrimSpace(set.Activity) == "" || utf8.RuneCountInString(set.Activity) > 200 || utf8.RuneCountInString(set.Notes) > 1000 {
				return false
			}
			if set.Timing != nil && ((set.Timing.Kind != "rest" && set.Timing.Kind != "interval") || set.Timing.Seconds < 1 || set.Timing.Seconds > 3600) {
				return false
			}
		}
	}
	return count <= 100
}

var poolLocationPattern = regexp.MustCompile(`^(Lane( [1-9][0-9]?)?|Shallow end|Deep end)$`)

type Row struct {
	Equipment  []string   `json:"equipment,omitempty"`
	Skill      string     `json:"skill"`
	Activity   string     `json:"activity"`
	Activities []Activity `json:"activities,omitempty"`
	Location   string     `json:"location"`
	Duration   int        `json:"duration"`
	Workout    *Workout   `json:"workout,omitempty"`
}

type Activity struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

func ValidEquipment(items []string) bool {
	if len(items) > 50 {
		return false
	}
	seen := map[string]bool{}
	for _, item := range items {
		key := strings.ToLower(strings.TrimSpace(item))
		if key == "" || len([]rune(item)) > 100 || seen[key] {
			return false
		}
		seen[key] = true
	}
	return true
}

// RowError reports why a plan row is rejected, or "" when it is valid. The
// checks run in the order the handler applied them inline, and the messages are
// the response bodies the handler writes with status 400.
func RowError(row Row) string {
	if !ValidEquipment(row.Equipment) {
		return "Invalid equipment"
	}
	if len(row.Skill) > 2000 || len(row.Activity) > 10000 || row.Duration < 1 || row.Duration > 240 || !poolLocationPattern.MatchString(row.Location) || !ValidWorkout(row.Workout) {
		return "Invalid activity row"
	}
	if len(row.Activities) > 100 || (row.Workout != nil && len(row.Activities) > 0) {
		return "Invalid activity row"
	}
	texts := make([]string, 0, len(row.Activities))
	for _, activity := range row.Activities {
		if (activity.Kind != "library" && activity.Kind != "custom") || len(activity.Text) > 10000 || strings.TrimSpace(activity.Text) == "" {
			return "Invalid activity row"
		}
		texts = append(texts, activity.Text)
	}
	if len(texts) > 0 && row.Activity != strings.Join(texts, "\n\n") {
		return "Invalid activity row"
	}
	return ""
}
