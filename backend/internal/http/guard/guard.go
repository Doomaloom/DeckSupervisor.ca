package guard

import (
	"context"
	"net/http"
	"strings"
	"time"
)

// Options configures a Guard.
type Options struct {
	AllowedOrigins []string // exact, normalised (config.ParseOrigins)
	Key            []byte   // HMAC key of the session envelope
	Idle, Absolute time.Duration
	Now            func() time.Time // nil means time.Now
	// OnExpire, when set, is called (bounded to a few seconds, result ignored)
	// when a session ends by the guard, with the tokens of the request, so the
	// provider session can be ended too.
	OnExpire func(ctx context.Context, accessToken, refreshToken string)
}

// Guard wraps handlers with the origin rule, the session limits and the
// response hygiene (no-store, envelope cookie).
type Guard struct {
	origins        map[string]bool
	key            []byte
	idle, absolute time.Duration
	now            func() time.Time
	onExpire       func(ctx context.Context, accessToken, refreshToken string)
}

// New builds a Guard.
func New(o Options) *Guard {
	g := &Guard{origins: map[string]bool{}, key: o.Key, idle: o.Idle, absolute: o.Absolute, now: o.Now, onExpire: o.OnExpire}
	for _, s := range o.AllowedOrigins {
		g.origins[s] = true
	}
	if g.now == nil {
		g.now = time.Now
	}
	return g
}

type class int

const (
	classDefault class = iota
	classSignIn        // sign-in and sign-up: establish a session
	classSignOut
	classRecovery   // pre-authentication recovery steps
	classBackground // the background refresh: checked, never counted as activity
	classTablet     // bearer-only tablet routes
)

// classify is by exact path and method. The two tablet routes are the only
// bearer-only routes of the API (they authenticate with the tablet's grant
// token and the server's service key, never with a browser session).
func classify(r *http.Request) class {
	p := r.URL.Path
	switch {
	case r.Method == http.MethodPost && (p == "/api/auth/sign-in" || p == "/api/auth/sign-up"):
		return classSignIn
	case r.Method == http.MethodPost && p == "/api/auth/sign-out":
		return classSignOut
	case strings.HasPrefix(p, "/api/auth/recovery/"):
		return classRecovery
	case r.Method == http.MethodGet && p == "/api/auth/session":
		return classBackground
	case (r.Method == http.MethodGet && (p == "/api/device-results" || strings.HasPrefix(p, "/api/tablet/") && strings.HasSuffix(p, "/api/device-results"))) || (r.Method == http.MethodPost && (p == "/api/device-results/upload" || strings.HasPrefix(p, "/api/tablet/") && strings.HasSuffix(p, "/api/device-results/upload"))):
		return classTablet
	}
	return classDefault
}

func hasBearer(r *http.Request) bool {
	a := r.Header.Get("Authorization")
	return len(a) > len("Bearer ") && strings.EqualFold(a[:len("Bearer ")], "Bearer ")
}

// Wrap returns next behind the guard. Requests to it are checked against the
// session limits but never count as activity.
func (g *Guard) Wrap(next http.Handler) http.Handler { return g.wrap(next, false) }

// WrapActivity is Wrap for a foreground route: a request that ran as an
// authenticated one, and was not answered 401, 403, 501 or 5xx, extends the idle limit.
func (g *Guard) WrapActivity(next http.Handler) http.Handler { return g.wrap(next, true) }

func (g *Guard) wrap(next http.Handler, counts bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { g.serve(next, w, r, counts) })
}

func (g *Guard) serve(next http.Handler, w http.ResponseWriter, r *http.Request, counts bool) {
	cl := classify(r)
	gw := &writer{ResponseWriter: w, g: g, r: r, cl: cl, counts: counts}

	if cl == classTablet {
		// Bearer-only: no origin rule (nothing ambient to forge) but only when the
		// bearer is present, and never any cookie: the Cookie header is removed so
		// a browser session cannot be the authority of these routes.
		if !hasBearer(r) && unsafeMethod(r.Method) && hasCookie(r, AccessCookie, RefreshCookie, RecoveryCookie, SessionCookie) && !originAllowed(r, g.origins) {
			gw.forbiddenOrigin()
			return
		}
		r2 := r.Clone(r.Context())
		r2.Header.Del("Cookie")
		next.ServeHTTP(gw, r2)
		return
	}

	// Origin: every unsafe request that carries a cookie (ambient authority), and
	// sign-in, sign-up, sign-out and recovery even without one (login CSRF).
	if unsafeMethod(r.Method) &&
		(cl == classSignIn || cl == classSignOut || cl == classRecovery || hasCookie(r, AccessCookie, RefreshCookie, RecoveryCookie, SessionCookie)) &&
		!originAllowed(r, g.origins) {
		gw.forbiddenOrigin()
		return
	}

	switch cl {
	case classSignIn, classRecovery, classSignOut:
		// These replace or end a session; stale cookies must not block them.
	default:
		if hasCookie(r, AccessCookie, RefreshCookie) {
			env, err := g.requestEnvelope(r)
			if err != nil {
				gw.expire()
				return
			}
			gw.env, gw.haveEnv = env, true
		}
	}
	next.ServeHTTP(gw, r)
}

func (g *Guard) requestEnvelope(r *http.Request) (envelope, error) {
	c, err := r.Cookie(SessionCookie)
	if err != nil {
		return envelope{}, err
	}
	env, err := g.open(c.Value)
	if err != nil {
		return envelope{}, err
	}
	if err := g.check(env, g.now()); err != nil {
		return envelope{}, err
	}
	if at, err := r.Cookie(AccessCookie); err == nil && env.PS != "" && providerSessionID(at.Value) != env.PS {
		return envelope{}, errEnvelope
	}
	return env, nil
}

// ActiveAccess returns an access token only inside a live matching envelope.
// A reauthentication handler must still verify the token with the provider.
func (g *Guard) ActiveAccess(r *http.Request) string {
	if _, err := g.requestEnvelope(r); err != nil {
		return ""
	}
	at, _ := r.Cookie(AccessCookie)
	return cookieValue(at)
}

func secure(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
