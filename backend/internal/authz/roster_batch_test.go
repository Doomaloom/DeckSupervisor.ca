package authz

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"cob-aquatics/internal/config"
)

func TestDuplicateKeysAcrossRosterChunks(t *testing.T) {
	// The first and last swimmers have the same key but fall in different
	// registration calls. Neither occurrence should receive a shared ID.
	keys := make([]string, maxEnrolmentBatch+1)
	for i := range keys {
		keys[i] = fmt.Sprintf("%064x", i)
	}
	keys[maxEnrolmentBatch] = keys[0]
	positions, err := uniqueRosterPositions(keys, nil)
	if err != nil || len(positions) != maxEnrolmentBatch-1 {
		t.Fatalf("unique positions %v, error %v", positions, err)
	}
	for i, position := range positions {
		if position != i+1 {
			t.Fatalf("expected original position %d, got %d", i+1, position)
		}
	}
	for _, booked := range []int{0, maxEnrolmentBatch} {
		if _, err := uniqueRosterPositions(keys, []*int{&booked}); err != ErrInvalid {
			t.Fatalf("booking duplicate position %d returned %v", booked, err)
		}
	}
}

func TestCommitRosterBatch(t *testing.T) {
	const read = "classes"
	const repair = "csv_lessons"
	const resolve = "resolve_roster_batch"
	const save = "save_roster_batch"
	const saveWithPage = "save_roster_with_setup"
	for _, tc := range []struct {
		name  string
		want  error
		calls []string
	}{
		{"repair", nil, []string{read, repair, resolve, save}},
		{"already scheduled", nil, []string{read, resolve, save}},
		{"open setup", nil, []string{read, repair, resolve, saveWithPage}},
		{"bad optional page", nil, []string{read, repair, resolve, saveWithPage}},
		{"setup save refused", ErrNotAllowed, []string{read, repair, resolve, saveWithPage}},
		{"omitted class", ErrInvalid, []string{read}},
		{"unreadable class", ErrNotAllowed, []string{read}},
		{"changed code", ErrInvalid, []string{read}},
		{"changed level", ErrInvalid, []string{read}},
		{"changed start", ErrInvalid, []string{read}},
		{"changed end", ErrInvalid, []string{read}},
		{"too many identities", ErrInvalid, nil},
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
				IncludeSetup:  tc.name == "open setup" || tc.name == "bad optional page" || tc.name == "setup save refused",
				RepairLessons: &repairLessons, EmptyHash: c,
				BookedIndices: [][]*int{{&first, &second}, {}},
				Baselines: []RosterHashClassInput{
					{ClassID: rostCls1, HashVersion: &version, RosterHash: b},
					{ClassID: rostCls2, HashVersion: &version, RosterHash: c},
				},
			}
			d := &commit.Baselines[0].ClassDetails
			if err := json.Unmarshal([]byte(`{"code":"101","level":"Swimmer 1","start_time":"09:00","end_time":"09:30"}`), d); err != nil {
				t.Fatal(err)
			}
			switch tc.name {
			case "changed code":
				*d.Val.Code.Val = "102"
			case "changed level":
				*d.Val.Level.Val = "Swimmer 2"
			case "changed start":
				*d.Val.StartTime.Val = "09:01"
			case "changed end":
				*d.Val.EndTime.Val = "09:31"
			case "too many identities":
				classes[1].MatchKeys = make([]string, 301)
				for i := range classes[1].MatchKeys {
					classes[1].MatchKeys[i] = fmt.Sprintf("%064x", i)
				}
			}
			if tc.name == "omitted class" {
				classes = classes[:1]
				commit.Baselines = commit.Baselines[:1]
				commit.BookedIndices = commit.BookedIndices[:1]
			}
			caller := &sessMock{
				getFn: func(path string, q url.Values) (string, error) {
					calls = append(calls, read)
					if path != "/rest/v1/classes" || q.Get("session_id") != "eq."+rostSess1 || q.Get("active") != "eq.true" ||
						q.Get("select") != "id,code,level,start_time,end_time" {
						t.Fatalf("class query %s %v", path, q)
					}
					if tc.name == "unreadable class" {
						return `[{"id":"` + rostCls1 + `"}]`, nil
					}
					return `[{"id":"` + rostCls2 + `"},{"id":"` + rostCls1 + `","code":"101","level":"Swimmer 1",
						"start_time":"09:00:00","end_time":"09:30:00"}]`, nil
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
					case save, saveWithPage:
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
						if tc.name == "setup save refused" {
							return "", ErrNotAllowed
						}
						if tc.name == "bad optional page" {
							return `{"revisions":{},"setup":{"progress":true}}`, nil
						}
						if tc.name == "open setup" {
							return `{"revisions":{},"setup":{"progress":{"dayOneStatus":"pending"},
								"detail":{"account_id":"` + rostAcc + `","centres":[],"classes":[],"instructors":[],"pools":[],
								"sessions":[{"id":"` + rostSess1 + `","revision":11,"responsible":true}]}}}`, nil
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
			if (got.Setup != nil) != (tc.name == "open setup") {
				t.Fatalf("unexpected attached setup: %+v", got.Setup)
			}
			if got.Revisions == nil || len(got.Revisions) != 0 || len(ids) != 4 || ids[0] != nil ||
				*ids[1] != rostEnr1 || ids[2] != nil || *ids[3] != rostEnr2 {
				t.Fatalf("response %+v", got)
			}
		})
	}
}

func TestCommittedRosterSetupMustMatchSavedScope(t *testing.T) {
	for _, change := range []string{"account", "session", "revision", "missing progress", "different schematic", "oversight"} {
		t.Run(change, func(t *testing.T) {
			row := snapshotRow{Responsible: true, Session: Session{ID: rostSess1, Revision: 4}}
			page := setupSnapshotData{
				Progress: &SetupProgress{DayOneStatus: "pending"},
				Detail: sessionSnapshot{AccountID: rostAcc, Centres: []TeamCentre{}, Sessions: []snapshotRow{row},
					Instructors: []SessionInstructor{}, Classes: []SessionClass{}, Pools: []CentrePool{}},
			}
			switch change {
			case "account":
				page.Detail.AccountID = id2
			case "session":
				page.Detail.Sessions[0].ID = id2
			case "revision":
				page.Detail.Sessions[0].Revision++
			case "missing progress":
				page.Progress = nil
			case "different schematic":
				page.Record = &Schematic{SessionID: id2}
			case "oversight":
				page.Detail.Sessions[0].Responsible = false
				page.Detail.Sessions[0].Oversees = true
			}
			raw, err := json.Marshal(page)
			if err != nil {
				t.Fatal(err)
			}
			save := rosterSaveResult{Setup: raw}
			if save.setupFor(rostAcc, rostSess1, 4) != nil {
				t.Fatal("attached an unrelated or stale page")
			}
		})
	}
}

func TestStandaloneRosterReadsStayClassScoped(t *testing.T) {
	classes := []RosterKeys{{ClassID: rostCls1, MatchKeys: []string{}}}
	cfg := config.Config{CustomRosterPepper: "synthetic"}
	caller := &sessMock{getFn: func(path string, q url.Values) (string, error) {
		if path != "/rest/v1/classes" || q.Get("select") != "id" {
			t.Fatalf("unexpected class lookup %s %v", path, q)
		}
		return `[{"id":"` + rostCls1 + `"},{"id":"` + rostCls2 + `"}]`, nil
	}}
	for _, match := range []bool{true, false} {
		version := 3
		expected := &version
		if match {
			expected = nil
		}
		service := func() (Caller, error) {
			return &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
				if name != "resolve_roster_batch" || args["p_match_only"] != match {
					t.Fatalf("unexpected RPC %s %v", name, args)
				}
				revision := "0"
				if match {
					revision = "null"
				}
				return `[{"class_id":"` + rostCls1 + `","revision":` + revision + `,"enrolment_ids":[]}]`, nil
			}}, nil
		}
		if _, err := ResolveRosterBatch(context.Background(), caller, service, rostAcc, rostSess1, classes, match, expected, cfg); err != nil {
			t.Fatalf("match=%t: %v", match, err)
		}
	}
}
