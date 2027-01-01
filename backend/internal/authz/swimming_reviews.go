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
