package newmode

import (
	"net/http"
	"slices"

	"github.com/gorilla/mux"
)

type routeSpec struct {
	path    string
	method  string
	handler http.HandlerFunc
}

func replaceOrAddRoutes(r *mux.Router, specs []routeSpec) {
	matched := make([]bool, len(specs))
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, err := route.GetPathTemplate()
		if err != nil {
			return nil
		}
		methods, err := route.GetMethods()
		if err != nil {
			return nil
		}
		replacements := make(map[string]http.HandlerFunc)
		for i, sp := range specs {
			if !matched[i] && sp.path == tpl && slices.Contains(methods, sp.method) {
				replacements[sp.method] = sp.handler
				matched[i] = true
			}
		}
		if len(replacements) == 0 {
			return nil
		}
		if len(methods) == 1 {
			route.HandlerFunc(replacements[methods[0]])
			return nil
		}
		// Keep grouped methods on the original route so mux dispatch order is unchanged.
		previous := route.GetHandler()
		route.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if h := replacements[req.Method]; h != nil {
				h(w, req)
				return
			}
			previous.ServeHTTP(w, req)
		})
		return nil
	})
	for i, sp := range specs {
		if !matched[i] {
			r.HandleFunc(sp.path, sp.handler).Methods(sp.method)
		}
	}
}
