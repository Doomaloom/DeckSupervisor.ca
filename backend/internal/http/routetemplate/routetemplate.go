// Package routetemplate is the single seam through which the server learns the
// registered route template (for example "/api/sessions/{id}") of the request
// being served. Today it is backed by the gorilla/mux route that the legacy
// router stores in the request context; a different router can replace it by
// installing a Source with WithSource before the metrics layer asks.
//
// The template is a property of the route table, never of the request. A Source
// must return only a registered template, never any part of the request path,
// query, headers or body.
package routetemplate

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"
)

// Source resolves the registered template for one request. ok is false when no
// route matched.
type Source func(r *http.Request) (template string, ok bool)

type sourceKey struct{}

// WithSource returns a request whose template is read through source instead of
// the legacy router.
func WithSource(r *http.Request, source Source) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), sourceKey{}, source))
}

// Of returns the registered template of the route serving r, or ok=false when
// the router did not match one (or the template is empty).
func Of(r *http.Request) (string, bool) {
	if source, ok := r.Context().Value(sourceKey{}).(Source); ok && source != nil {
		return source(r)
	}
	route := mux.CurrentRoute(r)
	if route == nil {
		return "", false
	}
	template, err := route.GetPathTemplate()
	if err != nil || template == "" {
		return "", false
	}
	return template, true
}
