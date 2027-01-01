package authz

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"cob-aquatics/internal/config"
)

const (
	maxEnrolmentBatch      = 200
	maxMatchKeyRunes       = 256
	maxLevelRunes          = 40
	maxAssignmentTextRunes = 200
	maxCustomGroupClasses  = 20
	maxCustomGroupMembers  = 300
	maxCustomGroupLabel    = 60
	maxPrintBatch          = 200
)

var (
	sha256HexRe    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	classDetailStr = regexp.MustCompile(`^[A-Za-z0-9 +/.-]{1,40}$`)
	sevenDigitsRe  = regexp.MustCompile(`[0-9]{7,}`)
	hhmmRe         = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
)

// RestCaller extends Caller with PostgREST write methods for tables that use
// row-level policies directly (such as request_assignments).
type RestCaller interface {
	Caller
	Post(ctx context.Context, path string, query url.Values, body any, prefer string, out any) error
	Patch(ctx context.Context, path string, query url.Values, body any, prefer string, out any) error
	Delete(ctx context.Context, path string, query url.Values, prefer string, out any) error
}

// MatchInstructor is an active instructor entry for a matched session (no PII/email).
type MatchInstructor struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
}

// MatchClass is one active class in a schedule match response (no PII).
type MatchClass struct {
	ID                  string  `json:"id"`
	Code                string  `json:"code"`
	Level               string  `json:"level"`
	StartTime           string  `json:"start_time"`
	EndTime             string  `json:"end_time"`
	SessionInstructorID *string `json:"session_instructor_id"`
}

// MatchSession is one unarchived session the caller oversees or supervises.
type MatchSession struct {
	Revision    int               `json:"revision"`
	ID          string            `json:"id"`
	ProgramID   string            `json:"program_id"`
	CentreID    string            `json:"centre_id"`
	CentreName  string            `json:"centre_name"`
	TeamID      *string           `json:"team_id"`
	StartDate   *string           `json:"start_date"`
	EndDate     *string           `json:"end_date"`
	Weekday     int               `json:"weekday"`
	StartTime   string            `json:"start_time"`
	EndTime     string            `json:"end_time"`
	Season      *string           `json:"season"`
	Year        *int              `json:"year"`
	TermLabel   string            `json:"term_label"`
	Instructors []MatchInstructor `json:"instructors"`
	Classes     []MatchClass      `json:"classes"`
}

func formatTermLabel(season *string, year *int) string {
	var parts []string
	if season != nil {
		s := strings.TrimSpace(*season)
		if s != "" {
			runes := []rune(s)
			parts = append(parts, string(unicode.ToUpper(runes[0]))+strings.ToLower(string(runes[1:])))
		}
	}
	if year != nil && *year > 0 {
		parts = append(parts, strconv.Itoa(*year))
	}
	return strings.Join(parts, " ")
}

// MatchSessions returns unarchived sessions where the caller is the active
// responsible supervisor or an active overseeing programmer for (program_id, centre_id).
func MatchSessions(ctx context.Context, c Caller, programID, centreID, season string, year *int) ([]MatchSession, error) {
	if (programID != "" && !validID(programID)) || (centreID != "" && !validID(centreID)) {
		return nil, ErrInvalid
	}
	season = strings.TrimSpace(season)
	if utf8.RuneCountInString(season) > maxAssignmentTextRunes {
		return nil, ErrInvalid
	}
	if year != nil && (*year < 1900 || *year > 2200) {
		return nil, ErrInvalid
	}

	auth, err := loadCallerAuthority(ctx, c)
	if err != nil {
		return nil, err
	}

	q := url.Values{
		"select":      {sessionAccessColumns},
		"archived_at": {"is.null"},
		"order":       {"start_date.desc,id"},
	}
	if programID != "" {
		q.Set("program_id", "eq."+programID)
	}
	if centreID != "" {
		q.Set("centre_id", "eq."+centreID)
	}
	if season != "" {
		q.Set("season", "eq."+season)
	}
	if year != nil {
		q.Set("year", "eq."+strconv.Itoa(*year))
	}

	sessRows, err := allRows[sessionRow](ctx, c, "sessions", q)
	if err != nil {
		return nil, err
	}

	permitted := make([]Session, 0, len(sessRows))
	sessionIDs := make([]string, 0, len(sessRows))
	centreSet := map[string]bool{}
	for _, s := range sessRows {
		if s.ArchivedAt != nil {
			continue
		}
		if !auth.responsible(s) && !auth.oversees(s.ProgramID, s.CentreID) {
			continue
		}
		permitted = append(permitted, s.Session)
		sessionIDs = append(sessionIDs, s.ID)
		if s.CentreID != "" {
			centreSet[s.CentreID] = true
		}
	}
	if len(permitted) == 0 {
		return []MatchSession{}, nil
	}

	centreNames := map[string]string{}
	if len(centreSet) > 0 {
		centres, err := scheduleRows[TeamCentre](ctx, c, "centres", "id", slices.Sorted(uniqueKeys(centreSet)), url.Values{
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

	classes, err := scheduleRows[SessionClass](ctx, c, "classes", "session_id", sessionIDs, url.Values{
		"select": {"id,session_id,code,level,session_instructor_id,start_time,end_time,active"},
		"active": {"eq.true"},
		"order":  {"code,id"},
	})
	if err != nil {
		return nil, Map(err)
	}

	type instRow struct {
		ID          string `json:"id"`
		SessionID   string `json:"session_id"`
		DisplayName string `json:"display_name"`
		Active      bool   `json:"active"`
	}
	instructors, err := scheduleRows[instRow](ctx, c, "session_instructors", "session_id", sessionIDs, url.Values{
		"select": {"id,session_id,display_name,active"},
		"active": {"eq.true"},
		"order":  {"position,id"},
	})
	if err != nil {
		return nil, Map(err)
	}

	activeInstBySess := make(map[string]map[string]bool, len(permitted))
	instBySess := make(map[string][]MatchInstructor, len(permitted))
	for _, inst := range instructors {
		if !inst.Active {
			continue
		}
		if activeInstBySess[inst.SessionID] == nil {
			activeInstBySess[inst.SessionID] = map[string]bool{}
		}
		activeInstBySess[inst.SessionID][inst.ID] = true
		instBySess[inst.SessionID] = append(instBySess[inst.SessionID], MatchInstructor{
			ID:          inst.ID,
			DisplayName: inst.DisplayName,
		})
	}

	classesBySess := make(map[string][]MatchClass, len(permitted))
	for _, cl := range classes {
		if !cl.Active {
			continue
		}
		var instID *string
		if cl.SessionInstructorID != "" && activeInstBySess[cl.SessionID][cl.SessionInstructorID] {
			v := cl.SessionInstructorID
			instID = &v
		}
		classesBySess[cl.SessionID] = append(classesBySess[cl.SessionID], MatchClass{
			ID:                  cl.ID,
			Code:                cl.Code,
			Level:               cl.Level,
			StartTime:           cl.StartTime,
			EndTime:             cl.EndTime,
			SessionInstructorID: instID,
		})
	}

	out := make([]MatchSession, 0, len(permitted))
	for _, s := range permitted {
		cls := classesBySess[s.ID]
		if cls == nil {
			cls = []MatchClass{}
		}
		insts := instBySess[s.ID]
		if insts == nil {
			insts = []MatchInstructor{}
		}
		var startDate, endDate *string
		if s.StartDate != "" {
			v := s.StartDate
			startDate = &v
		}
		if s.EndDate != "" {
			v := s.EndDate
			endDate = &v
		}
		out = append(out, MatchSession{
			Revision:    s.Revision,
			ID:          s.ID,
			ProgramID:   s.ProgramID,
			CentreID:    s.CentreID,
			CentreName:  centreNames[s.CentreID],
			TeamID:      s.TeamID,
			StartDate:   startDate,
			EndDate:     endDate,
			Weekday:     s.Weekday,
			StartTime:   s.StartTime,
			EndTime:     s.EndTime,
			Season:      s.Season,
			Year:        s.Year,
			TermLabel:   formatTermLabel(s.Season, s.Year),
			Instructors: insts,
			Classes:     cls,
		})
	}
	return out, nil
}

// RegisteredEnrolment pairs a caller match key with its opaque enrolment UUID.
type RegisteredEnrolment struct {
	MatchKey    string `json:"match_key"`
	EnrolmentID string `json:"enrolment_id"`
}

// EnrolmentReview reports a duplicate client key that needs review.
type EnrolmentReview struct {
	MatchKey string `json:"match_key"`
	Reason   string `json:"reason"`
}

// RegisterEnrolmentsResult is the response of POST /api/classes/{classId}/enrolments.
type RegisterEnrolmentsResult struct {
	Enrolments []RegisteredEnrolment `json:"enrolments"`
	Review     []EnrolmentReview     `json:"review"`
}

// DeriveEnrolmentAliasKey derives the HMAC-SHA256 key from CustomRosterPepper if
// configured, otherwise from SessionSettings.SessionKey with domain prefix "enrolment-alias-v1:".
func DeriveEnrolmentAliasKey(cfg config.Config) ([]byte, error) {
	var raw []byte
	if cfg.CustomRosterPepper != "" {
		raw = []byte(cfg.CustomRosterPepper)
	} else {
		nm, err := cfg.SessionSettings()
		if err != nil || len(nm.SessionKey) == 0 {
			return nil, ErrUnavailable
		}
		raw = nm.SessionKey
	}
	mac := hmac.New(sha256.New, raw)
	mac.Write([]byte("enrolment-alias-v1:"))
	return mac.Sum(nil), nil
}

// ComputeEnrolmentAlias returns the lowercase 64-char hex HMAC-SHA256 over
// sessionID + "\x00" + classID + "\x00" + clientKey.
func ComputeEnrolmentAlias(secret []byte, sessionID, classID, clientKey string) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(sessionID))
	mac.Write([]byte{0})
	mac.Write([]byte(classID))
	mac.Write([]byte{0})
	mac.Write([]byte(clientKey))
	return hex.EncodeToString(mac.Sum(nil))
}

// RegisterEnrolments verifies class visibility under caller RLS, computes keyed
// HMAC aliases, and invokes service_role-only register_enrolments via serviceFn.
func RegisterEnrolments(
	ctx context.Context,
	caller Caller,
	serviceFn func() (Caller, error),
	actorID, classID string,
	matchKeys []string,
	cfg config.Config,
) (*RegisterEnrolmentsResult, error) {
	return resolveEnrolments(ctx, caller, serviceFn, actorID, classID, matchKeys, cfg, false)
}

// MatchEnrolments resolves confirmed registrations without creating aliases.
func MatchEnrolments(
	ctx context.Context,
	caller Caller,
	serviceFn func() (Caller, error),
	actorID, classID string,
	matchKeys []string,
	cfg config.Config,
) (*RegisterEnrolmentsResult, error) {
	return resolveEnrolments(ctx, caller, serviceFn, actorID, classID, matchKeys, cfg, true)
}

func resolveEnrolments(
	ctx context.Context,
	caller Caller,
	serviceFn func() (Caller, error),
	actorID, classID string,
	matchKeys []string,
	cfg config.Config, matchOnly bool,
) (*RegisterEnrolmentsResult, error) {
	if !validID(actorID) || !validID(classID) || len(matchKeys) == 0 || len(matchKeys) > maxEnrolmentBatch {
		return nil, ErrInvalid
	}
	for _, k := range matchKeys {
		if strings.TrimSpace(k) == "" || utf8.RuneCountInString(k) > maxMatchKeyRunes {
			return nil, ErrInvalid
		}
	}

	var classRows []struct {
		ID        string `json:"id"`
		SessionID string `json:"session_id"`
	}
	if err := caller.Get(ctx, "/rest/v1/classes", url.Values{
		"id":     {"eq." + classID},
		"select": {"id,session_id"},
		"limit":  {"1"},
	}, &classRows); err != nil {
		return nil, Map(err)
	}
	if len(classRows) == 0 || !validID(classRows[0].SessionID) {
		return nil, ErrNotAllowed
	}
	sessionID := classRows[0].SessionID

	secret, err := DeriveEnrolmentAliasKey(cfg)
	if err != nil {
		return nil, err
	}

	hashedKeys := make([]string, len(matchKeys))
	keyCounts := make(map[string]int, len(matchKeys))
	for i, k := range matchKeys {
		hashedKeys[i] = ComputeEnrolmentAlias(secret, sessionID, classID, k)
		keyCounts[k]++
	}

	svc, err := serviceFn()
	if err != nil || svc == nil {
		return nil, ErrUnavailable
	}

	var rows []struct {
		MatchKey    string  `json:"match_key"`
		EnrolmentID *string `json:"enrolment_id"`
	}
	rpc := "register_enrolments"
	if matchOnly {
		rpc = "match_enrolments"
	}
	if err := svc.RPC(ctx, rpc, map[string]any{
		"p_actor":      actorID,
		"p_class":      classID,
		"p_match_keys": hashedKeys,
	}, &rows); err != nil {
		return nil, Map(err)
	}

	byHash := make(map[string]*string, len(rows))
	for _, row := range rows {
		byHash[row.MatchKey] = row.EnrolmentID
	}

	res := &RegisterEnrolmentsResult{
		Enrolments: []RegisteredEnrolment{},
		Review:     []EnrolmentReview{},
	}
	for i, clientKey := range matchKeys {
		var enrID *string
		if i < len(rows) && rows[i].MatchKey == hashedKeys[i] {
			enrID = rows[i].EnrolmentID
		} else if v, ok := byHash[hashedKeys[i]]; ok {
			enrID = v
		} else {
			return nil, ErrUpstream
		}
		if enrID != nil && *enrID != "" {
			res.Enrolments = append(res.Enrolments, RegisteredEnrolment{
				MatchKey:    clientKey,
				EnrolmentID: *enrID,
			})
		} else {
			reason := "duplicate_key"
			if matchOnly && keyCounts[clientKey] == 1 {
				reason = "unmatched"
			}
			res.Review = append(res.Review, EnrolmentReview{
				MatchKey: clientKey,
				Reason:   reason,
			})
		}
	}
	return res, nil
}

// ClassLevelEdit is one class-level override in roster_class_level_edits.
type ClassLevelEdit struct {
	ClassID string `json:"class_id"`
	Level   string `json:"level"`
}

// EnrolmentLevelEdit is one student-level override in roster_enrolment_level_edits.
type EnrolmentLevelEdit struct {
	ClassID     string `json:"class_id"`
	EnrolmentID string `json:"enrolment_id"`
	Level       string `json:"level"`
}

// RosterEditsResult holds class and enrolment level edits for a session.
type RosterEditsResult struct {
	Classes    []ClassLevelEdit     `json:"classes"`
	Enrolments []EnrolmentLevelEdit `json:"enrolments"`
}

// RosterEdits reads visible class and enrolment level edits for sessionID under caller RLS.
func RosterEdits(ctx context.Context, c Caller, sessionID string) (*RosterEditsResult, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	classes, err := allRows[ClassLevelEdit](ctx, c, "roster_class_level_edits", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"class_id,level"},
		"order":      {"class_id"},
	})
	if err != nil {
		return nil, err
	}
	if classes == nil {
		classes = []ClassLevelEdit{}
	}

	enrolments, err := allRows[EnrolmentLevelEdit](ctx, c, "roster_enrolment_level_edits", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"class_id,enrolment_id,level"},
		"order":      {"class_id,enrolment_id"},
	})
	if err != nil {
		return nil, err
	}
	if enrolments == nil {
		enrolments = []EnrolmentLevelEdit{}
	}

	return &RosterEditsResult{
		Classes:    classes,
		Enrolments: enrolments,
	}, nil
}

func validLevelText(level string) bool {
	return strings.TrimSpace(level) != "" && utf8.RuneCountInString(level) <= maxLevelRunes
}

// SetClassLevel sets a class-level edit via set_class_level.
func SetClassLevel(ctx context.Context, c Caller, classID, level string) error {
	if !validID(classID) || !validLevelText(level) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "set_class_level", map[string]any{
		"p_class": classID,
		"p_level": level,
	})
}

// SetEnrolmentLevel sets an enrolment-level edit via set_enrolment_level.
func SetEnrolmentLevel(ctx context.Context, c Caller, classID, enrolmentID, level string) error {
	if !validID(classID) || !validID(enrolmentID) || !validLevelText(level) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "set_enrolment_level", map[string]any{
		"p_class":     classID,
		"p_enrolment": enrolmentID,
		"p_level":     level,
	})
}

// ClearClassLevel clears a class's level edit and any enrolment level edits in that class.
func ClearClassLevel(ctx context.Context, c Caller, classID string) error {
	if !validID(classID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "set_class_level", map[string]any{
		"p_class": classID,
		"p_level": nil,
	})
}

// ClearEnrolmentLevel clears a single enrolment level edit.
func ClearEnrolmentLevel(ctx context.Context, c Caller, classID, enrolmentID string) error {
	if !validID(classID) || !validID(enrolmentID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "set_enrolment_level", map[string]any{
		"p_class":     classID,
		"p_enrolment": enrolmentID,
		"p_level":     nil,
	})
}

// PrintUpdate is one pending print update row joined with its class code.
type PrintUpdate struct {
	ClassID   string `json:"class_id"`
	Code      string `json:"code"`
	Revision  string `json:"revision"`
	ChangedAt string `json:"changed_at"`
}

// PrintUpdates lists pending print updates for sessionID by querying classes and print_updates.
func PrintUpdates(ctx context.Context, c Caller, sessionID string) ([]PrintUpdate, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	classRows, err := allRows[struct {
		ID   string `json:"id"`
		Code string `json:"code"`
	}](ctx, c, "classes", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"id,code"},
		"order":      {"code,id"},
	})
	if err != nil {
		return nil, err
	}
	if len(classRows) == 0 {
		return []PrintUpdate{}, nil
	}

	codeByID := make(map[string]string, len(classRows))
	classIDs := make([]string, 0, len(classRows))
	for _, cl := range classRows {
		codeByID[cl.ID] = cl.Code
		classIDs = append(classIDs, cl.ID)
	}

	rawUpdates, err := scheduleRows[struct {
		ClassID   string `json:"class_id"`
		Revision  string `json:"revision"`
		ChangedAt string `json:"changed_at"`
	}](ctx, c, "print_updates", "class_id", classIDs, url.Values{
		"select": {"class_id,revision,changed_at"},
		"order":  {"changed_at.desc,class_id"},
	})
	if err != nil {
		return nil, Map(err)
	}

	out := make([]PrintUpdate, 0, len(rawUpdates))
	for _, u := range rawUpdates {
		code, ok := codeByID[u.ClassID]
		if !ok {
			continue
		}
		out = append(out, PrintUpdate{
			ClassID:   u.ClassID,
			Code:      code,
			Revision:  u.Revision,
			ChangedAt: u.ChangedAt,
		})
	}
	slices.SortStableFunc(out, func(a, b PrintUpdate) int {
		if c := strings.Compare(b.ChangedAt, a.ChangedAt); c != 0 {
			return c
		}
		return strings.Compare(a.ClassID, b.ClassID)
	})
	return out, nil
}

// StrictOpt tracks presence (including null) while enforcing DisallowUnknownFields
// on nested struct values.
type StrictOpt[T any] struct {
	Set bool
	Val *T
}

func (o *StrictOpt[T]) UnmarshalJSON(data []byte) error {
	o.Set = true
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		o.Val = nil
		return nil
	}
	var v T
	d := json.NewDecoder(bytes.NewReader(trimmed))
	d.DisallowUnknownFields()
	if err := d.Decode(&v); err != nil || d.Decode(&struct{}{}) != io.EOF {
		return ErrInvalid
	}
	o.Val = &v
	return nil
}

// ClassDetailsInput is the allow-listed metadata for a printed class sheet header.
type ClassDetailsInput struct {
	Code       Opt[string] `json:"code"`
	Level      Opt[string] `json:"level"`
	Weekday    Opt[int]    `json:"weekday"`
	StartTime  Opt[string] `json:"start_time"`
	EndTime    Opt[string] `json:"end_time"`
	Pool       Opt[string] `json:"pool"`
	Capacity   Opt[int]    `json:"capacity"`
	Registered Opt[int]    `json:"registered"`
	Waitlist   Opt[int]    `json:"waitlist"`
}

// RosterHashClassInput is one class baseline in SyncRosterHashesInput.
type RosterHashClassInput struct {
	ClassID      string                       `json:"class_id"`
	HashVersion  *int                         `json:"hash_version"`
	RosterHash   string                       `json:"roster_hash"`
	ClassDetails StrictOpt[ClassDetailsInput] `json:"class_details"`
}

// SyncRosterHashesInput is the payload for POST /api/sessions/{sessionId}/roster-hashes.
type SyncRosterHashesInput struct {
	IncludeRevisions bool                   `json:"include_revisions"`
	Classes          []RosterHashClassInput `json:"classes"`
	EmptyHash        *string                `json:"empty_hash"`
}

func validDetailLabel(v string) bool {
	return classDetailStr.MatchString(v) && !sevenDigitsRe.MatchString(v)
}

func buildClassDetailsMap(opt StrictOpt[ClassDetailsInput]) (map[string]any, error) {
	out := map[string]any{}
	if !opt.Set {
		return out, nil
	}
	if opt.Val == nil {
		return nil, ErrInvalid
	}
	d := opt.Val
	if d.Code.Set {
		if d.Code.Val == nil || !validDetailLabel(*d.Code.Val) {
			return nil, ErrInvalid
		}
		out["code"] = *d.Code.Val
	}
	if d.Level.Set {
		if d.Level.Val == nil || !validDetailLabel(*d.Level.Val) {
			return nil, ErrInvalid
		}
		out["level"] = *d.Level.Val
	}
	if d.Pool.Set {
		if d.Pool.Val == nil || !validDetailLabel(*d.Pool.Val) {
			return nil, ErrInvalid
		}
		out["pool"] = *d.Pool.Val
	}
	if d.Weekday.Set {
		if d.Weekday.Val == nil || *d.Weekday.Val < 1 || *d.Weekday.Val > 7 {
			return nil, ErrInvalid
		}
		out["weekday"] = *d.Weekday.Val
	}
	if d.StartTime.Set {
		if d.StartTime.Val == nil || !hhmmRe.MatchString(*d.StartTime.Val) {
			return nil, ErrInvalid
		}
		out["start_time"] = *d.StartTime.Val
	}
	if d.EndTime.Set {
		if d.EndTime.Val == nil || !hhmmRe.MatchString(*d.EndTime.Val) {
			return nil, ErrInvalid
		}
		out["end_time"] = *d.EndTime.Val
	}
	if d.Capacity.Set {
		if d.Capacity.Val == nil || *d.Capacity.Val < 0 || *d.Capacity.Val > 9999 {
			return nil, ErrInvalid
		}
		out["capacity"] = *d.Capacity.Val
	}
	if d.Registered.Set {
		if d.Registered.Val == nil || *d.Registered.Val < 0 || *d.Registered.Val > 9999 {
			return nil, ErrInvalid
		}
		out["registered"] = *d.Registered.Val
	}
	if d.Waitlist.Set {
		if d.Waitlist.Val == nil || *d.Waitlist.Val < 0 || *d.Waitlist.Val > 9999 {
			return nil, ErrInvalid
		}
		out["waitlist"] = *d.Waitlist.Val
	}
	return out, nil
}

// SyncRosterHashes validates allow-listed class details and calls sync_print_baselines.
func SyncRosterHashes(ctx context.Context, c Caller, sessionID string, in SyncRosterHashesInput) error {
	args, err := printBaselineArgs(sessionID, in)
	if err != nil {
		return err
	}
	return voidResult(ctx, c, "sync_print_baselines", args)
}

func printBaselineArgs(sessionID string, in SyncRosterHashesInput) (map[string]any, error) {
	if !validID(sessionID) || in.Classes == nil || len(in.Classes) > maxPrintBatch {
		return nil, ErrInvalid
	}
	if in.EmptyHash != nil && *in.EmptyHash != "" && !sha256HexRe.MatchString(*in.EmptyHash) {
		return nil, ErrInvalid
	}
	seen := make(map[string]bool, len(in.Classes))
	entries := make([]map[string]any, 0, len(in.Classes))
	for _, cl := range in.Classes {
		if !validID(cl.ClassID) || seen[cl.ClassID] ||
			cl.HashVersion == nil || *cl.HashVersion < 1 || *cl.HashVersion > 9999 ||
			!sha256HexRe.MatchString(cl.RosterHash) {
			return nil, ErrInvalid
		}
		seen[cl.ClassID] = true
		det, err := buildClassDetailsMap(cl.ClassDetails)
		if err != nil {
			return nil, err
		}
		entries = append(entries, map[string]any{
			"class_id":      cl.ClassID,
			"hash_version":  *cl.HashVersion,
			"roster_hash":   cl.RosterHash,
			"class_details": det,
		})
	}
	args := map[string]any{
		"p_session": sessionID,
		"p_classes": entries,
	}
	if in.EmptyHash != nil && *in.EmptyHash != "" {
		args["p_empty_hash"] = *in.EmptyHash
	}
	return args, nil
}

// MatchingPrintRevisions binds only the uploaded classes to their pending revisions.
// Another upload can commit after sync. Read digest and revision together so a
// replacement with different content never certifies this device's snapshot.
func MatchingPrintRevisions(ctx context.Context, c Caller, classes []RosterHashClassInput) (map[string]string, error) {
	ids := make([]string, 0, len(classes))
	hashes := make(map[string]string, len(classes))
	for _, cl := range classes {
		ids = append(ids, cl.ClassID)
		hashes[cl.ClassID] = cl.RosterHash
	}
	rows, err := scheduleRows[struct {
		ClassID  string `json:"class_id"`
		Revision string `json:"revision"`
		Hash     string `json:"roster_hash"`
	}](ctx, c, "print_updates", "class_id", ids, url.Values{
		"select": {"class_id,revision,roster_hash"},
		"order":  {"class_id"},
	})
	if err != nil {
		return nil, Map(err)
	}
	revisions := make(map[string]string)
	for _, row := range rows {
		if hash, ok := hashes[row.ClassID]; ok && hash == row.Hash {
			revisions[row.ClassID] = row.Revision
		}
	}
	return revisions, nil
}

// PrintUpdateResolveItem identifies one print update revision to mark resolved.
type PrintUpdateResolveItem struct {
	ClassID  string `json:"class_id"`
	Revision string `json:"revision"`
}

// ResolvePrintUpdates calls resolve_print_updates for sessionID.
func ResolvePrintUpdates(ctx context.Context, c Caller, sessionID string, updates []PrintUpdateResolveItem) error {
	if !validID(sessionID) || updates == nil || len(updates) > maxPrintBatch {
		return ErrInvalid
	}
	payload := make([]map[string]any, 0, len(updates))
	for _, u := range updates {
		if !validID(u.ClassID) || !validID(u.Revision) {
			return ErrInvalid
		}
		payload = append(payload, map[string]any{
			"class_id": u.ClassID,
			"revision": u.Revision,
		})
	}
	return voidResult(ctx, c, "resolve_print_updates", map[string]any{
		"p_session": sessionID,
		"p_updates": payload,
	})
}

// CustomRosterGroup is one caller-owned custom roster group with its class and enrolment IDs.
type CustomRosterGroup struct {
	ID                  string   `json:"id"`
	SessionID           string   `json:"session_id"`
	Label               string   `json:"label"`
	Weekday             *int     `json:"weekday"`
	SessionInstructorID *string  `json:"session_instructor_id"`
	ClassIDs            []string `json:"class_ids"`
	EnrolmentIDs        []string `json:"enrolment_ids"`
	Revision            int      `json:"revision"`
}

// SaveCustomRosterInput is the payload for POST /api/custom-rosters.
type SaveCustomRosterInput struct {
	ID                  string   `json:"id"`
	SessionID           string   `json:"session_id"`
	Label               string   `json:"label"`
	Weekday             *int     `json:"weekday"`
	SessionInstructorID *string  `json:"session_instructor_id"`
	ClassIDs            []string `json:"class_ids"`
	EnrolmentIDs        []string `json:"enrolment_ids"`
	ExpectedRevision    *int     `json:"expected_revision"`
}

// CustomRosters lists custom roster groups owned by accountID for sessionID.
func CustomRosters(ctx context.Context, c Caller, accountID, sessionID string) ([]CustomRosterGroup, error) {
	if !validID(accountID) || !validID(sessionID) {
		return nil, ErrInvalid
	}
	type groupRow struct {
		ID                  string  `json:"id"`
		SessionID           string  `json:"session_id"`
		OwnerAccountID      string  `json:"owner_account_id"`
		Label               string  `json:"label"`
		Weekday             *int    `json:"weekday"`
		SessionInstructorID *string `json:"session_instructor_id"`
		Revision            int     `json:"revision"`
	}
	rawGroups, err := allRows[groupRow](ctx, c, "custom_roster_groups", url.Values{
		"session_id":       {"eq." + sessionID},
		"owner_account_id": {"eq." + accountID},
		"select":           {"id,session_id,owner_account_id,label,weekday,session_instructor_id,revision"},
		"order":            {"created_at,id"},
	})
	if err != nil {
		return nil, err
	}

	groups := make([]CustomRosterGroup, 0, len(rawGroups))
	indexByID := make(map[string]int, len(rawGroups))
	for _, g := range rawGroups {
		if g.OwnerAccountID != accountID {
			continue
		}
		indexByID[g.ID] = len(groups)
		groups = append(groups, CustomRosterGroup{
			ID:                  g.ID,
			SessionID:           g.SessionID,
			Label:               g.Label,
			Weekday:             g.Weekday,
			SessionInstructorID: g.SessionInstructorID,
			ClassIDs:            []string{},
			EnrolmentIDs:        []string{},
			Revision:            g.Revision,
		})
	}
	if len(groups) == 0 {
		return groups, nil
	}

	groupClasses, err := allRows[struct {
		GroupID string `json:"group_id"`
		ClassID string `json:"class_id"`
	}](ctx, c, "custom_roster_group_classes", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"group_id,class_id"},
		"order":      {"group_id,class_id"},
	})
	if err != nil {
		return nil, err
	}
	for _, gc := range groupClasses {
		if idx, ok := indexByID[gc.GroupID]; ok {
			groups[idx].ClassIDs = append(groups[idx].ClassIDs, gc.ClassID)
		}
	}

	groupMembers, err := allRows[struct {
		GroupID     string `json:"group_id"`
		EnrolmentID string `json:"enrolment_id"`
	}](ctx, c, "custom_roster_members", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {"group_id,enrolment_id"},
		"order":      {"group_id,enrolment_id"},
	})
	if err != nil {
		return nil, err
	}
	for _, gm := range groupMembers {
		if idx, ok := indexByID[gm.GroupID]; ok {
			groups[idx].EnrolmentIDs = append(groups[idx].EnrolmentIDs, gm.EnrolmentID)
		}
	}

	return groups, nil
}

// SaveCustomRoster validates and saves a custom roster group, then reads it back.
func SaveCustomRoster(ctx context.Context, c Caller, accountID string, in SaveCustomRosterInput) (*CustomRosterGroup, error) {
	if !validID(accountID) || !validID(in.ID) || !validID(in.SessionID) ||
		strings.TrimSpace(in.Label) == "" || utf8.RuneCountInString(in.Label) > maxCustomGroupLabel ||
		(in.Weekday != nil && (*in.Weekday < 1 || *in.Weekday > 7)) ||
		in.ClassIDs == nil || len(in.ClassIDs) == 0 || len(in.ClassIDs) > maxCustomGroupClasses ||
		in.EnrolmentIDs == nil || len(in.EnrolmentIDs) > maxCustomGroupMembers ||
		in.ExpectedRevision == nil || *in.ExpectedRevision < 0 {
		return nil, ErrInvalid
	}
	seenClass := make(map[string]bool, len(in.ClassIDs))
	for _, cid := range in.ClassIDs {
		if !validID(cid) || seenClass[cid] {
			return nil, ErrInvalid
		}
		seenClass[cid] = true
	}
	seenEnr := make(map[string]bool, len(in.EnrolmentIDs))
	for _, eid := range in.EnrolmentIDs {
		if !validID(eid) || seenEnr[eid] {
			return nil, ErrInvalid
		}
		seenEnr[eid] = true
	}
	var instArg any
	if in.SessionInstructorID != nil && *in.SessionInstructorID != "" {
		if !validID(*in.SessionInstructorID) {
			return nil, ErrInvalid
		}
		instArg = *in.SessionInstructorID
	}
	var weekdayArg any
	if in.Weekday != nil {
		weekdayArg = *in.Weekday
	}

	var savedID string
	if err := c.RPC(ctx, "save_custom_roster_group", map[string]any{
		"p_group":              in.ID,
		"p_session":            in.SessionID,
		"p_label":              in.Label,
		"p_weekday":            weekdayArg,
		"p_class_ids":          in.ClassIDs,
		"p_enrolment_ids":      in.EnrolmentIDs,
		"p_expected_revision":  *in.ExpectedRevision,
		"p_session_instructor": instArg,
	}, &savedID); err != nil {
		return nil, Map(err)
	}

	var rows []CustomRosterGroup
	if err := c.Get(ctx, "/rest/v1/custom_roster_groups", url.Values{
		"id":         {"eq." + in.ID},
		"session_id": {"eq." + in.SessionID},
		"select":     {"id,session_id,label,weekday,session_instructor_id,revision"},
		"limit":      {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	group := rows[0]
	group.ClassIDs = []string{}
	group.EnrolmentIDs = []string{}

	clsRows, err := allRows[struct {
		ClassID string `json:"class_id"`
	}](ctx, c, "custom_roster_group_classes", url.Values{
		"group_id": {"eq." + in.ID},
		"select":   {"class_id"},
		"order":    {"class_id"},
	})
	if err != nil {
		return nil, err
	}
	for _, r := range clsRows {
		group.ClassIDs = append(group.ClassIDs, r.ClassID)
	}

	memRows, err := allRows[struct {
		EnrolmentID string `json:"enrolment_id"`
	}](ctx, c, "custom_roster_members", url.Values{
		"group_id": {"eq." + in.ID},
		"select":   {"enrolment_id"},
		"order":    {"enrolment_id"},
	})
	if err != nil {
		return nil, err
	}
	for _, r := range memRows {
		group.EnrolmentIDs = append(group.EnrolmentIDs, r.EnrolmentID)
	}

	return &group, nil
}

// DeleteCustomRoster deletes a custom roster group with optimistic concurrency check.
func DeleteCustomRoster(ctx context.Context, c Caller, groupID string, expectedRevision int) error {
	if !validID(groupID) || expectedRevision < 0 {
		return ErrInvalid
	}
	return voidResult(ctx, c, "delete_custom_roster_group", map[string]any{
		"p_group":             groupID,
		"p_expected_revision": expectedRevision,
	})
}

// Optional for historical assignments and manual entries without a CSV.
// All three fields travel together so partial updates never mix schedules.
type AssignmentTime struct {
	Weekday   *int   `json:"weekday,omitempty"`
	StartTime string `json:"start_time,omitempty"`
	EndTime   string `json:"end_time,omitempty"`
}

func (a AssignmentTime) valid() bool {
	if a.Weekday == nil {
		return a.StartTime == "" && a.EndTime == ""
	}
	parse := func(value string) (time.Time, error) {
		if len(value) == 5 {
			value += ":00"
		}
		return time.Parse("15:04:05", value)
	}
	start, e1 := parse(a.StartTime)
	end, e2 := parse(a.EndTime)
	return *a.Weekday >= 1 && *a.Weekday <= 7 && e1 == nil && e2 == nil && start.Before(end)
}

func (a AssignmentTime) addTo(fields map[string]any) {
	if a.Weekday != nil {
		fields["weekday"], fields["start_time"], fields["end_time"] = *a.Weekday, a.StartTime, a.EndTime
	}
}

// RequestAssignment is one row in public.request_assignments.
type RequestAssignment struct {
	AssignmentTime
	ID                 string `json:"id"`
	ProgramID          string `json:"program_id"`
	CentreID           string `json:"centre_id"`
	EventID            string `json:"event_id"`
	Term               string `json:"term"`
	InstructorLabel    string `json:"instructor_label"`
	CreatedByAccountID string `json:"created_by_account_id"`
	CreatedAt          string `json:"created_at"`
	UpdatedAt          string `json:"updated_at"`
}

// CreateRequestAssignmentInput is the payload for POST /api/request-assignments.
type CreateRequestAssignmentInput struct {
	AssignmentTime
	ProgramID       string `json:"program_id"`
	CentreID        string `json:"centre_id"`
	EventID         string `json:"event_id"`
	Term            string `json:"term"`
	InstructorLabel string `json:"instructor_label"`
}

// UpdateRequestAssignmentInput is the payload for PATCH /api/request-assignments/{id}.
type UpdateRequestAssignmentInput struct {
	AssignmentTime
	ExpectedUpdatedAt string      `json:"expected_updated_at"`
	InstructorLabel   Opt[string] `json:"instructor_label"`
	Term              Opt[string] `json:"term"`
	EventID           Opt[string] `json:"event_id"`
}

func validAssignmentLabel(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= maxAssignmentTextRunes
}

// RequestAssignments lists visible request assignments filtered by optional program, centre, and term.
func RequestAssignments(ctx context.Context, c Caller, programID, centreID, term string) ([]RequestAssignment, error) {
	if (programID != "" && !validID(programID)) || (centreID != "" && !validID(centreID)) {
		return nil, ErrInvalid
	}
	term = strings.TrimSpace(term)
	if utf8.RuneCountInString(term) > maxAssignmentTextRunes {
		return nil, ErrInvalid
	}
	q := url.Values{
		"select": {"*"},
		"order":  {"created_at.desc,id"},
	}
	if programID != "" {
		q.Set("program_id", "eq."+programID)
	}
	if centreID != "" {
		q.Set("centre_id", "eq."+centreID)
	}
	if term != "" {
		q.Set("term", "eq."+term)
	}
	rows, err := allRows[RequestAssignment](ctx, c, "request_assignments", q)
	if err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []RequestAssignment{}
	}
	return rows, nil
}

func (in CreateRequestAssignmentInput) valid() bool {
	return validID(in.ProgramID) && validID(in.CentreID) && validAssignmentLabel(in.EventID) &&
		validAssignmentLabel(in.Term) && validAssignmentLabel(in.InstructorLabel) && in.AssignmentTime.valid()
}

// CreateRequestAssignment inserts a request assignment under caller RLS.
func CreateRequestAssignment(ctx context.Context, c RestCaller, accountID string, in CreateRequestAssignmentInput) (*RequestAssignment, error) {
	if !validID(accountID) || !in.valid() {
		return nil, ErrInvalid
	}
	var rows []RequestAssignment
	fields := map[string]any{
		"program_id":            in.ProgramID,
		"centre_id":             in.CentreID,
		"event_id":              in.EventID,
		"term":                  in.Term,
		"instructor_label":      in.InstructorLabel,
		"created_by_account_id": accountID,
	}
	in.AssignmentTime.addTo(fields)
	if err := c.Post(ctx, "/rest/v1/request_assignments", nil, fields, "return=representation", &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotAllowed
	}
	return &rows[0], nil
}

// Match the exact loaded timestamp in the mutation itself. A stale lock and
// an inaccessible lock deliberately have the same empty response under RLS.
func assignmentVersion(id, updatedAt string) (url.Values, error) {
	if _, err := time.Parse(time.RFC3339Nano, updatedAt); err != nil || !validID(id) {
		return nil, ErrInvalid
	}
	return url.Values{"id": {"eq." + id}, "updated_at": {"eq." + updatedAt}}, nil
}

// UpdateRequestAssignment updates a request assignment under caller RLS (empty result -> ErrNotAllowed).
func UpdateRequestAssignment(ctx context.Context, c RestCaller, id string, in UpdateRequestAssignmentInput) (*RequestAssignment, error) {
	version, err := assignmentVersion(id, in.ExpectedUpdatedAt)
	if err != nil || !in.AssignmentTime.valid() || (!in.InstructorLabel.Set && !in.Term.Set && !in.EventID.Set && in.Weekday == nil) {
		return nil, ErrInvalid
	}
	patch := map[string]any{}
	in.AssignmentTime.addTo(patch)
	if in.InstructorLabel.Set {
		if in.InstructorLabel.Val == nil || !validAssignmentLabel(*in.InstructorLabel.Val) {
			return nil, ErrInvalid
		}
		patch["instructor_label"] = *in.InstructorLabel.Val
	}
	if in.Term.Set {
		if in.Term.Val == nil || !validAssignmentLabel(*in.Term.Val) {
			return nil, ErrInvalid
		}
		patch["term"] = *in.Term.Val
	}
	if in.EventID.Set {
		if in.EventID.Val == nil || !validAssignmentLabel(*in.EventID.Val) {
			return nil, ErrInvalid
		}
		patch["event_id"] = *in.EventID.Val
	}
	var rows []RequestAssignment
	if err := c.Patch(ctx, "/rest/v1/request_assignments", version, patch, "return=representation", &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotAllowed
	}
	return &rows[0], nil
}

// DeleteRequestAssignment deletes a request assignment under caller RLS (empty result -> ErrNotAllowed).
func DeleteRequestAssignment(ctx context.Context, c RestCaller, id, updatedAt string) error {
	version, err := assignmentVersion(id, updatedAt)
	if err != nil {
		return err
	}
	var rows []struct {
		ID string `json:"id"`
	}
	if err := c.Delete(ctx, "/rest/v1/request_assignments", version, "return=representation", &rows); err != nil {
		return Map(err)
	}
	if len(rows) == 0 {
		return ErrNotAllowed
	}
	return nil
}
