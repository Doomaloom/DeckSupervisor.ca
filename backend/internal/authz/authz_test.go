package authz

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"testing"
	"time"

	authsvc "cob-aquatics/internal/services/auth"
	"cob-aquatics/internal/services/supabase"
)

type fake struct {
	name string
	args map[string]any
	err  error
	out  string
}

func (f *fake) RPC(_ context.Context, name string, body any, out any) error {
	f.name, f.args = name, body.(map[string]any)
	return f.err
}
func (f *fake) Get(context.Context, string, url.Values, any) error { return f.err }

const id1, id2, id3 = "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"

func TestErrorMappingTable(t *testing.T) {
	for _, c := range []struct {
		err  error
		want *Error
	}{
		{&supabase.APIError{StatusCode: 403, Code: "42501", Message: "central admin only"}, ErrNotAllowed},
		{&supabase.APIError{StatusCode: 403, Code: "42501", Message: "not allowed to revoke this designation"}, ErrNotAllowed},
		{&supabase.APIError{StatusCode: 400, Code: "P0002", Message: "scope not found"}, ErrNotFound},
		{&supabase.APIError{StatusCode: 400, Code: "22023", Message: "x"}, ErrInvalid},
		{&supabase.APIError{StatusCode: 500, Code: "55000", Message: "x"}, ErrConflict},
		{&supabase.APIError{StatusCode: 409, Code: "23505", Message: "x"}, ErrConflict},
		{&supabase.APIError{StatusCode: 500, Code: "40001", Message: "x"}, ErrStale},
		{&supabase.APIError{StatusCode: 401, Code: "PGRST301", Message: "x"}, ErrUnauthorized},
		{&supabase.APIError{StatusCode: 401, Message: "x"}, ErrUnauthorized},
		{&supabase.APIError{StatusCode: 403, Message: "x"}, ErrNotAllowed},
		{&supabase.APIError{StatusCode: 500, Code: "XX000", Message: "relation app_private.secret does not exist"}, ErrUpstream},
		{authsvc.ErrAuthUnavailable, ErrUnavailable},
		{errors.New("dial tcp: connection refused"), ErrUpstream},
	} {
		if got := Map(c.err); got != c.want {
			t.Errorf("%v -> %v want %v", c.err, got, c.want)
		}
	}
	// The body depends on the code alone: the database message never reaches the caller.
	a := Map(&supabase.APIError{Code: "42501", Message: "central admin only"})
	b := Map(&supabase.APIError{Code: "42501", Message: "scope 7f1c... belongs to Staff Two"})
	if string(a.Body()) != string(b.Body()) || string(a.Body()) != `{"error":"not_allowed"}`+"\n" {
		t.Fatalf("bodies: %q %q", a.Body(), b.Body())
	}
}

func TestGoRefusesEarlyAndNeverCallsTheDatabaseForBadInput(t *testing.T) {
	ctx := context.Background()
	f := &fake{}
	tm := time.Now()
	calls := []func() error{
		func() error { _, e := AppointProgrammer(ctx, f, "x", id1); return e },
		func() error { return EndProgrammerAppointment(ctx, f, id1, "nope") },
		func() error { _, e := AddManagementScope(ctx, f, id1, id2, id3, nil); return e },
		func() error { _, e := AddManagementScope(ctx, f, id1, "", "", &tm); return e },
		func() error { return EndManagementScope(ctx, f, "ID", "ended") },
		func() error { _, e := DesignateSupervisor(ctx, f, id1, id2, id3, false); return e },
		func() error { return RevokeDesignation(ctx, f, id1, "nope") },
		func() error { _, e := LookupAccount(ctx, f, "a", PurposeTeamInvite, id1); return e },
		func() error { _, e := LookupAccount(ctx, f, "a@example.test", "listing", id1); return e },
		func() error { _, e := LookupAccount(ctx, f, "a@example.test", PurposeSessionLink, "1"); return e },
	}
	for i, c := range calls {
		if err := c(); err != ErrInvalid {
			t.Errorf("call %d: %v", i, err)
		}
	}
	if f.name != "" {
		t.Fatalf("the database was called: %s", f.name)
	}
}

// The user's own RPC names are the only authority path: Go decides nothing itself.
func TestOperationsCallTheFoundationRPCs(t *testing.T) {
	ctx := context.Background()
	for name, call := range map[string]func(c Caller) error{
		"appoint_programmer":   func(c Caller) error { _, e := AppointProgrammer(ctx, c, id1, id2); return e },
		"end_staff_role":       func(c Caller) error { return EndProgrammerAppointment(ctx, c, id1, "ended") },
		"add_management_scope": func(c Caller) error { _, e := AddManagementScope(ctx, c, id1, id2, "", nil); return e },
		"end_management_scope": func(c Caller) error { return EndManagementScope(ctx, c, id1, "ended") },
		"designate_supervisor": func(c Caller) error { _, e := DesignateSupervisor(ctx, c, id1, id2, id3, true); return e },
		"revoke_designation":   func(c Caller) error { return RevokeDesignation(ctx, c, id1, "") },
		"lookup_account": func(c Caller) error {
			_, e := LookupAccount(ctx, c, "a@example.test", PurposeTeamInvite, id1)
			return e
		},
		"my_capabilities": func(c Caller) error { _, e := GetCapabilities(ctx, c); return e },
		"my_staff_record": func(c Caller) error { _, e := GetStaffLink(ctx, c); return e },
	} {
		f := &fake{}
		_ = call(f)
		if f.name != name {
			t.Errorf("%s called %q", name, f.name)
		}
		f = &fake{err: &supabase.APIError{Code: "42501"}}
		if err := call(f); err != ErrNotAllowed {
			t.Errorf("%s: denial mapped to %v", name, err)
		}
	}
	_ = http.StatusOK
}
