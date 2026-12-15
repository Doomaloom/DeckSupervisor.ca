package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const swimmingProgram = "00000000-0000-0000-0000-000000005001"

const (
	sessionColumns       = "id,program_id,centre_id,team_id,season,year,start_date,end_date,weekday,start_time,end_time,supervisor_designation_id,archived_at,revision"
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

type MineSession struct {
	Session
	CentreName string `json:"centre_name,omitempty"`
	Access     string `json:"access"`
}

type MineSessionsResult struct {
	Sessions []MineSession `json:"sessions"`
	Centres  []TeamCentre  `json:"centres"`
}

type SessionAccess struct {
	Mode      string  `json:"mode"`
	WindowEnd *string `json:"windowEnd,omitempty"`
}

type SessionInstructor struct {
	ID          string  `json:"id"`
	DisplayName string  `json:"display_name"`
	Position    int     `json:"position"`
	Active      bool    `json:"active"`
	AccountID   *string `json:"account_id,omitempty"`
}

type SessionClass struct {
	ID                  string  `json:"id"`
	SessionID           string  `json:"session_id"`
	Code                string  `json:"code"`
	Level               string  `json:"level"`
	PoolID              *string `json:"pool_id"`
	SessionInstructorID string  `json:"session_instructor_id"`
	StartTime           string  `json:"start_time"`
	EndTime             string  `json:"end_time"`
	Active              bool    `json:"active"`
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
}

type CreateSessionInput struct {
	ProgramID string  `json:"program_id"`
	CentreID  string  `json:"centre_id"`
	TeamID    *string `json:"team_id"`
	Season    *string `json:"season"`
	Year      *int    `json:"year"`
	StartDate string  `json:"start_date"`
	EndDate   string  `json:"end_date"`
	Weekday   int     `json:"weekday"`
	StartTime string  `json:"start_time"`
	EndTime   string  `json:"end_time"`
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
	ID          *string `json:"id"`
	DisplayName string  `json:"display_name"`
	Position    *int    `json:"position"`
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

func (a *callerAuthority) responsible(s Session) bool {
	return s.SupervisorDesignationID != nil && a.designationIDs[*s.SupervisorDesignationID]
}

func coverageWindowsBySession(ctx context.Context, c Caller, account string) (map[string]string, error) {
	out := map[string]string{}
	var reqRows []struct {
		ID          string `json:"id"`
		AccessStart string `json:"access_start"`
		AccessEnd   string `json:"access_end"`
	}
	if err := c.Get(ctx, "/rest/v1/coverage_requests", url.Values{
		"select":                {"id,access_start,access_end"},
		"substitute_account_id": {"eq." + account},
		"status":                {"eq.accepted"},
		"ended_at":              {"is.null"},
		"order":                 {"access_end.desc,id"},
	}, &reqRows); err != nil {
		return nil, Map(err)
	}
	now := time.Now().UTC()
	type reqWin struct {
		end     time.Time
		rawEnd  string
	}
	activeReqs := map[string]reqWin{}
	var reqIDs []string
	for _, r := range reqRows {
		start, err1 := time.Parse(time.RFC3339Nano, r.AccessStart)
		end, err2 := time.Parse(time.RFC3339Nano, r.AccessEnd)
		if err1 != nil || err2 != nil {
			continue
		}
		if !now.Before(start) && now.Before(end) {
			activeReqs[r.ID] = reqWin{end: end, rawEnd: r.AccessEnd}
			reqIDs = append(reqIDs, r.ID)
		}
	}
	if len(reqIDs) == 0 {
		return out, nil
	}

	type cmRow struct {
		RequestID string `json:"request_id"`
		MeetingID string `json:"meeting_id"`
	}
	cmRows, err := scheduleRows[cmRow](ctx, c, "coverage_meetings", "request_id", reqIDs, url.Values{
		"select": {"request_id,meeting_id"},
		"holds":  {"eq.true"},
		"order":  {"request_id,meeting_id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	if len(cmRows) == 0 {
		return out, nil
	}
	meetingToReqs := map[string][]string{}
	for _, cm := range cmRows {
		meetingToReqs[cm.MeetingID] = append(meetingToReqs[cm.MeetingID], cm.RequestID)
	}

	type mtRow struct {
		ID      string `json:"id"`
		ClassID string `json:"class_id"`
	}
	mtRows, err := scheduleRows[mtRow](ctx, c, "meetings", "id", slices.Sorted(uniqueKeys(meetingToReqs)), url.Values{
		"select": {"id,class_id"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	if len(mtRows) == 0 {
		return out, nil
	}
	classToMeetings := map[string][]string{}
	for _, m := range mtRows {
		classToMeetings[m.ClassID] = append(classToMeetings[m.ClassID], m.ID)
	}

	type clRow struct {
		ID        string `json:"id"`
		SessionID string `json:"session_id"`
	}
	clRows, err := scheduleRows[clRow](ctx, c, "classes", "id", slices.Sorted(uniqueKeys(classToMeetings)), url.Values{
		"select": {"id,session_id"},
		"active": {"eq.true"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}

	bestTime := map[string]time.Time{}
	for _, cl := range clRows {
		for _, mtID := range classToMeetings[cl.ID] {
			for _, reqID := range meetingToReqs[mtID] {
				win := activeReqs[reqID]
				if prev, ok := bestTime[cl.SessionID]; !ok || win.end.After(prev) {
					bestTime[cl.SessionID] = win.end
					out[cl.SessionID] = win.rawEnd
				}
			}
		}
	}
	return out, nil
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

func resolveAccess(auth *callerAuthority, s Session, linked bool, windowEnd *string) SessionAccess {
	if auth.oversees(s.ProgramID, s.CentreID) {
		return SessionAccess{Mode: "oversight"}
	}
	if auth.responsible(s) {
		return SessionAccess{Mode: "responsible"}
	}
	if linked {
		return SessionAccess{Mode: "linked"}
	}
	if windowEnd != nil {
		return SessionAccess{Mode: "covering", WindowEnd: windowEnd}
	}
	return SessionAccess{Mode: "covering"}
}

func SessionsMine(ctx context.Context, c Caller, account string) (*MineSessionsResult, error) {
	auth, err := loadCallerAuthority(ctx, c)
	if err != nil {
		return nil, err
	}

	var privRows []Session
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"select": {sessionColumns},
		"order":  {"start_date.desc,id"},
	}, &privRows); err != nil {
		return nil, Map(err)
	}

	var pubRows []Session
	if err := c.Get(ctx, "/rest/v1/session_public_fields", url.Values{
		"select": {sessionPublicColumns},
		"order":  {"start_date.desc,id"},
	}, &pubRows); err != nil {
		return nil, Map(err)
	}

	seen := map[string]bool{}
	merged := make([]Session, 0, len(privRows)+len(pubRows))
	for _, r := range privRows {
		seen[r.ID] = true
		merged = append(merged, r)
	}
	for _, r := range pubRows {
		if !seen[r.ID] {
			seen[r.ID] = true
			merged = append(merged, r)
		}
	}
	slices.SortStableFunc(merged, func(a, b Session) int {
		if c := strings.Compare(b.StartDate, a.StartDate); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})

	centres := []TeamCentre{}
	centreNames := map[string]string{}
	if auth.designations[swimmingProgram] || len(auth.managed[swimmingProgram]) > 0 {
		var allCentres []TeamCentre
		if err := c.Get(ctx, "/rest/v1/centres", url.Values{
			"select": {"id,name"},
			"active": {"eq.true"},
			"order":  {"name,id"},
		}, &allCentres); err != nil {
			return nil, Map(err)
		}
		for _, ct := range allCentres {
			centreNames[ct.ID] = ct.Name
			if auth.designations[swimmingProgram] || auth.managed[swimmingProgram][ct.ID] {
				centres = append(centres, ct)
			}
		}
	}

	out := make([]MineSession, 0, len(merged))
	if len(merged) == 0 {
		return &MineSessionsResult{Sessions: out, Centres: centres}, nil
	}

	missingCentres := map[string]bool{}
	for _, s := range merged {
		if _, ok := centreNames[s.CentreID]; !ok {
			missingCentres[s.CentreID] = true
		}
	}
	if len(missingCentres) > 0 {
		rows, err := scheduleRows[TeamCentre](ctx, c, "centres", "id", slices.Sorted(uniqueKeys(missingCentres)), url.Values{
			"select": {"id,name"},
			"order":  {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, ct := range rows {
			centreNames[ct.ID] = ct.Name
		}
	}

	needExtra := false
	for _, s := range merged {
		if !auth.oversees(s.ProgramID, s.CentreID) && !auth.responsible(s) {
			needExtra = true
			break
		}
	}

	linked := map[string]bool{}
	windowBySession := map[string]string{}
	if needExtra {
		var instRows []struct {
			SessionID string `json:"session_id"`
		}
		if err := c.Get(ctx, "/rest/v1/session_instructors", url.Values{
			"select":     {"session_id"},
			"account_id": {"eq." + account},
			"active":     {"eq.true"},
			"order":      {"id"},
		}, &instRows); err != nil {
			return nil, Map(err)
		}
		for _, ir := range instRows {
			linked[ir.SessionID] = true
		}
		windowBySession, err = coverageWindowsBySession(ctx, c, account)
		if err != nil {
			return nil, err
		}
	}

	for _, s := range merged {
		var winEnd *string
		if raw, ok := windowBySession[s.ID]; ok {
			winEnd = &raw
		}
		acc := resolveAccess(auth, s, linked[s.ID], winEnd)
		if acc.Mode != "oversight" && acc.Mode != "responsible" {
			s.SupervisorDesignationID = nil
		}
		out = append(out, MineSession{
			Session:    s,
			CentreName: centreNames[s.CentreID],
			Access:     acc.Mode,
		})
	}
	return &MineSessionsResult{Sessions: out, Centres: centres}, nil
}

func CurrentSession(ctx context.Context, c Caller, account, sessionID string) (*SessionDetail, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}

	var rows []Session
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id":     {"eq." + sessionID},
		"select": {sessionColumns},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		if err := c.Get(ctx, "/rest/v1/session_public_fields", url.Values{
			"id":     {"eq." + sessionID},
			"select": {sessionPublicColumns},
			"limit":  {"1"},
		}, &rows); err != nil {
			return nil, Map(err)
		}
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	sess := rows[0]

	auth, err := loadCallerAuthority(ctx, c)
	if err != nil {
		return nil, err
	}

	instructors := []SessionInstructor{}
	if err := c.Get(ctx, "/rest/v1/session_instructors", url.Values{
		"session_id": {"eq." + sessionID},
		"active":     {"eq.true"},
		"select":     {"id,display_name,position,active,account_id"},
		"order":      {"position,id"},
	}, &instructors); err != nil {
		return nil, Map(err)
	}

	isLinked := false
	for _, inst := range instructors {
		if inst.AccountID != nil && *inst.AccountID == account {
			isLinked = true
			break
		}
	}

	var windowEnd *string
	if !auth.oversees(sess.ProgramID, sess.CentreID) && !auth.responsible(sess) && !isLinked {
		windowBySession, err := coverageWindowsBySession(ctx, c, account)
		if err != nil {
			return nil, err
		}
		if raw, ok := windowBySession[sessionID]; ok {
			windowEnd = &raw
		}
	}

	access := resolveAccess(auth, sess, isLinked, windowEnd)
	isManager := access.Mode == "responsible" || access.Mode == "oversight"
	if !isManager {
		sess.SupervisorDesignationID = nil
		for i := range instructors {
			instructors[i].AccountID = nil
		}
	}

	classes := []SessionClass{}
	if err := c.Get(ctx, "/rest/v1/classes", url.Values{
		"session_id": {"eq." + sessionID},
		"active":     {"eq.true"},
		"select":     {"id,session_id,code,level,pool_id,session_instructor_id,start_time,end_time,active"},
		"order":      {"code,id"},
	}, &classes); err != nil {
		return nil, Map(err)
	}

	pools := []CentrePool{}
	if err := c.Get(ctx, "/rest/v1/centre_pools", url.Values{
		"centre_id": {"eq." + sess.CentreID},
		"active":    {"eq.true"},
		"select":    {"id,centre_id,name,active"},
		"order":     {"name,id"},
	}, &pools); err != nil {
		return nil, Map(err)
	}

	return &SessionDetail{
		Session:     sess,
		Access:      access,
		Instructors: instructors,
		Classes:     classes,
		Pools:       pools,
	}, nil
}

func CreateSession(ctx context.Context, c Caller, in CreateSessionInput) (*Session, error) {
	if !validID(in.ProgramID) || !validID(in.CentreID) ||
		strings.TrimSpace(in.StartDate) == "" || strings.TrimSpace(in.EndDate) == "" ||
		in.Weekday < 1 || in.Weekday > 7 ||
		strings.TrimSpace(in.StartTime) == "" || strings.TrimSpace(in.EndTime) == "" {
		return nil, ErrInvalid
	}
	fields := map[string]any{
		"program_id": in.ProgramID,
		"centre_id":  in.CentreID,
		"start_date": in.StartDate,
		"end_date":   in.EndDate,
		"weekday":    in.Weekday,
		"start_time": in.StartTime,
		"end_time":   in.EndTime,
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

	var id string
	if err := c.RPC(ctx, "create_session", map[string]any{"p_fields": fields}, &id); err != nil {
		return nil, Map(err)
	}

	var rows []Session
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id":     {"eq." + id},
		"select": {sessionColumns},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return &rows[0], nil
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

	var sessRows []Session
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id":     {"eq." + sessionID},
		"select": {"id,program_id,centre_id,supervisor_designation_id"},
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

func ReplaceSessionInstructors(ctx context.Context, c Caller, sessionID string, roster []RosterInstructorInput, expectedRevision int) ([]SessionInstructor, int, error) {
	if !validID(sessionID) || roster == nil || len(roster) > 100 {
		return nil, 0, ErrInvalid
	}
	entries := make([]map[string]any, 0, len(roster))
	for _, item := range roster {
		entry := map[string]any{"display_name": item.DisplayName}
		if item.ID != nil && *item.ID != "" {
			if !validID(*item.ID) {
				return nil, 0, ErrInvalid
			}
			entry["id"] = *item.ID
		}
		if item.Position != nil {
			entry["position"] = *item.Position
		}
		entries = append(entries, entry)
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

	var revRows []struct {
		Revision int `json:"revision"`
	}
	rev := expectedRevision + 1
	if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
		"id":     {"eq." + sessionID},
		"select": {"revision"},
		"limit":  {"1"},
	}, &revRows); err == nil && len(revRows) > 0 {
		rev = revRows[0].Revision
	}
	return out, rev, nil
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

func ReplaceSessionClasses(ctx context.Context, c Caller, sessionID string, classes []ClassInput) ([]SessionClass, error) {
	if !validID(sessionID) || classes == nil || len(classes) > 200 {
		return nil, ErrInvalid
	}
	entries := make([]map[string]any, 0, len(classes))
	for _, cl := range classes {
		if cl.Active != nil && !*cl.Active {
			continue
		}
		instID := cl.SessionInstructorID
		if instID == "" {
			instID = cl.InstructorID
		} else if cl.InstructorID != "" && cl.InstructorID != instID {
			return nil, ErrInvalid
		}
		if !validID(instID) || strings.TrimSpace(cl.Code) == "" || strings.TrimSpace(cl.Level) == "" ||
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

	var rows []SessionClass
	if err := c.RPC(ctx, "replace_classes", map[string]any{
		"p_session": sessionID,
		"p_classes": entries,
	}, &rows); err != nil {
		return nil, Map(err)
	}
	out := make([]SessionClass, 0, len(rows))
	for _, r := range rows {
		if r.Active {
			out = append(out, r)
		}
	}
	return out, nil
}
