package guard

import (
	"context"
	"net/http"
	"strconv"
	"time"
)

// writer intercepts the first write of a response to add the envelope cookie,
// Cache-Control and, when a refreshed session does not match its envelope, to
// replace the answer with the 401.
type writer struct {
	http.ResponseWriter
	g       *Guard
	r       *http.Request
	cl      class
	env     envelope
	haveEnv bool
	sent    bool
	discard bool
	counts  bool
}

func (w *writer) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *writer) Flush() {
	w.prepare(http.StatusOK)
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}

func (w *writer) WriteHeader(code int) {
	if w.sent {
		return
	}
	w.prepare(code)
	if !w.discard {
		w.ResponseWriter.WriteHeader(code)
	}
}

func (w *writer) Write(b []byte) (int, error) {
	w.prepare(http.StatusOK)
	if w.discard {
		return len(b), nil
	}
	return w.ResponseWriter.Write(b)
}

func (w *writer) cookie(name, value string, maxAge int) *http.Cookie {
	c := &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure(w.r), MaxAge: maxAge}
	if maxAge < 0 {
		c.Value, c.Expires = "", time.Unix(0, 0)
	}
	return c
}

func (w *writer) clearAll() {
	for _, n := range []string{AccessCookie, RefreshCookie, SessionCookie} {
		http.SetCookie(w.ResponseWriter, w.cookie(n, "", -1))
	}
}

// forbiddenOrigin and expire answer without calling the handler.
func (w *writer) forbiddenOrigin() {
	h := w.ResponseWriter.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Type", "application/json")
	w.sent = true
	w.ResponseWriter.WriteHeader(http.StatusForbidden)
	_, _ = w.ResponseWriter.Write([]byte(ForbiddenOriginBody))
}

func (w *writer) expire() {
	if w.g.onExpire != nil {
		a, _ := w.r.Cookie(AccessCookie)
		rf, _ := w.r.Cookie(RefreshCookie)
		ctx, cancel := context.WithTimeout(context.WithoutCancel(w.r.Context()), 3*time.Second)
		func() {
			defer func() { _ = recover() }() // best effort: never changes the answer
			w.g.onExpire(ctx, cookieValue(a), cookieValue(rf))
		}()
		cancel()
	}
	w.ResponseWriter.Header().Set("Cache-Control", "no-store")
	if w.wantsTiming() {
		w.ResponseWriter.Header().Set("X-Session-Remaining-Ms", "0")
	}
	w.clearAll()
	w.sent = true
	http.Error(w.ResponseWriter, "Unauthorized", http.StatusUnauthorized)
}

func cookieValue(c *http.Cookie) string {
	if c == nil {
		return ""
	}
	return c.Value
}

// setCookies returns the auth cookies the handler is setting.
func setCookies(h http.Header) (access *http.Cookie, cleared bool) {
	res := (&http.Response{Header: h}).Cookies()
	for _, c := range res {
		if c.Name == AccessCookie || c.Name == RefreshCookie {
			if c.MaxAge < 0 || c.Value == "" {
				cleared = true
			} else if c.Name == AccessCookie {
				access = c
			}
		}
	}
	return
}

func (w *writer) prepare(code int) {
	if w.sent {
		return
	}
	w.sent = true
	h := w.ResponseWriter.Header()
	access, cleared := setCookies(h)
	if h.Get("Cache-Control") == "" || access != nil || cleared {
		h.Set("Cache-Control", "no-store")
	}
	now := w.g.now()
	// Activity: a foreground route, answered as an authenticated request that
	// neither failed authentication or authorisation nor was a stub or crashed.
	extend := w.counts && w.haveEnv && code != 401 && code != 403 && code != 501 && code < 500
	switch {
	case cleared:
		http.SetCookie(w.ResponseWriter, w.cookie(SessionCookie, "", -1))
	case access != nil && w.cl == classSignIn && code >= 200 && code < 300:
		e := envelope{V: 1, SID: newSID(), PS: providerSessionID(access.Value), IAT: ms(now), ACT: ms(now)}
		w.issue(e, now)
	case access != nil && w.haveEnv:
		if w.env.PS != "" && providerSessionID(access.Value) != w.env.PS {
			// A refresh produced tokens of another provider session: not this
			// envelope's session. Refuse and clear everything.
			for k := range h {
				if k == "Set-Cookie" || k == "Content-Type" || k == "Content-Length" {
					delete(h, k)
				}
			}
			w.clearAll()
			w.discard = true
			h.Set("Content-Type", "text/plain; charset=utf-8")
			w.ResponseWriter.WriteHeader(http.StatusUnauthorized)
			_, _ = w.ResponseWriter.Write([]byte("Unauthorized\n"))
			return
		}
		if !extend {
			w.remaining(w.env, now)
		} else {
			e := w.env
			e.ACT = ms(now)
			w.issue(e, now)
		}
	case extend:
		e := w.env
		e.ACT = ms(now)
		w.issue(e, now)
	case w.haveEnv:
		w.remaining(w.env, now)
	}
}

// Only browser session reads and writes opt in to scheduling a passive check.
func (w *writer) wantsTiming() bool {
	session := w.cl == classSignIn || w.cl == classBackground ||
		(w.r.Method == http.MethodGet && w.r.URL.Path == "/api/account/bootstrap")
	return session && w.r.Header.Get("X-Session-Timing") == "1"
}

// A passive check may observe a later activity time from another tab.
// Report the server's remaining window without renewing either deadline.
func (w *writer) remaining(e envelope, now time.Time) {
	if !w.wantsTiming() {
		return
	}
	deadline := min(e.IAT+w.g.absolute.Milliseconds(), e.ACT+w.g.idle.Milliseconds())
	w.ResponseWriter.Header().Set("X-Session-Remaining-Ms", strconv.FormatInt(max(0, deadline-ms(now)), 10))
}

func (w *writer) issue(e envelope, now time.Time) {
	w.remaining(e, now)
	remain := time.Duration(e.IAT)*time.Millisecond + w.g.absolute - time.Duration(ms(now))*time.Millisecond
	secs := int(remain / time.Second)
	if secs < 1 {
		secs = 1
	}
	http.SetCookie(w.ResponseWriter, w.cookie(SessionCookie, w.g.seal(e), secs))
}
