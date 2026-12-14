package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"cob-aquatics/internal/services/supabase"
)

func TestAdminUpsertStaffAdminOnly(t *testing.T) {
	f := &fake{err: &supabase.APIError{Code: "42501"}}
	_, err := UpsertStaff(context.Background(), f, StaffInput{"ref", "Test", "part_time"})
	if err != ErrNotAllowed || f.name != "admin_upsert_staff" {
		t.Fatal(f.name, err)
	}
}

func TestAdminLinkRefusesUnconfirmed(t *testing.T) {
	f := &fake{err: &supabase.APIError{Code: "55000"}}
	_, err := LinkStaff(context.Background(), f, id1, id2)
	if err != ErrConflict || f.name != "admin_link_staff_account" || f.args["p_account"] != id2 {
		t.Fatal(f.name, err)
	}
}

func TestResolveHoldAdminOnly(t *testing.T) {
	f := &fake{err: &supabase.APIError{Code: "42501"}}
	if err := ResolveHold(context.Background(), f, id1, "resolved"); err != ErrNotAllowed || f.name != "resolve_identity_hold" {
		t.Fatal(f.name, err)
	}
}

func TestStaffSearchMinTermAndLimit(t *testing.T) {
	f := &fake{}
	for _, v := range []struct {
		term  string
		limit int
	}{{" éé ", 1}, {"Staff", 0}, {"Staff", 26}} {
		if _, err := SearchStaff(context.Background(), f, id1, v.term, v.limit); err != ErrInvalid || f.name != "" {
			t.Fatal(v, err)
		}
	}
	if _, err := SearchStaff(context.Background(), f, id1, " Staff ", 25); err != nil || f.args["p_term"] != "Staff" || f.name != "search_part_time_staff" {
		t.Fatal(f.name, err)
	}
}

func TestRegularListsScopeChecked(t *testing.T) {
	f := &fake{err: &supabase.APIError{Code: "42501"}}
	place := ListInput{Scope: Scope{CentreID: id2}}
	for _, lists := range [][]ListInput{{{}}, {place, place}, {{Scope: Scope{CentreID: id2, FamilyID: id3}}}} {
		if _, err := StaffLists(context.Background(), f, id1, lists); err != ErrInvalid || f.name != "" {
			t.Fatal(lists, err)
		}
	}
	if _, err := StaffLists(context.Background(), f, id1, []ListInput{place}); err != ErrNotAllowed || f.name != "staff_lists" {
		t.Fatal(f.name, err)
	}
	for _, tc := range []struct {
		lists []ListInput
		want  string
	}{{nil, "null"}, {[]ListInput{}, "[]"}} {
		_, _ = StaffLists(context.Background(), f, id1, tc.lists)
		got, _ := json.Marshal(f.args["p_lists"])
		if string(got) != tc.want {
			t.Fatal(string(got))
		}
	}
}

type staffFixture struct {
	rpcName, reply string
	query          url.Values
}

func (f *staffFixture) RPC(_ context.Context, name string, _ any, out any) error {
	f.rpcName = name
	return json.Unmarshal([]byte(f.reply), out)
}
func (f *staffFixture) Get(_ context.Context, _ string, q url.Values, out any) error {
	f.query = q
	return json.Unmarshal([]byte(`[{"id":"hold","reason":"account_missing","createdAt":"2026-01-01T00:00:00Z","subject":"private"}]`), out)
}

func TestAppointmentsListScoped(t *testing.T) {
	f := &staffFixture{reply: `{"supervisors":[{"id":"a","displayName":"Test","email":"private","canRevoke":false}]}`}
	rows, err := ListAppointments(context.Background(), f)
	body, _ := json.Marshal(rows)
	if err != nil || f.rpcName != "list_appointments" || len(rows.Supervisors) != 1 || rows.Supervisors[0].Name != "Test" || strings.Contains(string(body), "private") {
		t.Fatal(f.rpcName, string(body), err)
	}
}

func TestLinkHoldsLimitedProjection(t *testing.T) {
	f := &staffFixture{reply: `{"roles":[{"role":"instructor"}]}`}
	if _, err := LinkHolds(context.Background(), f, ""); err != ErrNotAllowed || f.query != nil {
		t.Fatal(f.query, err)
	}
	f.reply = `{"roles":[{"role":"central_admin"}]}`
	rows, err := LinkHolds(context.Background(), f, "resolved")
	body, _ := json.Marshal(rows)
	if err != nil || f.query.Get("select") != "id,reason,createdAt:created_at" || f.query.Get("resolved_at") != "not.is.null" || strings.Contains(string(body), "private") {
		t.Fatal(f.query, string(body), err)
	}
}
