package httpapi

import (
	"cob-aquatics/internal/http/handlers"
	"github.com/gorilla/mux"
)

// NewRouter returns the route table over a fresh API that reads the process
// environment and owns its own stores. It exists for tests that walk or exercise
// the routes; the server builds its stack through internal/app.
func NewRouter() *mux.Router {
	return NewRouterFor(handlers.NewAPI(handlers.Deps{}))
}

// NewRouterFor registers every route against api. The route list lives in routes.go.
func NewRouterFor(api *handlers.API) *mux.Router {
	r := mux.NewRouter()
	Install(r, api)
	return r
}
