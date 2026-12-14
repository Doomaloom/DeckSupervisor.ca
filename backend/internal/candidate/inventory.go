package candidate

import (
	"fmt"
	"net/http"

	"github.com/gorilla/mux"
)

// Entry is one registration of the legacy route inventory: one method on one
// path template, with the legacy standard handler that serves it.
type Entry struct {
	Method   string
	Template string
	Handler  http.Handler
	// Grouped lists the legacy entries a generalised entry stands for (see
	// Group). Its Handler selects among them with the legacy matching rule.
	Grouped []Entry
}

// Pair is the "METHOD template" identity used by the contract suite's routes.txt.
func (e Entry) Pair() string { return e.Method + " " + e.Template }

// InventoryOf expands the legacy router into one Entry per (method, template),
// in registration order, which is the order the legacy router matches in. The legacy router stays the single place
// where routes are declared; the candidate only reads it. A route without a
// method matcher would answer every method, which the legacy table never uses,
// so it is reported as an error instead of being guessed.
func InventoryOf(router *mux.Router) ([]Entry, error) {
	var entries []Entry
	err := router.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		template, err := route.GetPathTemplate()
		if err != nil {
			return fmt.Errorf("candidate: route without a path template: %w", err)
		}
		methods, err := route.GetMethods()
		if err != nil || len(methods) == 0 {
			return fmt.Errorf("candidate: %s has no method matcher", template)
		}
		for _, method := range methods {
			entries = append(entries, Entry{Method: method, Template: template, Handler: route.GetHandler()})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return entries, nil
}
