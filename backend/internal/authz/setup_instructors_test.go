package authz

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestSaveSetupInstructors(t *testing.T) {
	ctx := context.Background()
	step := "schematic"
	rows := []RosterInstructorInput{{DisplayName: "Avery"}}
	var calls int
	reply := `{"instructors":[{"id":"` + sessTestInst1 + `","display_name":"Avery","active":true}],"progress":{"step":"schematic","dayOneStatus":"printed"}}`
	c := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
		calls++
		if name != "save_setup_instructors" || args["p_session"] != sessTestAcc || args["p_step"] != step || args["p_expected_revision"] != 9 {
			t.Fatalf("wrong setup invocation: %s %v", name, args)
		}
		return reply, nil
	}}
	badID := "invalid"
	for _, input := range []struct {
		step string
		rows []RosterInstructorInput
	}{
		{"later", rows}, {step, nil}, {step, []RosterInstructorInput{{ID: &badID}}},
	} {
		if _, err := SaveSetupInstructors(ctx, c, sessTestAcc, input.rows, 9, input.step); err != ErrInvalid || calls != 0 {
			t.Fatalf("invalid update reached the database: %d, %v", calls, err)
		}
	}
	got, err := SaveSetupInstructors(ctx, c, sessTestAcc, rows, 9, step)
	if err != nil || calls != 1 || got.Revision != 10 || got.Progress.DayOneStatus != "printed" || got.Instructors[0].DisplayName != "Avery" {
		t.Fatalf("unexpected atomic response: %+v %v, %d calls", got, err, calls)
	}
	for _, reply = range []string{
		`{"instructors":[{}]}`, `{"instructors":[],"progress":{"step":"schematic","dayOneStatus":"printed"}}`,
		`{"instructors":[{}],"progress":{"step":"instructors","dayOneStatus":"printed"}}`,
	} {
		before := calls
		if _, err := SaveSetupInstructors(ctx, c, sessTestAcc, rows, 9, step); err != ErrUpstream || calls != before+1 {
			t.Fatalf("invalid response was accepted or replayed: %d calls, %v", calls, err)
		}
	}
}

func TestInstructorAccountSearch(t *testing.T) {
	ctx := context.Background()
	var calls int
	c := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
		calls++
		if name != "search_instructor_accounts" || args["p_session"] != sessTestAcc || args["p_query"] != "Jo" {
			t.Fatalf("unexpected lookup %s %v", name, args)
		}
		return `[{"id":"` + sessTestInst1 + `","display_name":"Jo","detail":"Cedar · Splash 1"},{"id":null,"display_name":"Jon"}]`, nil
	}}
	if _, err := SearchInstructorAccounts(ctx, c, sessTestAcc, " É "); err != ErrInvalid || calls != 0 {
		t.Fatal("a one-character search reached the database")
	}
	got, err := SearchInstructorAccounts(ctx, c, sessTestAcc, " Jo ")
	if err != nil || len(got) != 2 || got[0].ID == nil || *got[0].ID != sessTestInst1 || got[0].Detail != "Cedar · Splash 1" || got[1].ID != nil {
		t.Fatalf("unexpected matches %v %v", got, err)
	}
	entries, err := instructorEntries(sessTestAcc, []RosterInstructorInput{
		{DisplayName: "Jo"}, {DisplayName: "Jo", LinkAccountID: got[0].ID},
	})
	if err != nil || entries[0]["link_account_id"] != nil || entries[1]["link_account_id"] != sessTestInst1 {
		t.Fatalf("unexpected link selection %v %v", entries, err)
	}
}

func TestPreCreationInstructorMatches(t *testing.T) {
	var calls int
	c := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) {
		calls++
		if name != "match_instructor_accounts" || len(args) != 3 || args["p_email"] != nil || args["p_query"] != nil || args["p_names"].([]string)[0] != "Jo Lee" {
			t.Fatalf("unexpected lookup %s %v", name, args)
		}
		return `[{"id":null,"display_name":"Jo Lee"}]`, nil
	}}
	for _, raw := range []string{`{}`, `{"name":"Jo","email":null}`, `{"email":"Jo"}`, `{"name":"É"}`, `{"names":[]}`, `{"names":[null]}`, `{"names":["  "]}`, `{"names":[` + strings.Repeat(`"Jo",`, 100) + `"Lee"]}`, `{"query":"jo"}`} {
		var body map[string]json.RawMessage
		if err := json.Unmarshal([]byte(raw), &body); err != nil {
			t.Fatal(err)
		}
		if _, err := MatchInstructorAccounts(context.Background(), c, body); err != ErrInvalid || calls != 0 {
			t.Fatalf("invalid lookup %s: %v", raw, err)
		}
	}
	rows, err := MatchInstructorAccounts(context.Background(), c, map[string]json.RawMessage{"names": json.RawMessage(`["  Jo   Lee "]`)})
	if err != nil || calls != 1 || len(rows) != 1 || rows[0].ID != nil {
		t.Fatalf("unexpected matches %v %v", rows, err)
	}
}
