package contract

import (
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// Black-box route listing (plan B1 step 1). The manifest assertions walk the
// legacy mux in this process, which is impossible for an external binary. The
// probe works against any target: for every method/path pair of the frozen
// inventory (internal/http/testdata/routes.txt) it sends one unauthenticated
// request with the template filled by placeholder values, and the pair counts
// as ROUTED when the answer is not the static fallback's. The fallback is
// net/http's file server over a directory that does not exist: status 404 and
// exactly the body "404 page not found\n". A handler that answers 404 with its
// own words ("Not found", "shared planner session not found") differs in the
// exact body bytes, so it is routed.
//
// A sample of non-routes (unknown paths, a verb the path does not have, extra
// segments, the site root) must all be the fallback, so a server that answers
// everything cannot pass.
const fallbackBody = "404 page not found\n"

var templateParam = regexp.MustCompile(`\{[^}]*\}`)

// probePath fills every {param} with a placeholder segment.
func probePath(template string) string {
	return templateParam.ReplaceAllStringFunc(template, func(p string) string {
		name := strings.TrimSuffix(strings.TrimPrefix(p, "{"), "}")
		if i := strings.Index(name, ":"); i >= 0 {
			name = name[:i]
		}
		return "probe-" + name
	})
}

type probeResult struct {
	Pair   string
	Status int
	Body   string
}

func (p probeResult) fallback() bool { return p.Status == 404 && p.Body == fallbackBody }

// nonRoutes are requests no route of the inventory serves.
var nonRoutes = []string{
	"GET /",
	"GET /nope.txt",
	"GET /api",
	"GET /api/",
	"GET /api/does-not-exist",
	"POST /api/does-not-exist",
	"POST /api/health",
	"DELETE /api/health",
	"GET /api/health/extra",
	"GET /api/device-shares",
	"PUT /api/sessions/probe-id/extra/segments",
	"POST /api/auth/sign-in/extra",
	"PATCH /api/device-shares/probe-id/heartbeat",
	"GET /assets/app.js",
	"GET /api/sessions/probe-id/instructors/probe-more/probe-more",
}

// probeRoutes sends the probes to one fresh instance and returns the result of
// every inventory pair and every non-route, in a stable order.
func probeRoutes(t *testing.T, factory TargetFactory, inventory []string) (routes, others []probeResult) {
	t.Helper()
	fake := NewFake(t)
	fake.t = &softErrors{} // an unauthenticated probe may or may not reach the upstream: not asserted
	target := factory(t, fake)
	client := newClient(nil)
	one := func(method, path string) probeResult {
		var body io.Reader
		if method == "POST" || method == "PUT" || method == "PATCH" {
			body = strings.NewReader("{}")
		}
		req, err := http.NewRequest(method, target.BaseURL()+path, body)
		if err != nil {
			t.Fatal(err)
		}
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := client.Do(req)
		if err != nil {
			return probeResult{Pair: method + " " + path, Status: -1, Body: err.Error()}
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return probeResult{Pair: method + " " + path, Status: resp.StatusCode, Body: string(raw)}
	}
	for _, pair := range inventory {
		method, template, _ := strings.Cut(pair, " ")
		r := one(method, probePath(template))
		r.Pair = pair
		routes = append(routes, r)
	}
	for _, probe := range nonRoutes {
		method, path, _ := strings.Cut(probe, " ")
		others = append(others, one(method, path))
	}
	return routes, others
}

// routeProbeProblems lists pairs that look unrouted and non-routes that look
// routed.
func routeProbeProblems(routes, others []probeResult) (unrouted, falseRouted []string) {
	for _, r := range routes {
		if r.fallback() {
			unrouted = append(unrouted, r.Pair)
		}
	}
	for _, r := range others {
		if !r.fallback() {
			falseRouted = append(falseRouted, fmt.Sprintf("%s -> %d %.60q", r.Pair, r.Status, r.Body))
		}
	}
	return
}

func inventoryPairs(t *testing.T) []string {
	t.Helper()
	return sortedKeys(frozenPairs(t))
}

func TestRouteProbe(t *testing.T) {
	inventory := inventoryPairs(t)
	if len(inventory) != 100 {
		t.Fatalf("inventory has %d pairs, want 100", len(inventory))
	}
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		routes, others := probeRoutes(t, tg.Factory, inventory)
		unrouted, falseRouted := routeProbeProblems(routes, others)
		for _, p := range unrouted {
			t.Errorf("%s is not routed: the unauthenticated probe got the static fallback's 404", p)
		}
		for _, p := range falseRouted {
			t.Errorf("non-route answered by something other than the static fallback: %s", p)
		}
		// How each routed pair answered: stable, readable, diffable between targets.
		var lines []string
		for _, r := range routes {
			lines = append(lines, fmt.Sprintf("%-55s %d %.50q", r.Pair, r.Status, r.Body))
		}
		sort.Strings(lines)
		t.Logf("route probe, %d pairs, %d non-routes:\n%s", len(routes), len(others), strings.Join(lines, "\n"))
	})
}
