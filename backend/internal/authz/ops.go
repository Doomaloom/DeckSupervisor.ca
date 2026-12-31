package authz

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"time"
)

var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// Reasons accepted by the end and revoke RPCs (validated again by the database).
var reasons = map[string]bool{"ended": true, "local_change": true, "citywide_revocation": true, "appointment_ended": true}

func validID(id string) bool { return uuidRe.MatchString(id) }

// Scope is one active management scope of a role.
type Scope struct {
	CentreID string `json:"centreId,omitempty"`
	FamilyID string `json:"familyId,omitempty"`
}

// Role is one entry of the capabilities: the Instructor baseline, central_admin,
// or an appointment (programmer, supervisor) with its program and scopes.
type Role struct {
	Role      string  `json:"role"`
	ProgramID *string `json:"programId"`
	Scopes    []Scope `json:"scopes"`
}

// Designation is a supervisor designation held by the caller.
type Designation struct {
	ProgramID string `json:"programId"`
}

// Capabilities describes screens. It never authorizes anything: every operation
// is decided again by the database.
type Capabilities struct {
	AccountID      string        `json:"accountId"`
	EmailConfirmed bool          `json:"emailConfirmed"`
	Roles          []Role        `json:"roles"`
	Designations   []Designation `json:"designations"`
	StaffLinked    bool          `json:"staffLinked"`
}

// GetCapabilities reads the foundation RPC my_capabilities as the user.
func GetCapabilities(ctx context.Context, c Caller) (*Capabilities, error) {
	var out Capabilities
	if err := c.RPC(ctx, "my_capabilities", map[string]any{}, &out); err != nil {
		return nil, Map(err)
	}
	if out.Roles == nil {
		out.Roles = []Role{}
	}
	if out.Designations == nil {
		out.Designations = []Designation{}
	}
	for i := range out.Roles {
		if out.Roles[i].Scopes == nil {
			out.Roles[i].Scopes = []Scope{}
		}
	}
	return &out, nil
}

// StaffLink is the caller's own link status. staff_ref is never returned.
type StaffLink struct {
	Linked           bool   `json:"linked"`
	EmploymentStatus string `json:"employmentStatus,omitempty"`
	Active           *bool  `json:"active,omitempty"`
}

// GetStaffLink reads my_staff_record as the user (empty when not linked).
func GetStaffLink(ctx context.Context, c Caller) (*StaffLink, error) {
	var rows []struct {
		EmploymentStatus string `json:"employment_status"`
		Active           bool   `json:"active"`
	}
	if err := c.RPC(ctx, "my_staff_record", map[string]any{}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return &StaffLink{}, nil
	}
	a := rows[0].Active
	return &StaffLink{Linked: true, EmploymentStatus: rows[0].EmploymentStatus, Active: &a}, nil
}

func idResult(ctx context.Context, c Caller, name string, args map[string]any) (string, error) {
	var id string
	if err := c.RPC(ctx, name, args, &id); err != nil {
		return "", Map(err)
	}
	return id, nil
}

// AppointProgrammer appoints a full-time staff record as programmer of a
// program (central admin only, decided by the database). A retry returns the
// existing appointment id.
func AppointProgrammer(ctx context.Context, c Caller, staffID, programID string) (string, error) {
	if !validID(staffID) || !validID(programID) {
		return "", ErrInvalid
	}
	return idResult(ctx, c, "appoint_programmer", map[string]any{"p_staff": staffID, "p_program": programID})
}

// EndProgrammerAppointment ends a programmer appointment (idempotent).
func EndProgrammerAppointment(ctx context.Context, c Caller, staffRoleID, reason string) error {
	if !validID(staffRoleID) || !reasons[reason] {
		return ErrInvalid
	}
	return voidResult(ctx, c, "end_staff_role", map[string]any{"p_staff_role": staffRoleID, "p_reason": reason})
}

// AddManagementScope gives a programmer appointment a scope over exactly one of
// a centre or a family (central admin only). A retry returns the same id.
func AddManagementScope(ctx context.Context, c Caller, staffRoleID, centreID, familyID string, effectiveTo *time.Time) (string, error) {
	if !validID(staffRoleID) || (centreID == "") == (familyID == "") ||
		(centreID != "" && !validID(centreID)) || (familyID != "" && !validID(familyID)) {
		return "", ErrInvalid
	}
	args := map[string]any{"p_staff_role": staffRoleID, "p_centre": nilIfEmpty(centreID), "p_family": nilIfEmpty(familyID), "p_effective_to": nil}
	if effectiveTo != nil {
		args["p_effective_to"] = effectiveTo.UTC().Format(time.RFC3339Nano)
	}
	return idResult(ctx, c, "add_management_scope", args)
}

// EndManagementScope ends a scope (idempotent).
func EndManagementScope(ctx context.Context, c Caller, scopeID, reason string) error {
	if !validID(scopeID) || !reasons[reason] {
		return ErrInvalid
	}
	return voidResult(ctx, c, "end_management_scope", map[string]any{"p_scope": scopeID, "p_reason": reason})
}

// DesignateSupervisor designates part-time staff as supervisor with one of the
// caller's active scopes. Without partTimeConfirmed the database refuses; Go
// refuses first. A retry by the same appointing programmer returns the same id.
func DesignateSupervisor(ctx context.Context, c Caller, staffID, programID, scopeID string, partTimeConfirmed bool) (string, error) {
	if !validID(staffID) || !validID(programID) || !validID(scopeID) || !partTimeConfirmed {
		return "", ErrInvalid
	}
	return idResult(ctx, c, "designate_supervisor", map[string]any{
		"p_staff": staffID, "p_program": programID, "p_scope": scopeID, "p_part_time_confirmed": true})
}

// RevokeDesignation revokes a supervisor designation (idempotent). The reason is
// optional; the database stores citywide_revocation in every case.
func RevokeDesignation(ctx context.Context, c Caller, designationID, reason string) error {
	if !validID(designationID) || (reason != "" && !reasons[reason]) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "revoke_designation", map[string]any{"p_designation": designationID, "p_reason": nilIfEmpty(reason)})
}

// Account is the answer of a targeted lookup.
type Account struct {
	ID          string  `json:"id"`
	DisplayName *string `json:"display_name"`
}

// Lookup purposes accepted by lookup_account.
const (
	PurposeTeamInvite  = "team_invite"
	PurposeSessionLink = "session_link"
)

// InstructorMatch omits the account identifier when visible details cannot distinguish namesakes.
type InstructorMatch struct {
	ID          *string `json:"id"`
	DisplayName string  `json:"display_name"`
	Detail      string  `json:"detail,omitempty"`
}

func SearchInstructorAccounts(ctx context.Context, c Caller, session, query string) ([]InstructorMatch, error) {
	query = strings.TrimSpace(query)
	if !validID(session) || len([]rune(query)) < 2 || len([]rune(query)) > 120 {
		return nil, ErrInvalid
	}
	rows := []InstructorMatch{}
	if err := c.RPC(ctx, "search_instructor_accounts", map[string]any{"p_session": session, "p_query": query}, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

// MatchInstructorAccounts resolves one pre-creation lookup without a session ID.
func MatchInstructorAccounts(ctx context.Context, c Caller, body map[string]json.RawMessage) ([]InstructorMatch, error) {
	if len(body) != 1 {
		return nil, ErrInvalid
	}
	args := map[string]any{"p_query": nil, "p_names": nil, "p_email": nil}
	switch {
	case body["names"] != nil:
		var names []string
		if json.Unmarshal(body["names"], &names) != nil || len(names) == 0 || len(names) > 100 {
			return nil, ErrInvalid
		}
		for i, name := range names {
			names[i] = strings.Join(strings.Fields(name), " ")
			if names[i] == "" || len([]rune(names[i])) > 120 {
				return nil, ErrInvalid
			}
		}
		// PostgreSQL deduplicates under the same collation used to compare profile names.
		args["p_names"] = names
	case body["name"] != nil:
		var name string
		if json.Unmarshal(body["name"], &name) != nil {
			return nil, ErrInvalid
		}
		name = strings.Join(strings.Fields(name), " ")
		if n := len([]rune(name)); n < 2 || n > 120 {
			return nil, ErrInvalid
		}
		args["p_query"] = name
	case body["email"] != nil:
		var email string
		if json.Unmarshal(body["email"], &email) != nil {
			return nil, ErrInvalid
		}
		email = strings.TrimSpace(email)
		if len(email) < 3 || len(email) > 254 || strings.IndexByte(email, '@') < 1 {
			return nil, ErrInvalid
		}
		args["p_email"] = email
	default:
		return nil, ErrInvalid
	}
	rows := []InstructorMatch{}
	if err := c.RPC(ctx, "match_instructor_accounts", args, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

// LookupAccount finds exactly one confirmed account by exact email for a stated
// purpose and context. No match returns ErrNotFound; a caller who may not look
// up gets ErrNotAllowed whatever the email is.
func LookupAccount(ctx context.Context, c Caller, email, purpose, contextID string) (*Account, error) {
	email = strings.TrimSpace(email)
	if len(email) < 3 || len(email) > 254 || !strings.Contains(email, "@") ||
		(purpose != PurposeTeamInvite && purpose != PurposeSessionLink) || !validID(contextID) {
		return nil, ErrInvalid
	}
	var rows []struct {
		AccountID   string  `json:"account_id"`
		DisplayName *string `json:"display_name"`
	}
	if err := c.RPC(ctx, "lookup_account", map[string]any{"p_email": email, "p_purpose": purpose, "p_context": contextID}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return &Account{ID: rows[0].AccountID, DisplayName: rows[0].DisplayName}, nil
}

func voidResult(ctx context.Context, c Caller, name string, args map[string]any) error {
	var raw json.RawMessage
	if err := c.RPC(ctx, name, args, &raw); err != nil {
		return Map(err)
	}
	return nil
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}
