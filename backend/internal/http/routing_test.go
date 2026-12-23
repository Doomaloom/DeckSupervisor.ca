package httpapi

import (
	"net/http/httptest"
	"testing"

	"cob-aquatics/internal/http/handlers"
	"github.com/gorilla/mux"
)

// Handler tests use the production route table with their own upstream and
// cookies. Install and the auth QA suite exercise the session guard separately.
func handlerTestRouter(s *server) *mux.Router {
	r := mux.NewRouter()
	for _, route := range s.routes() {
		r.HandleFunc(route.path, route.handler).Methods(route.methods...)
	}
	return r
}

// These handler tests inject a caller through a synthetic upstream.
var sharedRouter = handlerTestRouter(&server{api: handlers.NewAPI(handlers.Deps{})})

func TestLiteralRoutesTakePrecedence(t *testing.T) {
	r := handlerTestRouter(&server{api: handlers.NewAPI(handlers.Deps{})})
	for _, tc := range []struct{ method, path, template string }{
		{"GET", "/api/sessions/current/instructors", "/api/sessions/current/{id}"},
		{"GET", "/api/sessions/current/setup", "/api/sessions/current/{id}"},
		{"POST", "/api/request-assignments/batch", "/api/request-assignments/batch"},
		{"POST", "/api/handoffs/claim", "/api/handoffs/claim"},
	} {
		var match mux.RouteMatch
		if !r.Match(httptest.NewRequest(tc.method, tc.path, nil), &match) {
			t.Errorf("%s %s: no match", tc.method, tc.path)
			continue
		}
		if got, err := match.Route.GetPathTemplate(); err != nil || got != tc.template {
			t.Errorf("%s %s: got %s (%v), want %s", tc.method, tc.path, got, err, tc.template)
		}
	}
}
