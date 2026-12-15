package authz

import (
	"context"
	"encoding/json"
)

type ReportCardCount struct {
	SessionInstructorID string `json:"sessionInstructorId"`
	Count               *int   `json:"count"`
}
type ReportCardCountsInput struct {
	ExpectedRevision *int              `json:"expectedRevision"`
	Counts           []ReportCardCount `json:"counts"`
}

// Counts are replaced by one database transaction using the caller's authority.
func ReplaceReportCardCounts(ctx context.Context, c Caller, session string, in ReportCardCountsInput) (int, error) {
	if in.ExpectedRevision == nil || *in.ExpectedRevision < 0 || in.Counts == nil || len(in.Counts) > 200 {
		return 0, ErrInvalid
	}
	counts := make([]map[string]any, 0, len(in.Counts))
	for _, v := range in.Counts {
		if v.SessionInstructorID == "" || v.Count == nil || *v.Count < 0 || *v.Count > 1000 {
			return 0, ErrInvalid
		}
		counts = append(counts, map[string]any{"session_instructor_id": v.SessionInstructorID, "count": *v.Count})
	}
	var rev int
	err := c.RPC(ctx, "replace_report_card_counts", map[string]any{"p_session": session, "p_expected_revision": *in.ExpectedRevision, "p_counts": counts}, &rev)
	return rev, err
}
func ReadReportCardCounts(ctx context.Context, c Caller, session string) (json.RawMessage, error) {
	var result json.RawMessage
	err := c.RPC(ctx, "read_report_card_counts", map[string]any{"p_session": session}, &result)
	return result, err
}
