package authz

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"cob-aquatics/internal/services/supabase"
)

func TestSessionPageReadAndFallback(t *testing.T) {
	detail := sessionSnapshot{
		AccountID: sessTestAcc, Centres: []TeamCentre{},
		Sessions: []snapshotRow{{Session: Session{ID: id1}, Responsible: true}},
	}
	edits := RosterEditsResult{Classes: []ClassLevelEdit{}, Enrolments: []EnrolmentLevelEdit{}}
	for _, tc := range []struct {
		name    string
		include string
		calls   []string
		wantErr error
	}{
		{"plain", "", []string{"my_session_snapshot"}, nil},
		{"groups", "rosters", []string{"my_roster_page"}, nil},
		{"print", "print", []string{"my_roster_page"}, nil},
		{"counts", "report-cards", []string{"my_report_card_page"}, nil},
		{"counts legacy", "report-cards", []string{"my_report_card_page"}, nil},
		{"counts partial edits", "report-cards", []string{"my_report_card_page"}, nil},
		{"no layout", "report-cards", []string{"my_report_card_page"}, nil},
		{"counts linked", "report-cards", []string{"my_report_card_page"}, nil},
		{"counts archived", "report-cards", []string{"my_report_card_page"}, nil},
		{"counts unavailable", "report-cards", []string{"my_report_card_page", "my_session_snapshot"}, nil},
		{"counts wrong layout", "report-cards", []string{"my_report_card_page", "my_session_snapshot"}, nil},
		{"counts missing revision", "report-cards", []string{"my_report_card_page", "my_session_snapshot"}, nil},
		{"counts invalid", "report-cards", []string{"my_report_card_page", "my_session_snapshot"}, nil},
		{"counts denied", "report-cards", []string{"my_report_card_page"}, ErrNotAllowed},
		{"counts wrong account", "report-cards", []string{"my_report_card_page"}, ErrNotAllowed},
		{"linked", "print", []string{"my_roster_page"}, nil},
		{"archived", "print", []string{"my_roster_page"}, nil},
		{"unavailable", "print", []string{"my_roster_page", "my_session_snapshot"}, nil},
		{"wrong layout", "print", []string{"my_roster_page", "my_session_snapshot"}, nil},
		{"missing status", "print", []string{"my_roster_page", "my_session_snapshot"}, nil},
		{"incomplete", "rosters", []string{"my_roster_page", "my_session_snapshot"}, nil},
		{"wrong account", "rosters", []string{"my_roster_page"}, ErrNotAllowed},
		{"other owner", "rosters", []string{"my_roster_page"}, ErrNotAllowed},
		{"denied", "print", []string{"my_roster_page"}, ErrNotAllowed},
		{"missing", "rosters", []string{"my_roster_page"}, ErrNotFound},
		{"cancelled", "print", []string{"my_roster_page"}, ErrUpstream},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var calls []string
			mock := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
				calls = append(calls, name)
				if name == "my_session_snapshot" {
					b, err := json.Marshal(detail)
					return string(b), err
				}
				wantArgs := map[string]any{"p_session": id1}
				if tc.include != "report-cards" {
					wantArgs["p_include"] = tc.include
				}
				if !reflect.DeepEqual(args, wantArgs) {
					t.Fatalf("unexpected page args %v", args)
				}
				snapshot := detail
				page := map[string]any{
					"edits": edits, "groups": []CustomRosterGroup{},
					"print": map[string]any{"progress": SetupProgress{DayOneStatus: "pending"}, "pending_updates": 0, "record": nil},
				}
				revision, count := 7, 2
				cards := ReportCardPage{
					Snapshot: &ReportCardSnapshot{Revision: &revision, Counts: []ReportCardCount{{SessionInstructorID: id2, Count: &count}}},
					Record:   &Schematic{SessionID: id1, Revision: 3, Data: json.RawMessage(`{"assignments":[]}`)},
				}
				if tc.include == "report-cards" {
					page = map[string]any{"report_cards": &cards, "edits": edits}
				}
				switch tc.name {
				case "counts legacy":
					delete(page, "edits")
				case "counts partial edits":
					page["edits"] = RosterEditsResult{Classes: []ClassLevelEdit{}}
				case "no layout":
					cards.Record = nil
					revision = 0
					cards.Snapshot.Counts = []ReportCardCount{}
				case "counts wrong layout":
					cards.Record.SessionID = id2
				case "counts missing revision":
					cards.Snapshot.Revision = nil
				case "counts invalid":
					count = -1
				case "linked", "counts linked":
					snapshot.Sessions = []snapshotRow{{Session: Session{ID: id1}, SessionAccessSources: SessionAccessSources{Linked: true}}}
				case "archived", "counts archived":
					stamp := "2040-01-07T17:00:00Z"
					snapshot.Sessions = []snapshotRow{{Session: Session{ID: id1, ArchivedAt: &stamp}, Responsible: true}}
				case "unavailable", "counts unavailable":
					return "", &supabase.APIError{Code: "PGRST202", StatusCode: 404}
				case "wrong layout":
					page["print"].(map[string]any)["record"] = Schematic{SessionID: id2}
				case "missing status":
					page["print"].(map[string]any)["progress"] = SetupProgress{}
				case "incomplete":
					delete(page, "groups")
				case "wrong account", "counts wrong account":
					snapshot.AccountID = id2
				case "other owner":
					page["groups"] = []map[string]any{{"session_id": id1, "owner_account_id": id2}}
				case "denied", "counts denied":
					return "", &supabase.APIError{Code: "42501", StatusCode: 403}
				case "missing":
					snapshot.Sessions = []snapshotRow{}
				case "cancelled":
					cancel()
					return "", ctx.Err()
				}
				page["detail"] = snapshot
				b, err := json.Marshal(page)
				return string(b), err
			}}
			page, err := LoadSessionPage(ctx, mock, sessTestAcc, id1, tc.include)
			if err != tc.wantErr || !reflect.DeepEqual(calls, tc.calls) {
				t.Fatalf("calls %v, error %v", calls, err)
			}
			if err != nil {
				if page != nil {
					t.Fatal("returned page despite error")
				}
				return
			}
			wantGroups, wantPrint := tc.name == "groups", tc.name == "print"
			hasCountEdits := tc.name == "counts" || tc.name == "no layout"
			wantCounts := hasCountEdits || tc.name == "counts legacy" || tc.name == "counts partial edits"
			wantEdits := hasCountEdits || wantGroups || wantPrint || tc.name == "linked" || tc.name == "archived"
			if page.Session.ID != id1 || (page.Groups != nil) != wantGroups || (page.Print != nil) != wantPrint ||
				(page.Edits != nil) != wantEdits || (page.ReportCards != nil) != wantCounts {
				t.Fatalf("unexpected page %+v", page)
			}
			if tc.name == "counts" && (*page.ReportCards.Snapshot.Revision != 7 || *page.ReportCards.Snapshot.Counts[0].Count != 2 || page.ReportCards.Record.Revision != 3) {
				t.Fatal("lost report card counts or revisions")
			}
			if tc.name == "no layout" && (page.ReportCards.Record != nil || page.ReportCards.Snapshot.Counts == nil || *page.ReportCards.Snapshot.Revision != 0) {
				t.Fatal("lost empty counts or absent layout")
			}
		})
	}
}

func TestSupervisorResultsOpening(t *testing.T) {
	for _, test := range []string{"current", "linked", "empty", "wrong account", "wrong session", "history", "missing page", "denied"} {
		t.Run(test, func(t *testing.T) {
			calls := 0
			mock := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
				calls++
				detail := sessionSnapshot{AccountID: sessTestAcc, Centres: []TeamCentre{},
					Sessions: []snapshotRow{{Session: Session{ID: id1}, Responsible: true}}}
				if name == "my_session_snapshot" {
					b, err := json.Marshal(detail)
					return string(b), err
				}
				if name != "my_results_page" || !reflect.DeepEqual(args, map[string]any{"p_session": id1}) {
					t.Fatalf("unexpected call %s %v", name, args)
				}
				registry := map[string]any{
					"schemaVersion": 1, "sessionId": id1, "datasetId": "decksupervisor:" + id1,
					"courses": []any{map[string]any{
						"sourceId": "c1", "classId": id2, "lessonDates": []string{"2040-01-07"},
						"swimmers": []any{map[string]any{"sourceId": id1, "enrollmentId": id1, "active": true, "matchKey": "unwanted"}},
					}},
				}
				current := map[string]any{"schemaVersion": 1, "records": []any{}, "conflicts": []any{}, "history": []any{}}
				switch test {
				case "denied":
					return "", &supabase.APIError{Code: "42501", StatusCode: 403}
				case "linked":
					detail.Sessions = []snapshotRow{{Session: Session{ID: id1}, SessionAccessSources: SessionAccessSources{Linked: true}}}
				case "wrong account":
					detail.AccountID = id2
				case "wrong session":
					registry["sessionId"] = id2
				case "history":
					current["history"] = []any{map[string]string{"secret": "unwanted"}}
				case "empty":
					registry["courses"] = []any{}
					current = nil
				case "missing page":
					current = nil
				}
				b, err := json.Marshal(map[string]any{"detail": detail, "results": map[string]any{"registry": registry, "current": current}})
				return string(b), err
			}}
			page, err := LoadSessionPage(t.Context(), mock, sessTestAcc, id1, "results")
			if test == "denied" || test == "wrong account" {
				if err != ErrNotAllowed || page != nil || calls != 1 {
					t.Fatalf("retried refused request: %v, %d", err, calls)
				}
				return
			}
			want := test == "current" || test == "empty"
			wantCalls := 1
			if !want && test != "linked" {
				wantCalls++ // Malformed projection falls back to bare session metadata.
			}
			if err != nil || (page.Results != nil) != want || calls != wantCalls {
				t.Fatalf("unexpected page: %+v, err %v, calls %d", page, err, calls)
			}
			if test == "current" {
				body, err := json.Marshal(page.Results)
				if err != nil || strings.Contains(string(body), "unwanted") || page.Results.Current.Records == nil ||
					page.Results.Registry.Courses[0].Swimmers[0].EnrollmentID != id1 {
					t.Fatal("unexpected results projection")
				}
			}
		})
	}
}
