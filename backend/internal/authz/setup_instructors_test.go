package authz

import (
	"context"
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
