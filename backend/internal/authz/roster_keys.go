package authz

import (
	"context"
	"time"
)

const maxRosterKeys = 100

// SessionID is supplied only when issuing class keys for one roster import.
// Omit it to release existing keys for the records on this device.
type RosterKeyBatchInput struct {
	AccountID string   `json:"account_id"`
	WorkIDs   []string `json:"work_ids"`
	SessionID *string  `json:"session_id"`
}

type RosterKeyResult struct {
	WorkID string        `json:"work_id"`
	Key    *WorkspaceKey `json:"key"`
}

func RosterWorkspaceKeys(ctx context.Context, caller Caller, account string, in RosterKeyBatchInput) ([]RosterKeyResult, error) {
	if !validID(in.AccountID) || len(in.WorkIDs) == 0 || len(in.WorkIDs) > maxRosterKeys || (in.SessionID != nil && !validID(*in.SessionID)) {
		return nil, ErrInvalid
	}
	if in.AccountID != account {
		return nil, ErrNotAllowed
	}
	positions := make(map[string]int, len(in.WorkIDs))
	for i, id := range in.WorkIDs {
		if _, seen := positions[id]; seen || !validID(id) || (in.SessionID != nil && id == *in.SessionID) {
			return nil, ErrInvalid
		}
		positions[id] = i
	}

	var rows []struct {
		WorkID    string  `json:"work_id"`
		Denied    *bool   `json:"denied"`
		KeyRef    *string `json:"key_ref"`
		Material  *string `json:"material"`
		ExpiresAt *string `json:"expires_at"`
	}
	if err := caller.RPC(ctx, "roster_workspace_keys", map[string]any{
		"p_account": account, "p_work_ids": in.WorkIDs, "p_session": in.SessionID,
	}, &rows); err != nil {
		return nil, Map(err)
	}

	// A null key means that the browser can retire a specific encrypted record.
	// Never infer a denial from a partial, malformed or failed upstream response.
	if len(rows) != len(in.WorkIDs) {
		return nil, ErrUpstream
	}
	out := make([]RosterKeyResult, len(rows))
	for _, row := range rows {
		index, found := positions[row.WorkID]
		if !found || row.Denied == nil {
			return nil, ErrUpstream
		}
		delete(positions, row.WorkID)
		out[index].WorkID = row.WorkID
		if *row.Denied {
			if in.SessionID != nil || row.KeyRef != nil || row.Material != nil || row.ExpiresAt != nil {
				return nil, ErrUpstream
			}
			continue
		}
		if row.KeyRef == nil || !validID(*row.KeyRef) || row.Material == nil || len(*row.Material) != 66 || row.ExpiresAt == nil {
			return nil, ErrUpstream
		}
		if _, err := time.Parse(time.RFC3339Nano, *row.ExpiresAt); err != nil {
			return nil, ErrUpstream
		}
		key, err := hexByteaToBase64(*row.Material)
		if err != nil {
			return nil, err
		}
		out[index].Key = &WorkspaceKey{KeyRef: *row.KeyRef, Key: key, ExpiresAt: *row.ExpiresAt}
	}
	return out, nil
}
