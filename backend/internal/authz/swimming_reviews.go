package authz

import (
	"context"
	"encoding/json"
)

// ManagedReviews is a read-only projection scoped by the caller's current
// swimming management grants. The database groups bookings before returning them.
func ManagedReviews(ctx context.Context, c Caller, account string) (json.RawMessage, error) {
	var data struct {
		AccountID string          `json:"account_id"`
		Sessions  json.RawMessage `json:"sessions"`
	}
	if err := c.RPC(ctx, "my_swimming_reviews", map[string]any{}, &data); err != nil {
		return nil, Map(err)
	}
	if !validID(account) || account != data.AccountID {
		return nil, ErrNotAllowed
	}
	if len(data.Sessions) == 0 || data.Sessions[0] != '[' {
		return nil, ErrUpstream
	}
	return data.Sessions, nil
}

// ManagedReviewGroups returns just the groups visible under the caller's row
// policies for this managed session. The owner-only editing API is separate.
func ManagedReviewGroups(ctx context.Context, c Caller, account, sessionID string) ([]CustomRosterGroup, error) {
	if !validID(account) || !validID(sessionID) {
		return nil, ErrInvalid
	}
	var data struct {
		AccountID string              `json:"account_id"`
		Groups    []CustomRosterGroup `json:"groups"`
	}
	if err := c.RPC(ctx, "my_swimming_review_groups", map[string]any{"p_session": sessionID}, &data); err != nil {
		return nil, Map(err)
	}
	if data.AccountID != account {
		return nil, ErrNotAllowed
	}
	if data.Groups == nil {
		return nil, ErrUpstream
	}
	for _, group := range data.Groups {
		if group.SessionID != sessionID {
			return nil, ErrNotAllowed
		}
		if group.ClassIDs == nil || group.EnrolmentIDs == nil {
			return nil, ErrUpstream
		}
	}
	return data.Groups, nil
}
