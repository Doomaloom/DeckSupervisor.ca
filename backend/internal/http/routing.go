package httpapi

import "net/http"

type routeSpec struct {
	path     string
	handler  http.HandlerFunc
	methods  []string
	activity bool
}

// Only a foreground action can extend an authenticated session's idle deadline.
// The guard decides whether the response qualifies.
func foreground(path string, handler http.HandlerFunc, methods ...string) routeSpec {
	return routeSpec{path: path, handler: handler, methods: methods, activity: true}
}

// Passive routes still run through the guard. Polling, heartbeats and session
// refreshes must never keep an otherwise idle session alive.
func passive(path string, handler http.HandlerFunc, methods ...string) routeSpec {
	return routeSpec{path: path, handler: handler, methods: methods}
}
