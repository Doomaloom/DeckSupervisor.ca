package authz

import (
	"context"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

type InstructorClass struct {
	ID           string `json:"id"`
	SessionID    string `json:"session_id"`
	AssignmentID string `json:"assignment_id"`
	Instructor   string `json:"instructor"`
	Code         string `json:"code"`
	Level        string `json:"level"`
	StartTime    string `json:"start_time"`
	EndTime      string `json:"end_time"`
}

type InstructorSession struct {
	ID        string   `json:"id"`
	Day       string   `json:"session_day"`
	Season    *string  `json:"session_season"`
	Year      *int     `json:"session_year"`
	Location  *string  `json:"location"`
	Start     string   `json:"start_date"`
	End       string   `json:"end_date"`
	Weeks     []string `json:"weeks"`
	StartTime string   `json:"session_start_time24"`
	EndTime   string   `json:"session_end_time24"`
}

// Bound the size of PostgREST URLs and page through larger schedules in stable order.
func scheduleRows[T any](ctx context.Context, c Caller, table, column string, ids []string, q url.Values) ([]T, error) {
	var rows []T
	for batch := range slices.Chunk(ids, 64) {
		if len(batch) == 1 {
			q.Set(column, "eq."+batch[0])
		} else {
			q.Set(column, "in.("+strings.Join(batch, ",")+")")
		}
		q.Set("limit", "500")
		for offset := 0; ; offset += 500 {
			q.Set("offset", strconv.Itoa(offset))
			var page []T
			if err := c.Get(ctx, "/rest/v1/"+table, q, &page); err != nil {
				return nil, err
			}
			rows = append(rows, page...)
			if len(page) < 500 {
				break
			}
		}
	}
	return rows, nil
}

// Instructor view is narrower than RLS for callers who also manage a session.
// Intersect active classes with the caller's own active schedule entries and
// unarchived public session fields. Coverage alone is outside this direct-link read.
func linkedSchedule(ctx context.Context, c Caller, account, sid string) ([]InstructorClass, []sessionFields, error) {
	q := url.Values{"select": {"id,session_id,display_name"}, "active": {"eq.true"}, "order": {"id"}}
	if sid != "" {
		q.Set("session_id", "eq."+sid)
	}
	type link struct {
		ID        string
		SessionID string `json:"session_id"`
		Name      string `json:"display_name"`
	}
	links, err := scheduleRows[link](ctx, c, "session_instructors", "account_id", []string{account}, q)
	if err != nil {
		return nil, nil, err
	}
	byID := map[string]link{}
	for _, l := range links {
		byID[l.ID] = l
	}
	type classRow struct {
		InstructorClass
		LinkID string `json:"session_instructor_id"`
	}
	rows, err := scheduleRows[*classRow](ctx, c, "classes", "session_instructor_id", slices.Sorted(maps.Keys(byID)), url.Values{
		"select": {"id,session_id,session_instructor_id,code,level,start_time,end_time"}, "active": {"eq.true"}, "order": {"start_time,id"},
	})
	if err != nil {
		return nil, nil, err
	}
	ids := map[string]bool{}
	classes := []InstructorClass{}
	for _, row := range rows {
		if row == nil {
			return nil, nil, ErrInvalid
		}
		l, found := byID[row.LinkID]
		if !found || l.SessionID != row.SessionID || (sid != "" && sid != row.SessionID) {
			continue
		}
		row.AssignmentID = l.ID
		row.Instructor = l.Name
		ids[row.SessionID] = true
		classes = append(classes, row.InstructorClass)
	}
	sessions, err := scheduleRows[sessionFields](ctx, c, "session_public_fields", "id", slices.Sorted(maps.Keys(ids)), url.Values{
		"select": {"id,centre_id,season,year,weekday,start_date,end_date,start_time,end_time"}, "archived_at": {"is.null"}, "order": {"id"},
	})
	if err != nil {
		return nil, nil, err
	}
	visible := map[string]bool{}
	for _, s := range sessions {
		visible[s.ID] = true
	}
	classes = slices.DeleteFunc(classes, func(cl InstructorClass) bool { return !visible[cl.SessionID] })
	return classes, sessions, nil
}

type sessionFields struct {
	ID        string
	CentreID  string `json:"centre_id"`
	Season    *string
	Year      *int
	Weekday   int
	Start     string `json:"start_date"`
	End       string `json:"end_date"`
	StartTime string `json:"start_time"`
	EndTime   string `json:"end_time"`
}

func InstructorClasses(ctx context.Context, c Caller, account, sid string) ([]InstructorClass, error) {
	sid = strings.ToLower(sid)
	if !validID(sid) {
		return nil, ErrInvalid
	}
	classes, _, err := linkedSchedule(ctx, c, account, sid)
	return classes, err
}

func InstructorSessions(ctx context.Context, c Caller, account string) ([]InstructorSession, error) {
	classes, sessions, err := linkedSchedule(ctx, c, account, "")
	if err != nil {
		return nil, err
	}
	sessionFor := map[string]string{}
	dates := map[string]map[string]bool{}
	for _, cl := range classes {
		sessionFor[cl.ID] = cl.SessionID
		dates[cl.SessionID] = map[string]bool{}
	}
	type meeting struct {
		ClassID string `json:"class_id"`
		Date    string `json:"lesson_date"`
	}
	meetings, err := scheduleRows[meeting](ctx, c, "meetings", "class_id", slices.Sorted(maps.Keys(sessionFor)), url.Values{"select": {"class_id,lesson_date"}, "order": {"class_id,lesson_date"}})
	if err != nil {
		return nil, err
	}
	for _, m := range meetings {
		if sid, found := sessionFor[m.ClassID]; found {
			dates[sid][m.Date] = true
		}
	}
	locations := map[string]*string{}
	for _, s := range sessions {
		locations[s.CentreID] = nil
	}
	centres, err := scheduleRows[struct{ ID, Name string }](ctx, c, "centres", "id", slices.Sorted(maps.Keys(locations)), url.Values{"select": {"id,name"}, "order": {"id"}})
	if err != nil {
		return nil, err
	}
	for _, centre := range centres {
		locations[centre.ID] = &centre.Name
	}
	result := []InstructorSession{}
	for _, s := range sessions {
		weeks, found := dates[s.ID]
		if !found {
			continue
		}
		if s.Weekday < 1 || s.Weekday > 7 {
			return nil, ErrUpstream
		}
		days := slices.Sorted(maps.Keys(weeks))
		if days == nil {
			days = []string{}
		}
		result = append(result, InstructorSession{
			ID: s.ID, Day: time.Weekday(s.Weekday % 7).String(), Season: s.Season, Year: s.Year, Location: locations[s.CentreID],
			Start: s.Start, End: s.End, Weeks: days, StartTime: s.StartTime, EndTime: s.EndTime,
		})
	}
	slices.SortStableFunc(result, func(a, b InstructorSession) int { return strings.Compare(b.Start, a.Start) })
	return result, nil
}
