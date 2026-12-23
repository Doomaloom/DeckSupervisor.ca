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

// External binaries cannot expose a Go router for tests to walk. The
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
	Pair     string
	Status   int
	Body     string
	Headers  http.Header
	Upstream []UpstreamOp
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
	// Only sign-in and sign-up may contact the test provider.
	fake.JSON(http.MethodPost, "/auth/v1/token", 400, "{}")
	fake.JSON(http.MethodPost, "/auth/v1/signup", 400, "{}")
	target := factory(t, fake)
	client := newClient(nil)
	one := func(method, path string) probeResult {
		before := len(fake.Ops())
		var body io.Reader
		if method == "POST" || method == "PUT" || method == "PATCH" {
			body = strings.NewReader("{}")
		}
		req, err := http.NewRequest(method, target.BaseURL()+path, body)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", contractOrigin)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("%s %s: transport: %v", method, path, err)
		}
		defer resp.Body.Close()
		raw, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatalf("%s %s: response: %v", method, path, err)
		}
		return probeResult{Pair: method + " " + path, Status: resp.StatusCode, Body: string(raw), Headers: resp.Header, Upstream: fake.Ops()[before:]}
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
	return sortedKeys(currentPairs(t))
}

func TestRouteProbe(t *testing.T) {
	inventory := inventoryPairs(t)
	if len(inventory) != 180 {
		t.Fatalf("inventory has %d pairs, want 180", len(inventory))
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
		// Pin the complete response for every pair, including origin, cookie
		// and no-store headers. Routing alone cannot catch a changed guard.
		expected := loadResponseGroups("testdata/guarded-routes.json")
		if len(expected) != len(routes) {
			t.Fatalf("%d route responses, want %d", len(routes), len(expected))
		}
		for _, result := range routes {
			want, exists := expected[result.Pair]
			if !exists {
				t.Errorf("no response fixture for %s", result.Pair)
				continue
			}
			got := Observed{Status: result.Status, Header: result.Headers, Body: []byte(result.Body), Upstream: result.Upstream}
			for _, diff := range Compare(want, Ctx{}, got) {
				t.Errorf("%s: %s", result.Pair, diff)
			}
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

// The allowed-origin probes exercise the handlers. A cross-site write must
// stop at the guard, even if a browser sends its session cookies.
func TestUntrustedOriginCannotReachHandlers(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		target := tg.Factory(t, fake)
		client := newClient(nil)
		for _, pair := range inventoryPairs(t) {
			method, template, _ := strings.Cut(pair, " ")
			if method == http.MethodGet {
				continue
			}
			response := send(t, client, target.BaseURL(), Request{
				Method: method, Path: probePath(template),
				Header: map[string]string{"Origin": "https://untrusted.example.invalid", "Cookie": "decksupervisor_access_token=stale"},
				Body:   "{}",
			}, "", nil)
			body, err := io.ReadAll(response.Body)
			response.Body.Close()
			if err != nil || response.StatusCode != http.StatusForbidden || string(body) != "{\"error\":\"origin_not_allowed\"}\n" {
				t.Errorf("%s: got %d %q (%v)", pair, response.StatusCode, body, err)
			}
		}
		if calls := fake.Ops(); len(calls) != 0 {
			t.Fatalf("cross-origin calls reached the provider: %v", calls)
		}
	})
}
