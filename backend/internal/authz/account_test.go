package authz

import (
	"encoding/json"
	"testing"
)

func TestReadAccountUsesOneCallerSnapshot(t *testing.T) {
	designation := sessTestDes
	snapshot := map[string]any{
		"profile":      AccountProfile{ID: sessTestAcc},
		"capabilities": Capabilities{AccountID: sessTestAcc, EmailConfirmed: true, Roles: []Role{}, Designations: []Designation{}},
		"memberships":  []Membership{}, "invites": []Invite{},
	}
	home := homeSnapshot{
		Library: sessionSnapshot{
			AccountID: sessTestAcc, Centres: []TeamCentre{},
			Sessions: []snapshotRow{{
				Session:              Session{ID: id1, SupervisorDesignationID: &designation},
				SessionAccessSources: SessionAccessSources{Linked: true},
			}},
		},
		Assignments: []InstructorSession{{ID: id1}},
	}
	snapshot["home"] = &home
	calls := 0
	mock := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
		calls++
		if name != "my_account_snapshot" || args["p_home"] != true {
			t.Fatal("unexpected account read")
		}
		b, err := json.Marshal(snapshot)
		return string(b), err
	}}
	first, err := ReadAccount(t.Context(), mock, sessTestAcc, true)
	if err != nil || calls != 1 || first.Home == nil || len(first.Home.Sessions) != 1 || len(first.Home.Assignments) != 1 ||
		first.Home.Sessions[0].Access != "linked" || first.Home.Sessions[0].SupervisorDesignationID != nil {
		t.Fatalf("expected a single masked Home read, got %v (%d calls)", err, calls)
	}
	home.Library.AccountID = sessTestStaff
	if _, err := ReadAccount(t.Context(), mock, sessTestAcc, true); err != ErrNotAllowed {
		t.Fatal("accepted another account's sessions")
	}
	home.Library.AccountID = sessTestAcc
	home.Assignments = nil
	if _, err := ReadAccount(t.Context(), mock, sessTestAcc, true); err != ErrUpstream {
		t.Fatal("accepted partial Home")
	}
	snapshot["profile"] = AccountProfile{ID: sessTestStaff}
	if _, err := ReadAccount(t.Context(), mock, sessTestAcc, true); err != ErrNotAllowed {
		t.Fatal("accepted another account's profile")
	}
}
