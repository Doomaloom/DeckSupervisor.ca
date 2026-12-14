package authz

import (
	"context"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

type StaffInput struct {
	Ref    string `json:"staff_ref"`
	Name   string `json:"display_name"`
	Status string `json:"employment_status"`
}

func UpsertStaff(ctx context.Context, c Caller, b StaffInput) (string, error) {
	name := strings.TrimSpace(b.Name)
	if strings.TrimSpace(b.Ref) == "" || utf8.RuneCountInString(b.Ref) > 64 || name == "" || utf8.RuneCountInString(name) > 200 || (b.Status != "full_time" && b.Status != "part_time") {
		return "", ErrInvalid
	}
	return idResult(ctx, c, "admin_upsert_staff", map[string]any{"p_staff_ref": b.Ref, "p_display_name": name, "p_employment_status": b.Status})
}

func LinkStaff(ctx context.Context, c Caller, staff, account string) (string, error) {
	if !validID(staff) || !validID(account) {
		return "", ErrInvalid
	}
	return idResult(ctx, c, "admin_link_staff_account", map[string]any{"p_staff": staff, "p_account": account})
}

func RetireStaffLink(ctx context.Context, c Caller, link, reason string) error {
	if !validID(link) {
		return ErrInvalid
	}
	switch reason {
	case "employment_ended", "relinked", "error", "account_closed":
		return voidResult(ctx, c, "admin_retire_staff_link", map[string]any{"p_link": link, "p_reason": reason})
	default:
		return ErrInvalid
	}
}

func ResolveHold(ctx context.Context, c Caller, hold, outcome string) error {
	if !validID(hold) || outcome != "resolved" {
		return ErrInvalid
	}
	return voidResult(ctx, c, "resolve_identity_hold", map[string]any{"p_hold": hold})
}

type Hold struct {
	ID        string    `json:"id"`
	Reason    string    `json:"reason"`
	CreatedAt time.Time `json:"createdAt"`
}

func LinkHolds(ctx context.Context, c Caller, status string) ([]Hold, error) {
	filter := "is.null"
	switch status {
	case "", "open":
	case "resolved":
		filter = "not.is.null"
	default:
		return nil, ErrInvalid
	}
	// RLS restricts the rows. Reject non-admins explicitly instead of showing an empty queue.
	caps, err := GetCapabilities(ctx, c)
	if err != nil {
		return nil, err
	}
	admin := false
	for _, role := range caps.Roles {
		if role.Role == "central_admin" {
			admin = true
		}
	}
	if !admin {
		return nil, ErrNotAllowed
	}
	rows := []Hold{}
	q := url.Values{"select": {"id,reason,createdAt:created_at"}, "resolved_at": {filter}, "order": {"created_at.desc,id"}}
	if err := c.Get(ctx, "/rest/v1/staff_identity_link_holds", q, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

type StaffMatch struct {
	ID   string `json:"id"`
	Name string `json:"display_name"`
}

func SearchStaff(ctx context.Context, c Caller, program, term string, limit int) ([]StaffMatch, error) {
	term = strings.TrimSpace(term)
	if !validID(program) || utf8.RuneCountInString(term) < 3 || limit < 1 || limit > 25 {
		return nil, ErrInvalid
	}
	var rows []struct {
		ID   string `json:"staff_id"`
		Name string `json:"display_name"`
	}
	if err := c.RPC(ctx, "search_part_time_staff", map[string]any{"p_program": program, "p_term": term, "p_limit": limit}, &rows); err != nil {
		return nil, Map(err)
	}
	matches := make([]StaffMatch, len(rows))
	for i, row := range rows {
		matches[i] = StaffMatch{row.ID, row.Name}
	}
	return matches, nil
}

type ListInput struct {
	Scope
	EffectiveTo *time.Time `json:"effectiveTo,omitempty"`
}
type Period struct {
	From time.Time  `json:"from"`
	To   *time.Time `json:"to"`
}
type RegularList struct {
	Scope
	Period
}

// A nil list reads. An explicit empty list clears only the caller's managed places.
func StaffLists(ctx context.Context, c Caller, staff string, lists []ListInput) ([]RegularList, error) {
	if !validID(staff) {
		return nil, ErrInvalid
	}
	seen := map[Scope]bool{}
	for _, l := range lists {
		if seen[l.Scope] || (l.CentreID == "") == (l.FamilyID == "") || !validID(l.CentreID+l.FamilyID) {
			return nil, ErrInvalid
		}
		seen[l.Scope] = true
	}
	var rows []RegularList
	if err := c.RPC(ctx, "staff_lists", map[string]any{"p_staff": staff, "p_lists": lists}, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

type NamedPlace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type Appointment struct {
	ID        string `json:"id"`
	StaffID   string `json:"staffId"`
	ProgramID string `json:"programId"`
	Name      string `json:"displayName"`
	Period
}
type Appointments struct {
	Programmers []struct {
		Appointment
		Own    bool `json:"own"`
		Scopes []struct {
			ID string `json:"id"`
			Scope
			Period
		} `json:"scopes"`
	} `json:"programmers"`
	Supervisors []struct {
		Appointment
		ScopeID   string `json:"scopeId"`
		CanRevoke bool   `json:"canRevoke"`
	} `json:"supervisors"`
	Programs []NamedPlace `json:"programs"`
	Centres  []struct {
		NamedPlace
		FamilyIDs []string `json:"familyIds"`
	} `json:"centres"`
	Families []NamedPlace `json:"families"`
}

func ListAppointments(ctx context.Context, c Caller) (Appointments, error) {
	var out Appointments
	if err := c.RPC(ctx, "list_appointments", map[string]any{}, &out); err != nil {
		return Appointments{}, Map(err)
	}
	return out, nil
}
