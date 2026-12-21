package authz

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/services/supabase"
)

const (
	slSess1   = "00000000-0000-4000-8000-000000000201"
	slCls1    = "00000000-0000-4000-8000-000000000202"
	slKeyRef  = "00000000-0000-4000-8000-000000000203"
	slHandoff = "00000000-0000-4000-8000-000000000204"
	slRecip   = "00000000-0000-4000-8000-000000000205"
)

func TestByteaHexBase64RoundTrip(t *testing.T) {
	raw := make([]byte, 32)
	for i := range raw {
		raw[i] = byte(i + 1)
	}
	b64 := base64.StdEncoding.EncodeToString(raw)
	hexBytea, err := base64ToHexBytea(b64)
	if err != nil {
		t.Fatalf("base64ToHexBytea = %v", err)
	}
	wantHex := `\x` + hex.EncodeToString(raw)
	if hexBytea != wantHex {
		t.Fatalf("got %q want %q", hexBytea, wantHex)
	}
	back, err := hexByteaToBase64(hexBytea)
	if err != nil || back != b64 {
		t.Fatalf("roundtrip = %q, %v (want %q)", back, err, b64)
	}

	// Reject malformed and out-of-bounds values.
	if _, err := hexByteaToBase64("abcd"); err != ErrUpstream {
		t.Fatalf("missing \\x = %v", err)
	}
	if _, err := hexByteaToBase64(`\xzz`); err != ErrUpstream {
		t.Fatalf("bad hex = %v", err)
	}
	if _, err := base64ToHexBytea(""); err != ErrInvalid {
		t.Fatalf("empty base64 = %v", err)
	}
	tooBig := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, maxHandoffCiphertextSize+1))
	if _, err := base64ToHexBytea(tooBig); err != ErrInvalid {
		t.Fatalf(">1MiB ciphertext = %v", err)
	}
}

func TestWorkspaceKeysAndHandoffs(t *testing.T) {
	ctx := context.Background()
	rawKey := bytes.Repeat([]byte{0x42}, 32)
	keyHex := `\x` + hex.EncodeToString(rawKey)
	keyB64 := base64.StdEncoding.EncodeToString(rawKey)
	refHex := strings.Repeat("b", 64)
	ctRaw := []byte("sealed-roster-names")
	ctHex := `\x` + hex.EncodeToString(ctRaw)
	ctB64 := base64.StdEncoding.EncodeToString(ctRaw)

	var handoffSelect string
	m := &sessMock{
		rpcFn: func(name string, args map[string]any) (string, error) {
			switch name {
			case "issue_workspace_key", "release_workspace_key":
				return `[{"key_ref":"` + slKeyRef + `","material":` + `"` + strings.ReplaceAll(keyHex, `\`, `\\`) + `"` + `,"expires_at":"2026-12-15T20:00:00Z"}]`, nil
			case "revoke_workspace_keys":
				return `2`, nil
			case "prepare_handoff":
				return `[{"handoff_id":"` + slHandoff + `","ref":"` + refHex + `","expires_at":"2026-12-15T14:00:00Z"}]`, nil
			case "issue_handoff_key":
				return `"` + strings.ReplaceAll(keyHex, `\`, `\\`) + `"`, nil
			case "store_handoff_content":
				if args["p_ciphertext"] != ctHex {
					t.Fatalf("p_ciphertext = %v, want %q", args["p_ciphertext"], ctHex)
				}
				return "", nil
			case "claim_handoff":
				return `[{"handoff_id":"` + slHandoff + `","content_key":"` + strings.ReplaceAll(keyHex, `\`, `\\`) + `","expires_at":"2026-12-15T14:00:00Z"}]`, nil
			case "read_handoff_content":
				return `"` + strings.ReplaceAll(ctHex, `\`, `\\`) + `"`, nil
			case "cancel_handoff":
				return "", nil
			}
			t.Fatalf("unexpected rpc %s", name)
			return "", nil
		},
		getFn: func(path string, q url.Values) (string, error) {
			switch path {
			case "/rest/v1/handoffs":
				handoffSelect = q.Get("select")
				return `[{"id":"` + slHandoff + `","session_id":"` + slSess1 + `","created_at":"2026-12-15T13:00:00Z","expires_at":"2026-12-15T13:15:00Z","content_stored_at":"2026-12-15T13:01:00Z","claimed_at":null,"revoked_at":null}]`, nil
			case "/rest/v1/handoff_classes":
				return `[{"class_id":"` + slCls1 + `"}]`, nil
			}
			t.Fatalf("unexpected get %s", path)
			return "", nil
		},
	}

	wk, err := IssueWorkspaceKey(ctx, m, IssueWorkspaceKeyInput{Kind: "roster", SessionID: slSess1})
	if err != nil || wk.Key != keyB64 || wk.KeyRef != slKeyRef {
		t.Fatalf("IssueWorkspaceKey = %+v, %v", wk, err)
	}
	wk2, err := ReleaseWorkspaceKey(ctx, m, slSess1, "roster")
	if err != nil || wk2.Key != keyB64 {
		t.Fatalf("ReleaseWorkspaceKey = %+v, %v", wk2, err)
	}
	revoked, err := RevokeWorkspaceKeys(ctx, m, "sign_out", nil, nil)
	if err != nil || revoked != 2 {
		t.Fatalf("RevokeWorkspaceKeys = %d, %v", revoked, err)
	}

	scope := "roster_names"
	created, err := PrepareAndIssueHandoff(ctx, m, CreateHandoffInput{
		SessionID: slSess1, ClassIDs: []string{slCls1}, RecipientAccountID: slRecip,
		FieldScope: Opt[string]{Set: true, Val: &scope},
	})
	if err != nil || created.ContentKey != keyB64 || created.Ref != refHex {
		t.Fatalf("PrepareAndIssueHandoff = %+v, %v", created, err)
	}
	if err := StoreHandoffContent(ctx, m, slHandoff, ctB64); err != nil {
		t.Fatalf("StoreHandoffContent = %v", err)
	}
	claimed, err := ClaimHandoff(ctx, m, refHex)
	if err != nil || claimed.ContentKey != keyB64 || claimed.HandoffID != slHandoff {
		t.Fatalf("ClaimHandoff = %+v, %v", claimed, err)
	}
	gotCt, err := ReadHandoffContent(ctx, m, slHandoff)
	if err != nil || gotCt != ctB64 {
		t.Fatalf("ReadHandoffContent = %q, %v", gotCt, err)
	}
	if err := CancelHandoff(ctx, m, slHandoff); err != nil {
		t.Fatalf("CancelHandoff = %v", err)
	}

	nowPending, _ := time.Parse(time.RFC3339, "2026-12-15T13:10:00Z")
	status, err := GetHandoff(ctx, m, slHandoff, nowPending)
	if err != nil || status.Status != "pending" || !status.ContentStored || len(status.ClassIDs) != 1 {
		t.Fatalf("GetHandoff pending = %+v, %v", status, err)
	}
	if strings.Contains(handoffSelect, "*") || strings.Contains(handoffSelect, "ref_hash") {
		t.Fatalf("handoffs select must list granted columns only: %q", handoffSelect)
	}
	nowExpired, _ := time.Parse(time.RFC3339, "2026-12-15T13:15:00Z")
	expiredStatus, err := GetHandoff(ctx, m, slHandoff, nowExpired)
	if err != nil || expiredStatus.Status != "expired" {
		t.Fatalf("GetHandoff expired = %+v, %v", expiredStatus, err)
	}

	// Bad inputs rejected early.
	if _, err := IssueWorkspaceKey(ctx, m, IssueWorkspaceKeyInput{Kind: "bad", SessionID: slSess1}); err != ErrInvalid {
		t.Fatalf("bad workspace kind = %v", err)
	}
	if _, err := RevokeWorkspaceKeys(ctx, m, "bad_reason", nil, nil); err != ErrInvalid {
		t.Fatalf("bad revoke reason = %v", err)
	}
	badScope := "all_fields"
	if _, err := PrepareAndIssueHandoff(ctx, m, CreateHandoffInput{
		SessionID: slSess1, ClassIDs: []string{slCls1}, RecipientAccountID: slRecip,
		FieldScope: Opt[string]{Set: true, Val: &badScope},
	}); err != ErrInvalid {
		t.Fatalf("bad field_scope = %v", err)
	}
	if _, err := ClaimHandoff(ctx, m, "short"); err != ErrInvalid {
		t.Fatalf("bad claim ref = %v", err)
	}
}

func TestPurgeShortLivedCallsServiceRPC(t *testing.T) {
	ctx := context.Background()
	if _, err := PurgeShortLived(ctx, nil); err != ErrUnavailable {
		t.Fatalf("nil svc = %v, want ErrUnavailable", err)
	}
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/purge_short_lived" {
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		gotAuth = r.Header.Get("apikey")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `[{"keys":3,"handoffs":1,"ciphertexts":2}]`)
	}))
	defer srv.Close()

	factory := supabase.NewFactory(config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{
			"SUPABASE_URL":              srv.URL,
			"SUPABASE_SERVICE_ROLE_KEY": "sb_secret_test",
		}[k]
		return v, ok
	}), srv.Client())
	svc, err := factory.Service()
	if err != nil {
		t.Fatalf("Service = %v", err)
	}
	res, err := PurgeShortLived(ctx, svc)
	if err != nil || res.Keys != 3 || res.Handoffs != 1 || res.Ciphertexts != 2 || gotAuth != "sb_secret_test" {
		t.Fatalf("PurgeShortLived = %+v, err=%v, key=%q", res, err, gotAuth)
	}
}

func TestRosterWorkspaceKeysRequiresExplicitCompleteResults(t *testing.T) {
	request := RosterKeyBatchInput{AccountID: slRecip, WorkIDs: []string{slCls1}}
	for _, response := range []string{
		`[]`,
		`[{"work_id":"` + slCls1 + `"}]`,
		`[{"work_id":"` + slCls1 + `","denied":false}]`,
		`[{"work_id":"` + slCls1 + `","denied":true,"material":"unexpected"}]`,
		`[{"work_id":"` + slSess1 + `","denied":true}]`,
		`[{"work_id":"` + slCls1 + `","denied":false,"material":"\\x01","key_ref":"` + slKeyRef + `","expires_at":"2040-11-15T00:00:00Z"}]`,
	} {
		mock := &sessMock{rpcFn: func(name string, args map[string]any) (string, error) { return response, nil }}
		if result, err := RosterWorkspaceKeys(context.Background(), mock, slRecip, request); err != ErrUpstream || result != nil {
			t.Fatalf("malformed upstream result must fail without per-record denials: %v", err)
		}
	}
}
