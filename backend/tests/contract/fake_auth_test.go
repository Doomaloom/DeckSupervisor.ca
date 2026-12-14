package contract

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Upstream fakes and helpers specific to the auth family: Supabase Auth
// endpoints (token, signup, user, logout, recover, verify) and the PostgREST
// pieces of the password-recovery grant.

// recoveryKeyBytes is a synthetic AES-256 key (32 bytes) the scenarios hand the
// backend through AUTH_RECOVERY_KEY, so scenarios can also seal their own
// recovery cookies (the key is test configuration, not a secret).
var recoveryKeyBytes = []byte("contract-recovery-key-0123456789")

const recoveryRedirect = "http://localhost:3000/reset-password"

// recoveryEnv is the server configuration recovery needs.
func recoveryEnv(overrides ...string) map[string]string {
	env := map[string]string{
		"AUTH_RECOVERY_KEY":              base64.StdEncoding.EncodeToString(recoveryKeyBytes),
		"SUPABASE_RECOVERY_REDIRECT_URL": recoveryRedirect,
	}
	for i := 0; i+1 < len(overrides); i += 2 {
		env[overrides[i]] = overrides[i+1]
	}
	return env
}

// sealRecoveryCookie builds the sealed recovery cookie value exactly as the
// backend does (AES-256-GCM, random nonce, AAD "decksupervisor_recovery",
// base64url without padding) so scenarios can start from a known envelope.
func sealRecoveryCookie(key []byte, aad, token, grant string, expires int64) string {
	block, _ := aes.NewCipher(key)
	aead, _ := cipher.NewGCM(block)
	nonce := make([]byte, aead.NonceSize())
	_, _ = rand.Read(nonce)
	payload, _ := json.Marshal(struct {
		Token   string `json:"token"`
		Grant   string `json:"grant"`
		Expires int64  `json:"expires"`
	}{token, grant, expires})
	return base64.RawURLEncoding.EncodeToString(aead.Seal(nonce, nonce, payload, []byte(aad)))
}

// sealedLen is the length of a sealed cookie value for an access token of the
// given length: nonce 12 + JSON envelope + tag 16, base64url without padding.
func sealedLen(tokenLen int) int {
	payload := len(`{"token":"`) + tokenLen + len(`","grant":"`) + 64 + len(`","expires":`) + 10 + len(`}`)
	return base64.RawURLEncoding.EncodedLen(12 + payload + 16)
}

func grantFor(label string) string {
	sum := sha256.Sum256([]byte("contract-grant-" + label))
	return hex.EncodeToString(sum[:])
}

// ---- Supabase Auth responses ----

const providerUserFull = `{"id":"00000000-0000-4000-8000-000000000001","aud":"authenticated","role":"authenticated","email":"swimmer@example.test","app_metadata":{"provider":"email"},"user_metadata":{}}`

// tokenBody is a provider session response.
func tokenBody(access, refresh string, expiresAt int64, expiresIn int) string {
	return fmt.Sprintf(`{"access_token":%q,"token_type":"bearer","expires_in":%d,"expires_at":%d,"refresh_token":%q,"user":%s}`,
		access, expiresIn, expiresAt, refresh, providerUserFull)
}

func onToken(status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON("POST", "/auth/v1/token", status, body) }
}

func onSignup(status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON("POST", "/auth/v1/signup", status, body) }
}

// dropConnection answers by closing the TCP connection without a response.
func dropConnection(w http.ResponseWriter, _ *http.Request) {
	if hj, ok := w.(http.Hijacker); ok {
		if conn, _, err := hj.Hijack(); err == nil {
			conn.Close()
		}
	}
}

// ---- recovery provider: Auth + PostgREST grant ledger, stateful ----

// recoveryProvider models Supabase Auth recovery plus the one-use grant table
// of supabase_recovery.sql: register (pending), claim (pending to claimed, true
// once), finish (claimed to used, or back to pending when the reset failed).
type recoveryProvider struct {
	mu     sync.Mutex
	vars   map[string]string
	grants map[string]string // grant id -> pending | claimed | used
	hashes map[string]bool   // verify token hashes already spent

	Verify         string // "" ok | reject | outage | nouser | short | empty_access
	RegisterStatus int
	RowsMode       string // "" | error | two
	ClaimStatus    int
	ClaimFalse     bool
	FinishStatus   int
	UserStatus     int
	UpdateStatus   int // 0: provider policy (reject passwords shorter than 8)
	LogoutStatus   int
	RecoverStatus  int // 0: 200; -1: connection dropped
}

func newRecoveryProvider(vars map[string]string) *recoveryProvider {
	return &recoveryProvider{vars: vars, grants: map[string]string{}, hashes: map[string]bool{}}
}

func (p *recoveryProvider) seed(grant string) *recoveryProvider {
	p.grants[grant] = "pending"
	return p
}

func jsonBody(r *http.Request) map[string]any {
	raw, _ := io.ReadAll(r.Body)
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return out
}

func reply(w http.ResponseWriter, status int, body string) {
	if body != "" {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

func (p *recoveryProvider) install(f *Fake) {
	f.On("POST", "/auth/v1/recover", func(w http.ResponseWriter, r *http.Request) {
		switch {
		case p.RecoverStatus == -1:
			dropConnection(w, r)
		case p.RecoverStatus != 0:
			reply(w, p.RecoverStatus, `{"msg":"provider says no"}`)
		default:
			reply(w, 200, `{}`)
		}
	})
	f.On("POST", "/auth/v1/verify", func(w http.ResponseWriter, r *http.Request) {
		hash, _ := jsonBody(r)["token_hash"].(string)
		p.mu.Lock()
		spent := p.hashes[hash]
		p.hashes[hash] = true
		p.mu.Unlock()
		switch {
		case p.Verify == "reject" || spent:
			reply(w, 403, `{"code":403,"error_code":"otp_expired","msg":"Email link is invalid or has expired"}`)
		case p.Verify == "outage":
			reply(w, 503, `{"msg":"upstream unavailable"}`)
		case p.Verify == "nouser":
			reply(w, 200, fmt.Sprintf(`{"access_token":%q,"token_type":"bearer","expires_in":3600,"expires_at":%d,"refresh_token":"recovery-refresh-placeholder"}`, p.vars["ACCESS"], int64(farFutureExp)))
		case p.Verify == "empty_access":
			reply(w, 200, tokenBody("", "recovery-refresh-placeholder", farFutureExp, 3600))
		case p.Verify == "short":
			reply(w, 200, tokenBody(p.vars["ACCESS"], "recovery-refresh-placeholder", time.Now().Unix()+120, 120))
		default:
			reply(w, 200, tokenBody(p.vars["ACCESS"], "recovery-refresh-placeholder", farFutureExp, 3600))
		}
	})
	f.On("GET", "/auth/v1/user", func(w http.ResponseWriter, _ *http.Request) {
		if p.UserStatus != 0 {
			reply(w, p.UserStatus, `{"msg":"provider says no"}`)
			return
		}
		reply(w, 200, testUserJSON)
	})
	f.On("PUT", "/auth/v1/user", func(w http.ResponseWriter, r *http.Request) {
		password, _ := jsonBody(r)["password"].(string)
		switch {
		case p.UpdateStatus != 0:
			reply(w, p.UpdateStatus, `{"msg":"provider says no"}`)
		case len(password) < 8:
			reply(w, 422, `{"code":422,"error_code":"weak_password","msg":"Password should be at least 8 characters."}`)
		default:
			reply(w, 200, testUserJSON)
		}
	})
	f.On("POST", "/auth/v1/logout", func(w http.ResponseWriter, _ *http.Request) {
		if p.LogoutStatus != 0 {
			reply(w, p.LogoutStatus, `{"msg":"boom"}`)
			return
		}
		w.WriteHeader(204)
	})
	f.On("POST", "/rest/v1/rpc/register_recovery_grant", func(w http.ResponseWriter, r *http.Request) {
		if p.RegisterStatus != 0 {
			reply(w, p.RegisterStatus, `{"message":"permission denied"}`)
			return
		}
		id, _ := jsonBody(r)["p_id"].(string)
		p.mu.Lock()
		p.grants[id] = "pending"
		p.mu.Unlock()
		f.SetVar("GRANT", id)
		w.WriteHeader(204)
	})
	f.On("GET", "/rest/v1/password_recovery_grants", func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimPrefix(r.URL.Query().Get("id"), "eq.")
		p.mu.Lock()
		state := p.grants[id]
		p.mu.Unlock()
		switch {
		case p.RowsMode == "error":
			reply(w, 500, `{"message":"boom"}`)
		case p.RowsMode == "two":
			reply(w, 200, fmt.Sprintf(`[{"id":%q},{"id":%q}]`, id, id))
		case state == "pending" && r.URL.Query().Get("state") == "eq.pending":
			reply(w, 200, fmt.Sprintf(`[{"id":%q}]`, id))
		default:
			reply(w, 200, `[]`)
		}
	})
	f.On("POST", "/rest/v1/rpc/claim_recovery_grant", func(w http.ResponseWriter, r *http.Request) {
		if p.ClaimStatus != 0 {
			reply(w, p.ClaimStatus, `{"message":"boom"}`)
			return
		}
		id, _ := jsonBody(r)["p_id"].(string)
		p.mu.Lock()
		claimed := p.grants[id] == "pending" && !p.ClaimFalse
		if claimed {
			p.grants[id] = "claimed"
		}
		p.mu.Unlock()
		reply(w, 200, fmt.Sprintf("%t", claimed))
	})
	f.On("POST", "/rest/v1/rpc/finish_recovery_grant", func(w http.ResponseWriter, r *http.Request) {
		if p.FinishStatus != 0 {
			reply(w, p.FinishStatus, `{"message":"boom"}`)
			return
		}
		body := jsonBody(r)
		id, _ := body["p_id"].(string)
		success, _ := body["p_success"].(bool)
		p.mu.Lock()
		if p.grants[id] == "claimed" {
			if success {
				p.grants[id] = "used"
			} else {
				p.grants[id] = "pending"
			}
		}
		p.mu.Unlock()
		w.WriteHeader(204)
	})
}
