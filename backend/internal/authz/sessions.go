package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const swimmingProgram = "00000000-0000-0000-0000-000000005001"

const (
	sessionColumns       = "id,program_id,centre_id,team_id,season,year,start_date,end_date,weekday,start_time,end_time,supervisor_designation_id,archived_at,revision"
	sessionAccessColumns = sessionColumns + ",csv_owner_account_id"
	sessionPublicColumns = "id,program_id,centre_id,team_id,season,year,start_date,end_date,weekday,start_time,end_time,archived_at,revision"
)

// Opt tracks whether an optional JSON field was present (including explicit null).
type Opt[T any] struct {
	Set bool
	Val *T
}

func (o *Opt[T]) UnmarshalJSON(data []byte) error {
	o.Set = true
	if strings.TrimSpace(string(data)) == "null" {
		o.Val = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	o.Val = &v
	return nil
}

type Session struct {
	CentreName              string  `json:"centre_name,omitempty"`
	ID                      string  `json:"id"`
	ProgramID               string  `json:"program_id"`
	CentreID                string  `json:"centre_id"`
	TeamID                  *string `json:"team_id"`
	Season                  *string `json:"season"`
	Year                    *int    `json:"year"`
	StartDate               string  `json:"start_date"`
	EndDate                 string  `json:"end_date"`
	Weekday                 int     `json:"weekday"`
	StartTime               string  `json:"start_time"`
	EndTime                 string  `json:"end_time"`
	SupervisorDesignationID *string `json:"supervisor_designation_id,omitempty"`
	ArchivedAt              *string `json:"archived_at"`
	Revision                int     `json:"revision"`
}

// sessionRow keeps the CSV owner account private to authorization queries.
// Only the embedded Session is returned by the API.
type sessionRow struct {
	Session
	CSVOwnerAccountID *string `json:"csv_owner_account_id"`
}

type MineSession struct {
	FinalLessonEnd string `json:"finalLessonEnd,omitempty"`
	Session
	Classes   *[]ImportClass `json:"classes,omitempty"`
	Access    string         `json:"access"`
	WindowEnd *string        `json:"windowEnd,omitempty"`
	SessionAccessSources
}

type MineSessionsResult struct {
	KnownCentres []TeamCentre  `json:"known_centres,omitempty"`
	Sessions     []MineSession `json:"sessions"`
	Centres      []TeamCentre  `json:"centres"`
}

type SessionAccessSources struct {
	Linked              bool    `json:"linked,omitempty"`
	SupervisorWindowEnd *string `json:"supervisorWindowEnd,omitempty"`
	InstructorWindowEnd *string `json:"instructorWindowEnd,omitempty"`
}

type SessionAccess struct {
	Mode      string  `json:"mode"`
	WindowEnd *string `json:"windowEnd,omitempty"`
	SessionAccessSources
}

type SessionInstructor struct {
	ID          string  `json:"id"`
	DisplayName string  `json:"display_name"`
	Position    int     `json:"position"`
	Active      bool    `json:"active"`
	AccountID   *string `json:"account_id,omitempty"`
}

type SessionClass struct {
	RequestedInstructorLabel string  `json:"requested_instructor_label,omitempty"`
	ID                       string  `json:"id"`
	SessionID                string  `json:"session_id"`
	Code                     string  `json:"code"`
	Level                    string  `json:"level"`
	PoolID                   *string `json:"pool_id"`
	SessionInstructorID      string  `json:"session_instructor_id"`
	StartTime                string  `json:"start_time"`
	EndTime                  string  `json:"end_time"`
	Active                   bool    `json:"active"`
	Assigned                 *bool   `json:"assigned,omitempty"`
	SupervisorCovered        *bool   `json:"supervisor_covered,omitempty"`
}

type CentrePool struct {
	ID       string `json:"id"`
	CentreID string `json:"centre_id"`
	Name     string `json:"name"`
	Active   bool   `json:"active"`
}

type SessionDetail struct {
	Session     Session             `json:"session"`
	Access      SessionAccess       `json:"access"`
	Instructors []SessionInstructor `json:"instructors"`
	Classes     []SessionClass      `json:"classes"`
	Pools       []CentrePool        `json:"pools"`

	// Only the atomic CSV create response maps new-N references to saved IDs.
	InitialSlots []string `json:"initial_slots,omitempty"`
}

type InitialScheduleInput struct {
	Classes    []ClassInput `json:"classes"`
	NewSlots   int          `json:"new_slots"`
	CentreName string       `json:"centre_name"`
}

type CreateSessionInput struct {
	CSV         bool    `json:"csv"`
	CSVFacility *string `json:"csv_facility,omitempty"`
	ProgramID   string  `json:"program_id"`
	CentreID    string  `json:"centre_id"`
	TeamID      *string `json:"team_id"`
	Season      *string `json:"season"`
	Year        *int    `json:"year"`
	StartDate   string  `json:"start_date"`
	EndDate     string  `json:"end_date"`
	Weekday     int     `json:"weekday"`
	StartTime   string  `json:"start_time"`
	EndTime     string  `json:"end_time"`

	InitialSchedule StrictOpt[InitialScheduleInput] `json:"initial_schedule,omitzero"`
}

type UpdateSessionInput struct {
	CentreID         Opt[string] `json:"centre_id"`
	TeamID           Opt[string] `json:"team_id"`
	Season           Opt[string] `json:"season"`
	Year             Opt[int]    `json:"year"`
	StartDate        Opt[string] `json:"start_date"`
	EndDate          Opt[string] `json:"end_date"`
	Weekday          Opt[int]    `json:"weekday"`
	StartTime        Opt[string] `json:"start_time"`
	EndTime          Opt[string] `json:"end_time"`
	ExpectedRevision *int        `json:"expected_revision"`
}

type RosterInstructorInput struct {
	LinkAccountID *string `json:"link_account_id,omitempty"`
	ID            *string `json:"id"`
	DisplayName   string  `json:"display_name"`
	Position      *int    `json:"position"`
}

type ClassInput struct {
	Code                string  `json:"code"`
	Level               string  `json:"level"`
	PoolID              *string `json:"pool_id"`
	InstructorID        string  `json:"instructor_id"`
	SessionInstructorID string  `json:"session_instructor_id"`
	StartTime           string  `json:"start_time"`
	EndTime             string  `json:"end_time"`
	Active              *bool   `json:"active"`
}

type callerAuthority struct {
	accountID      string
	emailConfirmed bool
	managed        map[string]map[string]bool
	designations   map[string]bool
	designationIDs map[string]bool
}

func loadCallerAuthority(ctx context.Context, c Caller) (*callerAuthority, error) {
	caps, err := GetCapabilities(ctx, c)
	if err != nil {
		return nil, err
	}
	auth := &callerAuthority{
		accountID:      caps.AccountID,
		emailConfirmed: caps.EmailConfirmed,
		managed:        map[string]map[string]bool{},
		designations:   map[string]bool{},
		designationIDs: map[string]bool{},
	}
	for _, d := range caps.Designations {
		auth.designations[d.ProgramID] = true
	}
	if len(caps.Designations) > 0 {
		var staffRows []struct {
			ID string `json:"id"`
		}
		if err := c.RPC(ctx, "my_staff_record", map[string]any{}, &staffRows); err != nil {
			return nil, Map(err)
		}
		if len(staffRows) > 0 && staffRows[0].ID != "" {
			var roleRows []struct {
				ID            string  `json:"id"`
				ProgramID     string  `json:"program_id"`
				EffectiveFrom string  `json:"effective_from"`
				EffectiveTo   *string `json:"effective_to"`
			}
			if err := c.Get(ctx, "/rest/v1/staff_roles", url.Values{
				"staff_id":   {"eq." + staffRows[0].ID},
				"role_code":  {"eq.supervisor"},
				"revoked_at": {"is.null"},
				"select":     {"id,program_id,effective_from,effective_to"},
				"order":      {"id"},
			}, &roleRows); err != nil {
				return nil, Map(err)
			}
			now := time.Now().UTC()
			for _, sr := range roleRows {
				if !auth.designations[sr.ProgramID] {
					continue
				}
				if sr.EffectiveFrom != "" {
					from, err := time.Parse(time.RFC3339Nano, sr.EffectiveFrom)
					if err == nil && now.Before(from) {
						continue
					}
				}
				if sr.EffectiveTo != nil && *sr.EffectiveTo != "" {
					to, err := time.Parse(time.RFC3339Nano, *sr.EffectiveTo)
					if err == nil && !now.Before(to) {
						continue
					}
				}
				auth.designationIDs[sr.ID] = true
			}
		}
	}
	familyOwners := map[string][]string{}
	var families []string
	for _, r := range caps.Roles {
		if r.Role != "programmer" || r.ProgramID == nil {
			continue
		}
		prog := *r.ProgramID
		if auth.managed[prog] == nil {
			auth.managed[prog] = map[string]bool{}
		}
		for _, s := range r.Scopes {
			if s.CentreID != "" {
				auth.managed[prog][s.CentreID] = true
			}
			if s.FamilyID != "" {
				if _, seen := familyOwners[s.FamilyID]; !seen {
					families = append(families, s.FamilyID)
				}
				familyOwners[s.FamilyID] = append(familyOwners[s.FamilyID], prog)
			}
		}
	}
	if len(families) > 0 {
		type link struct {
			FamilyID string `json:"family_id"`
			CentreID string `json:"centre_id"`
		}
		links, err := scheduleRows[link](ctx, c, "family_centres", "family_id", families, url.Values{
			"select":         {"family_id,centre_id"},
			"effective_from": {"lte.now"},
			"or":             {"(effective_to.is.null,effective_to.gt.now)"},
			"order":          {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, l := range links {
			for _, prog := range familyOwners[l.FamilyID] {
				if auth.managed[prog] == nil {
					auth.managed[prog] = map[string]bool{}
				}
				auth.managed[prog][l.CentreID] = true
			}
		}
	}
	return auth, nil
}

func (a *callerAuthority) oversees(programID, centreID string) bool {
	return a.managed[programID][centreID]
}

func (a *callerAuthority) responsible(s sessionRow) bool {
	if s.SupervisorDesignationID == nil {
		return a.emailConfirmed && a.accountID != "" && s.CSVOwnerAccountID != nil && *s.CSVOwnerAccountID == a.accountID
	}
	return a.designationIDs[*s.SupervisorDesignationID]
}

func uniqueKeys[V any](m map[string]V) func(func(string) bool) {
	return func(yield func(string) bool) {
		for k := range m {
			if !yield(k) {
				return
			}
		}
	}
}

type ImportBlock struct {
	Weekday int    `json:"weekday,omitempty"`
	Start   string `json:"start_date,omitempty"`
	End     string `json:"end_date,omitempty"`
}

type ImportClass struct {
	ID   string `json:"id"`
	Code string `json:"code"`
}

type snapshotRow struct {
	Session
	SessionAccessSources
	FinalLessonEnd string         `json:"finalLessonEnd"`
	Responsible    bool           `json:"responsible"`
	Oversees       bool           `json:"oversees"`
	Classes        *[]ImportClass `json:"classes"`
}

type sessionSnapshot struct {
	AccountID    string              `json:"account_id"`
	Sessions     []snapshotRow       `json:"sessions"`
	Centres      []TeamCentre        `json:"centres"`
	KnownCentres []TeamCentre        `json:"known_centres"`
	Instructors  []SessionInstructor `json:"instructors"`
	Classes      []SessionClass      `json:"classes"`
	Pools        []CentrePool        `json:"pools"`
}

// One invoker-rights RPC keeps the visibility checks, coverage windows and
// schedule in the same database snapshot. No result survives this request.
func readSnapshot(ctx context.Context, c Caller, account, session string, blocks []ImportBlock) (*sessionSnapshot, error) {
	var id *string
	if session != "" {
		id = &session
	}
	var result sessionSnapshot
	if err := c.RPC(ctx, "my_session_snapshot", map[string]any{"p_session": id, "p_blocks": blocks}, &result); err != nil {
		return nil, Map(err)
	}
	return &result, result.check(account)
}

func (data *sessionSnapshot) check(account string) error {
	if !validID(data.AccountID) || account != data.AccountID {
		return ErrNotAllowed
	}
	if data.Sessions == nil || data.Centres == nil {
		return ErrUpstream
	}
	return nil
}

func (s snapshotRow) access() SessionAccess {
	access := SessionAccess{SessionAccessSources: s.SessionAccessSources}
	switch {
	case s.Responsible:
		access.Mode = "responsible"
	case s.Oversees:
		access.Mode = "oversight"
	case s.SupervisorWindowEnd != nil:
		access.Mode = "covering"
		access.WindowEnd = s.SupervisorWindowEnd
	case s.Linked && s.ArchivedAt == nil:
		access.Mode = "linked"
	case s.InstructorWindowEnd != nil:
		access.Mode = "covering"
		access.WindowEnd = s.InstructorWindowEnd
	}
	return access
}

func SessionsMine(ctx context.Context, c Caller, account string) (*MineSessionsResult, error) {
	return listSessions(ctx, c, account, nil)
}

type ImportOptions struct {
	*MineSessionsResult
	InitialSchedule bool           `json:"initial_schedule"`
	Target          *SessionDetail `json:"target,omitempty"`
}

func ImportSessions(ctx context.Context, c Caller, account string, blocks []ImportBlock, target string) (*ImportOptions, error) {
	if len(blocks) < 1 || len(blocks) > 200 {
		return nil, ErrInvalid
	}
	for _, b := range blocks {
		if b.Weekday < 0 || b.Weekday > 7 {
			return nil, ErrInvalid
		}
		for _, value := range []string{b.Start, b.End} {
			if value != "" {
				if _, err := time.Parse(time.DateOnly, value); err != nil {
					return nil, ErrInvalid
				}
			}
		}
	}
	if target != "" {
		return targetedImport(ctx, c, account, blocks, target)
	}
	list, err := listSessions(ctx, c, account, blocks)
	if err != nil {
		return nil, err
	}
	return &ImportOptions{MineSessionsResult: list, InitialSchedule: true}, nil
}

func listSessions(ctx context.Context, c Caller, account string, blocks []ImportBlock) (*MineSessionsResult, error) {
	data, err := readSnapshot(ctx, c, account, "", blocks)
	if err != nil {
		return nil, err
	}
	return data.list(blocks != nil)
}

func (data *sessionSnapshot) list(imports bool) (*MineSessionsResult, error) {
	out := &MineSessionsResult{Sessions: make([]MineSession, 0, len(data.Sessions)), Centres: data.Centres}
	if imports {
		out.KnownCentres = data.KnownCentres
	}
	for _, row := range data.Sessions {
		access := row.access()
		if access.Mode == "" {
			continue
		}
		if !row.Oversees && !row.Responsible {
			row.SupervisorDesignationID = nil
		}
		if imports && (row.ProgramID != swimmingProgram || row.ArchivedAt != nil || row.Classes == nil) {
			return nil, ErrUpstream
		}
		out.Sessions = append(out.Sessions, MineSession{
			Session: row.Session, FinalLessonEnd: row.FinalLessonEnd, Classes: row.Classes,
			Access: access.Mode, WindowEnd: access.WindowEnd, SessionAccessSources: access.SessionAccessSources,
		})
	}
	return out, nil
}

func CurrentSession(ctx context.Context, c Caller, account, sessionID string) (*SessionDetail, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	data, err := readSnapshot(ctx, c, account, sessionID, nil)
	if err != nil {
		return nil, err
	}
	return data.detail(sessionID)
}

func (data *sessionSnapshot) detail(sessionID string) (*SessionDetail, error) {
	if len(data.Sessions) != 1 || data.Sessions[0].ID != sessionID {
		return nil, ErrNotFound
	}
	row := data.Sessions[0]
	access := row.access()
	if access.Mode == "" {
		return nil, ErrNotFound
	}
	if !row.Responsible && !row.Oversees {
		row.SupervisorDesignationID = nil
		for i := range data.Instructors {
			data.Instructors[i].AccountID = nil
		}
	}
	return &SessionDetail{
		Session: row.Session, Access: access, Instructors: data.Instructors, Classes: data.Classes, Pools: data.Pools,
	}, nil
}

func CreateSession(ctx context.Context, c Caller, account string, in CreateSessionInput) (*SessionDetail, error) {
	if !validID(in.ProgramID) ||
		strings.TrimSpace(in.StartDate) == "" || strings.TrimSpace(in.EndDate) == "" ||
		in.Weekday < 1 || in.Weekday > 7 ||
		strings.TrimSpace(in.StartTime) == "" || strings.TrimSpace(in.EndTime) == "" {
		return nil, ErrInvalid
	}
	fields := map[string]any{
		"program_id": in.ProgramID,
		"start_date": in.StartDate,
		"end_date":   in.EndDate,
		"weekday":    in.Weekday,
		"start_time": in.StartTime,
		"end_time":   in.EndTime,
	}
	if in.CSVFacility != nil {
		facility := strings.Join(strings.Fields(*in.CSVFacility), " ")
		if !in.CSV || in.CentreID != "" || facility == "" || utf8.RuneCountInString(facility) > 200 {
			return nil, ErrInvalid
		}
		fields["csv_facility"] = facility
	} else {
		if !validID(in.CentreID) {
			return nil, ErrInvalid
		}
		fields["centre_id"] = in.CentreID
	}
	if in.TeamID != nil && *in.TeamID != "" {
		if !validID(*in.TeamID) {
			return nil, ErrInvalid
		}
		fields["team_id"] = *in.TeamID
	}
	if in.Season != nil {
		fields["season"] = *in.Season
	}
	if in.Year != nil {
		fields["year"] = *in.Year
	}

	// An explicit null is an invalid schedule. Only an omitted schedule may
	// create a session on its own.
	if in.InitialSchedule.Set {
		if !in.CSV || in.InitialSchedule.Val == nil || in.ProgramID != swimmingProgram {
			return nil, ErrInvalid
		}
		return createScheduledSession(ctx, c, account, in.CentreID, fields, *in.InitialSchedule.Val)
	}
	if in.ProgramID == swimmingProgram && !in.CSV {
		return nil, ErrNotAllowed
	}

	var id string
	rpc := "create_session"
	if in.CSV {
		rpc = "create_csv_session"
	}
	if err := c.RPC(ctx, rpc, map[string]any{"p_fields": fields}, &id); err != nil {
		return nil, Map(err)
	}

	// Let CSV imports use the authorized read-back for their preflight,
	// including the actual saved centre, instead of fetching it again.
	detail, err := CurrentSession(ctx, c, account, id)
	if err != nil {
		return nil, err
	}
	if in.CSV && (detail.Access.Mode != "responsible" || detail.Session.CentreName == "") {
		return nil, ErrNotAllowed
	}
	return detail, nil
}

func UpdateSession(ctx context.Context, c Caller, sessionID string, in UpdateSessionInput) (*Session, error) {
	if !validID(sessionID) || in.ExpectedRevision == nil {
		return nil, ErrInvalid
	}
	fields := map[string]any{}
	if in.CentreID.Set {
		if in.CentreID.Val == nil || !validID(*in.CentreID.Val) {
			return nil, ErrInvalid
		}
		fields["centre_id"] = *in.CentreID.Val
	}
	if in.TeamID.Set {
		if in.TeamID.Val == nil || *in.TeamID.Val == "" {
			fields["team_id"] = nil
		} else {
			if !validID(*in.TeamID.Val) {
				return nil, ErrInvalid
			}
			fields["team_id"] = *in.TeamID.Val
		}
	}
	if in.Season.Set {
		if in.Season.Val == nil {
			fields["season"] = nil
		} else {
			fields["season"] = *in.Season.Val
		}
	}
	if in.Year.Set {
		if in.Year.Val == nil {
			fields["year"] = nil
		} else {
			fields["year"] = *in.Year.Val
		}
	}
	if in.StartDate.Set {
		if in.StartDate.Val == nil || strings.TrimSpace(*in.StartDate.Val) == "" {
			return nil, ErrInvalid
		}
		fields["start_date"] = *in.StartDate.Val
	}
	if in.EndDate.Set {
		if in.EndDate.Val == nil || strings.TrimSpace(*in.EndDate.Val) == "" {
			return nil, ErrInvalid
		}
		fields["end_date"] = *in.EndDate.Val
	}
	if in.Weekday.Set {
		if in.Weekday.Val == nil || *in.Weekday.Val < 1 || *in.Weekday.Val > 7 {
			return nil, ErrInvalid
		}
		fields["weekday"] = *in.Weekday.Val
	}
	if in.StartTime.Set {
		if in.StartTime.Val == nil || strings.TrimSpace(*in.StartTime.Val) == "" {
			return nil, ErrInvalid
		}
		fields["start_time"] = *in.StartTime.Val
	}
	if in.EndTime.Set {
		if in.EndTime.Val == nil || strings.TrimSpace(*in.EndTime.Val) == "" {
			return nil, ErrInvalid
		}
		fields["end_time"] = *in.EndTime.Val
	}

	var row Session
	if err := c.RPC(ctx, "update_session", map[string]any{
		"p_session":           sessionID,
		"p_fields":            fields,
		"p_expected_revision": *in.ExpectedRevision,
	}, &row); err != nil {
		return nil, Map(err)
	}
	return &row, nil
}

func ArchiveSession(ctx context.Context, c Caller, sessionID string) error {
	if !validID(sessionID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "archive_session", map[string]any{"p_session": sessionID})
}

func TeamSessions(ctx context.Context, c Caller, teamID, season string, year *int) ([]Session, error) {
	if !validID(teamID) {
		return nil, ErrInvalid
	}
	q := url.Values{
		"select":  {sessionPublicColumns},
		"team_id": {"eq." + teamID},
		"order":   {"start_date.desc,id"},
	}
	if strings.TrimSpace(season) != "" {
		q.Set("season", "eq."+strings.TrimSpace(season))
	}
	if year != nil {
		q.Set("year", "eq."+strconv.Itoa(*year))
	}
	rows := []Session{}
	if err := c.Get(ctx, "/rest/v1/sessions", q, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

func SessionInstructors(ctx context.Context, c Caller, sessionID string) ([]SessionInstructor, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}

	var sessRows []sessionRow
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id":     {"eq." + sessionID},
		"select": {"id,program_id,centre_id,supervisor_designation_id,csv_owner_account_id"},
		"limit":  {"1"},
	}, &sessRows); err != nil {
		return nil, Map(err)
	}

	isManager := false
	if len(sessRows) > 0 {
		auth, err := loadCallerAuthority(ctx, c)
		if err != nil {
			return nil, err
		}
		s := sessRows[0]
		isManager = auth.oversees(s.ProgramID, s.CentreID) || auth.responsible(s)
	}

	rows := []SessionInstructor{}
	if err := c.Get(ctx, "/rest/v1/session_instructors", url.Values{
		"session_id": {"eq." + sessionID},
		"active":     {"eq.true"},
		"select":     {"id,display_name,position,active,account_id"},
		"order":      {"position,id"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if !isManager {
		for i := range rows {
			rows[i].AccountID = nil
		}
	}
	return rows, nil
}

func instructorEntries(sessionID string, roster []RosterInstructorInput) ([]map[string]any, error) {
	if !validID(sessionID) || roster == nil || len(roster) > 100 {
		return nil, ErrInvalid
	}
	entries := make([]map[string]any, 0, len(roster))
	for _, item := range roster {
		entry := map[string]any{"display_name": item.DisplayName}
		if item.ID != nil && *item.ID != "" {
			if !validID(*item.ID) {
				return nil, ErrInvalid
			}
			entry["id"] = *item.ID
		}
		if item.LinkAccountID != nil {
			if !validID(*item.LinkAccountID) {
				return nil, ErrInvalid
			}
			entry["link_account_id"] = *item.LinkAccountID
		}
		if item.Position != nil {
			entry["position"] = *item.Position
		}
		entries = append(entries, entry)
	}
	return entries, nil
}

func ReplaceSessionInstructors(ctx context.Context, c Caller, sessionID string, roster []RosterInstructorInput, expectedRevision int) ([]SessionInstructor, int, error) {
	entries, err := instructorEntries(sessionID, roster)
	if err != nil {
		return nil, 0, err
	}
	var rows []SessionInstructor
	if err := c.RPC(ctx, "replace_session_instructors", map[string]any{
		"p_session":           sessionID,
		"p_roster":            entries,
		"p_expected_revision": expectedRevision,
	}, &rows); err != nil {
		return nil, 0, Map(err)
	}

	out := make([]SessionInstructor, 0, len(rows))
	for _, r := range rows {
		if r.Active {
			out = append(out, r)
		}
	}

	// The RPC checks the revision under lock and touches the session exactly once.
	return out, expectedRevision + 1, nil
}

func LinkSessionInstructor(ctx context.Context, c Caller, sessionID, instructorID string, accountID *string) (*SessionInstructor, error) {
	if !validID(sessionID) || !validID(instructorID) {
		return nil, ErrInvalid
	}
	if accountID != nil {
		if !validID(*accountID) {
			return nil, ErrInvalid
		}
		if err := voidResult(ctx, c, "link_session_instructor", map[string]any{
			"p_session":            sessionID,
			"p_session_instructor": instructorID,
			"p_account":            *accountID,
		}); err != nil {
			return nil, err
		}
	} else {
		if err := voidResult(ctx, c, "unlink_session_instructor", map[string]any{
			"p_session":            sessionID,
			"p_session_instructor": instructorID,
		}); err != nil {
			return nil, err
		}
	}

	var rows []SessionInstructor
	if err := c.Get(ctx, "/rest/v1/session_instructors", url.Values{
		"id":         {"eq." + instructorID},
		"session_id": {"eq." + sessionID},
		"select":     {"id,display_name,position,active,account_id"},
		"limit":      {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return &rows[0], nil
}

func classEntries(sessionID string, classes []ClassInput) ([]map[string]any, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	return classEntriesWithSlots(classes, 0, false)
}

// Only the CSV transaction can resolve new-N references. Ordinary class
// and schematic saves still require a persisted instructor ID for every row.
func classEntriesWithSlots(classes []ClassInput, newSlots int, initial bool) ([]map[string]any, error) {
	if classes == nil || len(classes) > 200 || newSlots < 0 || newSlots > 100 {
		return nil, ErrInvalid
	}
	used := make(map[string]bool, newSlots)
	for i := range newSlots {
		used["new-"+strconv.Itoa(i)] = false
	}
	entries := make([]map[string]any, 0, len(classes))
	for _, cl := range classes {
		if initial && cl.PoolID != nil {
			return nil, ErrInvalid
		}
		if cl.Active != nil && !*cl.Active {
			continue
		}
		instID := cl.SessionInstructorID
		if instID == "" {
			instID = cl.InstructorID
		} else if cl.InstructorID != "" && cl.InstructorID != instID {
			return nil, ErrInvalid
		}
		if _, ok := used[instID]; ok {
			used[instID] = true
		} else if initial || !validID(instID) {
			return nil, ErrInvalid
		}
		if strings.TrimSpace(cl.Code) == "" || strings.TrimSpace(cl.Level) == "" ||
			strings.TrimSpace(cl.StartTime) == "" || strings.TrimSpace(cl.EndTime) == "" {
			return nil, ErrInvalid
		}
		var pool any
		if cl.PoolID != nil && *cl.PoolID != "" {
			if !validID(*cl.PoolID) {
				return nil, ErrInvalid
			}
			pool = *cl.PoolID
		}
		entries = append(entries, map[string]any{
			"code":                  cl.Code,
			"level":                 cl.Level,
			"pool_id":               pool,
			"session_instructor_id": instID,
			"start_time":            cl.StartTime,
			"end_time":              cl.EndTime,
		})
	}
	for _, assigned := range used {
		if !assigned {
			return nil, ErrInvalid
		}
	}
	return entries, nil
}

func ReplaceSessionClasses(ctx context.Context, c Caller, sessionID string, classes []ClassInput, expectedRevision int) ([]SessionClass, int, error) {
	entries, err := classEntries(sessionID, classes)
	if err != nil {
		return nil, 0, err
	}

	var rows []SessionClass
	if err := c.RPC(ctx, "replace_classes", map[string]any{
		"p_session":           sessionID,
		"p_classes":           entries,
		"p_expected_revision": expectedRevision,
	}, &rows); err != nil {
		return nil, 0, Map(err)
	}
	out := make([]SessionClass, 0, len(rows))
	for _, r := range rows {
		if r.Active {
			out = append(out, r)
		}
	}
	return out, expectedRevision + 1, nil
}

func CSVLessons(ctx context.Context, c Caller, id string, revision int) error {
	if !validID(id) || revision < 1 {
		return ErrInvalid
	}
	var created int
	if err := c.RPC(ctx, "csv_lessons", map[string]any{"p_session": id, "p_expected_revision": revision}, &created); err != nil {
		return Map(err)
	}
	return nil
}

type CSVSchedule struct {
	Classes  []SessionClass `json:"classes"`
	SlotIDs  []string       `json:"slot_ids"`
	Revision int            `json:"revision"`
}

func SaveCSVSchedule(ctx context.Context, c Caller, sessionID string, classes []ClassInput, newSlots, expectedRevision int) (*CSVSchedule, error) {
	if !validID(sessionID) || expectedRevision < 1 {
		return nil, ErrInvalid
	}
	entries, err := classEntriesWithSlots(classes, newSlots, false)
	if err != nil || len(entries) == 0 || len(entries) != len(classes) {
		return nil, ErrInvalid
	}
	var result CSVSchedule
	if err := c.RPC(ctx, "save_csv_schedule", map[string]any{
		"p_session":           sessionID,
		"p_classes":           entries,
		"p_new_slots":         newSlots,
		"p_expected_revision": expectedRevision,
	}, &result); err != nil {
		return nil, Map(err)
	}
	if result.Revision <= expectedRevision || len(result.Classes) != len(entries) || result.SlotIDs == nil || len(result.SlotIDs) != newSlots {
		return nil, ErrUpstream
	}
	for _, row := range result.Classes {
		if row.SessionID != sessionID || !row.Active || !validID(row.ID) {
			return nil, ErrUpstream
		}
	}
	return &result, nil
}
