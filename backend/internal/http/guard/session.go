package guard

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// The session envelope is a cookie value the server signs (HMAC-SHA256 with a
// key from configuration) over a small JSON payload:
//
//	v    format version (1)
//	sid  random id of this envelope's session (16 bytes)
//	ps   the provider's session id taken from the access token ("" when absent)
//	iat  when the session began, unix milliseconds (never changes)
//	act  last foreground activity, unix milliseconds
//
// A client can read it but not change it. It can only replay an older copy,
// which has less idle time left, so it can never extend its own session. The
// envelope holds no personal data and no token.
type envelope struct {
	V   int    `json:"v"`
	SID string `json:"sid"`
	PS  string `json:"ps"`
	IAT int64  `json:"iat"`
	ACT int64  `json:"act"`
}

var (
	errEnvelope = errors.New("invalid session envelope")
	errExpired  = errors.New("session expired")
)

const maxEnvelopeLen = 512

// maxSkew is how far in the future a timestamp may be (several instances with
// slightly different clocks) before the envelope is refused.
const maxSkew = time.Minute

func ms(t time.Time) int64 { return t.UnixMilli() }

func (g *Guard) seal(e envelope) string {
	p, _ := json.Marshal(e)
	body := base64.RawURLEncoding.EncodeToString(p)
	return body + "." + base64.RawURLEncoding.EncodeToString(g.mac(body))
}

func (g *Guard) mac(body string) []byte {
	m := hmac.New(sha256.New, g.key)
	m.Write([]byte("decksupervisor-session-v1\x00" + body))
	return m.Sum(nil)
}

func (g *Guard) open(value string) (envelope, error) {
	var e envelope
	if len(value) == 0 || len(value) > maxEnvelopeLen {
		return e, errEnvelope
	}
	body, sig, ok := strings.Cut(value, ".")
	if !ok {
		return e, errEnvelope
	}
	got, err := base64.RawURLEncoding.DecodeString(sig)
	if err != nil || !hmac.Equal(got, g.mac(body)) {
		return e, errEnvelope
	}
	p, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || json.Unmarshal(p, &e) != nil || e.V != 1 || e.SID == "" {
		return envelope{}, errEnvelope
	}
	return e, nil
}

func newSID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// check applies both limits at now. A session is valid while strictly less than
// the limit has elapsed: at exactly idle after the last activity, or exactly
// absolute after the start, it is over.
func (g *Guard) check(e envelope, now time.Time) error {
	n := ms(now)
	if e.IAT > n+maxSkew.Milliseconds() || e.ACT > n+maxSkew.Milliseconds() || e.ACT < e.IAT {
		return errEnvelope
	}
	if n-e.ACT >= g.idle.Milliseconds() || n-e.IAT >= g.absolute.Milliseconds() {
		return errExpired
	}
	return nil
}

// providerSessionID reads the session_id claim of an access token without
// verifying it (the provider verifies the token on every use). It only binds an
// envelope to one provider session so an envelope cannot be paired with another
// person's tokens.
func providerSessionID(token string) string {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return ""
	}
	p, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return ""
	}
	var c struct {
		SessionID string `json:"session_id"`
	}
	if json.Unmarshal(p, &c) != nil {
		return ""
	}
	return c.SessionID
}
