// Package routeparams is the single seam through which handlers read path
// parameters. Today it is backed by the gorilla/mux route variables that the
// legacy router stores in the request context; a different router can replace it
// by installing a Source with WithSource before handlers run.
//
// Semantics are those of a lookup in the mux variable map: a name with no value
// yields "", and values are the already-unescaped segments the router matched.
package routeparams

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"
)

// Source resolves a path parameter name for one request. A missing name must
// yield "".
type Source func(r *http.Request, name string) string

type sourceKey struct{}

// WithSource returns a request whose parameters are read through source instead
// of the legacy router variables.
func WithSource(r *http.Request, source Source) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), sourceKey{}, source))
}

// Param returns the named path parameter, or "" when the route has none.
func Param(r *http.Request, name string) string {
	if source, ok := r.Context().Value(sourceKey{}).(Source); ok && source != nil {
		return source(r, name)
	}
	return mux.Vars(r)[name]
}

// WithParams returns a request carrying the given parameters without a router.
// It is a test helper for exercising a handler directly.
func WithParams(r *http.Request, params map[string]string) *http.Request {
	return mux.SetURLVars(r, params)
}
