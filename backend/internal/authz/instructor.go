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
	FinalLessonEnd string   `json:"finalLessonEnd,omitempty"`
	ID             string   `json:"id"`
	Day            string   `json:"session_day"`
	Season         *string  `json:"session_season"`
	Year           *int     `json:"session_year"`
	Location       *string  `json:"location"`
	Start          string   `json:"start_date"`
	End            string   `json:"end_date"`
	Weeks          []string `json:"weeks"`
	StartTime      string   `json:"session_start_time24"`
	EndTime        string   `json:"session_end_time24"`
	WindowEnd      *string  `json:"windowEnd,omitempty"`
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
// accepted, in-window instructor coverage, bounded by unarchived public session fields.
func linkedSchedule(ctx context.Context, c Caller, account, sid string) ([]InstructorClass, []sessionFields, map[string]string, error) {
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
		return nil, nil, nil, err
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
		return nil, nil, nil, err
	}
	ids := map[string]bool{}
	classSeen := map[string]bool{}
	classes := []InstructorClass{}
	for _, row := range rows {
		if row == nil {
			return nil, nil, nil, ErrInvalid
		}
		l, found := byID[row.LinkID]
		if !found || l.SessionID != row.SessionID || (sid != "" && sid != row.SessionID) {
			continue
		}
		row.AssignmentID = l.ID
		row.Instructor = l.Name
		ids[row.SessionID] = true
		classSeen[row.ID] = true
		classes = append(classes, row.InstructorClass)
	}

	coveredWindowEnd := map[string]string{}
	type covReqRow struct {
		ID          string `json:"id"`
		DutyID      string `json:"duty_id"`
		AccessStart string `json:"access_start"`
		AccessEnd   string `json:"access_end"`
	}
	covReqs, err := scheduleRows[covReqRow](ctx, c, "coverage_requests", "substitute_account_id", []string{account}, url.Values{
		"select":   {"id,duty_id,access_start,access_end"},
		"status":   {"eq.accepted"},
		"ended_at": {"is.null"},
		"order":    {"access_end.desc,id"},
	})
	if err != nil {
		return nil, nil, nil, err
	}
	now := time.Now().UTC()
	type activeReq struct {
		dutyID string
		end    time.Time
	}
	activeReqs := map[string]activeReq{}
	dutyIDSet := map[string]bool{}
	for _, r := range covReqs {
		start, err1 := time.Parse(time.RFC3339Nano, r.AccessStart)
		end, err2 := time.Parse(time.RFC3339Nano, r.AccessEnd)
		if err1 != nil || err2 != nil {
			continue
		}
		if !now.Before(start) && now.Before(end) {
			activeReqs[r.ID] = activeReq{dutyID: r.DutyID, end: end}
			dutyIDSet[r.DutyID] = true
		}
	}
	if len(dutyIDSet) > 0 {
		type dutyRow struct {
			ID string `json:"id"`
		}
		instDuties, err := scheduleRows[dutyRow](ctx, c, "duties", "id", slices.Sorted(maps.Keys(dutyIDSet)), url.Values{
			"select":       {"id"},
			"role_code":    {"eq.instructor"},
			"cancelled_at": {"is.null"},
			"order":        {"id"},
		})
		if err != nil {
			return nil, nil, nil, err
		}
		allowedDuties := map[string]bool{}
		for _, d := range instDuties {
			allowedDuties[d.ID] = true
		}
		var instReqIDs []string
		for reqID, ar := range activeReqs {
			if allowedDuties[ar.dutyID] {
				instReqIDs = append(instReqIDs, reqID)
			}
		}
		slices.Sort(instReqIDs)
		if len(instReqIDs) > 0 {
			type cmRow struct {
				RequestID string `json:"request_id"`
				MeetingID string `json:"meeting_id"`
			}
			cmRows, err := scheduleRows[cmRow](ctx, c, "coverage_meetings", "request_id", instReqIDs, url.Values{
				"select": {"request_id,meeting_id"},
				"holds":  {"eq.true"},
				"order":  {"request_id,meeting_id"},
			})
			if err != nil {
				return nil, nil, nil, err
			}
			meetingToReqs := map[string][]string{}
			for _, cm := range cmRows {
				meetingToReqs[cm.MeetingID] = append(meetingToReqs[cm.MeetingID], cm.RequestID)
			}
			if len(meetingToReqs) > 0 {
				type mtRow struct {
					ID      string `json:"id"`
					ClassID string `json:"class_id"`
				}
				mtRows, err := scheduleRows[mtRow](ctx, c, "meetings", "id", slices.Sorted(maps.Keys(meetingToReqs)), url.Values{
					"select": {"id,class_id"},
					"order":  {"id"},
				})
				if err != nil {
					return nil, nil, nil, err
				}
				classToMeetings := map[string][]string{}
				for _, mt := range mtRows {
					classToMeetings[mt.ClassID] = append(classToMeetings[mt.ClassID], mt.ID)
				}
				if len(classToMeetings) > 0 {
					cq := url.Values{
						"select": {"id,session_id,session_instructor_id,code,level,start_time,end_time"},
						"active": {"eq.true"},
						"order":  {"start_time,id"},
					}
					if sid != "" {
						cq.Set("session_id", "eq."+sid)
					}
					covClasses, err := scheduleRows[*classRow](ctx, c, "classes", "id", slices.Sorted(maps.Keys(classToMeetings)), cq)
					if err != nil {
						return nil, nil, nil, err
					}
					firstEnd := map[string]time.Time{}
					for _, row := range covClasses {
						if row == nil {
							return nil, nil, nil, ErrInvalid
						}
						if sid != "" && sid != row.SessionID {
							continue
						}
						if !classSeen[row.ID] {
							classSeen[row.ID] = true
							row.AssignmentID = row.LinkID
							if l, found := byID[row.LinkID]; found && l.SessionID == row.SessionID {
								row.Instructor = l.Name
							}
							ids[row.SessionID] = true
							classes = append(classes, row.InstructorClass)
						}
						if link, linked := byID[row.LinkID]; linked && link.SessionID == row.SessionID {
							continue
						}
						for _, mtID := range classToMeetings[row.ID] {
							for _, reqID := range meetingToReqs[mtID] {
								ar := activeReqs[reqID]
								if prev, ok := firstEnd[row.SessionID]; !ok || ar.end.Before(prev) {
									firstEnd[row.SessionID] = ar.end
								}
							}
						}
					}
					for sessID, end := range firstEnd {
						coveredWindowEnd[sessID] = end.UTC().Format(time.RFC3339Nano)
					}
				}
			}
		}
	}

	sessions, err := scheduleRows[sessionFields](ctx, c, "session_public_fields", "id", slices.Sorted(maps.Keys(ids)), url.Values{
		"select": {"id,centre_id,season,year,weekday,start_date,end_date,start_time,end_time,final_lesson_end"}, "archived_at": {"is.null"}, "order": {"id"},
	})
	if err != nil {
		return nil, nil, nil, err
	}
	visible := map[string]bool{}
	for _, s := range sessions {
		visible[s.ID] = true
	}
	classes = slices.DeleteFunc(classes, func(cl InstructorClass) bool { return !visible[cl.SessionID] })
	slices.SortStableFunc(classes, func(a, b InstructorClass) int {
		if c := strings.Compare(a.StartTime, b.StartTime); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
	return classes, sessions, coveredWindowEnd, nil
}

type sessionFields struct {
	FinalLessonEnd string `json:"final_lesson_end"`
	ID             string
	CentreID       string `json:"centre_id"`
	Season         *string
	Year           *int
	Weekday        int
	Start          string `json:"start_date"`
	End            string `json:"end_date"`
	StartTime      string `json:"start_time"`
	EndTime        string `json:"end_time"`
}

func InstructorClasses(ctx context.Context, c Caller, account, sid string) ([]InstructorClass, error) {
	sid = strings.ToLower(sid)
	if !validID(sid) {
		return nil, ErrInvalid
	}
	classes, _, _, err := linkedSchedule(ctx, c, account, sid)
	return classes, err
}

func InstructorSessions(ctx context.Context, c Caller, account string) ([]InstructorSession, error) {
	classes, sessions, coveredWindowEnd, err := linkedSchedule(ctx, c, account, "")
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
		var winEnd *string
		if raw, ok := coveredWindowEnd[s.ID]; ok {
			winEnd = &raw
		}
		result = append(result, InstructorSession{
			FinalLessonEnd: s.FinalLessonEnd,
			ID:             s.ID, Day: time.Weekday(s.Weekday % 7).String(), Season: s.Season, Year: s.Year, Location: locations[s.CentreID],
			Start: s.Start, End: s.End, Weeks: days, StartTime: s.StartTime, EndTime: s.EndTime, WindowEnd: winEnd,
		})
	}
	slices.SortStableFunc(result, func(a, b InstructorSession) int { return strings.Compare(b.Start, a.Start) })
	return result, nil
}
