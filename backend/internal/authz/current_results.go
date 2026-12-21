package authz

import (
	"context"
	"encoding/json"
	"strings"
)

type CurrentResultsRequest struct {
	DatasetID string   `json:"datasetId"`
	ClassIDs  []string `json:"classIds"`
	After     *string  `json:"after,omitempty"`
}

type CurrentResultsPage struct {
	SchemaVersion int               `json:"schemaVersion"`
	Records       []json.RawMessage `json:"records"`
	Conflicts     []json.RawMessage `json:"conflicts"`
	History       []json.RawMessage `json:"history"`
	Next          *string           `json:"next,omitempty"`
}

func resultCursor(s string) bool {
	return len(s) >= 2 && len(s) <= 81 && (s[0] == '0' || s[0] == '1')
}

func (page *CurrentResultsPage) valid(after *string) bool {
	if page == nil || page.SchemaVersion != 1 || page.Records == nil || page.Conflicts == nil || page.History == nil || len(page.History) != 0 {
		return false
	}
	count := len(page.Records) + len(page.Conflicts)
	return count <= 4096 && (page.Next == nil || count > 0 && resultCursor(*page.Next) && (after == nil || *page.Next > *after))
}

func validDataset(id string) bool {
	ds, ok := strings.CutPrefix(id, "decksupervisor:")
	return ok && validID(strings.ToLower(ds))
}

// ReadCurrentResults uses the caller's credentials for each page. The RPC
// checks all classes and the dataset again, including on continuation.
func ReadCurrentResults(ctx context.Context, c Caller, session string, req CurrentResultsRequest) (*CurrentResultsPage, error) {
	if !validID(session) || !validDataset(req.DatasetID) || len(req.ClassIDs) < 1 || len(req.ClassIDs) > 32 ||
		req.After != nil && !resultCursor(*req.After) {
		return nil, ErrInvalid
	}
	seen := make(map[string]bool)
	for _, id := range req.ClassIDs {
		if !validID(id) || seen[id] {
			return nil, ErrInvalid
		}
		seen[id] = true
	}
	var page CurrentResultsPage
	if err := c.RPC(ctx, "read_current_results", map[string]any{
		"p_session": session, "p_dataset": req.DatasetID, "p_classes": req.ClassIDs, "p_after": req.After,
	}, &page); err != nil {
		return nil, Map(err)
	}
	if !page.valid(req.After) {
		return nil, ErrUpstream
	}
	return &page, nil
}

// ResultsPage deliberately has no names, matching keys or grant tokens.
// A session without courses has a valid registry but no records to fetch.
type ResultsPage struct {
	Registry struct {
		SchemaVersion int    `json:"schemaVersion"`
		SessionID     string `json:"sessionId"`
		DatasetID     string `json:"datasetId"`
		Courses       []struct {
			SourceID     string   `json:"sourceId"`
			ClassID      string   `json:"classId"`
			InstructorID string   `json:"instructorId"`
			LessonDates  []string `json:"lessonDates"`
			Swimmers     []struct {
				SourceID     string `json:"sourceId"`
				EnrollmentID string `json:"enrollmentId"`
				Active       bool   `json:"active"`
			} `json:"swimmers"`
		} `json:"courses"`
	} `json:"registry"`
	Current *CurrentResultsPage `json:"current"`
}

func (p *ResultsPage) valid(sessionID string) bool {
	if p == nil || p.Registry.SessionID != sessionID || p.Registry.SchemaVersion != 1 ||
		!validDataset(p.Registry.DatasetID) || p.Registry.Courses == nil {
		return false
	}
	if len(p.Registry.Courses) == 0 {
		return p.Current == nil
	}
	for _, course := range p.Registry.Courses {
		if !validID(course.ClassID) || course.SourceID == "" || course.LessonDates == nil || course.Swimmers == nil {
			return false
		}
	}
	return p.Current.valid(nil)
}
