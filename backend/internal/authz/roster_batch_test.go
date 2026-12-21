package authz

import (
	"context"
	"net/url"
	"slices"
	"strings"
	"testing"

	"cob-aquatics/internal/config"
)

func TestCommitRosterBatch(t *testing.T) {
	const read = "classes"
	const repair = "csv_lessons"
	const resolve = "resolve_roster_batch"
	const save = "save_roster_batch"
	for _, tc := range []struct {
		name  string
		want  error
		calls []string
	}{
		{"repair", nil, []string{read, repair, resolve, save}},
		{"already scheduled", nil, []string{read, resolve, save}},
		{"omitted class", ErrInvalid, []string{read}},
		{"unreadable class", ErrNotAllowed, []string{read}},
		{"no service", ErrUnavailable, []string{read}},
		{"repair denied", ErrNotAllowed, []string{read, repair}},
		{"registration denied", ErrNotAllowed, []string{read, repair, resolve}},
		{"missing booking", ErrConflict, []string{read, repair, resolve}},
		{"duplicate booking", ErrConflict, []string{read, repair, resolve}},
		{"missing revision", ErrUpstream, []string{read, repair, resolve}},
		{"stale roster", ErrStale, []string{read, repair, resolve, save}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls []string
			a, b, c := strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64)
			classes := []RosterKeys{
				{ClassID: rostCls1, MatchKeys: []string{a, b, a, c}},
				{ClassID: rostCls2, MatchKeys: []string{}},
			}
			first, second, version, revision := 1, 3, 1, 11
			repairLessons := tc.name != "already scheduled"
			commit := RosterCommitInput{
				RepairLessons: &repairLessons, EmptyHash: c,
				BookedIndices: [][]*int{{&first, &second}, {}},
				Baselines: []RosterHashClassInput{
					{ClassID: rostCls1, HashVersion: &version, RosterHash: b},
					{ClassID: rostCls2, HashVersion: &version, RosterHash: c},
				},
			}
			if tc.name == "omitted class" {
				classes = classes[:1]
				commit.Baselines = commit.Baselines[:1]
				commit.BookedIndices = commit.BookedIndices[:1]
			}
			caller := &sessMock{
				getFn: func(path string, q url.Values) (string, error) {
					calls = append(calls, read)
					if path != "/rest/v1/classes" || q.Get("session_id") != "eq."+rostSess1 || q.Get("active") != "eq.true" {
						t.Fatalf("class query %s %v", path, q)
					}
					if tc.name == "unreadable class" {
						return `[{"id":"` + rostCls1 + `"}]`, nil
					}
					return `[{"id":"` + rostCls2 + `"},{"id":"` + rostCls1 + `"}]`, nil
				},
				rpcFn: func(name string, args map[string]any) (string, error) {
					calls = append(calls, name)
					if args["p_session"] != rostSess1 || args["p_expected_revision"] != revision {
						t.Fatalf("unexpected session or revision in %s", name)
					}
					switch name {
					case repair:
						if tc.name == "repair denied" {
							return "", ErrNotAllowed
						}
						return "3", nil
					case save:
						rosters := args["p_rosters"].([]RosterReplacement)
						if len(rosters) != 2 || rosters[0].ClassID != rostCls1 || *rosters[0].ExpectedRevision != 7 ||
							!slices.Equal(rosters[0].EnrolmentIDs, []string{rostEnr1, rostEnr2}) ||
							rosters[1].ClassID != rostCls2 || *rosters[1].ExpectedRevision != 0 ||
							rosters[1].EnrolmentIDs == nil || len(rosters[1].EnrolmentIDs) != 0 {
							t.Fatalf("unexpected roster save %+v", rosters)
						}
						if tc.name == "stale roster" {
							return "", ErrStale
						}
						return `{"revisions":{}}`, nil
					default:
						t.Fatalf("unexpected caller RPC %s", name)
						return "", nil
					}
				},
			}
			service := func() (Caller, error) {
				if tc.name == "no service" {
					return nil, ErrUnavailable
				}
				return &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
					calls = append(calls, name)
					if name != resolve || args["p_actor"] != rostAcc || args["p_session"] != rostSess1 ||
						args["p_match_only"] != false || *args["p_expected_revision"].(*int) != revision {
						t.Fatalf("unexpected service RPC %s", name)
					}
					aliases := args["p_classes"].([]RosterKeys)
					if len(aliases[0].MatchKeys) != 2 || slices.Contains(aliases[0].MatchKeys, b) ||
						aliases[1].MatchKeys == nil || len(aliases[1].MatchKeys) != 0 {
						t.Fatal("ambiguous or raw keys included, or empty class omitted")
					}
					last, rev := `"`+rostEnr2+`"`, "7"
					switch tc.name {
					case "registration denied":
						return "", ErrNotAllowed
					case "missing booking":
						last = "null"
					case "duplicate booking":
						last = `"` + rostEnr1 + `"`
					case "missing revision":
						rev = "null"
					}
					return `[{"class_id":"` + rostCls1 + `","revision":` + rev + `,"enrolment_ids":["` + rostEnr1 + `",` + last + `]},
						{"class_id":"` + rostCls2 + `","revision":0,"enrolment_ids":[]}]`, nil
				}}, nil
			}
			got, err := CommitRosterBatch(context.Background(), caller, service, rostAcc, rostSess1,
				classes, &revision, commit, config.Config{CustomRosterPepper: "synthetic"})
			if err != tc.want || !slices.Equal(calls, tc.calls) {
				t.Fatalf("error %v calls %v, want %v %v", err, calls, tc.want, tc.calls)
			}
			if err != nil {
				if got != nil {
					t.Fatal("partial response on failure")
				}
				return
			}
			ids := got.Classes[0].EnrolmentIDs
			if got.Revisions == nil || len(got.Revisions) != 0 || len(ids) != 4 || ids[0] != nil ||
				*ids[1] != rostEnr1 || ids[2] != nil || *ids[3] != rostEnr2 {
				t.Fatalf("response %+v", got)
			}
		})
	}
}
