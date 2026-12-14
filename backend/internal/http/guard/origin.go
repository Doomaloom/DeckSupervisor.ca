// Package guard is the request guard of the new-schema mode (M5-9): the
// origin / anti-forgery rule for cookie-authenticated unsafe methods, and the
// server-side idle and absolute session limits.
package guard

import (
	"net/http"
	"net/url"
	"strings"
)

// Cookie names the guard reasons about (the first three are the existing ones).
const (
	AccessCookie   = "decksupervisor_access_token"
	RefreshCookie  = "decksupervisor_refresh_token"
	RecoveryCookie = "decksupervisor_recovery"
	// SessionCookie holds the server-signed session envelope (see session.go).
	SessionCookie = "decksupervisor_session"
)

// ForbiddenOriginBody is the fixed body of every origin refusal.
const ForbiddenOriginBody = `{"error":"origin_not_allowed"}` + "\n"

func unsafeMethod(m string) bool {
	return m == http.MethodPost || m == http.MethodPut || m == http.MethodPatch || m == http.MethodDelete
}

func hasCookie(r *http.Request, names ...string) bool {
	for _, n := range names {
		if c, err := r.Cookie(n); err == nil && c.Value != "" {
			return true
		}
	}
	return false
}

// originAllowed applies the rule, for a request that needs the check:
//
//  1. Origin present: allowed only when it equals, byte for byte, one of the
//     configured origins. "null", a different scheme, port or host, a suffix or
//     a parent domain are refused. Sec-Fetch-Site is not consulted.
//  2. Origin absent, Sec-Fetch-Site present: allowed only for "same-origin"
//     (browsers set the header and scripts cannot). "same-site", "cross-site",
//     "none" and unknown values are refused.
//  3. Both absent: the Referer decides, and only by its origin matching a
//     configured origin exactly. No Referer, an unparsable one, or "null": refused.
func originAllowed(r *http.Request, allowed map[string]bool) bool {
	if vs, ok := r.Header["Origin"]; ok {
		return len(vs) == 1 && allowed[vs[0]]
	}
	if vs, ok := r.Header["Sec-Fetch-Site"]; ok {
		return len(vs) == 1 && vs[0] == "same-origin"
	}
	ref := r.Header.Get("Referer")
	if ref == "" {
		return false
	}
	u, err := url.Parse(ref)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
		return false
	}
	return allowed[strings.ToLower(u.Scheme)+"://"+strings.ToLower(u.Host)]
}
