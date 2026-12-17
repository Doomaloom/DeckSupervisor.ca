package authz

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
)

type Shift struct {
	CanCancel            bool    `json:"can_cancel"`
	AffectedSessions     *int    `json:"affected_sessions,omitempty"`
	AffectedRequests     *int    `json:"affected_requests,omitempty"`
	ID                   string  `json:"id"`
	CentreID             string  `json:"centre_id"`
	ProgramID            string  `json:"program_id"`
	StartsAt             string  `json:"starts_at"`
	EndsAt               string  `json:"ends_at"`
	CancelledAt          *string `json:"cancelled_at"`
	CancelledByAccountID *string `json:"cancelled_by_account_id,omitempty"`
	CreatedAt            string  `json:"created_at,omitempty"`
}

type Meeting struct {
	SessionInstructorID *string `json:"session_instructor_id"`
	ClassCode           string  `json:"class_code"`
	ClassLevel          string  `json:"class_level"`
	ID                  string  `json:"id"`
	ClassID             string  `json:"class_id"`
	ProgramID           string  `json:"program_id"`
	CentreID            string  `json:"centre_id"`
	ShiftID             string  `json:"shift_id"`
	LessonDate          string  `json:"lesson_date"`
	StartsAt            string  `json:"starts_at"`
	EndsAt              string  `json:"ends_at"`
}

type Duty struct {
	CanOffer            bool    `json:"can_offer"`
	CanManage           bool    `json:"can_manage"`
	ID                  string  `json:"id"`
	ShiftID             string  `json:"shift_id"`
	RoleCode            string  `json:"role_code"`
	SessionInstructorID *string `json:"session_instructor_id"`
	DesignationID       *string `json:"designation_id"`
	CancelledAt         *string `json:"cancelled_at"`
}

type CoverageRequest struct {
	ID                  string  `json:"id"`
	DutyID              string  `json:"duty_id"`
	ArrangerAccountID   string  `json:"arranger_account_id"`
	SubstituteAccountID string  `json:"substitute_account_id"`
	CreatedByAccountID  string  `json:"created_by_account_id"`
	Status              string  `json:"status"`
	Version             int     `json:"version"`
	TimeZone            string  `json:"time_zone"`
	ShiftStartsAt       string  `json:"shift_starts_at"`
	ShiftEndsAt         string  `json:"shift_ends_at"`
	OfferedAt           string  `json:"offered_at"`
	ExpiresAt           string  `json:"expires_at"`
	AcceptedAt          *string `json:"accepted_at"`
	AccessStart         *string `json:"access_start"`
	AccessEnd           *string `json:"access_end"`
	EndedAt             *string `json:"ended_at"`
	ReplacesID          *string `json:"replaces_id"`
}

type CoverageMeeting struct {
	RequestID string `json:"request_id"`
	DutyID    string `json:"duty_id"`
	MeetingID string `json:"meeting_id"`
	Holds     bool   `json:"holds"`
}

type SessionShiftsResult struct {
	Shifts           []Shift           `json:"shifts"`
	Meetings         []Meeting         `json:"meetings"`
	Duties           []Duty            `json:"duties"`
	CoverageRequests []CoverageRequest `json:"coverage_requests"`
	CoverageMeetings []CoverageMeeting `json:"coverage_meetings"`
}

type CoverageSessionSummary struct {
	ID        string  `json:"id"`
	Season    *string `json:"season"`
	Year      *int    `json:"year"`
	Weekday   int     `json:"weekday"`
	StartDate string  `json:"start_date"`
	EndDate   string  `json:"end_date"`
	StartTime string  `json:"start_time"`
	EndTime   string  `json:"end_time"`
}

type CoverageClassSummary struct {
	ID        string `json:"id"`
	SessionID string `json:"session_id"`
	Code      string `json:"code"`
	Level     string `json:"level"`
	StartTime string `json:"start_time"`
	EndTime   string `json:"end_time"`
}

type CoverageMineItem struct {
	CoverageRequest
	RoleCode    string                   `json:"role_code,omitempty"`
	CentreID    string                   `json:"centre_id,omitempty"`
	CentreName  string                   `json:"centre_name,omitempty"`
	ProgramID   string                   `json:"program_id,omitempty"`
	ProgramName string                   `json:"program_name,omitempty"`
	InWindow    bool                     `json:"in_window"`
	MeetingIDs  []string                 `json:"meeting_ids"`
	Sessions    []CoverageSessionSummary `json:"sessions"`
	Classes     []CoverageClassSummary   `json:"classes"`
}

type CoverageMineResult struct {
	Offers   []CoverageMineItem `json:"offers"`
	Active   []CoverageMineItem `json:"active"`
	Arranged []CoverageMineItem `json:"arranged"`
}

type CoverageHistoryRow struct {
	RequestID           string  `json:"request_id"`
	DutyID              string  `json:"duty_id"`
	ShiftID             string  `json:"shift_id"`
	RoleCode            string  `json:"role_code"`
	CentreID            string  `json:"centre_id"`
	ProgramID           string  `json:"program_id"`
	ArrangerAccountID   string  `json:"arranger_account_id"`
	SubstituteAccountID string  `json:"substitute_account_id"`
	Status              string  `json:"status"`
	Version             int     `json:"version"`
	TimeZone            string  `json:"time_zone"`
	ShiftStartsAt       string  `json:"shift_starts_at"`
	ShiftEndsAt         string  `json:"shift_ends_at"`
	ExpiresAt           string  `json:"expires_at"`
	AcceptedAt          *string `json:"accepted_at"`
	AccessStart         *string `json:"access_start"`
	AccessEnd           *string `json:"access_end"`
	EndedAt             *string `json:"ended_at"`
	ReplacesID          *string `json:"replaces_id"`
	EventID             int64   `json:"event_id"`
	EventVersion        int     `json:"event_version"`
	EventAction         string  `json:"event_action"`
	ActorCapacity       string  `json:"actor_capacity"`
	ActorAccountID      *string `json:"actor_account_id"`
	EventAt             string  `json:"event_at"`
}

type Vacancy struct {
	DutyID              string  `json:"duty_id"`
	ShiftID             string  `json:"shift_id"`
	Reason              string  `json:"reason"`
	RoleCode            string  `json:"role_code,omitempty"`
	CentreID            string  `json:"centre_id,omitempty"`
	CentreName          string  `json:"centre_name,omitempty"`
	ProgramID           string  `json:"program_id,omitempty"`
	StartsAt            string  `json:"starts_at,omitempty"`
	EndsAt              string  `json:"ends_at,omitempty"`
	SessionInstructorID *string `json:"session_instructor_id,omitempty"`
	DesignationID       *string `json:"designation_id,omitempty"`
}

func allRows[T any](ctx context.Context, c Caller, table string, q url.Values) ([]T, error) {
	var rows []T
	q.Set("limit", "500")
	for offset := 0; ; offset += 500 {
		q.Set("offset", strconv.Itoa(offset))
		var page []T
		if err := c.Get(ctx, "/rest/v1/"+table, q, &page); err != nil {
			return nil, Map(err)
		}
		rows = append(rows, page...)
		if len(page) < 500 {
			break
		}
	}
	return rows, nil
}

func parseFilterTime(raw string, endOfDay bool) (string, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", false
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.UTC().Format(time.RFC3339Nano), true
	}
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		return "", false
	}
	if d, err := time.ParseInLocation(time.DateOnly, s, loc); err == nil {
		if endOfDay {
			d = d.AddDate(0, 0, 1)
		}
		return d.UTC().Format(time.RFC3339Nano), true
	}
	return "", false
}

// MaterialiseShifts materialises shifts, meetings, and duties for local lesson dates.
func MaterialiseShifts(ctx context.Context, c Caller, sessionID string, dates []string) (int, error) {
	if !validID(sessionID) || dates == nil || len(dates) > 120 {
		return 0, ErrInvalid
	}
	cleaned := make([]string, 0, len(dates))
	for _, d := range dates {
		d = strings.TrimSpace(d)
		if _, err := time.Parse("2006-01-02", d); err != nil {
			return 0, ErrInvalid
		}
		cleaned = append(cleaned, d)
	}
	var created int
	if err := c.RPC(ctx, "materialise_shifts", map[string]any{
		"p_session": sessionID,
		"p_dates":   cleaned,
	}, &created); err != nil {
		return 0, Map(err)
	}
	return created, nil
}

// CancelShift cancels a shift and ends any pending or accepted coverage on its duties.
func CancelShift(ctx context.Context, c Caller, shiftID string) error {
	if !validID(shiftID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "cancel_shift", map[string]any{"p_shift": shiftID})
}

// SessionShifts loads visible shifts, meetings, duties, and coverage requests for a session.
func SessionShifts(ctx context.Context, c Caller, sessionID string) (*SessionShiftsResult, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	res := &SessionShiftsResult{
		Shifts:           []Shift{},
		Meetings:         []Meeting{},
		Duties:           []Duty{},
		CoverageRequests: []CoverageRequest{},
		CoverageMeetings: []CoverageMeeting{},
	}
	type classMeta struct {
		ID                  string  `json:"id"`
		SessionInstructorID *string `json:"session_instructor_id"`
		Code                string  `json:"code"`
		Level               string  `json:"level"`
	}
	classRows, err := allRows[classMeta](ctx, c, "classes", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"id,session_instructor_id,code,level"},
		"order":      {"id"},
	})
	if err != nil {
		return nil, err
	}
	if len(classRows) == 0 {
		return res, nil
	}
	classIDs := make([]string, 0, len(classRows))
	sessionInstIDs := map[string]bool{}
	classes := map[string]classMeta{}
	for _, cl := range classRows {
		classIDs = append(classIDs, cl.ID)
		classes[cl.ID] = cl
		if cl.SessionInstructorID != nil {
			sessionInstIDs[*cl.SessionInstructorID] = true
		}
	}

	meetings, err := scheduleRows[Meeting](ctx, c, "meetings", "class_id", classIDs, url.Values{
		"select": {"id,class_id,program_id,centre_id,shift_id,lesson_date,starts_at,ends_at"},
		"order":  {"starts_at,id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	if len(meetings) == 0 {
		return res, nil
	}
	res.Meetings = meetings

	shiftSet := map[string]bool{}
	for i := range meetings {
		m := &meetings[i]
		cl := classes[m.ClassID]
		m.SessionInstructorID = cl.SessionInstructorID
		m.ClassCode = cl.Code
		m.ClassLevel = cl.Level
		shiftSet[m.ShiftID] = true
	}
	shiftIDs := slices.Sorted(uniqueKeys(shiftSet))
	shifts, err := scheduleRows[Shift](ctx, c, "shifts", "id", shiftIDs, url.Values{
		"select": {"id,centre_id,program_id,starts_at,ends_at,cancelled_at,cancelled_by_account_id,created_at"},
		"order":  {"starts_at,id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	shiftActions := map[string]Shift{}
	for ids := range slices.Chunk(shiftIDs, 64) {
		var rows []Shift
		if err := c.RPC(ctx, "coverage_shift_actions", map[string]any{"p_shifts": ids}, &rows); err != nil {
			return nil, Map(err)
		}
		for _, row := range rows {
			shiftActions[row.ID] = row
		}
	}
	for _, shift := range shifts {
		action := shiftActions[shift.ID]
		if shift.CancelledAt == nil && action.CanCancel {
			shift.CanCancel = true
			shift.AffectedSessions = action.AffectedSessions
			shift.AffectedRequests = action.AffectedRequests
		}
		res.Shifts = append(res.Shifts, shift)
	}

	duties, err := scheduleRows[Duty](ctx, c, "duties", "shift_id", shiftIDs, url.Values{
		"select": {"id,shift_id,role_code,session_instructor_id,designation_id,cancelled_at"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}

	hasSupvDuty := false
	for _, d := range duties {
		if d.RoleCode == "supervisor" {
			hasSupvDuty = true
			break
		}
	}
	var sessDesID *string
	haveSess := false
	if hasSupvDuty {
		var sessRows []struct {
			ID                      string  `json:"id"`
			SupervisorDesignationID *string `json:"supervisor_designation_id"`
		}
		if err := c.Get(ctx, "/rest/v1/sessions", url.Values{
			"id":     {"eq." + sessionID},
			"select": {"id,supervisor_designation_id"},
			"limit":  {"1"},
		}, &sessRows); err != nil {
			return nil, Map(err)
		}
		if len(sessRows) > 0 {
			haveSess = true
			sessDesID = sessRows[0].SupervisorDesignationID
		}
	}

	filteredDuties := make([]Duty, 0, len(duties))
	dutyIDs := make([]string, 0, len(duties))
	for _, d := range duties {
		if d.RoleCode == "instructor" {
			if d.SessionInstructorID == nil || !sessionInstIDs[*d.SessionInstructorID] {
				continue
			}
		} else if d.RoleCode == "supervisor" {
			if !haveSess || sessDesID == nil || d.DesignationID == nil || *d.DesignationID != *sessDesID {
				continue
			}
		}
		filteredDuties = append(filteredDuties, d)
		dutyIDs = append(dutyIDs, d.ID)
	}
	res.Duties = filteredDuties
	if len(dutyIDs) == 0 {
		return res, nil
	}

	actions := map[string]Duty{}
	for ids := range slices.Chunk(dutyIDs, 64) {
		var rows []Duty
		if err := c.RPC(ctx, "coverage_duty_actions", map[string]any{"p_duties": ids}, &rows); err != nil {
			return nil, Map(err)
		}
		for _, row := range rows {
			actions[row.ID] = row
		}
	}
	for i := range res.Duties {
		action := actions[res.Duties[i].ID]
		res.Duties[i].CanOffer = action.CanOffer
		res.Duties[i].CanManage = action.CanManage
	}

	reqs, err := scheduleRows[CoverageRequest](ctx, c, "coverage_requests", "duty_id", dutyIDs, url.Values{
		"select": {"id,duty_id,arranger_account_id,substitute_account_id,created_by_account_id,status,version,time_zone,shift_starts_at,shift_ends_at,offered_at,expires_at,accepted_at,access_start,access_end,ended_at,replaces_id"},
		"order":  {"offered_at.desc,id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	if reqs != nil {
		res.CoverageRequests = reqs
	}
	if len(reqs) == 0 {
		return res, nil
	}

	reqIDs := make([]string, 0, len(reqs))
	for _, r := range reqs {
		reqIDs = append(reqIDs, r.ID)
	}
	cms, err := scheduleRows[CoverageMeeting](ctx, c, "coverage_meetings", "request_id", reqIDs, url.Values{
		"select": {"request_id,duty_id,meeting_id,holds"},
		"order":  {"request_id,meeting_id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	if cms != nil {
		res.CoverageMeetings = cms
	}
	return res, nil
}

func coverageFuture(raw string, now time.Time) bool {
	t, err := time.Parse(time.RFC3339Nano, raw)
	return err == nil && now.Before(t)
}

// CoverageMine lists pending offers, active accepted coverage, and arranged coverage for account.
func CoverageMine(ctx context.Context, c Caller, account string) (*CoverageMineResult, error) {
	if !validID(account) {
		return nil, ErrInvalid
	}
	res := &CoverageMineResult{
		Offers:   []CoverageMineItem{},
		Active:   []CoverageMineItem{},
		Arranged: []CoverageMineItem{},
	}
	reqs, err := allRows[CoverageRequest](ctx, c, "coverage_requests", url.Values{
		"select": {"id,duty_id,arranger_account_id,substitute_account_id,created_by_account_id,status,version,time_zone,shift_starts_at,shift_ends_at,offered_at,expires_at,accepted_at,access_start,access_end,ended_at,replaces_id"},
		"order":  {"offered_at.desc,id"},
		"or":     {"(arranger_account_id.eq." + account + ",substitute_account_id.eq." + account + ")"},
	})
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	reqIDs := map[string]bool{}
	dutyIDs := map[string]bool{}
	for _, r := range reqs {
		isOffer := r.Status == "pending" && r.SubstituteAccountID == account && coverageFuture(r.ExpiresAt, now)
		isActive := r.Status == "accepted" && r.SubstituteAccountID == account && r.EndedAt == nil && r.AccessEnd != nil && coverageFuture(*r.AccessEnd, now)
		isArranged := r.ArrangerAccountID == account
		if !isOffer && !isActive && !isArranged {
			continue
		}
		reqIDs[r.ID] = true
		dutyIDs[r.DutyID] = true
	}
	if len(reqIDs) == 0 {
		return res, nil
	}

	duties, err := scheduleRows[Duty](ctx, c, "duties", "id", slices.Sorted(uniqueKeys(dutyIDs)), url.Values{
		"select": {"id,shift_id,role_code,session_instructor_id,designation_id,cancelled_at"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	dutyMap := map[string]Duty{}
	shiftIDs := map[string]bool{}
	for _, d := range duties {
		dutyMap[d.ID] = d
		shiftIDs[d.ShiftID] = true
	}

	shiftMap := map[string]Shift{}
	centreIDs := map[string]bool{}
	programIDs := map[string]bool{}
	if len(shiftIDs) > 0 {
		shifts, err := scheduleRows[Shift](ctx, c, "shifts", "id", slices.Sorted(uniqueKeys(shiftIDs)), url.Values{
			"select": {"id,centre_id,program_id,starts_at,ends_at,cancelled_at"},
			"order":  {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, sh := range shifts {
			shiftMap[sh.ID] = sh
			centreIDs[sh.CentreID] = true
			programIDs[sh.ProgramID] = true
		}
	}

	centreNames := map[string]string{}
	if len(centreIDs) > 0 {
		centres, err := scheduleRows[struct{ ID, Name string }](ctx, c, "centres", "id", slices.Sorted(uniqueKeys(centreIDs)), url.Values{
			"select": {"id,name"},
			"order":  {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, ct := range centres {
			centreNames[ct.ID] = ct.Name
		}
	}

	programNames := map[string]string{}
	if len(programIDs) > 0 {
		progs, err := scheduleRows[struct{ ID, Name string }](ctx, c, "programs", "id", slices.Sorted(uniqueKeys(programIDs)), url.Values{
			"select": {"id,name"},
			"order":  {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, pr := range progs {
			programNames[pr.ID] = pr.Name
		}
	}

	type workRow struct {
		RequestID string                 `json:"request_id"`
		MeetingID string                 `json:"meeting_id"`
		Class     CoverageClassSummary   `json:"class"`
		Session   CoverageSessionSummary `json:"session"`
	}
	workByRequest := map[string][]workRow{}
	for ids := range slices.Chunk(slices.Sorted(uniqueKeys(reqIDs)), 64) {
		var rows []workRow
		if err := c.RPC(ctx, "coverage_work", map[string]any{"p_requests": ids}, &rows); err != nil {
			return nil, Map(err)
		}
		for _, row := range rows {
			workByRequest[row.RequestID] = append(workByRequest[row.RequestID], row)
		}
	}

	buildItem := func(r CoverageRequest, inWindow bool) CoverageMineItem {
		item := CoverageMineItem{
			CoverageRequest: r,
			InWindow:        inWindow,
			MeetingIDs:      []string{},
			Sessions:        []CoverageSessionSummary{},
			Classes:         []CoverageClassSummary{},
		}
		if d, ok := dutyMap[r.DutyID]; ok {
			item.RoleCode = d.RoleCode
			if sh, ok := shiftMap[d.ShiftID]; ok {
				item.CentreID = sh.CentreID
				item.CentreName = centreNames[sh.CentreID]
				item.ProgramID = sh.ProgramID
				item.ProgramName = programNames[sh.ProgramID]
			}
		}
		seenClass := map[string]bool{}
		seenSession := map[string]bool{}
		for _, work := range workByRequest[r.ID] {
			item.MeetingIDs = append(item.MeetingIDs, work.MeetingID)
			if !seenClass[work.Class.ID] {
				seenClass[work.Class.ID] = true
				item.Classes = append(item.Classes, work.Class)
			}
			if !seenSession[work.Session.ID] {
				seenSession[work.Session.ID] = true
				item.Sessions = append(item.Sessions, work.Session)
			}
		}
		slices.SortStableFunc(item.Classes, func(a, b CoverageClassSummary) int {
			if c := strings.Compare(a.StartTime, b.StartTime); c != 0 {
				return c
			}
			return strings.Compare(a.Code, b.Code)
		})
		slices.SortStableFunc(item.Sessions, func(a, b CoverageSessionSummary) int {
			return strings.Compare(a.ID, b.ID)
		})
		return item
	}

	for _, r := range reqs {
		isOffer := r.Status == "pending" && r.SubstituteAccountID == account && coverageFuture(r.ExpiresAt, now)
		isActive := r.Status == "accepted" && r.SubstituteAccountID == account && r.EndedAt == nil && r.AccessEnd != nil && coverageFuture(*r.AccessEnd, now)
		isArranged := r.ArrangerAccountID == account
		if !isOffer && !isActive && !isArranged {
			continue
		}
		inWindow := false
		if isActive && r.AccessStart != nil && r.AccessEnd != nil {
			start, err1 := time.Parse(time.RFC3339Nano, *r.AccessStart)
			end, err2 := time.Parse(time.RFC3339Nano, *r.AccessEnd)
			if err1 == nil && err2 == nil && !now.Before(start) && now.Before(end) {
				inWindow = true
			}
		}
		item := buildItem(r, inWindow)
		if isOffer {
			res.Offers = append(res.Offers, item)
		}
		if isActive {
			res.Active = append(res.Active, item)
		}
		if isArranged {
			res.Arranged = append(res.Arranged, item)
		}
	}
	return res, nil
}

// OfferCoverage creates a pending coverage offer for a duty or subset of meetings.
func OfferCoverage(ctx context.Context, c Caller, dutyID, substituteAccountID string, meetingIDs []string, replacesID *string) (*CoverageRequest, error) {
	if !validID(dutyID) || !validID(substituteAccountID) {
		return nil, ErrInvalid
	}
	var meetingsArg any
	if len(meetingIDs) > 0 {
		for _, mid := range meetingIDs {
			if !validID(mid) {
				return nil, ErrInvalid
			}
		}
		meetingsArg = meetingIDs
	}
	var replacesArg any
	if replacesID != nil && *replacesID != "" {
		if !validID(*replacesID) {
			return nil, ErrInvalid
		}
		replacesArg = *replacesID
	}
	var row CoverageRequest
	if err := c.RPC(ctx, "offer_coverage", map[string]any{
		"p_duty":        dutyID,
		"p_substitute":  substituteAccountID,
		"p_meeting_ids": meetingsArg,
		"p_replaces":    replacesArg,
	}, &row); err != nil {
		return nil, Map(err)
	}
	return &row, nil
}

// ActOnCoverage performs accept, decline, cancel, or revoke with optimistic version check.
func ActOnCoverage(ctx context.Context, c Caller, requestID, action string, expectedVersion int) (*CoverageRequest, error) {
	if !validID(requestID) || expectedVersion < 0 {
		return nil, ErrInvalid
	}
	args := map[string]any{
		"p_request":          requestID,
		"p_expected_version": expectedVersion,
	}
	switch action {
	case "accept":
		var row CoverageRequest
		if err := c.RPC(ctx, "accept_coverage", args, &row); err != nil {
			return nil, Map(err)
		}
		return &row, nil
	case "decline", "cancel", "revoke":
		if err := voidResult(ctx, c, action+"_coverage", args); err != nil {
			return nil, err
		}
		return nil, nil
	default:
		return nil, ErrInvalid
	}
}

// CoverageHistory queries public.coverage_history under caller RLS without roster/participant data.
func CoverageHistory(ctx context.Context, c Caller, programID, centreID, familyID, from, to string) ([]CoverageHistoryRow, error) {
	q := url.Values{
		"select": {"request_id,duty_id,shift_id,role_code,centre_id,program_id,arranger_account_id,substitute_account_id,status,version,time_zone,shift_starts_at,shift_ends_at,expires_at,accepted_at,access_start,access_end,ended_at,replaces_id,event_id,event_version,event_action,actor_capacity,actor_account_id,event_at"},
		"order":  {"event_at.desc,event_id.desc"},
	}
	if strings.TrimSpace(programID) != "" {
		if !validID(programID) {
			return nil, ErrInvalid
		}
		q.Set("program_id", "eq."+programID)
	}
	if strings.TrimSpace(centreID) != "" {
		if !validID(centreID) {
			return nil, ErrInvalid
		}
		q.Set("centre_id", "eq."+centreID)
	}
	if strings.TrimSpace(from) != "" {
		parsed, ok := parseFilterTime(from, false)
		if !ok {
			return nil, ErrInvalid
		}
		q.Add("event_at", "gte."+parsed)
	}
	if strings.TrimSpace(to) != "" {
		parsed, ok := parseFilterTime(to, true)
		if !ok {
			return nil, ErrInvalid
		}
		q.Add("event_at", "lt."+parsed)
	}
	if familyID != "" {
		if !validID(familyID) {
			return nil, ErrInvalid
		}
		type member struct {
			CentreID string `json:"centre_id"`
		}
		members, err := allRows[member](ctx, c, "family_centres", url.Values{
			"select":         {"centre_id"},
			"family_id":      {"eq." + familyID},
			"effective_from": {"lte.now"},
			"or":             {"(effective_to.is.null,effective_to.gt.now)"},
			"order":          {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		centres := map[string]bool{}
		for _, m := range members {
			centres[m.CentreID] = true
		}
		if len(centres) == 0 || (centreID != "" && !centres[centreID]) {
			return []CoverageHistoryRow{}, nil
		}
		if centreID == "" {
			q.Set("centre_id", "in.("+strings.Join(slices.Sorted(uniqueKeys(centres)), ",")+")")
		}
	}
	rows, err := allRows[CoverageHistoryRow](ctx, c, "coverage_history", q)
	if err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []CoverageHistoryRow{}
	}
	return rows, nil
}

type CoverageFamily struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// CoverageFamilies lists the public family names used as history filter options.
func CoverageFamilies(ctx context.Context, c Caller) ([]CoverageFamily, error) {
	rows, err := allRows[CoverageFamily](ctx, c, "families", url.Values{
		"select": {"id,name"},
		"order":  {"name,id"},
	})
	if rows == nil {
		rows = []CoverageFamily{}
	}
	return rows, err
}

// ListVacancies calls list_vacancies and enriches visible shift/duty metadata for overseeing programmers.
func ListVacancies(ctx context.Context, c Caller, programID, from, to string) ([]Vacancy, error) {
	if !validID(programID) {
		return nil, ErrInvalid
	}
	now := time.Now().UTC()
	var parsedFrom, parsedTo string
	if strings.TrimSpace(from) == "" {
		parsedFrom = now.Add(-24 * time.Hour).Format(time.RFC3339Nano)
	} else {
		var ok bool
		parsedFrom, ok = parseFilterTime(from, false)
		if !ok {
			return nil, ErrInvalid
		}
	}
	if strings.TrimSpace(to) == "" {
		parsedTo = now.Add(30 * 24 * time.Hour).Format(time.RFC3339Nano)
	} else {
		var ok bool
		parsedTo, ok = parseFilterTime(to, true)
		if !ok {
			return nil, ErrInvalid
		}
	}

	var rows []Vacancy
	if err := c.RPC(ctx, "list_vacancies", map[string]any{
		"p_program": programID,
		"p_from":    parsedFrom,
		"p_to":      parsedTo,
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return []Vacancy{}, nil
	}

	dutyIDs := make([]string, 0, len(rows))
	shiftSet := map[string]bool{}
	for _, r := range rows {
		dutyIDs = append(dutyIDs, r.DutyID)
		shiftSet[r.ShiftID] = true
	}
	duties, err := scheduleRows[Duty](ctx, c, "duties", "id", dutyIDs, url.Values{
		"select": {"id,shift_id,role_code,session_instructor_id,designation_id,cancelled_at"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	dutyMap := map[string]Duty{}
	for _, d := range duties {
		dutyMap[d.ID] = d
	}

	shifts, err := scheduleRows[Shift](ctx, c, "shifts", "id", slices.Sorted(uniqueKeys(shiftSet)), url.Values{
		"select": {"id,centre_id,program_id,starts_at,ends_at,cancelled_at"},
		"order":  {"id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	shiftMap := map[string]Shift{}
	centreSet := map[string]bool{}
	for _, sh := range shifts {
		shiftMap[sh.ID] = sh
		centreSet[sh.CentreID] = true
	}

	centreNames := map[string]string{}
	if len(centreSet) > 0 {
		centres, err := scheduleRows[struct{ ID, Name string }](ctx, c, "centres", "id", slices.Sorted(uniqueKeys(centreSet)), url.Values{
			"select": {"id,name"},
			"order":  {"id"},
		})
		if err != nil {
			return nil, Map(err)
		}
		for _, ct := range centres {
			centreNames[ct.ID] = ct.Name
		}
	}

	for i := range rows {
		if d, ok := dutyMap[rows[i].DutyID]; ok {
			rows[i].RoleCode = d.RoleCode
			rows[i].SessionInstructorID = d.SessionInstructorID
			rows[i].DesignationID = d.DesignationID
		}
		if sh, ok := shiftMap[rows[i].ShiftID]; ok {
			rows[i].CentreID = sh.CentreID
			rows[i].CentreName = centreNames[sh.CentreID]
			rows[i].ProgramID = sh.ProgramID
			rows[i].StartsAt = sh.StartsAt
			rows[i].EndsAt = sh.EndsAt
		}
	}
	return rows, nil
}
