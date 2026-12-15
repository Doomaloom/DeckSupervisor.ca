package authz

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"net/url"
	"strings"
	"time"

	"cob-aquatics/internal/services/supabase"
)

const (
	maxHandoffClasses        = 50
	maxHandoffCiphertextSize = 1048576
)

var validWorkspaceKinds = map[string]bool{
	"roster":        true,
	"pending_edits": true,
}

var validRevokeReasons = map[string]bool{
	"sign_out":        true,
	"authority_ended": true,
	"coverage_ended":  true,
}

func hexByteaToBase64(s string) (string, error) {
	if len(s) < 4 || (!strings.HasPrefix(s, `\x`) && !strings.HasPrefix(s, `\X`)) {
		return "", ErrUpstream
	}
	raw, err := hex.DecodeString(s[2:])
	if err != nil || len(raw) == 0 {
		return "", ErrUpstream
	}
	return base64.StdEncoding.EncodeToString(raw), nil
}

func base64ToHexBytea(s string) (string, error) {
	if strings.TrimSpace(s) == "" {
		return "", ErrInvalid
	}
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil || len(raw) < 1 || len(raw) > maxHandoffCiphertextSize {
		return "", ErrInvalid
	}
	return `\x` + hex.EncodeToString(raw), nil
}

// WorkspaceKey is an issued or released short-lived encryption key.
type WorkspaceKey struct {
	KeyRef    string `json:"key_ref"`
	Key       string `json:"key"`
	ExpiresAt string `json:"expires_at"`
}

// IssueWorkspaceKeyInput is the payload for POST /api/workspace-keys.
type IssueWorkspaceKeyInput struct {
	Kind       string      `json:"kind"`
	SessionID  string      `json:"session_id"`
	ClassID    Opt[string] `json:"class_id"`
	OriginalAt Opt[string] `json:"original_at"`
}

// IssueWorkspaceKey issues or retrieves the caller's live workspace key.
func IssueWorkspaceKey(ctx context.Context, c Caller, in IssueWorkspaceKeyInput) (*WorkspaceKey, error) {
	if !validWorkspaceKinds[in.Kind] || !validID(in.SessionID) {
		return nil, ErrInvalid
	}
	var classArg any
	if in.ClassID.Set && in.ClassID.Val != nil && *in.ClassID.Val != "" {
		if !validID(*in.ClassID.Val) {
			return nil, ErrInvalid
		}
		classArg = *in.ClassID.Val
	}
	var origArg any
	if in.OriginalAt.Set && in.OriginalAt.Val != nil {
		if *in.OriginalAt.Val == "" {
			return nil, ErrInvalid
		}
		t, err := time.Parse(time.RFC3339Nano, *in.OriginalAt.Val)
		if err != nil {
			return nil, ErrInvalid
		}
		origArg = t.UTC().Format(time.RFC3339Nano)
	}

	var rows []struct {
		KeyRef    string `json:"key_ref"`
		Material  string `json:"material"`
		ExpiresAt string `json:"expires_at"`
	}
	if err := c.RPC(ctx, "issue_workspace_key", map[string]any{
		"p_kind":        in.Kind,
		"p_session":     in.SessionID,
		"p_class":       classArg,
		"p_original_at": origArg,
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrUpstream
	}
	keyB64, err := hexByteaToBase64(rows[0].Material)
	if err != nil {
		return nil, err
	}
	return &WorkspaceKey{
		KeyRef:    rows[0].KeyRef,
		Key:       keyB64,
		ExpiresAt: rows[0].ExpiresAt,
	}, nil
}

// ReleaseWorkspaceKey releases the caller's active key for workID if authority still holds.
func ReleaseWorkspaceKey(ctx context.Context, c Caller, workID, kind string) (*WorkspaceKey, error) {
	if !validID(workID) || !validWorkspaceKinds[kind] {
		return nil, ErrInvalid
	}
	var rows []struct {
		KeyRef    string `json:"key_ref"`
		Material  string `json:"material"`
		ExpiresAt string `json:"expires_at"`
	}
	if err := c.RPC(ctx, "release_workspace_key", map[string]any{
		"p_kind":    kind,
		"p_work_id": workID,
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrUpstream
	}
	keyB64, err := hexByteaToBase64(rows[0].Material)
	if err != nil {
		return nil, err
	}
	return &WorkspaceKey{
		KeyRef:    rows[0].KeyRef,
		Key:       keyB64,
		ExpiresAt: rows[0].ExpiresAt,
	}, nil
}

// RevokeWorkspaceKeys revokes and zeroes the caller's matching workspace keys.
func RevokeWorkspaceKeys(ctx context.Context, c Caller, reason string, kind, workID *string) (int, error) {
	if !validRevokeReasons[reason] {
		return 0, ErrInvalid
	}
	var kindArg any
	if kind != nil && *kind != "" {
		if !validWorkspaceKinds[*kind] {
			return 0, ErrInvalid
		}
		kindArg = *kind
	}
	var workArg any
	if workID != nil && *workID != "" {
		if !validID(*workID) {
			return 0, ErrInvalid
		}
		workArg = *workID
	}
	var revoked int
	if err := c.RPC(ctx, "revoke_workspace_keys", map[string]any{
		"p_reason":  reason,
		"p_kind":    kindArg,
		"p_work_id": workArg,
	}, &revoked); err != nil {
		return 0, Map(err)
	}
	return revoked, nil
}

// CreateHandoffInput is the payload for POST /api/handoffs.
type CreateHandoffInput struct {
	SessionID          string      `json:"session_id"`
	ClassIDs           []string    `json:"class_ids"`
	RecipientAccountID string      `json:"recipient_account_id"`
	FieldScope         Opt[string] `json:"field_scope"`
	Kind               Opt[string] `json:"kind"`
}

// CreatedHandoff is the response of POST /api/handoffs.
type CreatedHandoff struct {
	HandoffID  string `json:"handoff_id"`
	Ref        string `json:"ref"`
	ContentKey string `json:"content_key"`
	ExpiresAt  string `json:"expires_at"`
}

// PrepareAndIssueHandoff prepares a handoff and immediately issues its one-time content key.
func PrepareAndIssueHandoff(ctx context.Context, c Caller, in CreateHandoffInput) (*CreatedHandoff, error) {
	if !validID(in.SessionID) || !validID(in.RecipientAccountID) ||
		in.ClassIDs == nil || len(in.ClassIDs) == 0 || len(in.ClassIDs) > maxHandoffClasses {
		return nil, ErrInvalid
	}
	for _, cid := range in.ClassIDs {
		if !validID(cid) {
			return nil, ErrInvalid
		}
	}
	if in.FieldScope.Set {
		if in.FieldScope.Val == nil || *in.FieldScope.Val != "roster_names" {
			return nil, ErrInvalid
		}
	}

	rpc := "prepare_handoff"
	if in.Kind.Set {
		if in.Kind.Val == nil {
			return nil, ErrInvalid
		}
		switch *in.Kind.Val {
		case "names":
		case "device_package":
			rpc = "prepare_device_handoff"
		default:
			return nil, ErrInvalid
		}
	}
	var prepRows []struct {
		HandoffID string `json:"handoff_id"`
		Ref       string `json:"ref"`
		ExpiresAt string `json:"expires_at"`
	}
	if err := c.RPC(ctx, rpc, map[string]any{
		"p_session":   in.SessionID,
		"p_class_ids": in.ClassIDs,
		"p_recipient": in.RecipientAccountID,
	}, &prepRows); err != nil {
		return nil, Map(err)
	}
	if len(prepRows) == 0 {
		return nil, ErrUpstream
	}
	prep := prepRows[0]

	var keyHex string
	if err := c.RPC(ctx, "issue_handoff_key", map[string]any{
		"p_handoff": prep.HandoffID,
	}, &keyHex); err != nil {
		return nil, Map(err)
	}
	keyB64, err := hexByteaToBase64(keyHex)
	if err != nil {
		return nil, err
	}

	return &CreatedHandoff{
		HandoffID:  prep.HandoffID,
		Ref:        prep.Ref,
		ContentKey: keyB64,
		ExpiresAt:  prep.ExpiresAt,
	}, nil
}

// StoreHandoffContent validates base64 ciphertext bounds and stores it via store_handoff_content.
func StoreHandoffContent(ctx context.Context, c Caller, handoffID, ciphertextB64 string) error {
	if !validID(handoffID) {
		return ErrInvalid
	}
	hexCt, err := base64ToHexBytea(ciphertextB64)
	if err != nil {
		return err
	}
	return voidResult(ctx, c, "store_handoff_content", map[string]any{
		"p_handoff":    handoffID,
		"p_ciphertext": hexCt,
	})
}

// ClaimedHandoff is the response of POST /api/handoffs/claim.
type ClaimedHandoff struct {
	HandoffID  string `json:"handoff_id"`
	ContentKey string `json:"content_key"`
	ExpiresAt  string `json:"expires_at"`
}

// ClaimHandoff claims a pending handoff by its 64-hex reference token.
func ClaimHandoff(ctx context.Context, c Caller, ref string) (*ClaimedHandoff, error) {
	if !sha256HexRe.MatchString(ref) {
		return nil, ErrInvalid
	}
	var rows []struct {
		HandoffID  string `json:"handoff_id"`
		ContentKey string `json:"content_key"`
		ExpiresAt  string `json:"expires_at"`
	}
	if err := c.RPC(ctx, "claim_handoff", map[string]any{
		"p_ref": ref,
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrUpstream
	}
	keyB64, err := hexByteaToBase64(rows[0].ContentKey)
	if err != nil {
		return nil, err
	}
	return &ClaimedHandoff{
		HandoffID:  rows[0].HandoffID,
		ContentKey: keyB64,
		ExpiresAt:  rows[0].ExpiresAt,
	}, nil
}

// ReadHandoffContent delivers the one-time ciphertext as base64.
func ReadHandoffContent(ctx context.Context, c Caller, handoffID string) (string, error) {
	if !validID(handoffID) {
		return "", ErrInvalid
	}
	var ctHex string
	if err := c.RPC(ctx, "read_handoff_content", map[string]any{
		"p_handoff": handoffID,
	}, &ctHex); err != nil {
		return "", Map(err)
	}
	return hexByteaToBase64(ctHex)
}

// CancelHandoff cancels an unclaimed handoff.
func CancelHandoff(ctx context.Context, c Caller, handoffID string) error {
	if !validID(handoffID) {
		return ErrInvalid
	}
	return voidResult(ctx, c, "cancel_handoff", map[string]any{
		"p_handoff": handoffID,
	})
}

// HandoffStatus is the metadata view returned by GET /api/handoffs/{id}.
type HandoffStatus struct {
	ID            string   `json:"id"`
	SessionID     string   `json:"session_id"`
	ClassIDs      []string `json:"class_ids"`
	Status        string   `json:"status"`
	ExpiresAt     string   `json:"expires_at"`
	CreatedAt     string   `json:"created_at"`
	ContentStored bool     `json:"content_stored"`
}

// GetHandoff reads metadata and class IDs for a caller-visible handoff.
func GetHandoff(ctx context.Context, c Caller, handoffID string, now time.Time) (*HandoffStatus, error) {
	if !validID(handoffID) {
		return nil, ErrInvalid
	}
	var rows []struct {
		ID              string  `json:"id"`
		SessionID       string  `json:"session_id"`
		CreatedAt       string  `json:"created_at"`
		ExpiresAt       string  `json:"expires_at"`
		ContentStoredAt *string `json:"content_stored_at"`
		ClaimedAt       *string `json:"claimed_at"`
		RevokedAt       *string `json:"revoked_at"`
	}
	if err := c.Get(ctx, "/rest/v1/handoffs", url.Values{
		"id":     {"eq." + handoffID},
		"select": {"id,session_id,created_at,expires_at,content_stored_at,claimed_at,revoked_at"},
		"limit":  {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	row := rows[0]

	classRows, err := allRows[struct {
		ClassID string `json:"class_id"`
	}](ctx, c, "handoff_classes", url.Values{
		"handoff_id": {"eq." + handoffID},
		"select":     {"class_id"},
		"order":      {"class_id"},
	})
	if err != nil {
		return nil, err
	}
	classIDs := make([]string, 0, len(classRows))
	for _, cr := range classRows {
		classIDs = append(classIDs, cr.ClassID)
	}

	status := "pending"
	switch {
	case row.ClaimedAt != nil:
		status = "claimed"
	case row.RevokedAt != nil:
		status = "revoked"
	default:
		if exp, err := time.Parse(time.RFC3339Nano, row.ExpiresAt); err == nil && !now.Before(exp) {
			status = "expired"
		}
	}

	return &HandoffStatus{
		ID:            row.ID,
		SessionID:     row.SessionID,
		ClassIDs:      classIDs,
		Status:        status,
		ExpiresAt:     row.ExpiresAt,
		CreatedAt:     row.CreatedAt,
		ContentStored: row.ContentStoredAt != nil,
	}, nil
}

// PurgeResult holds the counts returned by public.purge_short_lived().
type PurgeResult struct {
	Keys        int `json:"keys"`
	Handoffs    int `json:"handoffs"`
	Ciphertexts int `json:"ciphertexts"`
}

// PurgeShortLived executes public.purge_short_lived() via the service-role client.
func PurgeShortLived(ctx context.Context, svc *supabase.Client) (PurgeResult, error) {
	if svc == nil {
		return PurgeResult{}, ErrUnavailable
	}
	var rows []PurgeResult
	if err := svc.RPC(ctx, "purge_short_lived", map[string]any{}, &rows); err != nil {
		return PurgeResult{}, Map(err)
	}
	if len(rows) == 0 {
		return PurgeResult{}, nil
	}
	return rows[0], nil
}
