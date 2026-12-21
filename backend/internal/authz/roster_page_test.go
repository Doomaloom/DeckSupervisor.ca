package authz

import (
	"context"
	"encoding/json"
	"reflect"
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
				if args["p_session"] != id1 || args["p_include"] != tc.include {
					t.Fatalf("unexpected page args %v", args)
				}
				snapshot := detail
				page := map[string]any{
					"edits": edits, "groups": []CustomRosterGroup{},
					"print": map[string]any{"progress": SetupProgress{DayOneStatus: "pending"}, "pending_updates": 0, "record": nil},
				}
				switch tc.name {
				case "linked":
					snapshot.Sessions = []snapshotRow{{Session: Session{ID: id1}, SessionAccessSources: SessionAccessSources{Linked: true}}}
				case "archived":
					stamp := "2040-01-07T17:00:00Z"
					snapshot.Sessions = []snapshotRow{{Session: Session{ID: id1, ArchivedAt: &stamp}, Responsible: true}}
				case "unavailable":
					return "", &supabase.APIError{Code: "PGRST202", StatusCode: 404}
				case "wrong layout":
					page["print"].(map[string]any)["record"] = Schematic{SessionID: id2}
				case "missing status":
					page["print"].(map[string]any)["progress"] = SetupProgress{}
				case "incomplete":
					delete(page, "groups")
				case "wrong account":
					snapshot.AccountID = id2
				case "other owner":
					page["groups"] = []map[string]any{{"session_id": id1, "owner_account_id": id2}}
				case "denied":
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
			wantEdits := wantGroups || wantPrint || tc.name == "linked" || tc.name == "archived"
			if page.Session.ID != id1 || (page.Groups != nil) != wantGroups || (page.Print != nil) != wantPrint ||
				(page.Edits != nil) != wantEdits {
				t.Fatalf("unexpected page %+v", page)
			}
		})
	}
}
