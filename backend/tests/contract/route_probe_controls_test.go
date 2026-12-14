package contract

import (
	"net/http"
	"strings"
	"testing"
)

// The probe must tell routed from unrouted: a server that stops routing one
// pair, and one that answers a path that is not a route, are both caught.
func TestRouteProbeDistinguishesRoutedFromUnrouted(t *testing.T) {
	inventory := inventoryPairs(t)
	run := func(m mutant) (unrouted, falseRouted []string) {
		routes, others := probeRoutes(t, mutantFactory(m), inventory)
		return routeProbeProblems(routes, others)
	}
	t.Run("identity", func(t *testing.T) {
		_, _, _, id := frozenControlMutants()
		if u, f := run(id); len(u) != 0 || len(f) != 0 {
			t.Fatalf("identity: unrouted %v falseRouted %v", u, f)
		}
	})
	t.Run("one_pair_falls_back_to_static", func(t *testing.T) {
		gone := mutant{name: "pair_unrouted", wrap: func(_ *Fake, next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "GET" && r.URL.Path == "/api/account" {
					http.NotFound(w, r)
					return
				}
				next.ServeHTTP(w, r)
			})
		}}
		u, f := run(gone)
		if len(u) != 1 || u[0] != "GET /api/account" || len(f) != 0 {
			t.Fatalf("unrouted %v falseRouted %v, want exactly GET /api/account", u, f)
		}
	})
	t.Run("a_non_route_is_answered", func(t *testing.T) {
		extra := mutant{name: "extra_route", wrap: func(_ *Fake, next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/does-not-exist" {
					_, _ = w.Write([]byte("ok"))
					return
				}
				next.ServeHTTP(w, r)
			})
		}}
		u, f := run(extra)
		if len(u) != 0 || len(f) != 2 || !strings.Contains(f[0]+f[1], "/api/does-not-exist") {
			t.Fatalf("unrouted %v falseRouted %v, want the two /api/does-not-exist probes", u, f)
		}
	})
	t.Run("a_handler_404_with_its_own_body_is_routed", func(t *testing.T) {
		own := mutant{name: "own_404", wrap: func(_ *Fake, next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "GET" && r.URL.Path == "/api/account" {
					http.Error(w, "Not found", http.StatusNotFound)
					return
				}
				next.ServeHTTP(w, r)
			})
		}}
		if u, f := run(own); len(u) != 0 || len(f) != 0 {
			t.Fatalf("unrouted %v falseRouted %v", u, f)
		}
	})
}
