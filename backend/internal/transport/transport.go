// Package transport is the one place that creates the outbound HTTP client used
// for every upstream call (Supabase Auth and PostgREST).
//
// Preserved from the original per-call clients: a 15 second overall timeout, no
// custom redirect policy (the standard library default, 10 hops), and the
// standard library transport settings (proxy from the environment, connection
// reuse, automatic retry of idempotent requests on a dropped idle connection).
// The only difference is that a Factory owns its transport instead of every
// client sharing http.DefaultTransport, so one app instance can release its
// connections without touching another.
package transport

import (
	"net/http"
	"time"
)

// UpstreamTimeout bounds one upstream request, including reading the response.
const UpstreamTimeout = 15 * time.Second

// Factory owns an outbound transport.
type Factory struct {
	rt http.RoundTripper
}

// New returns a Factory with its own copy of http.DefaultTransport's settings.
func New() *Factory { return NewWithRoundTripper(nil) }

// NewWithRoundTripper returns a Factory around rt. A nil rt means a private copy
// of http.DefaultTransport.
func NewWithRoundTripper(rt http.RoundTripper) *Factory {
	if rt == nil {
		if base, ok := http.DefaultTransport.(*http.Transport); ok {
			rt = base.Clone()
		} else {
			rt = &http.Transport{Proxy: http.ProxyFromEnvironment}
		}
	}
	return &Factory{rt: rt}
}

// Client returns the shared upstream client. It is safe for concurrent use and
// holds no per-request state.
func (f *Factory) Client() *http.Client {
	return &http.Client{Timeout: UpstreamTimeout, Transport: f.rt}
}

// Close releases idle connections.
func (f *Factory) Close() {
	if closer, ok := f.rt.(interface{ CloseIdleConnections() }); ok {
		closer.CloseIdleConnections()
	}
}
