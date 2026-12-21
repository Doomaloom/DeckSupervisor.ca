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

// ReadCurrentResults uses the caller's credentials for each page. The RPC
// checks all classes and the dataset again, including on continuation.
func ReadCurrentResults(ctx context.Context, c Caller, session string, req CurrentResultsRequest) (*CurrentResultsPage, error) {
	ds, ok := strings.CutPrefix(req.DatasetID, "decksupervisor:")
	if !validID(session) || !ok || !validID(strings.ToLower(ds)) || len(req.ClassIDs) < 1 || len(req.ClassIDs) > 32 ||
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
	count := len(page.Records) + len(page.Conflicts)
	if page.SchemaVersion != 1 || page.Records == nil || page.Conflicts == nil || page.History == nil || len(page.History) != 0 ||
		count > 4096 || page.Next != nil && (count == 0 || !resultCursor(*page.Next) || req.After != nil && *page.Next <= *req.After) {
		return nil, ErrUpstream
	}
	return &page, nil
}
