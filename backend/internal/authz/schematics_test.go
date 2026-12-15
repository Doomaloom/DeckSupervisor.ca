package authz

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"testing"

	"cob-aquatics/internal/services/supabase"
)

func TestGetSchematicsValidationAndRLS(t *testing.T) {
	ctx := context.Background()
	noCall := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) {
			t.Fatalf("unexpected GET %s", path)
			return "", nil
		},
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected RPC %s", name)
			return "", nil
		},
	}

	// Invalid UUIDs -> ErrInvalid without touching DB.
	for _, bad := range [][]string{
		{"not-a-uuid"},
		{id1, ""},
		{id1, "00000000-0000-4000-8000-0000000000AB"},
		{" " + id1},
	} {
		if _, err := GetSchematics(ctx, noCall, bad); err != ErrInvalid {
			t.Errorf("GetSchematics(%v) = %v, want ErrInvalid", bad, err)
		}
	}

	// Over 100 UUIDs -> ErrInvalid without touching DB.
	tooMany := make([]string, 101)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1)
	}
	if _, err := GetSchematics(ctx, noCall, tooMany); err != ErrInvalid {
		t.Fatalf("GetSchematics(101) = %v, want ErrInvalid", err)
	}

	// Empty list -> empty slice without touching DB.
	empty, err := GetSchematics(ctx, noCall, nil)
	if err != nil || len(empty) != 0 {
		t.Fatalf("GetSchematics(nil) = %+v, %v", empty, err)
	}

	// Valid batch of 2 where RLS filters out id2.
	var gotQuery url.Values
	m := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			if path != "/rest/v1/schematics" {
				t.Fatalf("unexpected path %s", path)
			}
			gotQuery = q
			return `[{"session_id":"` + id1 + `","data":{"version":1},"revision":3,"updated_at":"2026-09-01T10:00:00Z"}]`, nil
		},
	}
	rows, err := GetSchematics(ctx, m, []string{id1, id2, id1})
	if err != nil {
		t.Fatal(err)
	}
	if gotQuery.Get("session_id") != "in.("+id1+","+id2+")" || gotQuery.Get("select") != schematicColumns {
		t.Fatalf("query = %v", gotQuery)
	}
	if len(rows) != 1 || rows[0].SessionID != id1 || rows[0].Revision != 3 {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestGetSchematicSingle(t *testing.T) {
	ctx := context.Background()
	noCall := &sessMock{
		getFn: func(path string, _ url.Values) (string, error) {
			t.Fatalf("unexpected GET %s", path)
			return "", nil
		},
	}
	if _, err := GetSchematic(ctx, noCall, "bad"); err != ErrInvalid {
		t.Fatalf("bad id = %v, want ErrInvalid", err)
	}

	notFound := &sessMock{
		getFn: func(string, url.Values) (string, error) { return `[]`, nil },
	}
	if _, err := GetSchematic(ctx, notFound, id1); err != ErrNotFound {
		t.Fatalf("missing schematic = %v, want ErrNotFound", err)
	}

	found := &sessMock{
		getFn: func(path string, q url.Values) (string, error) {
			if path != "/rest/v1/schematics" || q.Get("session_id") != "eq."+id1 || q.Get("select") != schematicColumns {
				t.Fatalf("unexpected get %s %v", path, q)
			}
			return `[{"session_id":"` + id1 + `","data":{"version":1,"cover":true},"revision":2,"updated_at":"2026-09-01T10:00:00Z"}]`, nil
		},
	}
	row, err := GetSchematic(ctx, found, id1)
	if err != nil || row.SessionID != id1 || row.Revision != 2 {
		t.Fatalf("got %+v, %v", row, err)
	}
}

func TestSaveSchematicNoNamesAndErrorMapping(t *testing.T) {
	ctx := context.Background()
	noCall := &sessMock{
		rpcFn: func(name string, _ map[string]any) (string, error) {
			t.Fatalf("unexpected RPC %s", name)
			return "", nil
		},
	}

	// Invalid ID or negative revision -> ErrInvalid.
	if _, err := SaveSchematic(ctx, noCall, "bad", json.RawMessage(`{"version":1}`), 0); err != ErrInvalid {
		t.Fatalf("bad id = %v", err)
	}
	if _, err := SaveSchematic(ctx, noCall, id1, json.RawMessage(`{"version":1}`), -1); err != ErrInvalid {
		t.Fatalf("negative rev = %v", err)
	}

	// schematics_no_names violations rejected locally before RPC.
	badPayloads := []string{
		``,
		`null`,
		`[]`,
		`{"version":2}`,
		`{"instructorName":"Alice"}`,
		`{"cover":"yes"}`,
		`{"assignments":[{"instructorId":"` + id2 + `","name":"Alice"}]}`,
		`{"assignments":[{"instructorId":"not-a-uuid"}]}`,
		`{"assignments":[{"lane":1000}]}`,
		`{"assignments":[{"lane":1.5}]}`,
		`{"assignments":[{"classIds":["not-a-uuid"]}]}`,
		`{"spaces":[{"id":"` + id2 + `","kind":"lane","label":"Alice"}]}`,
		`{"spaces":[{"kind":"pool"}]}`,
		`{"spaces":[{"x":10001}]}`,
		`{"spaces":[{"y":-10001}]}`,
	}
	for i, raw := range badPayloads {
		if _, err := SaveSchematic(ctx, noCall, id1, json.RawMessage(raw), 0); err != ErrInvalid {
			t.Errorf("badPayload[%d] %s -> %v, want ErrInvalid", i, raw, err)
		}
	}

	// Valid payload succeeds and passes p_session, p_data, p_expected_revision.
	validPayload := json.RawMessage(`{"version":1,"cover":false,"assignments":[{"instructorId":"` + id2 + `","classIds":["` + id3 + `"],"lane":1,"order":0}],"spaces":[{"id":"` + id2 + `","kind":"lane","x":10.5,"y":20,"w":100,"h":50,"instructorId":"` + id2 + `","classId":"` + id3 + `"}]}`)
	var rpcName string
	var rpcArgs map[string]any
	okMock := &sessMock{
		rpcFn: func(name string, body map[string]any) (string, error) {
			rpcName, rpcArgs = name, body
			return `{"session_id":"` + id1 + `","data":{"version":1},"revision":1,"updated_at":"2026-09-01T10:00:00Z"}`, nil
		},
	}
	saved, err := SaveSchematic(ctx, okMock, id1, validPayload, 0)
	if err != nil {
		t.Fatal(err)
	}
	if rpcName != "save_schematic" || rpcArgs["p_session"] != id1 || rpcArgs["p_expected_revision"] != 0 {
		t.Fatalf("rpc = %s %v", rpcName, rpcArgs)
	}
	if saved.Revision != 1 || saved.SessionID != id1 {
		t.Fatalf("saved = %+v", saved)
	}

	// Error mapping from DB: 23514 -> ErrInvalid, 22023 -> ErrInvalid, 40001 -> ErrStale, 42501 -> ErrNotAllowed.
	for _, tc := range []struct {
		code string
		want *Error
	}{
		{"23514", ErrInvalid},
		{"22023", ErrInvalid},
		{"40001", ErrStale},
		{"42501", ErrNotAllowed},
	} {
		errMock := &sessMock{
			rpcFn: func(string, map[string]any) (string, error) {
				return "", &supabase.APIError{StatusCode: 400, Code: tc.code, Message: "db err"}
			},
		}
		if _, err := SaveSchematic(ctx, errMock, id1, json.RawMessage(`{"version":1}`), 1); err != tc.want {
			t.Errorf("code %s -> %v, want %v", tc.code, err, tc.want)
		}
	}
}

func TestRequirePlannerOrMakerAuthority(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name string
		caps string
		want *Error
	}{
		{
			name: "unconfirmed supervisor",
			caps: `{"accountId":"` + id1 + `","emailConfirmed":false,"roles":[],"designations":[{"programId":"` + swimmingProgram + `"}]}`,
			want: ErrNotAllowed,
		},
		{
			name: "plain instructor",
			caps: `{"accountId":"` + id1 + `","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`,
			want: ErrNotAllowed,
		},
		{
			name: "programmer with empty scopes",
			caps: `{"accountId":"` + id1 + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + swimmingProgram + `","scopes":[]}],"designations":[]}`,
			want: ErrNotAllowed,
		},
		{
			name: "confirmed programmer with scope",
			caps: `{"accountId":"` + id1 + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + swimmingProgram + `","scopes":[{"centreId":"` + id2 + `"}]}],"designations":[]}`,
			want: nil,
		},
		{
			name: "confirmed supervisor designation",
			caps: `{"accountId":"` + id1 + `","emailConfirmed":true,"roles":[{"role":"supervisor","programId":"` + swimmingProgram + `","scopes":[]}],"designations":[{"programId":"` + swimmingProgram + `"}]}`,
			want: nil,
		},
	}
	for _, tc := range cases {
		m := &sessMock{
			rpcFn: func(name string, _ map[string]any) (string, error) {
				if name != "my_capabilities" {
					t.Fatalf("unexpected rpc %s", name)
				}
				return tc.caps, nil
			},
		}
		_, err := RequirePlannerOrMakerAuthority(ctx, m)
		if tc.want == nil && err != nil {
			t.Errorf("%s: got %v, want nil", tc.name, err)
		}
		if tc.want != nil && err != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, err, tc.want)
		}
	}
}
