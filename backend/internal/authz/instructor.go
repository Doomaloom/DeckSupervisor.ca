package authz

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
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

type InstructorSchedule struct {
	Sessions []InstructorSession `json:"sessions"`
	Classes  []InstructorClass   `json:"classes"`
}

// ReadInstructorSchedule uses the caller's identity and the database clock for
// both parts of the read. A selected session never widens the instructor scope.
func ReadInstructorSchedule(ctx context.Context, c Caller, session string, includeSessions bool) (InstructorSchedule, error) {
	var result InstructorSchedule
	var selected any
	if session != "" || !includeSessions {
		session = strings.ToLower(session)
		if !validID(session) {
			return result, ErrInvalid
		}
		selected = session
	}
	if err := c.RPC(ctx, "my_instructor_schedule", map[string]any{
		"p_session": selected, "p_include_sessions": includeSessions,
	}, &result); err != nil {
		return InstructorSchedule{}, Map(err)
	}
	if result.Sessions == nil || result.Classes == nil {
		return InstructorSchedule{}, ErrUpstream
	}
	for _, row := range result.Classes {
		if row.ID == "" || row.SessionID != session || session == "" {
			return InstructorSchedule{}, ErrUpstream
		}
	}
	return result, nil
}
